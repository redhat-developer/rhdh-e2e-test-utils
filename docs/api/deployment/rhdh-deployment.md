# RHDHDeployment

Class for managing RHDH deployments in OpenShift.

## Import

```typescript
import { RHDHDeployment } from "@red-hat-developer-hub/e2e-test-utils/rhdh";
```

## Constructor

```typescript
new RHDHDeployment(namespace: string)
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `namespace` | `string` | Kubernetes namespace for deployment |

## Properties

### `rhdhUrl`

```typescript
get rhdhUrl(): string
```

The URL of the deployed RHDH instance.

### `deploymentConfig`

```typescript
get deploymentConfig(): DeploymentConfig
```

Current deployment configuration. See [Deployment Types](/api/deployment/deployment-types).

### `k8sClient`

```typescript
get k8sClient(): KubernetesClientHelper
```

Kubernetes client instance for direct cluster operations.

## Methods

### `configure()`

```typescript
async configure(options?: DeploymentOptions): Promise<void>
```

Configure deployment options and create namespace.

| Parameter | Type | Description |
|-----------|------|-------------|
| `options` | `DeploymentOptions` | Optional deployment configuration |

```typescript
await rhdh.configure({
  version: "1.5",
  method: "helm",
  auth: "keycloak",
  appConfig: "tests/config/app-config.yaml",
});
```

### `deploy()`

```typescript
async deploy(options?: { timeout?: number | null }): Promise<void>
```

Deploy RHDH to the cluster. This:
1. Merges configuration files
2. [Injects plugin metadata](/guide/configuration/config-files#plugin-metadata-injection) into dynamic plugins config
3. Applies ConfigMaps and Secrets
4. Installs RHDH via Helm or Operator
5. Waits for deployment to be ready

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `options.timeout` | `number \| null` | `2_400_000` | Backstop Playwright test timeout (ms) for the deployment: the pod wait's 30-minute backstop plus 10 minutes for install and the route check, so a pod wait that long fails with its own error naming the pods. A stuck deployment fails sooner, when its pods stop making progress (see `waitUntilReady()`). Pass a custom number to override, `0` for no timeout, or `null` to skip and let the consumer control the timeout. |

```typescript
// Default: fails when the pods stop making progress, 40-minute backstop
await rhdh.deploy();

// Custom timeout (15 minutes)
await rhdh.deploy({ timeout: 900_000 });

// No timeout (infinite)
await rhdh.deploy({ timeout: 0 });

// Skip — consumer controls the timeout
test.setTimeout(900_000);
await rhdh.deploy({ timeout: null });
```

### `waitUntilReady()`

```typescript
async waitUntilReady(timeout?: number): Promise<void>
```

Wait for RHDH deployment to be ready. Performs two checks:

1. **Pod readiness** — Waits for all pods to have `Ready=True` for as long as they make progress (see [`waitForPodsReady()`](/guide/utilities/kubernetes-client#waitforpodsready-namespace-labelselector-options)). Unrecoverable states (`CrashLoopBackOff`, a missing image, a failed init container) fail at once; a deployment that stops moving fails after 5 minutes without progress, naming the container it is stuck on. A slow or throttled image pull is waited out.
2. **App readiness** — Requests the RHDH route URL using Playwright's `request.newContext({ ignoreHTTPSErrors: true })` until it answers with the app shell (the `<div id="root">` element Backstage mounts into). This closes the gap between pod `Ready=True` and the OpenShift Router/HAProxy actually serving the app.

Without a timeout the pods have no fixed deadline beyond the 30-minute backstop of `waitForPodsReady()`. Once they are Ready, the route gets 2 minutes to serve the app, which covers the router admitting the route. With a timeout, it replaces that backstop, and the route check gets what the pod wait left (minimum 30 seconds).

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `timeout` | `number` | `1800` (backstop) | Hard deadline in seconds on top of the progress check. |

```typescript
await rhdh.waitUntilReady(); // as long as the pods make progress
await rhdh.waitUntilReady(600); // and at most 10 minutes
```

### `rolloutRestart()`

```typescript
async rolloutRestart(): Promise<void>
```

Restart the RHDH deployment.

```typescript
await rhdh.rolloutRestart();
```

### `scaleDownAndRestart()`

```typescript
async scaleDownAndRestart(): Promise<void>
```

Scale down to 0, wait for pod termination, then scale back to 1 replica. Prevents `MigrationLocked` errors when two backstage instances try to run database migrations simultaneously.

::: info
Called automatically during `deploy()` only on **helm upgrades** (when an existing deployment is detected). Skipped on fresh installs to avoid unnecessary pod cycling.
:::

```typescript
await rhdh.scaleDownAndRestart();
```

### `teardown()`

```typescript
async teardown(): Promise<void>
```

Delete the namespace and all resources.

```typescript
await rhdh.teardown();
```

## Example

```typescript
import { RHDHDeployment } from "@red-hat-developer-hub/e2e-test-utils/rhdh";

const rhdh = new RHDHDeployment("my-namespace");

await rhdh.configure({
  version: "1.5",
  method: "helm",
  auth: "keycloak",
  appConfig: "tests/config/app-config.yaml",
  secrets: "tests/config/secrets.yaml",
  dynamicPlugins: "tests/config/plugins.yaml",
  valueFile: "tests/config/values.yaml",
});

await rhdh.deploy();

console.log(`RHDH deployed at: ${rhdh.rhdhUrl}`);

// After tests
await rhdh.teardown();
```
