# KeycloakHelper

Class for deploying and managing Keycloak in OpenShift.

## Import

```typescript
import { KeycloakHelper } from "@red-hat-developer-hub/e2e-test-utils/keycloak";
```

## Constructor

```typescript
new KeycloakHelper(options?: KeycloakDeploymentOptions)
```

| Parameter | Type                        | Description                       |
| --------- | --------------------------- | --------------------------------- |
| `options` | `KeycloakDeploymentOptions` | Optional deployment configuration |

## Properties

### `keycloakUrl`

```typescript
get keycloakUrl(): string
```

The URL of the Keycloak instance.

### `realm`

```typescript
get realm(): string
```

Configured realm name.

### `clientId`

```typescript
get clientId(): string
```

Configured OIDC client ID.

### `clientSecret`

```typescript
get clientSecret(): string
```

Configured OIDC client secret.

### `deploymentConfig`

```typescript
get deploymentConfig(): KeycloakDeploymentConfig
```

Current deployment configuration.

### `k8sClient`

```typescript
get k8sClient(): KubernetesClientHelper
```

Kubernetes client instance.

## Methods

### `deploy()`

```typescript
async deploy(): Promise<void>
```

Deploy Keycloak using Bitnami Helm chart.

### `configureForRHDH()`

```typescript
async configureForRHDH(options?: object): Promise<void>
```

Configure realm, client, groups, and users for RHDH.

### `isRunning()`

```typescript
async isRunning(): Promise<boolean>
```

Check if Keycloak is accessible.

### `connect()`

```typescript
async connect(config: KeycloakConnectionConfig): Promise<void>
```

Connect to an existing Keycloak instance.

### `createUsersAndGroups()`

```typescript
async createUsersAndGroups(realm: string, options?: { users?: KeycloakUserConfig[]; groups?: KeycloakGroupConfig[]; }): Promise<void>
```

Create new users and groups in a realm.

### `deleteUsersAndGroups()`

```typescript
async deleteUsersAndGroups(realm: string, options?: { users?: Array<KeycloakUserConfig | string>; groups?: Array<KeycloakGroupConfig | string> }): Promise<void>
```

Delete users and groups from a realm.

### `createRealm()`

```typescript
async createRealm(config: KeycloakRealmConfig): Promise<void>
```

Create a new realm.

### `createClient()`

```typescript
async createClient(realm: string, config: KeycloakClientConfig): Promise<void>
```

Create a client in a realm.

### `createGroup()`

```typescript
async createGroup(realm: string, config: KeycloakGroupConfig): Promise<void>
```

Create a group in a realm.

### `createUser()`

```typescript
async createUser(realm: string, config: KeycloakUserConfig): Promise<void>
```

Create a user with optional group membership.

### `getUsers()`

```typescript
async getUsers(realm: string): Promise<UserRepresentation[]>
```

Get all users in a realm.

### `getGroups()`

```typescript
async getGroups(realm: string): Promise<GroupRepresentation[]>
```

Get all groups in a realm.

### `getGroupsOfUser()`

```typescript
async getGroupsOfUser(realm: string, username: string): Promise<KeycloakGroupConfig[]>
```

Get the list of groups for a user in a realm. The user is resolved by `username`; no user id is exposed. Useful for assertions in e2e tests (e.g. verifying Backstage user page shows the same groups as Keycloak).

| Parameter | Type     | Description                    |
| --------- | -------- | ------------------------------ |
| `realm`   | `string` | Realm name                     |
| `username`| `string` | Username of the user           |

**Returns:** `KeycloakGroupConfig[]` (at least `name`).

Requires `connect()` or `deploy()` to have been called first.

### `deleteUser()`

```typescript
async deleteUser(realm: string, username: string): Promise<void>
```

Delete a user.

::: warning
Deleting default Keycloak users (see DEFAULT_USERS in [constants](https://github.com/redhat-developer/rhdh-e2e-test-utils/blob/main/src/deployment/keycloak/constants.ts), e.g. `test1`, `test2`) is **not permitted** and will throw an error.
:::

### `deleteGroup()`

```typescript
async deleteGroup(realm: string, groupName: string): Promise<void>
```

Delete a group.

::: warning
Deleting default Keycloak groups (see `DEFAULT_GROUPS` in [constants](https://github.com/redhat-developer/rhdh-e2e-test-utils/blob/main/src/deployment/keycloak/constants.ts), e.g. `developers`, `admins`, `viewers`) is **not permitted** and will throw an error.
:::

### `deleteRealm()`

```typescript
async deleteRealm(realm: string): Promise<void>
```

Delete a realm.

### `teardown()`

```typescript
async teardown(): Promise<void>
```

Delete the Keycloak namespace.

### `waitUntilReady()`

```typescript
async waitUntilReady(timeout?: number): Promise<void>
```

Wait for Keycloak StatefulSet to be ready, for as long as its pods make progress (see `KubernetesClientHelper.waitForPodsReady()`). An optional timeout in seconds replaces its 30-minute backstop deadline.

## Example

```typescript
import { KeycloakHelper } from "@red-hat-developer-hub/e2e-test-utils/keycloak";

const keycloak = new KeycloakHelper({
  namespace: "rhdh-keycloak",
  adminUser: "admin",
  adminPassword: "admin123",
});

await keycloak.deploy();
await keycloak.configureForRHDH();

// Create custom user
await keycloak.createUser("rhdh", {
  username: "custom-user",
  password: "password123",
  groups: ["developers"],
});

console.log(`Keycloak URL: ${keycloak.keycloakUrl}`);
console.log(`Realm: ${keycloak.realm}`);
console.log(`Client ID: ${keycloak.clientId}`);
```
