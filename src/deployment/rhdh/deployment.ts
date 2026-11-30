import { KubernetesClientHelper } from "../../utils/kubernetes-client.js";
import { WorkspacePaths } from "../../utils/workspace-paths.js";
import { $ } from "../../utils/bash.js";
import yaml from "js-yaml";
import os from "os";
import path from "path";
import { test, request, expect } from "@playwright/test";
import { mergeYamlFilesIfExists, deepMerge } from "../../utils/merge-yamls.js";
import {
  generatePluginsFromMetadata,
  processPluginsForDeployment,
  getNormalizedPluginMergeKey,
  disablePlugins,
  applyDisabledPlugins,
  type DynamicPluginsConfig,
} from "../../utils/plugin-metadata.js";
import { envsubst } from "../../utils/common.js";
import { runOnce } from "../../playwright/run-once.js";
import { routeCheckTimeoutMs, servesApp } from "./readiness.js";
import { DEFAULT_MAX_WAIT_SECONDS } from "../../utils/pod-progress.js";
import cloneDeepWith from "lodash.clonedeepwith";
import fs from "fs-extra";
import {
  DEFAULT_CONFIG_PATHS,
  AUTH_CONFIG_PATHS,
  CHART_URL,
} from "./constants.js";
import type {
  DeploymentOptions,
  DeploymentConfig,
  DeploymentConfigBase,
  DeploymentMethod,
} from "./types.js";

/** Room in the deploy budget for the steps around the pod wait: install, then the route. */
const DEPLOY_STEPS_MARGIN_SECONDS = 10 * 60;

/**
 * Backstop test timeout for `deploy()`. A stuck deployment fails sooner, when its pods
 * stop making progress. It sits above the pod wait's own backstop, so a wait that runs
 * that long fails with the pod wait's error, which names the pods, not a bare test
 * timeout.
 */
const DEPLOY_TEST_TIMEOUT_MS =
  (DEFAULT_MAX_WAIT_SECONDS + DEPLOY_STEPS_MARGIN_SECONDS) * 1000;

export class RHDHDeployment {
  public k8sClient = new KubernetesClientHelper();
  public rhdhUrl: string;
  public deploymentConfig: DeploymentConfig;

  constructor(namespace: string) {
    this.deploymentConfig = this._buildDeploymentConfig({ namespace });
    this.rhdhUrl = this._buildBaseUrl();
  }

  async deploy(options?: { timeout?: number | null }): Promise<void> {
    // The readiness wait fails on its own once the pods stop making progress; this test
    // timeout is only the backstop. A custom number overrides it, null leaves it to the consumer.
    const timeout =
      options?.timeout === undefined ? DEPLOY_TEST_TIMEOUT_MS : options.timeout;
    if (timeout !== null) {
      test.setTimeout(timeout);
    }

    const executed = await runOnce(
      `deploy-${this.deploymentConfig.namespace}`,
      async () => {
        this._log("Starting RHDH deployment...");
        this._log("RHDH Base URL: " + this.rhdhUrl);
        console.table(this.deploymentConfig);

        await this.k8sClient.createNamespaceIfNotExists(
          this.deploymentConfig.namespace,
        );

        await this._applyAppConfig();
        await this._applySecrets();

        if (this.deploymentConfig.method === "helm") {
          const isUpgrade = await this._deploymentExists();
          await this._deployWithHelm(this.deploymentConfig.valueFile);
          if (isUpgrade) {
            await this.scaleDownAndRestart(); // Restart as helm does not monitor config changes
          }
        } else {
          await this._applyDynamicPlugins();
          await this._deployWithOperator(this.deploymentConfig.subscription);
        }
        await this._applyNetworkPolicies();
        await this.waitUntilReady();
      },
    );

    if (!executed) {
      this._log(
        `Deployment already completed for namespace "${this.deploymentConfig.namespace}", skipping`,
      );
    }
  }

  private async _applyAppConfig(): Promise<void> {
    const authConfig = AUTH_CONFIG_PATHS[this.deploymentConfig.auth];
    const appConfigYaml = await mergeYamlFilesIfExists(
      [
        DEFAULT_CONFIG_PATHS.appConfig,
        authConfig.appConfig,
        this.deploymentConfig.appConfig,
      ],
      authConfig.mergeStrategy,
    );
    this._logBoxen("App Config", appConfigYaml);

    await this.k8sClient.applyConfigMapFromObject(
      "app-config-rhdh",
      appConfigYaml,
      this.deploymentConfig.namespace,
    );
  }

  private async _applySecrets(): Promise<void> {
    const authConfig = AUTH_CONFIG_PATHS[this.deploymentConfig.auth];
    const secretsPaths = [
      DEFAULT_CONFIG_PATHS.secrets,
      authConfig.secrets,
      this.deploymentConfig.secrets,
    ];
    const secretsYaml = await mergeYamlFilesIfExists(secretsPaths);

    // Use cloneDeepWith to substitute env vars in-place, avoiding JSON.parse issues
    // with control characters in secrets (e.g., private keys with newlines)
    const substituted = cloneDeepWith(secretsYaml, (value: unknown) => {
      if (typeof value === "string") return envsubst(value);
    });

    const secretPayload = substituted as Record<string, unknown>;

    await this.k8sClient.applySecretFromObject(
      "rhdh-secrets",
      secretPayload as { stringData?: Record<string, string> },
      this.deploymentConfig.namespace,
    );
  }

  /** Shared merge strategy for dynamic plugin arrays. */
  private static readonly pluginMergeOpts = {
    arrayMergeStrategy: {
      byKey: "package",
      normalizeKey: (item: unknown) =>
        getNormalizedPluginMergeKey(item as Record<string, unknown>),
    },
  } as const;

  /**
   * Merges package defaults, auth, and optional user config into a single
   * dynamic plugins configuration.
   */
  private async _mergeBaseConfigs(
    userConfigPath?: string,
  ): Promise<Record<string, unknown>> {
    const authConfig = AUTH_CONFIG_PATHS[this.deploymentConfig.auth];
    const paths = [
      DEFAULT_CONFIG_PATHS.dynamicPlugins,
      authConfig.dynamicPlugins,
      ...(userConfigPath ? [userConfigPath] : []),
    ];
    return await mergeYamlFilesIfExists(paths, RHDHDeployment.pluginMergeOpts);
  }

  /**
   * Merges a generated plugin config with the base (defaults + auth) config.
   */
  private async _mergeGeneratedWithBase(
    generatedConfig: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const baseConfig = await this._mergeBaseConfigs();
    // Use normalizeKey so OCI and local path for the same logical plugin
    // (e.g., keycloak from metadata OCI + auth local path with -dynamic suffix)
    // are deduplicated; generated (metadata) wins so OCI URL is kept.
    return deepMerge(baseConfig, generatedConfig, {
      arrayMergeStrategy: {
        byKey: "package",
        normalizeKey: (item) =>
          getNormalizedPluginMergeKey(item as Record<string, unknown>),
      },
    });
  }

  /**
   * Builds the merged dynamic plugins configuration.
   *
   * 1. Assembles raw config: user-provided OR auto-generated from metadata
   * 2. Processes for deployment: injects metadata (PR) + resolves all packages to OCI
   *
   * The processing step is shared — processPluginsForDeployment handles
   * both PR and nightly via isNightlyJob() and GIT_PR_NUMBER detection.
   */
  private async _buildDynamicPluginsConfig(): Promise<Record<string, unknown>> {
    const userConfigPath = this.deploymentConfig.dynamicPlugins;
    const userConfigExists = userConfigPath && fs.existsSync(userConfigPath);
    const disabledPlugins = disablePlugins(
      this.deploymentConfig.disablePlugins,
    );

    let config: Record<string, unknown>;

    if (userConfigExists) {
      this._log(`Using user config: ${userConfigPath}`);
      config = await this._mergeBaseConfigs(userConfigPath);
    } else {
      this._log(
        `No user config at '${userConfigPath}', auto-generating from metadata...`,
      );
      const generated = await generatePluginsFromMetadata(
        WorkspacePaths.metadataDir,
      );
      config = await this._mergeGeneratedWithBase(generated);
    }

    // Process for deployment: inject metadata (PR only) + resolve all packages to OCI
    let result = await processPluginsForDeployment(
      config as DynamicPluginsConfig,
      WorkspacePaths.metadataDir,
    );

    // Disable default plugins (PR builds only) — covers wrapper + OCI DPDY forms
    if (process.env.GIT_PR_NUMBER) {
      result = applyDisabledPlugins(result, disabledPlugins);
    }

    return result;
  }

  private async _applyDynamicPlugins(): Promise<void> {
    const dynamicPluginsYaml = await this._buildDynamicPluginsConfig();

    this._logBoxen("Dynamic Plugins", dynamicPluginsYaml);
    await this.k8sClient.applyConfigMapFromObject(
      "dynamic-plugins",
      dynamicPluginsYaml,
      this.deploymentConfig.namespace,
    );
  }

  private async _deployWithHelm(valueFile: string): Promise<void> {
    const chartVersion = await this._resolveChartVersion(
      this.deploymentConfig.version,
    );
    this._log(`Helm chart version resolved to: ${chartVersion}`);
    const helmValuePaths = [DEFAULT_CONFIG_PATHS.helm.valueFile, valueFile];
    const valueFileObject = (await mergeYamlFilesIfExists(
      helmValuePaths,
    )) as Record<string, Record<string, unknown>>;

    this._logBoxen("Value File", valueFileObject);

    // Merge dynamic plugins into the values file (including auth-specific plugins)
    valueFileObject.dynamicPlugins = await this._buildDynamicPluginsConfig();

    // Set catalog index image if CATALOG_INDEX_IMAGE env var is provided.
    // The catalog index provides dynamic-plugins.default.yaml with default plugin
    // configurations and versions for the RHDH release.
    const catalogIndexImage = process.env.CATALOG_INDEX_IMAGE;
    if (catalogIndexImage) {
      const [imageRef, tag] = catalogIndexImage.split(":");
      const firstSlash = imageRef.indexOf("/");
      valueFileObject.catalogIndex = {
        image: {
          registry: imageRef.substring(0, firstSlash),
          repository: imageRef.substring(firstSlash + 1),
          tag: tag || "latest",
          digest: "",
        },
      };
      this._log(`Catalog index image: ${catalogIndexImage}`);
    }

    this._logBoxen("Dynamic Plugins", valueFileObject.dynamicPlugins);

    // Escape {{inherit}} for Helm's Go template engine.
    // The RHDH chart uses `tpl` on dynamic plugin values, so {{inherit}} would be
    // interpreted as a Go template action. Escaping to {{ "{{inherit}}" }} produces
    // the literal string {{inherit}} after template rendering.
    const valuesYaml = yaml
      .dump(valueFileObject)
      .replace(/\{\{inherit\}\}/g, '{{ "{{inherit}}" }}');

    const valueFilePath = path.join(
      os.tmpdir(),
      `${this.deploymentConfig.namespace}-value-file.yaml`,
    );
    fs.writeFileSync(valueFilePath, valuesYaml);

    await $`
      helm upgrade redhat-developer-hub -i "${process.env.CHART_URL || CHART_URL}" --version "${chartVersion}" \
        -f "${valueFilePath}" \
        --set openshift.clusterRouterBase="${process.env.K8S_CLUSTER_ROUTER_BASE}" \
        --namespace="${this.deploymentConfig.namespace}"
    `;

    this._log(`Helm deployment completed successfully`);
  }

  /**
   * Apply NetworkPolicies that the chart's default-deny rules don't cover.
   * The chart ships default-deny NPs allowing egress only on specific ports
   * (443, 53/5353, 5432, 6379). E2E tests talk to services on many other
   * ports (Keycloak HTTP routes, ArgoCD, external APIs), so we allow all
   * egress from the RHDH pods in CI.
   */
  private async _applyNetworkPolicies(): Promise<void> {
    const namespace = this.deploymentConfig.namespace;

    const matchLabels: Record<string, string> =
      this.deploymentConfig.method === "operator"
        ? // eslint-disable-next-line @typescript-eslint/naming-convention -- standard operator label; dots/slashes violate camelCase rule
          { "rhdh.redhat.com/app": "backstage-developer-hub" }
        : {
            // eslint-disable-next-line @typescript-eslint/naming-convention -- standard Kubernetes recommended labels; dots/slashes violate camelCase rule
            "app.kubernetes.io/name": "developer-hub",
            // eslint-disable-next-line @typescript-eslint/naming-convention -- standard Kubernetes recommended labels; dots/slashes violate camelCase rule
            "app.kubernetes.io/instance": "redhat-developer-hub",
            // eslint-disable-next-line @typescript-eslint/naming-convention -- standard Kubernetes recommended labels; dots/slashes violate camelCase rule
            "app.kubernetes.io/component": "backstage",
          };

    await this.k8sClient.applyNetworkPolicy(
      {
        apiVersion: "networking.k8s.io/v1",
        kind: "NetworkPolicy",
        metadata: {
          name: "rhdh-allow-all-egress",
          namespace,
        },
        spec: {
          // TODO: narrow to explicit ports once all required destinations are mapped
          podSelector: { matchLabels },
          policyTypes: ["Egress"],
          egress: [{}],
        },
      },
      namespace,
    );
    this._log("Applied NetworkPolicy: rhdh-allow-all-egress");
  }

  private async _deployWithOperator(subscription: string): Promise<void> {
    const subscriptionObject = (await mergeYamlFilesIfExists([
      DEFAULT_CONFIG_PATHS.operator.subscription,
      subscription,
    ])) as Record<string, Record<string, Record<string, unknown>>>;

    // Set catalog index image if CATALOG_INDEX_IMAGE env var is provided.
    const catalogIndexImage = process.env.CATALOG_INDEX_IMAGE;
    if (catalogIndexImage) {
      const spec = (subscriptionObject.spec ??= {});
      const app = (spec.application ??= {}) as Record<string, unknown>;
      const extraEnvs = ((app.extraEnvs as Record<string, unknown>) ??=
        {}) as Record<string, unknown>;
      const envs = ((extraEnvs.envs as Array<Record<string, unknown>>) ??=
        []) as Array<Record<string, unknown>>;
      envs.push({
        name: "CATALOG_INDEX_IMAGE",
        value: catalogIndexImage,
        containers: ["install-dynamic-plugins"],
      });
      this._log(`Catalog index image: ${catalogIndexImage}`);
    }

    this._logBoxen("Backstage CR", subscriptionObject);
    const subscriptionFilePath = path.join(
      os.tmpdir(),
      `${this.deploymentConfig.namespace}-subscription.yaml`,
    );
    fs.writeFileSync(subscriptionFilePath, yaml.dump(subscriptionObject));

    await $`oc apply -f "${subscriptionFilePath}" -n "${this.deploymentConfig.namespace}"`;

    this._log("Backstage CR applied successfully.");
  }

  private get _labelSelector(): string {
    return this.deploymentConfig.method === "operator"
      ? "rhdh.redhat.com/app=backstage-developer-hub"
      : "app.kubernetes.io/instance in (redhat-developer-hub,developer-hub)";
  }

  private get _deploymentLabelSelector(): string {
    // The operator's rhdh.redhat.com/app label is on Pods, not Deployment metadata.
    return this.deploymentConfig.method === "operator"
      ? "app.kubernetes.io/name=backstage,app.kubernetes.io/instance=developer-hub"
      : this._labelSelector;
  }

  async rolloutRestart(): Promise<void> {
    this._log(
      `Restarting RHDH deployment in namespace ${this.deploymentConfig.namespace}...`,
    );
    await $`oc rollout restart deployment -l ${this._deploymentLabelSelector} -n ${this.deploymentConfig.namespace}`;
    this._log(
      `RHDH deployment restarted successfully in namespace ${this.deploymentConfig.namespace}`,
    );
    await this.waitUntilReady();
  }

  /**
   * Performs a clean restart by scaling down to 0 first, waiting for pods to terminate,
   * then scaling back up. This prevents MigrationLocked errors by ensuring no pods
   * hold database locks when new pods start.
   */
  async scaleDownAndRestart(): Promise<void> {
    const namespace = this.deploymentConfig.namespace;
    await $`oc scale deployment -l ${this._deploymentLabelSelector} --replicas=0 -n ${namespace}`;
    await $`oc wait --for=delete pod -l ${this._labelSelector} -n ${namespace} --timeout=120s || true`;
    await $`oc scale deployment -l ${this._deploymentLabelSelector} --replicas=1 -n ${namespace}`;
  }

  /**
   * Waits until RHDH serves its app: every pod `Ready`, then the route answering with
   * the app shell.
   *
   * Without `timeout` the pod wait has no fixed deadline short of its 30-minute
   * backstop: it lasts as long as the pods make progress (see `KubernetesClientHelper.waitForPodsReady`), so a slow or
   * throttled image pull is waited out while a deployment that stops moving fails
   * within minutes, naming the container it is stuck on. Unrecoverable states (crash
   * loop, missing image) still fail at once. A timeout in seconds replaces the
   * 30-minute backstop of the pod wait with your own deadline.
   */
  async waitUntilReady(timeout?: number): Promise<void> {
    const namespace = this.deploymentConfig.namespace;
    const labelSelector = this._labelSelector;
    const startTime = Date.now();

    try {
      await this.k8sClient.waitForPodsReady(namespace, labelSelector, {
        maxSeconds: timeout,
      });
    } catch (error) {
      throw new Error(
        `RHDH deployment failed in ${namespace}: ${error instanceof Error ? error.message : error}`,
        { cause: error },
      );
    }

    // Pod Ready=True comes before the router serves traffic; wait for the app itself.
    await expect(async () => {
      const context = await request.newContext({ ignoreHTTPSErrors: true });
      try {
        const response = await context.get(this.rhdhUrl);
        expect(
          servesApp(response.ok(), await response.text()),
          `${this.rhdhUrl} responded ${response.status()} without the RHDH app`,
        ).toBe(true);
      } finally {
        await context.dispose();
      }
    }).toPass({
      timeout: routeCheckTimeoutMs(timeout, Date.now() - startTime),
      intervals: [5_000],
    });
    this._log(`RHDH is ready in ${namespace}`);
  }

  async teardown(): Promise<void> {
    await this.k8sClient.deleteNamespace(this.deploymentConfig.namespace);
  }

  private async _deploymentExists(): Promise<boolean> {
    try {
      await $`oc get deployment redhat-developer-hub -n ${this.deploymentConfig.namespace} --no-headers 2>/dev/null`;
      return true;
    } catch {
      return false;
    }
  }

  private async _resolveChartVersion(version: string): Promise<string> {
    let resolvedVersion = version;

    // Handle "next" tag by looking up the corresponding version from downstream image
    if (version === "next") {
      resolvedVersion = await this._resolveVersionFromNextTag();
      this._log(`Resolved "next" tag to version: ${resolvedVersion}`);
    }

    // Semantic versions (e.g., 1.2, 1.10)
    if (/^(\d+(\.\d+)?)$/.test(resolvedVersion)) {
      const matchingTags = (
        await this._getQuayTags("rhdh", "chart", `${resolvedVersion}-`)
      )
        .map((t) => t.name)
        .filter((name) => name.startsWith(`${resolvedVersion}-`))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

      const latest = matchingTags.at(-1);
      if (latest) return latest;

      throw new Error(`No chart version found for ${resolvedVersion}`);
    }

    // CI build versions (e.g., 1.2.3-CI)
    if (resolvedVersion.endsWith("CI")) return resolvedVersion;

    throw new Error(`Invalid Helm chart version format: "${version}"`);
  }

  /**
   * Resolve the semantic version from the "next" tag by looking
   * at the version in package.json in rhdh core repo
   */
  private async _resolveVersionFromNextTag(): Promise<string> {
    const RHDH_PACKAGE_URL =
      "https://raw.githubusercontent.com/redhat-developer/rhdh/refs/heads/main/package.json";
    const response = await fetch(RHDH_PACKAGE_URL);

    if (!response.ok) {
      throw new Error(`Could not find semantic version for "next"`);
    }
    const packageJson = JSON.parse(await response.text());
    const version = packageJson.version as string;

    // only use major and minor, since the image tags don't use micro
    const shortVersion = version.match(/^(\d+\.\d+)/);
    if (!shortVersion) {
      throw new Error(`Invalid semantic version ${version}`);
    }
    return shortVersion[1];
  }

  private async _getQuayTags(org: string, repo: string, tagFilter?: string) {
    const tags = [];
    for (let page = 1; ; page++) {
      const tagNameFilter = tagFilter
        ? `filter_tag_name=like:${tagFilter}&`
        : "";
      const response = await fetch(
        `https://quay.io/api/v1/repository/${org}/${repo}/tag/?${tagNameFilter}onlyActiveTags=true&limit=600&page=${page}`,
      );

      if (!response.ok)
        throw new Error(
          `Failed to fetch tags for ${org}/${repo}: ${response.statusText}`,
        );

      /* eslint-disable @typescript-eslint/naming-convention */
      const data = (await response.json()) as {
        tags: Array<{ name: string; manifest_digest: string }>;
        has_additional: boolean;
      };
      /* eslint-enable @typescript-eslint/naming-convention */
      tags.push(...data.tags);

      if (!data.has_additional) break;
    }
    return tags;
  }

  private _buildDeploymentConfig(input: DeploymentOptions): DeploymentConfig {
    // Default to "next" if RHDH_VERSION not set
    const version = input.version ?? process.env.RHDH_VERSION ?? "next";
    // Default to "helm" if INSTALLATION_METHOD not set
    const method =
      input.method ??
      (process.env.INSTALLATION_METHOD as DeploymentMethod) ??
      "helm";

    const namespace = input.namespace ?? this.deploymentConfig.namespace;

    const base: DeploymentConfigBase = {
      version,
      namespace,
      auth: input.auth ?? "keycloak",
      appConfig: input.appConfig ?? WorkspacePaths.appConfig,
      secrets: input.secrets ?? WorkspacePaths.secrets,
      dynamicPlugins: input.dynamicPlugins ?? WorkspacePaths.dynamicPlugins,
      disablePlugins: input.disablePlugins ?? [],
    };

    if (method === "helm") {
      return {
        ...base,
        method,
        valueFile: input.valueFile ?? WorkspacePaths.valueFile,
      };
    } else if (method === "operator") {
      return {
        ...base,
        method,
        subscription: input.subscription ?? WorkspacePaths.subscription,
      };
    } else {
      throw new Error(`Invalid RHDH installation method: ${method}`);
    }
  }

  async configure(deploymentOptions?: DeploymentOptions): Promise<void> {
    if (deploymentOptions) {
      this.deploymentConfig = this._buildDeploymentConfig(deploymentOptions);
      this.rhdhUrl = this._buildBaseUrl();
    }
    await this.k8sClient.createNamespaceIfNotExists(
      this.deploymentConfig.namespace,
    );
  }

  private _buildBaseUrl(): string {
    const prefix =
      this.deploymentConfig.method === "helm"
        ? "redhat-developer-hub"
        : "backstage-developer-hub";
    const baseUrl = `https://${prefix}-${this.deploymentConfig.namespace}.${process.env.K8S_CLUSTER_ROUTER_BASE}`;
    process.env.RHDH_BASE_URL = baseUrl;
    return baseUrl;
  }

  private _log(...args: unknown[]): void {
    console.log("[RHDHDeployment]", ...args);
  }

  private _logBoxen(title: string, data: unknown): void {
    const content = yaml.dump(data, { lineWidth: -1 });
    console.log(`\n┌─ ${title} ${"─".repeat(60)}`);
    console.log(content);
    console.log(`└${"─".repeat(60 + title.length + 3)}\n`);
  }
}
