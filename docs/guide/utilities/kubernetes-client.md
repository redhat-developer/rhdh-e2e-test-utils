# Kubernetes Client

The `KubernetesClientHelper` class provides a simplified wrapper around the Kubernetes JavaScript client.

## Usage

```typescript
import { KubernetesClientHelper } from "@red-hat-developer-hub/e2e-test-utils/utils";

const k8sClient = new KubernetesClientHelper();
```

## Namespace Operations

### `createNamespaceIfNotExists(namespace)`

Create a namespace if it doesn't exist:

```typescript
await k8sClient.createNamespaceIfNotExists("my-namespace");
```

### `deleteNamespace(namespace)`

Delete a namespace:

```typescript
await k8sClient.deleteNamespace("my-namespace");
```

## ConfigMap Operations

### `applyConfigMapFromObject(name, data, namespace)`

Create or update a ConfigMap from an object:

```typescript
await k8sClient.applyConfigMapFromObject(
  "app-config",
  {
    "app-config.yaml": `
      app:
        title: My App
    `,
  },
  "my-namespace"
);
```

### `getConfigMap(name, namespace)`

Get a ConfigMap:

```typescript
const configMap = await k8sClient.getConfigMap("app-config", "my-namespace");
console.log(configMap.data);
```

## Secret Operations

### `applySecretFromObject(name, data, namespace)`

Create or update a Secret:

```typescript
await k8sClient.applySecretFromObject(
  "my-secrets",
  {
    stringData: {
      API_KEY: "secret-value",
      TOKEN: "another-secret",
    },
  },
  "my-namespace"
);
```

## Route Operations

### `getRouteLocation(namespace, routeName)`

Get the URL of an OpenShift Route:

```typescript
const url = await k8sClient.getRouteLocation("my-namespace", "backstage");
// Returns: "https://backstage-my-namespace.apps.cluster.example.com"
```

### `getClusterIngressDomain()`

Get the cluster's ingress domain:

```typescript
const domain = await k8sClient.getClusterIngressDomain();
// Returns: "apps.cluster.example.com"
```

## Pod Operations

### `waitForPodsReady(namespace, labelSelector, options?)`

Wait for pods to be ready for as long as they make progress, instead of for a fixed time. This is what `RHDHDeployment`, `KeycloakHelper` and `OpenLDAPHelper` use.

```typescript
await k8sClient.waitForPodsReady("my-namespace", "app.kubernetes.io/instance=my-app", {
  stallSeconds: 300, // time without progress before failing, > 0 (default: 300)
  maxSeconds: 1800, // backstop deadline on top (default: 1800)
  pollIntervalMs: 5000, // default: 5000
});
```

Progress is any of:
- a container changing state (created, started, ready, restarted), or a pod getting scheduled
- new log output from a container that is running but not ready yet (a booting backend, an init container installing plugins)
- a new `Scheduled`, `Pulled`, `Created` or `Started` event for one of the pods

Time spent waiting on the kubelet does not count toward a stall: an image downloading (the pod's latest pull event is `Pulling`), or a throttled pull (`pull QPS exceeded`, a registry 429) backing off before its next retry. A large, slow or throttled pull is therefore waited out. Polls that cannot reach the Kubernetes API do count, so expired credentials fail the wait. When reading events or a container's log fails, the last successful read is reused, so a flaky read is not mistaken for progress; without permission to list events, download time is no longer recognised and counts toward a stall. Repeated `BackOff`, `Unhealthy` and `FailedScheduling` events are not progress. Events are matched to pods by UID, so a StatefulSet pod does not inherit the events of its predecessor of the same name.

`maxSeconds` is a backstop for pods that keep showing progress without finishing: a container stuck in a loop that keeps logging, or a pull that never reports an outcome. Healthy deployments, however slow, finish well before it.

When the pods stall, the method prints pod status and logs and throws `No progress for pods (…) in 300s:` followed by each container that is not ready and why, e.g. `rhdh-abc/backstage-backend running, not ready`, `rhdh-abc not scheduled: 0/5 nodes are available` or `no pods match the selector`. The unrecoverable states below still fail at once.

### `waitForPodsWithFailureDetection(namespace, labelSelector, timeout?, pollInterval?)`

Wait for pods to be ready with early failure detection and a fixed deadline, without progress tracking. Kept for existing callers; prefer `waitForPodsReady()`. Unlike `oc rollout status`, this method detects unrecoverable failure states (CrashLoopBackOff, ImagePullBackOff, etc.) within seconds and fails fast with container logs:

```typescript
await k8sClient.waitForPodsWithFailureDetection(
  "my-namespace",
  "app.kubernetes.io/instance=my-app",
  500,  // timeout in seconds (default: 500)
  5000  // poll interval in ms (default: 5000)
);
```

**Detected failure states:**
- `CrashLoopBackOff` - container keeps crashing
- `ImagePullBackOff` / `ErrImagePull` - can't pull image. Throttled pulls are not treated as failures, because the kubelet retries them: the method logs the throttled container once and keeps waiting. Throttling means `pull QPS exceeded` (the node's kubelet pull limit) or a registry rate limit (`too many requests to registry` on CRI-O, `429 Too Many Requests` on containerd, `toomanyrequests`). `ImagePullBackOff` carries the pull error only on Kubernetes 1.32 and later; on older clusters a throttled pull still fails fast once it reaches back-off
- `CreateContainerConfigError` - config issues (missing secrets, etc.)
- `Init:*` variants - init container failures

When a failure is detected, the method:
1. Logs the failure reason
2. Fetches container logs via `oc logs`
3. Throws an error with the failure details

## Diagnostic Log Collection

### `collectDiagnosticLogs(namespace, outputDir?)`

Collects comprehensive cluster diagnostics and saves them to files. Uses `kubectl` for cross-platform compatibility (OpenShift, EKS, GKE, etc.). OpenShift-specific resources (routes) are collected on a best-effort basis.

```typescript
await k8sClient.collectDiagnosticLogs("my-namespace");
// Saves to: node_modules/.cache/e2e-test-results/logs/my-namespace/

// Or with a custom output directory:
await k8sClient.collectDiagnosticLogs("my-namespace", "/tmp/debug-logs");
```

**Collected resources:**

| File | Content |
|------|---------|
| `events.txt` | Namespace events sorted by timestamp |
| `pods.txt` | Pod status (`kubectl get pods -o wide`) |
| `describe-pods.txt` | Full pod descriptions |
| `deployments.txt` | Deployment status |
| `describe-deployments.txt` | Full deployment descriptions |
| `statefulsets.txt` | StatefulSet status |
| `routes.txt` | OpenShift routes (skipped on non-OpenShift clusters) |
| `pods/<pod>/<container>.log` | Current logs per container (init + app) |
| `pods/<pod>/<container>.previous.log` | Previous restart logs (only if pod restarted) |

**Key behaviors:**
- Logs are collected per-container rather than `--all-containers`, so a failed init container doesn't block collection of other container logs
- Empty files are not created (e.g., when there are no previous logs)
- Resource types that don't exist on the cluster (e.g., routes on non-OpenShift) are silently skipped
- All resource collection runs in parallel via `Promise.allSettled`

**Automatic collection on test failure:**

In the overlay testing flow, you don't need to call this manually. The built-in `TeardownReporter` automatically calls `collectDiagnosticLogs` for any project that had test failures. This works on both CI and local runs.

## Deployment Operations

### `scaleDeployment(namespace, name, replicas)`

Scale a deployment:

```typescript
await k8sClient.scaleDeployment("my-namespace", "backstage", 2);
```

### `restartDeployment(namespace, name)`

Restart a deployment (rolling restart):

```typescript
await k8sClient.restartDeployment("my-namespace", "backstage");
```

## Complete Example

```typescript
import { test } from "@red-hat-developer-hub/e2e-test-utils/test";

test("kubernetes operations", async ({ rhdh }) => {
  const k8s = rhdh.k8sClient;
  const namespace = rhdh.deploymentConfig.namespace;

  // Create ConfigMap
  await k8s.applyConfigMapFromObject(
    "custom-config",
    { "custom.yaml": "key: value" },
    namespace
  );

  // Create Secret
  await k8s.applySecretFromObject(
    "custom-secrets",
    { stringData: { TOKEN: "secret" } },
    namespace
  );

  // Restart deployment to pick up changes
  await k8s.restartDeployment(namespace, "backstage");

  // Get route URL
  const url = await k8s.getRouteLocation(namespace, "backstage");
  console.log(`RHDH available at: ${url}`);
});
```
