# Authentication Providers

The package supports modular authentication configuration, allowing you to switch between providers with a single option.

## Available Providers

| Provider | Description | Use Case |
|----------|-------------|----------|
| `guest` | Simple guest authentication | Development, simple tests |
| `keycloak` | OIDC via Keycloak | Production-like auth testing |
| `github` | OAuth via GitHub | Testing where github authentication is needed |

## Guest Authentication

Guest authentication allows users to enter without credentials, using a simple "Enter as Guest" button.

### Configuration

```typescript
await rhdh.configure({ auth: "guest" });
await rhdh.deploy();
```

### Usage in Tests

```typescript
test.beforeEach(async ({ loginHelper }) => {
  await loginHelper.loginAsGuest();
});
```

### When to Use Guest Auth

- Quick development testing
- Tests that don't require user identity
- Simplified CI/CD pipelines
- Tests focused on UI behavior, not auth

### Skipping Keycloak Deployment

When using guest auth, skip Keycloak deployment:

```bash
SKIP_KEYCLOAK_DEPLOYMENT=true yarn playwright test
```

## Keycloak Authentication

Keycloak provides OIDC authentication for realistic auth testing.

This profile signs in with OIDC (`auth.providers.oidc`) against a Keycloak IdP, and its sign-in page offers both OIDC and Guest (`signInPage: [oidc, guest]`). It loads `oidc-provider`, the guest provider module, plus the Keycloak catalog module as dynamic plugins. You do not need to add those packages to the workspace `dynamic-plugins.yaml`.

The guest backend module is enabled so suites can call `loginAsGuest()` (for example topology RBAC checks). app-auth 1.2.0 and later no longer add a Guest button implicitly, which is why `guest` is listed in `signInPage`; on older app-auth the `guest` entry is ignored and the page stays OIDC-only. To show only OIDC, set `signInPage: oidc` in the workspace `tests/config/app-config-rhdh.yaml`; the workspace value replaces the preset list.

### Configuration

```typescript
await rhdh.configure({ auth: "keycloak" });
await rhdh.deploy();
```

### Prerequisites

Keycloak must be deployed and configured. This happens automatically via global setup unless skipped.

### Usage in Tests

```typescript
test.beforeEach(async ({ loginHelper }) => {
  // Use default test user (test1/test1@123)
  await loginHelper.loginAsKeycloakUser();

  // Or specify credentials
  await loginHelper.loginAsKeycloakUser("test1", "test1@123");
});
```

### Default Keycloak Users

<!--@include: @/snippets/keycloak-credentials.md-->

For more details, see [Keycloak Deployment](./keycloak-deployment.md#default-configuration).

### Creating Custom Users

```typescript
import { KeycloakHelper } from "@red-hat-developer-hub/e2e-test-utils/keycloak";

test.beforeAll(async ({ rhdh }) => {
  const keycloak = new KeycloakHelper();

  // Connect to existing Keycloak
  await keycloak.connect({
    baseUrl: process.env.KEYCLOAK_BASE_URL!,
    username: "admin",
    password: "admin123",
  });

  // Create custom users
  await keycloak.createUser("rhdh", {
    username: "admin-user",
    password: "adminpass",
    groups: ["admins"],
  });

  await keycloak.createUser("rhdh", {
    username: "viewer-user",
    password: "viewerpass",
    groups: ["viewers"],
  });

  await rhdh.configure({ auth: "keycloak" });
  await rhdh.deploy();
});
```

### When to Use Keycloak Auth

- Testing role-based access control
- Testing user-specific features
- Production-like testing scenarios
- Testing logout/session flows


## GitHub Authentication

Allows authentication using github OAuth application.

### Configuration

```typescript
await rhdh.configure({ auth: "github" });
await rhdh.deploy();
```

### Logging in to GitHub

GitHub login is available via `LoginHelper`:

```typescript
test.beforeEach(async ({ loginHelper }) => {
  await loginHelper.loginAsGithubUser();
});
```
When supplied by a local secret wrapper or CI, test user credentials are read from the global secret set.

::: warning
GitHub authentication requires 2FA secret for automated logins. This is more complex to set up than guest or Keycloak auth.
:::

## Environment Variables

### Guest Auth

No additional environment variables required.

### Keycloak Auth

These are automatically set by `KeycloakHelper.configureForRHDH()` or populated from the caller's environment:

| Variable                        | Description           |
| ------------------------------- | --------------------- |
| `KEYCLOAK_BASE_URL`             | Keycloak instance URL |
| `KEYCLOAK_REALM`                | Realm name            |
| `KEYCLOAK_CLIENT_ID`            | OIDC client ID        |
| `KEYCLOAK_CLIENT_SECRET`        | OIDC client secret    |
| `KEYCLOAK_METADATA_URL`         | OIDC discovery URL    |
| `KEYCLOAK_LOGIN_REALM`          | Login realm name      |
| `VAULT_KEYCLOAK_ADMIN_USERNAME` | Admin username        |
| `VAULT_KEYCLOAK_ADMIN_PASSWORD` | Admin password        |

### GitHub Auth

Configuring the GitHub auth provider consumes the following variables from the caller's environment:

| Variable | Description |
|----------|-------------|
| `VAULT_GITHUB_OAUTH_OVERLAYS_APP_ID` | GitHub OAuth application ID |
| `VAULT_GITHUB_OAUTH_OVERLAYS_APP_SECRET` | GitHub OAuth application client secret |
| `VAULT_GH_USER_ID` | GitHub test user |
| `VAULT_GH_USER_PASS` | Password for GitHub test user |
| `VAULT_GH_2FA_SECRET` | Two-factor auth secret for GitHub test user |
| `VAULT_GITHUB_USER_TOKEN` | Token for GitHub test user |

## Configuration Merging

When you set `auth: "guest"`, `auth: "keycloak"`, or `auth: "github"`, the package automatically includes auth-specific configurations:

```
Package configs:
├── common/                    # Always applied
│   ├── app-config-rhdh.yaml
│   ├── dynamic-plugins.yaml
│   └── rhdh-secrets.yaml
└── auth/
    ├── guest/                 # Applied when auth: "guest"
    │   ├── app-config.yaml
    │   └── dynamic-plugins.yaml
    └── keycloak/              # Applied when auth: "keycloak"
    │   ├── app-config.yaml
    │   ├── dynamic-plugins.yaml
    │   └── secrets.yaml
    └── github/                # Applied when auth: "github"
        ├── app-config.yaml
        ├── dynamic-plugins.yaml
        └── secrets.yaml
```

Your project configs are merged on top, so you only need to override what's different.

## Switching Auth Providers

### In Different Test Files

```typescript
// guest-tests.spec.ts
test.beforeAll(async ({ rhdh }) => {
  await rhdh.configure({ auth: "guest" });
  await rhdh.deploy();
});

// keycloak-tests.spec.ts
test.beforeAll(async ({ rhdh }) => {
  await rhdh.configure({ auth: "keycloak" });
  await rhdh.deploy();
});

// github-tests.spec.ts
test.beforeAll(async ({ rhdh }) => {
  await rhdh.configure({ auth: "github" });
  await rhdh.deploy();
});
```

### In Different Projects

```typescript
// playwright.config.ts
export default defineConfig({
  projects: [
    {
      name: "guest-tests",
      testMatch: "**/guest-*.spec.ts",
    },
    {
      name: "keycloak-tests",
      testMatch: "**/keycloak-*.spec.ts",
    },
    {
      name: "github-tests",
      testMatch: "**/github-*.spec.ts",
    },
  ],
});
```

Each project gets its own namespace and deployment with different auth.

## Best Practices

1. **Use guest auth for speed** - Faster to set up and run
2. **Use Keycloak for RBAC testing** - When you need user roles
3. **Use GitHub for tests that connect to Github** - When you need authentication to GitHub
4. **Create test users per test suite** - Avoid shared state
5. **Clean up custom users** - Remove users created during tests
6. **Use environment variables** - Don't hardcode credentials
