import { $ } from "./bash.js";
import * as k8s from "@kubernetes/client-node";
import * as fs from "fs";
import * as path from "path";
import * as yaml from "js-yaml";
import {
  DEFAULT_STALL_SECONDS,
  StallTracker,
  describeNotReady,
  type ProgressSample,
} from "./pod-progress.js";

/**
 * Waiting messages of an image-pull failure that the kubelet retries on its
 * own. They report throttling, not a bad reference, so the pull succeeds once
 * the limit clears.
 *
 * - `pull QPS exceeded`: the node's kubelet `registryPullQPS` limit, hit when
 *   many deployments start on one node at once.
 * - A registry rate limit (HTTP 429), worded per runtime and registry:
 *   `too many requests to registry` (CRI-O, used by OpenShift),
 *   `429 Too Many Requests` (containerd), `toomanyrequests` (registry error code).
 */
const TRANSIENT_IMAGE_PULL_MESSAGE = /pull QPS exceeded|too ?many ?requests/i;

const IMAGE_PULL_REASONS = new Set(["ImagePullBackOff", "ErrImagePull"]);

/**
 * Waiting reasons that indicate a container will not recover without
 * intervention. Image-pull reasons are exempt when the message reports
 * throttling; see {@link isTransientImagePullFailure}.
 */
const UNRECOVERABLE_WAITING_REASONS = new Set([
  ...IMAGE_PULL_REASONS,
  "CrashLoopBackOff",
  "Error",
  "InvalidImageName",
  "CreateContainerConfigError",
  "CreateContainerError",
]);

/**
 * Whether a container waiting state is an image-pull failure the kubelet will
 * recover from. `ErrImagePull` carries the pull error in its message. Since
 * Kubernetes 1.32 `ImagePullBackOff` carries it too; on older clusters the
 * back-off message names only the image, so it is not classified as transient
 * and still fails fast.
 */
function isTransientImagePullFailure(
  waiting: k8s.V1ContainerStateWaiting | undefined,
): boolean {
  if (!waiting?.reason || !IMAGE_PULL_REASONS.has(waiting.reason)) {
    return false;
  }
  return TRANSIENT_IMAGE_PULL_MESSAGE.test(waiting.message ?? "");
}

/**
 * Whether a container waiting state should abort a readiness wait: an
 * unrecoverable reason that is not a throttled image pull.
 */
function isUnrecoverableWaitingState(
  waiting: k8s.V1ContainerStateWaiting | undefined,
): waiting is k8s.V1ContainerStateWaiting & { reason: string } {
  return (
    !!waiting?.reason &&
    UNRECOVERABLE_WAITING_REASONS.has(waiting.reason) &&
    !isTransientImagePullFailure(waiting)
  );
}

$.verbose = true;

/**
 * Kubernetes client wrapper with proper abstraction
 */
class KubernetesClientHelper {
  private _kc: k8s.KubeConfig;
  private _k8sApi: k8s.CoreV1Api;
  private _appsApi: k8s.AppsV1Api;
  private _networkingApi: k8s.NetworkingV1Api;
  private _customObjectsApi: k8s.CustomObjectsApi;

  constructor() {
    this._kc = new k8s.KubeConfig();
    this._kc.loadFromDefault();

    try {
      this._k8sApi = this._kc.makeApiClient(k8s.CoreV1Api);
      this._appsApi = this._kc.makeApiClient(k8s.AppsV1Api);
      this._networkingApi = this._kc.makeApiClient(k8s.NetworkingV1Api);
      this._customObjectsApi = this._kc.makeApiClient(k8s.CustomObjectsApi);
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.includes("No active cluster")
      ) {
        const currentContext = this._kc.getCurrentContext();
        const contexts = this._kc.getContexts().map((c) => c.name);

        throw new Error(
          `No active Kubernetes cluster found.\n\n` +
            `The kubeconfig was loaded but no cluster is configured or the current context is invalid.\n\n` +
            `Current context: ${currentContext || "(none)"}\n` +
            `Available contexts: ${contexts.length > 0 ? contexts.join(", ") : "(none)"}\n\n` +
            `To fix this:\n` +
            `  1. Log in to your k8s cluster: oc login or kubectl login\n` +
            `  2. Or set a valid context: kubectl config use-context <context-name>\n` +
            `  3. Verify your connection: oc whoami && oc cluster-info\n\n` +
            `Kubeconfig locations checked:\n` +
            `  - KUBECONFIG env: ${process.env.KUBECONFIG || "(not set)"}\n` +
            `  - Default: ~/.kube/config`,
          { cause: error },
        );
      }
      throw error;
    }
  }

  /**
   * Create or update a ConfigMap from a file
   */
  async createOrUpdateConfigMap(
    name: string,
    namespace: string,
    configFilePath: string,
    dataKey?: string,
  ): Promise<k8s.V1ConfigMap> {
    try {
      const fileContent = fs.readFileSync(configFilePath, "utf-8");
      const key = dataKey || path.basename(configFilePath);

      const configMap: k8s.V1ConfigMap = {
        apiVersion: "v1",
        kind: "ConfigMap",
        metadata: {
          name,
          namespace,
        },
        data: {
          [key]: fileContent,
        },
      };

      // Check if ConfigMap exists first
      try {
        await this._k8sApi.readNamespacedConfigMap({ name, namespace });
        // Exists, so update it
        const response = await this._k8sApi.replaceNamespacedConfigMap({
          name,
          namespace,
          body: configMap,
        });
        console.log(`✓ Updated ConfigMap ${name} in namespace ${namespace}`);
        return response;
      } catch {
        // Doesn't exist, create it
        const response = await this._k8sApi.createNamespacedConfigMap({
          namespace,
          body: configMap,
        });
        console.log(`✓ Created ConfigMap ${name} in namespace ${namespace}`);
        return response;
      }
    } catch (error) {
      console.error(
        `✗ Failed to create/update ConfigMap ${name}:`,
        error instanceof Error ? error.message : error,
      );
      throw error;
    }
  }

  /**
   * Create a namespace if it doesn't exist
   */
  async createNamespaceIfNotExists(
    namespace: string,
  ): Promise<k8s.V1Namespace> {
    if (!namespace?.trim()) throw new Error("Namespace is required");
    try {
      const response = await this._k8sApi.readNamespace({ name: namespace });
      console.log(`✓ Namespace ${namespace} already exists`);
      return response;
    } catch {
      // If read fails (likely 404), try to create
      try {
        const namespaceObj: k8s.V1Namespace = {
          apiVersion: "v1",
          kind: "Namespace",
          metadata: {
            name: namespace,
          },
        };
        const response = await this._k8sApi.createNamespace({
          body: namespaceObj,
        });
        console.log(`✓ Created namespace ${namespace}`);
        return response;
      } catch (createError) {
        console.error(
          `✗ Failed to create namespace ${namespace}:`,
          createError instanceof Error ? createError.message : createError,
        );
        throw createError;
      }
    }
  }

  /**
   * Apply a Kubernetes manifest from a YAML file
  //  */
  // async applyManifest(filePath: string, namespace: string): Promise<void> {
  //   try {
  //     const fileContent = fs.readFileSync(filePath, "utf-8");
  //     const docs = yaml.loadAll(fileContent) as any[];

  //     for (const doc of docs) {
  //       if (!doc || !doc.kind) continue;

  //       doc.metadata = doc.metadata || {};
  //       doc.metadata.namespace = namespace;

  //       await this.applyResource(doc, namespace);
  //     }
  //   } catch (error: any) {
  //     console.error(`✗ Failed to apply manifest ${filePath}:`, error.message);
  //     throw error;
  //   }
  // }
  /**
   * Apply a Kubernetes resource dynamically
   */
  // private async applyResource(resource: any, namespace: string): Promise<void> {
  //   const kind = resource.kind;
  //   const name = resource.metadata.name;

  //   try {
  //     switch (kind) {
  //       case "Secret":
  //         await this.applySecret(resource, namespace);
  //         break;
  //       case "ConfigMap":
  //         await this.applyConfigMap(resource, namespace);
  //         break;
  //       default:
  //         console.warn(`⚠ Skipping unsupported resource type: ${kind}`);
  //     }
  //   } catch (error: any) {
  //     console.error(`✗ Failed to apply ${kind} ${name}:`, error.message);
  //     throw error;
  //   }
  // }

  /**
   * Create or update a Secret
   */
  private async _applySecret(
    secret: k8s.V1Secret,
    namespace: string,
  ): Promise<void> {
    const name = secret.metadata!.name!;
    try {
      await this._k8sApi.replaceNamespacedSecret({
        name,
        namespace,
        body: secret,
      });
      console.log(`✓ Updated Secret ${name} in namespace ${namespace}`);
    } catch {
      // If replace fails (likely 404), try to create
      try {
        await this._k8sApi.createNamespacedSecret({
          namespace,
          body: secret,
        });
        console.log(`✓ Created Secret ${name} in namespace ${namespace}`);
      } catch (createError) {
        console.error(
          `✗ Failed to create/update Secret ${name} in namespace ${namespace}:`,
          createError instanceof Error ? createError.message : createError,
        );
        throw createError;
      }
    }
  }

  /**
   * Create or update a ConfigMap from a plain object
   */
  async applyConfigMapFromObject(
    name: string,
    data: Record<string, unknown>,
    namespace: string,
  ): Promise<void> {
    // Convert the data object to a YAML string
    const yamlContent = yaml.dump(data);

    // Create proper ConfigMap structure
    const fullConfigMap: k8s.V1ConfigMap = {
      apiVersion: "v1",
      kind: "ConfigMap",
      metadata: {
        name,
        namespace,
      },
      data: {
        [name + ".yaml"]: yamlContent,
      },
    };

    try {
      await this._k8sApi.replaceNamespacedConfigMap({
        name,
        namespace,
        body: fullConfigMap,
      });
      console.log(`✓ Updated ConfigMap ${name} in namespace ${namespace}`);
    } catch {
      // Check for 404 status in different possible error structures
      try {
        await this._k8sApi.createNamespacedConfigMap({
          namespace,
          body: fullConfigMap,
        });
        console.log(`✓ Created ConfigMap ${name} in namespace ${namespace}`);
      } catch (createError) {
        console.error(
          `✗ Failed to create/update ConfigMap ${name} in namespace ${namespace}:`,
          createError instanceof Error ? createError.message : createError,
        );
        throw createError;
      }
    }
  }

  /**
   * Create or update a Secret from a plain object
   */
  async applySecretFromObject(
    name: string,
    data: { stringData?: Record<string, string> },
    namespace: string,
  ): Promise<void> {
    // Create proper Secret structure
    const fullSecret: k8s.V1Secret = {
      apiVersion: "v1",
      kind: "Secret",
      metadata: {
        name,
        namespace,
      },
      stringData: data.stringData,
    };

    try {
      await this._k8sApi.replaceNamespacedSecret({
        name,
        namespace,
        body: fullSecret,
      });
      console.log(`✓ Updated Secret ${name} in namespace ${namespace}`);
    } catch {
      // If replace fails (likely 404), try to create
      try {
        await this._k8sApi.createNamespacedSecret({
          namespace,
          body: fullSecret,
        });
        console.log(`✓ Created Secret ${name} in namespace ${namespace}`);
      } catch (createError) {
        console.error(
          `✗ Failed to create/update Secret ${name} in namespace ${namespace}:`,
          createError instanceof Error ? createError.message : createError,
        );
        throw createError;
      }
    }
  }

  async applyNetworkPolicy(
    policy: k8s.V1NetworkPolicy,
    namespace: string,
  ): Promise<void> {
    const name = policy.metadata!.name!;
    try {
      await this._networkingApi.replaceNamespacedNetworkPolicy({
        name,
        namespace,
        body: policy,
      });
      console.log(`✓ Updated NetworkPolicy ${name} in namespace ${namespace}`);
    } catch {
      try {
        await this._networkingApi.createNamespacedNetworkPolicy({
          namespace,
          body: policy,
        });
        console.log(
          `✓ Created NetworkPolicy ${name} in namespace ${namespace}`,
        );
      } catch (createError) {
        console.error(
          `✗ Failed to create/update NetworkPolicy ${name} in namespace ${namespace}:`,
          createError instanceof Error ? createError.message : createError,
        );
        throw createError;
      }
    }
  }

  /**
   * Delete a namespace and wait for it to be fully terminated
   */
  async deleteNamespace(
    namespace: string,
    waitForDeletion: boolean = true,
    timeoutSeconds: number = 180,
  ): Promise<void> {
    try {
      await this._k8sApi.deleteNamespace({ name: namespace });
      console.log(`[K8sHelper] Deleting namespace ${namespace}...`);
    } catch (error) {
      // Ignore if namespace doesn't exist (already deleted), but throw other errors
      if (this._isNotFoundError(error)) {
        console.log(
          `✓ Namespace ${namespace} already deleted or doesn't exist`,
        );
        return;
      } else {
        console.error(
          `✗ Failed to delete namespace ${namespace}:`,
          error instanceof Error ? error.message : error,
        );
        throw error;
      }
    }

    if (waitForDeletion) {
      await this._waitForNamespaceDeletion(namespace, timeoutSeconds);
    }
  }

  /**
   * Wait for a namespace to be fully deleted
   */
  private async _waitForNamespaceDeletion(
    namespace: string,
    timeoutSeconds: number = 180,
  ): Promise<void> {
    const startTime = Date.now();
    const timeoutMs = timeoutSeconds * 1000;
    const pollIntervalMs = 3000;

    while (Date.now() - startTime < timeoutMs) {
      try {
        const ns = await this._k8sApi.readNamespace({ name: namespace });
        const phase = ns.status?.phase;
        // Namespace still exists, wait and retry
        if (phase === "Terminating") {
          // Only log occasionally to avoid spam
          const elapsed = Math.round((Date.now() - startTime) / 1000);
          if (elapsed % 10 === 0) {
            console.log(
              `[K8sHelper] Namespace ${namespace} still terminating (${elapsed}s)...`,
            );
          }
        }
        await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
      } catch (error) {
        // Check for 404 in various error formats from different k8s client versions
        if (this._isNotFoundError(error)) {
          console.log(`✓ Namespace ${namespace} fully deleted`);
          return;
        }
        throw error;
      }
    }

    throw new Error(
      `Timeout waiting for namespace ${namespace} to be deleted after ${timeoutSeconds}s`,
    );
  }

  /**
   * Check if an error is a "not found" (404) error.
   * Handles different error formats from various k8s client versions.
   */
  private _isNotFoundError(error: unknown): boolean {
    if (!error) return false;

    // Check error message for "404" or "not found"
    if (error instanceof Error) {
      const msg = error.message.toLowerCase();
      if (msg.includes("404") || msg.includes("not found")) {
        return true;
      }
    }

    // Check various object properties for 404 status codes
    const err = error as {
      body?: { code?: number };
      response?: { statusCode?: number };
      statusCode?: number;
      code?: number;
    };

    return (
      err.body?.code === 404 ||
      err.response?.statusCode === 404 ||
      err.statusCode === 404 ||
      err.code === 404
    );
  }

  /**
   * Check if a StatefulSet is ready (all replicas are available)
   */
  async isStatefulSetReady(namespace: string, name: string): Promise<boolean> {
    try {
      const statefulSet = await this._appsApi.readNamespacedStatefulSet({
        name,
        namespace,
      });
      const replicas = statefulSet.spec?.replicas ?? 1;
      const readyReplicas = statefulSet.status?.readyReplicas ?? 0;
      return readyReplicas >= replicas;
    } catch {
      return false;
    }
  }

  /**
   * Wait for a StatefulSet to be ready (all replicas available)
   */
  async waitForStatefulSetReady(
    namespace: string,
    name: string,
    timeoutSeconds: number = 300,
    pollIntervalMs: number = 5000,
  ): Promise<boolean> {
    const startTime = Date.now();
    const timeoutMs = timeoutSeconds * 1000;

    while (Date.now() - startTime < timeoutMs) {
      if (await this.isStatefulSetReady(namespace, name)) {
        console.log(`✓ StatefulSet ${name} is ready`);
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }

    throw new Error(
      `StatefulSet ${name} in namespace ${namespace} not ready after ${timeoutSeconds}s`,
    );
  }

  /**
   * Get the cluster's ingress domain from OpenShift config
   * Equivalent to: oc get ingresses.config.openshift.io cluster -o jsonpath='{.spec.domain}'
   */
  async getClusterIngressDomain(): Promise<string> {
    try {
      const ingress = await this._customObjectsApi.getClusterCustomObject({
        group: "config.openshift.io",
        version: "v1",
        plural: "ingresses",
        name: "cluster",
      });

      const domain = (ingress as { spec?: { domain?: string } }).spec?.domain;
      if (!domain) {
        throw new Error("Ingress domain not found in cluster config");
      }

      return domain;
    } catch (error) {
      throw new Error(
        `Failed to get cluster ingress domain: ${error instanceof Error ? error.message : error}`,
        { cause: error },
      );
    }
  }

  /**
   * Get the URL/location of an OpenShift Route by name
   *
   * @param namespace - The namespace to search in
   * @param name - The route name
   * @returns The route URL (e.g., https://myapp.apps.cluster.example.com)
   */
  async getRouteLocation(namespace: string, name: string): Promise<string> {
    try {
      const route = await this._customObjectsApi.getNamespacedCustomObject({
        group: "route.openshift.io",
        version: "v1",
        namespace,
        plural: "routes",
        name,
      });

      return this._extractRouteUrl(route, name);
    } catch (error) {
      throw new Error(
        `Failed to get route ${name} in namespace ${namespace}: ${error instanceof Error ? error.message : error}`,
        { cause: error },
      );
    }
  }

  /**
   * Extract the URL from a route object
   */
  private _extractRouteUrl(route: unknown, routeName: string): string {
    const routeObj = route as {
      spec?: { host?: string; tls?: unknown };
      status?: { ingress?: Array<{ host?: string }> };
    };

    // Try to get host from spec first, then from status
    const host = routeObj.spec?.host || routeObj.status?.ingress?.[0]?.host;

    if (!host) {
      throw new Error(`Route ${routeName} does not have a host configured`);
    }

    // Determine protocol based on TLS configuration
    const protocol = routeObj.spec?.tls ? "https" : "http";

    return `${protocol}://${host}`;
  }

  /**
   * Wait for pods matching a label selector to be ready, with early failure detection
   * and a fixed deadline. Prefer {@link waitForPodsReady}, which fails when the pods
   * stop making progress instead.
   *
   * @param namespace - Namespace to watch
   * @param labelSelector - Label selector (e.g., "app=myapp")
   * @param timeoutSeconds - Maximum time to wait (default: 500)
   * @param pollIntervalMs - How often to check pod status (default: 5000)
   */
  async waitForPodsWithFailureDetection(
    namespace: string,
    labelSelector: string,
    timeoutSeconds: number = 500,
    pollIntervalMs: number = 5000,
  ): Promise<void> {
    await this.waitForPodsReady(namespace, labelSelector, {
      maxSeconds: timeoutSeconds,
      stallSeconds: Infinity,
      pollIntervalMs,
    });
  }

  /**
   * Wait for pods matching a label selector to be ready, for as long as they make
   * progress. Fails fast on unrecoverable states (crash loop, missing image, failed
   * init container), and fails when nothing has moved for `stallSeconds`: no container
   * state change, no new log output from a starting container, no new Scheduled /
   * Pulled / Created / Started event. Time spent downloading an image does not count
   * as a stall; time spent backing off a throttled pull does.
   *
   * @param namespace - Namespace to watch
   * @param labelSelector - Label selector (e.g., "app=myapp")
   * @param options.stallSeconds - Time without progress before failing (default: 300)
   * @param options.maxSeconds - Optional hard deadline on top (default: none)
   * @param options.pollIntervalMs - How often to sample the pods (default: 5000)
   */
  async waitForPodsReady(
    namespace: string,
    labelSelector: string,
    options: {
      stallSeconds?: number;
      maxSeconds?: number;
      pollIntervalMs?: number;
    } = {},
  ): Promise<void> {
    const {
      stallSeconds = DEFAULT_STALL_SECONDS,
      maxSeconds = Infinity,
      pollIntervalMs = 5000,
    } = options;
    const startTime = Date.now();
    const stall = new StallTracker(stallSeconds * 1000);
    const trackProgress = Number.isFinite(stallSeconds);

    console.log(
      `[K8sHelper] Waiting for pods (${labelSelector}) in ${namespace}...`,
    );

    // Throttled pulls are waited out, not failed; log each once so a later
    // failure still shows that the pull was being throttled.
    const throttledPulls = new Set<string>();
    let pods: k8s.V1Pod[];

    while (Date.now() - startTime < maxSeconds * 1000) {
      try {
        pods = (
          await this._k8sApi.listNamespacedPod({ namespace, labelSelector })
        ).items;
      } catch (err) {
        console.log(`[K8sHelper] API error, retrying: ${err}`);
        await new Promise((r) => setTimeout(r, pollIntervalMs));
        continue;
      }

      for (const pod of pods) {
        const podName = pod.metadata?.name || "unknown";
        const failure = this._checkPodFailure(pod);

        if (failure) {
          console.log(`[K8sHelper] Pod ${podName} failed: ${failure.reason}`);
          try {
            if (failure.container) {
              await $`oc logs ${podName} -n ${namespace} -c ${failure.container} --tail=100`;
            } else {
              await $`oc logs ${podName} -n ${namespace} --tail=100`;
            }
          } catch {
            // Ignore log fetch errors
          }
          throw new Error(`Pod ${podName} failed: ${failure.reason}`);
        }

        for (const cs of [
          ...(pod.status?.initContainerStatuses ?? []),
          ...(pod.status?.containerStatuses ?? []),
        ]) {
          const containerId = `${podName}/${cs.name}`;
          if (
            isTransientImagePullFailure(cs.state?.waiting) &&
            !throttledPulls.has(containerId)
          ) {
            throttledPulls.add(containerId);
            console.log(
              `[K8sHelper] Pod ${podName} container ${cs.name}: image pull throttled, waiting for the kubelet to retry (${cs.state?.waiting?.message})`,
            );
          }
        }
      }

      const allReady =
        pods.length > 0 &&
        pods.every((pod) => {
          const ready = pod.status?.conditions?.find((c) => c.type === "Ready");
          return ready?.status === "True";
        });

      if (allReady) {
        console.log(
          `[K8sHelper] All ${pods.length} pod(s) ready in ${namespace}`,
        );
        return;
      }

      if (
        trackProgress &&
        stall.observe(await this._sampleProgress(namespace, pods), Date.now())
      ) {
        await this._printPodDiagnostics(
          namespace,
          labelSelector,
          "no progress",
        );
        throw new Error(
          `No progress for pods (${labelSelector}) in ${stallSeconds}s: ${describeNotReady(pods)}`,
        );
      }

      // Log pod status every 20 seconds
      const elapsedSec = Math.floor((Date.now() - startTime) / 1000);
      if (elapsedSec > 0 && elapsedSec % 20 === 0) {
        try {
          await $`oc get pods -n ${namespace} -l ${labelSelector}`;
        } catch {
          // Ignore errors
        }
      }

      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }

    await this._printPodDiagnostics(
      namespace,
      labelSelector,
      "timeout reached",
    );
    throw new Error(
      `Timeout waiting for pods (${labelSelector}) after ${maxSeconds}s`,
    );
  }

  /** Pods, their events, and the last log line of each container still starting. */
  private async _sampleProgress(
    namespace: string,
    pods: k8s.V1Pod[],
  ): Promise<ProgressSample> {
    let events: k8s.CoreV1Event[] = [];
    try {
      events = (
        await this._k8sApi.listNamespacedEvent({
          namespace,
          fieldSelector: "involvedObject.kind=Pod",
        })
      ).items;
    } catch {
      // Without events, state changes and logs still count as progress.
    }
    const logTails = new Map<string, string>();
    for (const pod of pods) {
      const name = pod.metadata?.name;
      if (!name) continue;
      for (const cs of [
        ...(pod.status?.initContainerStatuses ?? []),
        ...(pod.status?.containerStatuses ?? []),
      ]) {
        if (!cs.state?.running || cs.ready) continue;
        try {
          const log = await this._k8sApi.readNamespacedPodLog({
            name,
            namespace,
            container: cs.name,
            tailLines: 1,
          });
          logTails.set(`${name}/${cs.name}`, String(log).trim());
        } catch {
          // A container that cannot be read yet simply contributes no log progress.
        }
      }
    }
    return { pods, events, logTails };
  }

  private async _printPodDiagnostics(
    namespace: string,
    labelSelector: string,
    why: string,
  ): Promise<void> {
    console.log(`\n[K8sHelper] ═══ Pod Diagnostics (${why}) ═══`);
    try {
      console.log(`\n[K8sHelper] ─── Pod Status ───`);
      await $`oc get pods -n ${namespace} -l ${labelSelector} -o wide`;

      console.log(`\n[K8sHelper] ─── Pod Logs ───`);
      await $`oc logs -n ${namespace} -l ${labelSelector} --all-containers --tail=100 2>&1 || true`;
    } catch {
      // Ignore errors from diagnostic commands
    }
    console.log(`\n[K8sHelper] ═══ End Pod Diagnostics ═══\n`);
  }

  /**
   * Collects diagnostic logs for all resources in a namespace and saves them as files.
   * Uses kubectl for cross-platform compatibility (works on OpenShift, EKS, GKE, etc.).
   * OpenShift-specific resources (routes) are collected on a best-effort basis.
   *
   * @param namespace - Namespace to collect diagnostics from
   * @param outputDir - Directory to write log files to (defaults to playwright-report/logs/<namespace>)
   */
  async collectDiagnosticLogs(
    namespace: string,
    outputDir: string = path.join(
      "node_modules",
      ".cache",
      "e2e-test-results",
      "logs",
      namespace,
    ),
  ): Promise<void> {
    fs.mkdirSync(outputDir, { recursive: true });
    console.log(
      `[K8sHelper] Collecting diagnostic logs for "${namespace}" → ${outputDir}`,
    );
    const quiet = $({
      stdio: ["pipe", "pipe", "pipe"],
      timeout: "20s",
    });

    const save = async (filePath: string, cmd: Promise<{ stdout: string }>) => {
      try {
        const result = await cmd;
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, result.stdout);
      } catch {
        // ignore — resource type may not exist on this cluster
      }
    };

    await Promise.allSettled([
      save(
        path.join(outputDir, "events.txt"),
        quiet`kubectl get events -n ${namespace} --sort-by='.lastTimestamp'`,
      ),
      save(
        path.join(outputDir, "pods.txt"),
        quiet`kubectl get pods -n ${namespace} -o wide`,
      ),
      save(
        path.join(outputDir, "describe-pods.txt"),
        quiet`kubectl describe pods -n ${namespace}`,
      ),
      save(
        path.join(outputDir, "deployments.txt"),
        quiet`kubectl get deployments -n ${namespace} -o wide`,
      ),
      save(
        path.join(outputDir, "describe-deployments.txt"),
        quiet`kubectl describe deployments -n ${namespace}`,
      ),
      save(
        path.join(outputDir, "statefulsets.txt"),
        quiet`kubectl get statefulsets -n ${namespace} -o wide`,
      ),
      save(
        path.join(outputDir, "routes.txt"),
        quiet`kubectl get routes -n ${namespace} -o wide`,
      ),
    ]);

    try {
      const pods = (await this._k8sApi.listNamespacedPod({ namespace })).items;
      const saveLogs = async (
        filePath: string,
        cmd: Promise<{ stdout: string }>,
      ) => {
        try {
          const result = await cmd;
          if (result.stdout.trim()) {
            fs.mkdirSync(path.dirname(filePath), { recursive: true });
            fs.writeFileSync(filePath, result.stdout);
          }
        } catch {
          // ignore — container may not have started or no previous logs
        }
      };

      await Promise.allSettled(
        pods
          .filter((pod) => pod.metadata?.name)
          .flatMap((pod) => {
            const podName = pod.metadata!.name!;
            const podDir = path.join(outputDir, "pods", podName);
            const containers = [
              ...(pod.spec?.initContainers ?? []),
              ...(pod.spec?.containers ?? []),
            ];
            return containers
              .filter((c) => c.name)
              .flatMap((c) => [
                saveLogs(
                  path.join(podDir, `${c.name}.log`),
                  quiet`kubectl logs ${podName} -n ${namespace} -c ${c.name}`,
                ),
                saveLogs(
                  path.join(podDir, `${c.name}.previous.log`),
                  quiet`kubectl logs ${podName} -n ${namespace} -c ${c.name} --previous`,
                ),
              ]);
          }),
      );
    } catch {
      // ignore
    }
  }

  /**
   * Check if a pod is in a failure state. Returns failure info or null if healthy.
   */
  private _checkPodFailure(
    pod: k8s.V1Pod,
  ): { reason: string; container?: string } | null {
    // Check init containers first
    for (const cs of pod.status?.initContainerStatuses || []) {
      const waiting = cs.state?.waiting;
      if (isUnrecoverableWaitingState(waiting)) {
        return { reason: `Init:${waiting.reason}`, container: cs.name };
      }
      if (
        cs.state?.terminated?.exitCode &&
        cs.state.terminated.exitCode !== 0
      ) {
        return {
          reason: `Init:Error (exit ${cs.state.terminated.exitCode})`,
          container: cs.name,
        };
      }
    }

    // Check main containers
    for (const cs of pod.status?.containerStatuses || []) {
      const waiting = cs.state?.waiting;
      if (isUnrecoverableWaitingState(waiting)) {
        return { reason: waiting.reason, container: cs.name };
      }
    }

    return null;
  }
}

export {
  KubernetesClientHelper,
  isTransientImagePullFailure,
  isUnrecoverableWaitingState,
};
