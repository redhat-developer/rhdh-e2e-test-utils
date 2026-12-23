import { describe, it } from "node:test";
import assert from "node:assert";
import path from "node:path";
import os from "node:os";
import { KubeConfig } from "@kubernetes/client-node";
import { test as playwrightTest } from "@playwright/test";
import { RHDHDeployment } from "./deployment.js";
import { KubernetesClientHelper } from "../../utils/kubernetes-client.js";
import { deepMerge } from "../../utils/merge-yamls.js";
import { getNormalizedPluginMergeKey } from "../../utils/plugin-metadata.js";

/**
 * Tests the merge behavior used when user dynamic-plugins config does not exist:
 * auth config (e.g. keycloak) is merged with metadata config using normalized plugin key.
 * Result must have exactly one entry per logical plugin; metadata (source) wins so OCI URL is kept.
 */
describe("dynamic-plugins merge (no user config path)", () => {
  it("yields one keycloak plugin with OCI package when auth has local path and metadata has OCI", () => {
    const authPlugins: Record<string, unknown> = {
      plugins: [
        {
          package:
            "./dynamic-plugins/dist/backstage-community-plugin-catalog-backend-module-keycloak-dynamic",
          disabled: false,
          pluginConfig: {},
        },
      ],
      includes: ["dynamic-plugins.default.yaml"],
    };
    const metadataConfig: Record<string, unknown> = {
      plugins: [
        {
          package:
            "oci://ghcr.io/redhat-developer/rhdh-plugin-export-overlays/backstage-community-plugin-catalog-backend-module-keycloak:pr_1980__3.16.0!backstage-community-plugin-catalog-backend-module-keycloak",
          disabled: false,
          pluginConfig: { catalog: { providers: { keycloakOrg: {} } } },
        },
      ],
    };
    const merged = deepMerge(authPlugins, metadataConfig, {
      arrayMergeStrategy: {
        byKey: "package",
        normalizeKey: (item) =>
          getNormalizedPluginMergeKey(item as Record<string, unknown>),
      },
    });
    const plugins = merged.plugins as Array<{ package?: string }>;
    assert.strictEqual(
      plugins.length,
      1,
      "merged config must have exactly one keycloak plugin",
    );
    assert.ok(
      plugins[0].package?.startsWith("oci://"),
      "metadata (OCI) must win over auth local path",
    );
  });

  it("keeps user app-auth OCI ref over package defaults for the same logical plugin", () => {
    const packageDefaults: Record<string, unknown> = {
      plugins: [
        {
          package:
            "oci://ghcr.io/redhat-developer/rhdh-plugin-export-overlays/red-hat-developer-hub-backstage-plugin-app-auth:bs_1.54.6__1.1.0",
          disabled: false,
        },
      ],
    };
    const userPlugins: Record<string, unknown> = {
      plugins: [
        {
          package:
            "oci://ghcr.io/redhat-developer/rhdh-plugin-export-overlays/red-hat-developer-hub-backstage-plugin-app-auth:older__0.0.1",
          disabled: false,
        },
      ],
    };
    const merged = deepMerge(packageDefaults, userPlugins, {
      arrayMergeStrategy: {
        byKey: "package",
        normalizeKey: (item) =>
          getNormalizedPluginMergeKey(item as Record<string, unknown>),
      },
    });
    const plugins = merged.plugins as Array<{ package?: string }>;
    assert.strictEqual(plugins.length, 1);
    assert.ok(
      plugins[0].package?.includes("older__0.0.1"),
      "user layer must win over package defaults for the same logical plugin",
    );
  });

  it("does not duplicate includes when a package layer omits includes", () => {
    const common: Record<string, unknown> = {
      includes: ["dynamic-plugins.default.yaml"],
      plugins: [],
    };
    const packageLayer: Record<string, unknown> = {
      plugins: [
        {
          package:
            "oci://ghcr.io/redhat-developer/rhdh-plugin-export-overlays/red-hat-developer-hub-backstage-plugin-app-auth:bs_1.54.6__1.1.0",
          disabled: false,
        },
      ],
    };
    const merged = deepMerge(common, packageLayer, {
      arrayMergeStrategy: {
        byKey: "package",
        normalizeKey: (item) =>
          getNormalizedPluginMergeKey(item as Record<string, unknown>),
      },
    });
    const includes = merged.includes as unknown[];
    assert.strictEqual(includes?.length, 1);
    assert.strictEqual(includes[0], "dynamic-plugins.default.yaml");
  });
});

/**
 * The RHDH_IMAGE guard must run at the start of deploy(): it is what makes
 * Operator installs reject the override instead of silently ignoring it
 * (deploy() never reaches _deployWithHelm on the operator path).
 */
describe("deploy() with RHDH_IMAGE", () => {
  it("rejects the override with the operator installation method", async (t) => {
    t.mock.method(playwrightTest, "info", () => ({
      project: { testDir: path.join(os.tmpdir(), "e2e-image-override") },
    }));
    t.mock.method(KubeConfig.prototype, "loadFromDefault", () => {});
    t.mock.method(KubeConfig.prototype, "makeApiClient", () => ({}));
    const createNamespace = t.mock.method(
      KubernetesClientHelper.prototype,
      "createNamespaceIfNotExists",
      async () => {},
    );

    for (const key of ["INSTALLATION_METHOD", "RHDH_IMAGE"]) {
      const previous = process.env[key];
      t.after(() => {
        if (previous === undefined) delete process.env[key];
        else process.env[key] = previous;
      });
    }
    process.env.INSTALLATION_METHOD = "operator";
    process.env.RHDH_IMAGE = "quay.io/rhdh-community/rhdh:pr-5699-be9a90d5";

    const deployment = new RHDHDeployment("e2e-image-override");
    await assert.rejects(
      () => deployment.deploy({ timeout: null }),
      /RHDH_IMAGE is only supported with the Helm installation method/,
    );
    // Rejected up front: no deployment work may start.
    assert.strictEqual(createNamespace.mock.callCount(), 0);
  });
});
