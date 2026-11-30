# KubernetesClientHelper API

Kubernetes API wrapper for OpenShift operations.

## Import

```typescript
import { KubernetesClientHelper } from "@red-hat-developer-hub/e2e-test-utils/utils";
```

## Constructor

```typescript
new KubernetesClientHelper()
```

## Methods

### Namespace

#### `createNamespaceIfNotExists()`
```typescript
async createNamespaceIfNotExists(namespace: string): Promise<void>
```

#### `deleteNamespace()`
```typescript
async deleteNamespace(namespace: string): Promise<void>
```

### ConfigMap

#### `applyConfigMapFromObject()`
```typescript
async applyConfigMapFromObject(
  name: string,
  data: Record<string, string>,
  namespace: string
): Promise<void>
```

#### `getConfigMap()`
```typescript
async getConfigMap(name: string, namespace: string): Promise<V1ConfigMap>
```

### Secret

#### `applySecretFromObject()`
```typescript
async applySecretFromObject(
  name: string,
  data: { stringData?: Record<string, string> },
  namespace: string
): Promise<void>
```

#### `getSecret()`
```typescript
async getSecret(name: string, namespace: string): Promise<V1Secret>
```

### Route

#### `getRouteLocation()`
```typescript
async getRouteLocation(namespace: string, routeName: string): Promise<string>
```

#### `getClusterIngressDomain()`
```typescript
async getClusterIngressDomain(): Promise<string>
```

### Deployment

#### `scaleDeployment()`
```typescript
async scaleDeployment(
  namespace: string,
  name: string,
  replicas: number
): Promise<void>
```

#### `restartDeployment()`
```typescript
async restartDeployment(namespace: string, name: string): Promise<void>
```

### Pods

#### `waitForPodsReady()`
```typescript
async waitForPodsReady(
  namespace: string,
  labelSelector: string,
  options?: {
    stallSeconds?: number; // default: 300
    maxSeconds?: number; // default: 1800 (backstop)
    pollIntervalMs?: number; // default: 5000
  }
): Promise<void>
```

Waits for as long as the pods make progress; fails fast on unrecoverable states, after `stallSeconds` without progress, or at the `maxSeconds` backstop. See the [guide](/guide/utilities/kubernetes-client#waitforpodsready-namespace-labelselector-options) for what counts as progress.

#### `waitForPodsWithFailureDetection()`
```typescript
async waitForPodsWithFailureDetection(
  namespace: string,
  labelSelector: string,
  timeoutSeconds?: number, // default: 500
  pollIntervalMs?: number // default: 5000
): Promise<void>
```

Fixed-deadline wait without progress tracking, kept for existing callers.

## Example

```typescript
import { KubernetesClientHelper } from "@red-hat-developer-hub/e2e-test-utils/utils";

const k8s = new KubernetesClientHelper();

await k8s.createNamespaceIfNotExists("my-ns");
await k8s.applyConfigMapFromObject("config", { key: "value" }, "my-ns");
const url = await k8s.getRouteLocation("my-ns", "my-route");
```
