# API Reference

Complete API documentation for all exports from `@red-hat-developer-hub/e2e-test-utils`.

## Exports Overview

| Export | Description |
|--------|-------------|
| [`/test`](/api/playwright/test-fixtures) | Playwright test fixtures |
| [`/playwright-config`](/api/playwright/base-config) | Base Playwright configuration |
| [`/rhdh`](/api/deployment/rhdh-deployment) | RHDHDeployment class |
| [`/keycloak`](/api/deployment/keycloak-helper) | KeycloakHelper class |
| [`/pqc`](/api/deployment/pqc) | Post-quantum TLS handshake helpers |
| [`/utils`](/api/utils/kubernetes-client) | Utility functions |
| [`/helpers`](/api/helpers/ui-helper) | Helper classes |
| [`/pages`](/api/pages/catalog-page) | Page object classes |
| [`/eslint`](/api/eslint/create-eslint-config) | ESLint configuration |
| [`/secrets`](/api/secrets) | Bitwarden local execution and Bitwarden/GSM secret management |

## Categories

### Deployment

- [RHDHDeployment](/api/deployment/rhdh-deployment) - RHDH deployment management
- [Deployment Types](/api/deployment/deployment-types) - Type definitions
- [KeycloakHelper](/api/deployment/keycloak-helper) - Keycloak management
- [Keycloak Types](/api/deployment/keycloak-types) - Type definitions
- [PQC TLS helpers](/api/deployment/pqc) - Verify post-quantum TLS handshakes from inside the RHDH hub pod

### Playwright

- [Test Fixtures](/api/playwright/test-fixtures) - Custom Playwright fixtures
- [Base Config](/api/playwright/base-config) - Playwright configuration
- [Global Setup](/api/playwright/global-setup) - Pre-test setup

### Helpers

- [UIhelper](/api/helpers/ui-helper) - UI interaction methods
- [LoginHelper](/api/helpers/login-helper) - Authentication methods
- [APIHelper](/api/helpers/api-helper) - API interaction methods
- [AuthApiHelper](/api/helpers/auth-api-helper) - Backstage identity tokens
- [`getSessionAuthToken`](/api/helpers/auth-api-helper#getsessionauthtoken) - Resilient token retrieval
- [CatalogApiHelper](/api/helpers/catalog-api-helper) - Catalog REST polling
- [RhdhNotificationsApi](/api/helpers/notifications-api-helper) - Notifications REST API
- [RbacApiHelper](/api/helpers/rbac-api-helper) - RBAC policy management

### Page Objects

- [CatalogPage](/api/pages/catalog-page) - Catalog interactions
- [HomePage](/api/pages/home-page) - Home page interactions
- [CatalogImportPage](/api/pages/catalog-import-page) - Component registration
- [ExtensionsPage](/api/pages/extensions-page) - Plugin management
- [NotificationPage](/api/pages/notification-page) - Notifications

### Utilities

- [KubernetesClientHelper](/api/utils/kubernetes-client) - Kubernetes API
- [Bash ($)](/api/utils/bash) - Shell command execution
- [YAML Merging](/api/utils/merge-yamls) - YAML utilities
- [envsubst](/api/utils/common) - Environment substitution
- [Plugin Metadata](/api/utils/plugin-metadata) - Plugin metadata injection

### Secrets

- [Secrets](/api/secrets) - Bitwarden execution and Bitwarden/GSM secret management APIs

### ESLint

- [createEslintConfig](/api/eslint/create-eslint-config) - ESLint factory
