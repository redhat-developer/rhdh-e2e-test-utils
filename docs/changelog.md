# Changelog

All notable changes to this project will be documented in this file.

## [2.2.15] - Current

### Added

- `RHDH_IMAGE` environment variable: deploys the given image reference over the Helm chart default by setting `image`. Accepts `registry/repository:tag`, `registry/repository@sha256:…` or both (the digest wins when both are present). When only a tag is set the previous `digest` is cleared. Helm only: `deploy()` rejects the variable with any other installation method instead of silently ignoring it.

## [2.2.14]

### Added

- `OpenLDAPHelper` accepts `{ enableTls: true }` to deploy LDAPS on port 1636 with a self-signed cert (for PQC `openssl s_client` probes). Adds `getServiceHost()`, `getLdapsPort()`, and `getLdapsUrl()`.

## [2.2.13]

### Fixed

- OpenLDAP helper defaults to the published public image `quay.io/rhdh-test/security:openldap-ubi10.2` instead of the non-existent nested repo `.../openldap-ubi10.2:latest` (RHDHBUGS-4186). Uses `imagePullPolicy: IfNotPresent` for the pinned tag.
- `waitForPodsWithFailureDetection()` includes the container waiting message in thrown errors (e.g. `unauthorized` / `manifest unknown`) so image-pull failures are diagnosable from the failure text alone.

## [2.2.12]

### Added

- `resolveSecretValue(input, storage, allowEmpty?)` with the `ResolvedSecretValue` and `SecretStorage` types: normalizes the raw `readSecretInput()` result for the storage form that is actually written and enforces `--allow-empty` on the resolved value.

### Fixed

- Note-backed secret values are normalized: trailing `\r`/`\n` characters added by `echo` or `cat` are stripped on write and when reading existing items. This fixes `rhdh-e2e-secrets exec` failing on AWS credentials stored with a trailing newline, because the child environment now receives the same value as `$(cat file)`. Interior newlines in multiline values are preserved, and attachment-backed values remain byte-exact. Normalization follows the storage form that is written: `create` takes it from the input source, `update` keeps the existing item's form, and Bitwarden and GSM always receive the same value.
- Mutation failure messages no longer end with `false` when the GSM error is not indeterminate.
- Attachment-backed Bitwarden items are accepted when `bw` omits the `notes` field (it does so for `null`), and the notes-plus-attachment error now names the failing item instead of only the selector prefix.

## [2.2.11]

### Added

- New `./pqc` export: `TLS_GROUPS` (`X25519` / `X25519MLKEM768`) plus `runOpensslSClientFromRhdhPod()`, `resolvedKeyExchangeGroup()` and `parseOpensslSClientOutput()` helpers that run `openssl s_client` inside the RHDH hub pod to verify hybrid post-quantum TLS 1.3 handshakes against in-cluster Services (east-west, no Route involved). The hub pod is resolved by label for both the Helm and Operator installs; pass `method: rhdh.deploymentConfig.method` so the operator selector is used when the install method comes from `configure({ method: "operator" })` rather than `INSTALLATION_METHOD`. Failing to find the pod or to run the command now throws instead of returning a clean-looking handshake result.

## [2.2.10]

### Added

- `installOrchestratorCandidate()` installs the requested OpenShift Serverless Logic CSV from a candidate catalog. It approves only the initial InstallPlan and can verify the operator image digest.
- Set `E2E_KEEP_NAMESPACES=true` to retain test namespaces in CI without skipping diagnostic log collection on failure.

## [2.2.9]

### Fixed

- `waitForPodsWithFailureDetection()` no longer fails fast on throttled image pulls. `pull QPS exceeded` (the node's kubelet pull limit, hit when several deployments start on one node) and registry rate limits (`too many requests to registry`, `429 Too Many Requests`, `toomanyrequests`) are retried by the kubelet, so the wait now continues until the timeout and logs the throttled container once. A missing image, an authentication error, or a crash loop still fails fast. Requires Kubernetes 1.32+ for `ImagePullBackOff`, whose message carries the pull error only from that version.

## [2.2.7]

### Changed

- Switch the OpenLDAP e2e helper from Bitnami legacy to `quay.io/rhdh-test/security/openldap-ubi10.2:latest` (UBI 10.2 / OpenSSL 3.5.5+), raise memory requests/limits, set `imagePullPolicy: Always`, and add image build sources under `src/deployment/openldap/image`.

## [2.2.6]

### Fixed

- Stop pinning `app-auth` / `app-integrations` OCI tags in the shared dynamic-plugins defaults so deployments use catalog/DPDY versions instead of stale `bs_1.54.6__1.1.0` images.

## [2.2.5]

### Fixed

- Disable the Intelligent Assistant flavour by default in operator E2E deployments, matching Helm. Workspaces can enable it explicitly through `spec.flavours` in their subscription override.
- Fix operator restart helpers to select Deployment metadata rather than Pod-only labels.

## [2.2.4]

### Fixed

- Disable Segment telemetry by default in RHDH E2E deployments. Workspaces can override `SEGMENT_TEST_MODE` when exercising analytics with a dummy write key.

## [2.2.3]

### Fixed

- Errors when resolving helm chart versions due to the desired tags not fitting into the API call. Pagination has been added to search the whole quay repo instead of relying on an arbitrary limit.

## [2.2.2]

### Fixed

- **UIhelper#verifyAlertErrorMessage**: match sign-in error toasts that are not exposed as `role="alert"` (alertdialog / alert / text fallback, 30s timeout).

## [2.2.1]

### Changed

- This is just a version bump since 2.2.0 had previously been uploaded to npm

## [2.2.0]

### Fixed

- **LoginHelper#logintoGithub**: remove wait for outdated locator, now simply waits for redirect to github homepage

## [2.1.20]

### Fixed

- **NetworkPolicy for CI egress**: The RHDH chart 2.y ships default-deny NetworkPolicies that only allow egress on specific ports (443, 53/5353, 5432, 6379). E2E tests need access to many other services (Keycloak HTTP routes, ArgoCD, external APIs), so we now apply a permissive `rhdh-allow-all-egress` NetworkPolicy after deployment. A TODO is kept to narrow this to explicit ports once all required destinations are mapped.

### Added

- **`applyNetworkPolicy` in `KubernetesClientHelper`**: New method to create or update NetworkPolicies using the Kubernetes client API (same pattern as ConfigMap/Secret).

## [2.1.19]

### Changed

- **BREAKING: RHDH chart 2.y migration**: Updated deployment logic, default Helm values, and documentation to the new standalone chart format. Key renames: `global.dynamic` → `dynamicPlugins`, `global.catalogIndex` → `catalogIndex`, `global.clusterRouterBase` → `openshift.clusterRouterBase`, `global.lightspeed` → `intelligentAssistant`. Image digest is now explicitly emptied when setting a tag. Values files written for chart 1.y are no longer compatible.

## [2.1.18]

### Changed

- New locator for sidebar navigation in post-login wait.

## [2.1.17]

### Changed

- **Current frontend is the deployment baseline**: removed the `useNewFrontendSystem` option, frontend-mode auto-detection, `config/new-frontend-system/`, and the associated environment toggles. Current frontend plugin defaults now merge with the common deployment configuration.

## [2.1.16]

### Added

- **Bitwarden/GSM secret management**: Added create, update, delete, describe, and list commands with unified dry-runs, forced reconciliation, Bitwarden read-back verification, and GSM operations through the OpenShift CI wrapper.
- **Portable secret streaming**: Added opt-in `--stream-secrets` support for
  passing selected `{name,value}` entries through inherited file descriptor 3,
  marked by `RHDH_E2E_SECRET_FD=3`, without placing values in the child
  environment. Normal execution remains environment-based for compatibility.

### Changed

- **Secrets CLI reliability**: Added safer retry guidance, canonical mutation locks, bounded GSM timeouts, metadata-only GSM JSON output, and lower-overhead Bitwarden reads.

## [2.1.15]

### Fixed

- **New frontend system secret removed**: the layer set `APP_CONFIG_app_packageName: app-next` and `ENABLE_STANDARD_MODULE_FEDERATION`. RHDH 2.x renamed that package to `app` and dropped the flag, so naming `app-next` stopped the backend from starting on every NFS lane. Deployments now fall back to the app plugin's own default. Release branches keep the old behaviour through their pinned older version of this package.

## [2.1.14]

### Added

- **Bitwarden local secret execution**: Added the `./secrets` export and `rhdh-e2e-secrets exec` command for scoped, value-free profile loading into a child test process.
- **Bitwarden attachment-backed items**: Supports one validated attachment as an in-memory secret payload while preserving note-backed items.

### Changed

- **Playwright global setup**: Secret-provider access and credential cleanup are external to global setup. Local `.env` values override inherited values, while CI environment values remain authoritative.
- **Overlay local workflows**: Secret-backed tests use the `test:secrets` command and preserve the existing `VAULT_*` payload variable names.

## [2.1.13]

### Added

- **OpenLDAP helper (`./openldap`)**: Orchestrator-style `OpenLDAPHelper` deploys Bitnami legacy OpenLDAP into a test namespace with seeded users/groups (`dc=rhdh,dc=test`). Call from `test.runOnce` — not globalSetup.
- **Keycloak LDAP federation APIs**: `createLdapUserFederation`, mappers, sync, `addClientProtocolMapper`, and `configureLdapRealm` for a separate LDAP-fed realm (OIDC claim `ldap_uuid`).

### Changed

- **`loginAsKeycloakUser`**: Clicks "Sign in using Keycloak" when the community auth provider is present, otherwise falls back to the built-in OIDC "Sign In" button.

## [2.1.12]

### Fixed

- **The GitHub session file was shared with no locking** ([RHIDP-16459](https://redhat.atlassian.net/browse/RHIDP-16459)): the path was a bare relative `authState_<user>.json`, resolved against `process.cwd()` — which the worker fixture sets to the same workspace directory for every project. So every lane and every worker shared one file with no lock: a reader landing mid-write failed on truncated JSON, as a flake that looked nothing like the plugin under test, and every added lane adds a writer. Access to _creating_ the session is now serialised across the whole run, the write goes through a temp file and a rename (removed even when it fails), the path is absolute, and an unreadable or empty session falls through to a full login instead of throwing. Deliberately still **one file per user, not per project**: scoping it per project is the obvious fix and is the wrong one, because `logintoGithub` derives its 2FA code from a single shared TOTP secret, so lanes logging in inside the same 30-second window submit the identical code and GitHub rejects the second.

  Only creation takes the lock. Reusing an existing session is cookies plus a Sign In click against a different namespace host, and holding the lock across it made every lane queue behind a sign-in it did not need — long enough that a waiter could exhaust Playwright's default test timeout, since `test.setTimeout` is raised inside the login itself, which is exactly the path a waiter is not on. The session file is re-read inside the lock so a caller that queued behind the lane that created it reuses that session instead of logging in again.

## [2.1.11]

### Fixed

- **GitHub auth profile missing sign-in resolver**: The GitHub auth profile now ships `usernameMatchingUserEntityName` under `auth.providers.github.production.signIn.resolvers` in both `app-config.yaml` and `dynamic-plugins.yaml`.

## [2.1.10]

### Fixed

- **Auth provider dynamic plugins**: Guest, GitHub, and Keycloak (OIDC) auth profiles now enable the matching dynamic plugins. Auth providers are no longer installed statically.

## [2.1.9]

### Changed

- Default DPDY oci registry changed from `registry.access.redhat.com/rhdh` to `quay.io` to reflect latest DPDY. This change affects the metadata resolution, and the default plugin configuration files.

## [2.1.8]

### Fixed

- **Coverage lost from specs that open their own browser context**: `_coverageCollector` read `window.__coverage__` from the Playwright `page` fixture only. A spec that creates its own context in `beforeAll` (`browser.newContext()` / `context.newPage()`) and runs every test there left the fixture page on `about:blank`, so collection found nothing and returned quietly — the run stayed green while all coverage was discarded. In `rhdh-plugin-export-overlays` this silently zeroed three workspaces (`scorecard`, `intelligent-assistant`, `adoption-insights` — 57 passing tests, 0 coverage files) while the instrumented bundles were deployed and exercised normally. Collection now walks every open context, reading through `browser` while still depending on `context` so teardown ordering keeps the fixture's own context open long enough to be read.
- **Coverage files are now written per page instead of per test**: a context opened in `beforeAll` outlives the whole spec file and `__coverage__` accumulates in it, so per-test naming wrote a growing copy of the same report once per test — 34 near-duplicates for the largest workspace, all summed again by `nyc merge`. Files are keyed by page and overwritten, keeping the last and most complete read. This also collapses retries, where a failed and a passing attempt were both counted.
- **Coverage collection can no longer fail a passing test**: writing and browser access run inside a guard, since the collector runs in teardown for every test and an unwritable `outputDir` or a browser that died mid-test would otherwise change a verdict. Problems are reported instead — as a test annotation, visible in the HTML report, plus one console line per distinct message. A single page that crashes mid-collection no longer discards the other pages' coverage.

## [2.1.7]

### Fixed

- **`rolloutRestart` / `scaleDownAndRestart` bash syntax error**: Removed manual quotes around `${this._labelSelector}` in zx template strings. zx already escapes `${...}`; wrapping Helm selectors that use `in (...)` in extra `'...'` produced invalid bash (`syntax error near unexpected token '('`), so helm upgrades and mid-suite restarts failed.

## [2.1.6]

### Changed

- **`disableWrappers` → `disablePlugins`**: Renamed the configure option and helper to reflect that they disable default DPDY plugins (wrapper paths and OCI `{{inherit}}`), not only wrappers. Inputs may be bare names, local paths, or OCI refs; duplicates are collapsed.

### Fixed

- **`disablePlugins` misses OCI-based DPDY entries (RHDH 1.11+)**: Previously only emitted `./dynamic-plugins/dist/$name` with `disabled: true`. After DPDY moved to `oci://registry.access.redhat.com/rhdh/$name:{{inherit}}`, that left the default plugin enabled and caused conflicts (e.g. duplicate `mountPoints`) with PR OCI images. It now also emits the matching OCI `{{inherit}}` disable entry (registry overridable via `NIGHTLY_DPDY_OCI_REGISTRY`).

## [2.1.5]

### Changed

- **Trace retention on all test runs**: Changed Playwright trace setting from `"retain-on-failure"` to `"on"` so traces are always retained, including on passed tests. This enables the fullsend e2e-triage agent to compare passing and failing traces for more accurate root cause analysis.

## [2.1.4]

### Changed

- replaced wrappers for quickstart and keycloak catalog module config with oci images

## [2.1.3]

### Fixed

- **Keycloak auth profile missing `keycloakOrg` provider config**: The Keycloak auth `dynamic-plugins.yaml` enabled the catalog backend module but did not include `catalog.providers.keycloakOrg`. After overlays metadata/`dynamicArtifact` moved from local wrappers to OCI refs, the default plugins include no longer supplies that config on the same package path, so User entities were never ingested and OIDC sign-in failed with `unable to resolve user identity`. The auth profile now ships the provider config (same shape as package metadata `appConfigExamples`, with a 1-minute schedule suited to E2E).

## [2.1.2]

### Fixed

- **Lightspeed disabled by default in helm values**: Added `global.lightspeed.enabled: false` to the base helm `value_file.yaml`. Lightspeed is enabled by default in the RHDH helm chart and its `{{inherit}}` OCI ref cannot be resolved in the DPDY for non-lightspeed workspaces, causing `InstallException` during plugin installation. The lightspeed workspace's own `value_file.yaml` overrides this with `enabled: true`.

## [2.2.0]

### Added

- **`UIhelper.waitForAppReady()`**: Waits for MUI and BUI loading indicators to clear (extends `WAIT_OBJECTS` with BUI progress/spinner selectors).
- **`getSessionAuthToken()`**: Retrieves a bearer token from the logged-in browser session without unnecessary navigation.
- **`CatalogApiHelper`**: Static catalog API helper (`entityExists`, `getEntity`, `getEntityDescription`, `getGroupMembers`) for event-driven discovery polling.
- **`RhdhNotificationsApi`**: Typed notifications REST helper with valid broadcast/entity recipient shapes and lowercase severity values.

### Changed

- **`NotificationPage`**: Additive MUI + BUI support — tries legacy selectors (`loading-indicator`, `Severity`, `getByTitle`) and BUI selectors (`Min severity`, `aria-label` bulk actions, row checkboxes). Optional `uiHelper` constructor argument. `selectNotification` accepts a row title (`string`/`RegExp`) or legacy checkbox index (`number`). Renamed `clickNotificationsNavBarItem()` to `navigateToNotifications()`.
- **`CatalogApiHelper.getGroupEntity()`**: Delegates to `getEntity()` instead of duplicating fetch logic.
- **`UIhelper.openSidebar`**: Uses a real `.click()` instead of `dispatchEvent("click")` for more reliable navigation.

## [2.1.1]

### Changed

- **UI Helper clickButton method**: Uses role based locators instead of CSS selectors. As such is now compatible with both MUI and BUI based buttons.

## [2.1.0]

### Added

- **E2E coverage collection auto-fixture**: New `_coverageCollector` automatic fixture collects Istanbul coverage (`window.__coverage__`) from the browser after each test and writes per-test JSON files to `<outputDir>/coverage/`. Enabled via `E2E_COLLECT_COVERAGE=true`. Zero overhead when disabled — no `page.evaluate` call or fs operations. Designed for use with instrumented dynamic plugin builds (nyc instrument).

### Fixed

- **`default.packages.yaml` fetch URL**: `release-1.10` continues to fetch from the `rhdh` repo; all other branches (including `main`) now fetch from `rhdh-plugin-export-overlays` where the file was moved.

## [1.1.44]

### Changed

- Starting CSV version for OSL operator was removed so latest stable will now be installed directly.

## [1.1.43]

### Fixed

- **GitHub login null-race guard**: `loginAsGithubUser` now throws an explicit error when neither the sidebar nav nor the GitHub popup appears after clicking Sign In, instead of silently continuing with a stale session file.
- Increased GitHub popup wait timeouts.

### Added

- **GitHub session reuse auto-login/reauth race**: In case of existing session, handle both auto-login and reauthorization flows by racing a `nav` selector against the `popup` event.

### Changed

- **Deduplicate GitHub popup reauth logic**: Extracted shared popup reauthorization code from `loginAsGithubUser` and `checkAndReauthorizeGithubApp` into a private `handleGithubPopupReauth` method to eliminate duplication.

## [1.1.42]

### Changed

- **Operator installation moved to global setup**: RHDH operator installation now runs once during global setup in parallel with Keycloak deployment, instead of per-project deployment. `_deployWithOperator()` now only applies the Backstage CR per-namespace.

### Fixed

- **Version args passed incorrectly to install-rhdh-catalog-source.sh**: Fixed zx quoting bug where version args were passed as a single string instead of an array.

### Added

- **`SKIP_OPERATOR_INSTALLATION`**: New env var to skip operator installation in global setup when the operator is already installed.

## [1.1.41]

### Added

- **`useNewFrontendSystem`** — Backstage **app-next** / new frontend system: merges NFS layers from `config/new-frontend-system/` (secrets, default **app-auth** and **app-integrations** plugins, Helm `value_file.yaml`) into the same merge pipelines as common/auth/user. Secrets are merged with other layers **before** a single `envsubst` pass. NFS dynamic plugins act as **defaults** (workspace `tests/config/dynamic-plugins.yaml` overrides). **Auto-detection:** enabled when the namespace ends with `-app-next` or `USE_NEW_FRONTEND_SYSTEM=true`, unless `useNewFrontendSystem: false` is passed. Optional workspace `tests/config/value_file-app-next.yaml` is still merged last for Helm.

## [1.1.40]

### Changed

- **Nightly `{{inherit}}` resolution**: In nightly mode, plugins listed in [`default.packages.yaml`](https://github.com/redhat-developer/rhdh-plugin-export-overlays/blob/main/default.packages.yaml) whose metadata `spec.dynamicArtifact` is an OCI ref now resolve to `{{inherit}}` tags instead of pinned OCI refs. The `{{inherit}}` tag tells RHDH to resolve both the OCI tag (version) and default config from its built-in DPDY (`dynamic-plugins.default.yaml` in the catalog index image), so no config injection is needed from our side. This tests against the exact versions and configuration shipped in the RC. Plugins NOT in `default.packages.yaml` with OCI metadata continue using full metadata refs with config injection (they aren't in RHDH's built-in defaults). The DPDY list is fetched at runtime from the `rhdh` repo using `RELEASE_BRANCH_NAME` (required in CI, defaults to `main` locally). The `{{inherit}}` registry defaults to `registry.access.redhat.com/rhdh` and can be overridden with `NIGHTLY_DPDY_OCI_REGISTRY` (blanket) or `NIGHTLY_DPDY_OCI_REGISTRY_MAP` (per-plugin JSON: `{"registry": ["pkg1", "pkg2"]}`). This decouples the `{{inherit}}` registry from metadata's `spec.dynamicArtifact`, avoiding mismatches when metadata points to `ghcr.io` but the DPDY uses `registry.access.redhat.com`.
- **`RHDH_SKIP_PLUGIN_METADATA_INJECTION` is local-only**: This env var is now ignored in CI (`CI=true`). It was intended for local development opt-out only — in CI, metadata injection should always run to ensure consistent test behavior.
- **`RELEASE_BRANCH_NAME` required in CI for nightly**: When running nightly mode in CI, `RELEASE_BRANCH_NAME` must be set (exported by the OpenShift CI step registry). Locally it defaults to `main`.

## [1.1.39]

### Changed

- **Disable quickstart plugin by default**: The `red-hat-developer-hub-backstage-plugin-quickstart` plugin is now explicitly disabled in the base `dynamic-plugins.yaml` config. This prevents the quickstart popup from appearing on every RHDH launch during tests.

## [1.1.38]

### Added

- **Automatic workspace and project annotations**: All tests now automatically receive `workspace` and `project` annotations via a Playwright [automatic fixture](https://playwright.dev/docs/test-fixtures#automatic-fixtures). The workspace name is derived from `testDir` and the project name comes from the Playwright project configuration. No consumer changes required.

## [1.1.37]

### Added

- **JUnit reporter in base Playwright config**: All consuming workspaces now automatically generate `playwright-report/junit-results.xml` alongside the existing HTML and JSON reports.

## [1.1.36]

### Fixed

- **Resolve wrapper plugins from metadata in nightly mode**: When a plugin's metadata `spec.dynamicArtifact` is a wrapper path (`./dynamic-plugins/dist/...`) but the user's `dynamic-plugins.yaml` has a stale OCI ref, the resolver now uses the metadata path instead of passing through the stale ref. Previously, only OCI-based metadata artifacts were resolved — wrapper paths fell through unchanged, causing nightly tests to deploy with outdated OCI images instead of the bundled wrapper.

### Added

- **Plugin Metadata Resolution documentation**: New overlay reference page (`docs/overlay/reference/plugin-metadata-resolution.md`) with scenario tables showing how every plugin type resolves in PR check and nightly modes, config injection behavior with deep merge examples, and cross-workspace plugin handling.

## [1.1.35]

### Fixed

- **Resilient namespace deletion in TeardownReporter**: Retry once with 5s delay and catch errors to prevent cluster connectivity failures (e.g. DNS `EAI_AGAIN`) from crashing Playwright before it generates the HTML report.

## [1.1.34]

### Added

- **Diagnostic log collection on failure**: `collectDiagnosticLogs(namespace, outputDir?)` on `KubernetesClientHelper` captures comprehensive cluster state (events, pod status, deployments, statefulsets, routes, and per-container pod logs including init containers and previous restarts) to files under `node_modules/.cache/e2e-test-results/logs/<namespace>/`. Uses `kubectl` for cross-platform compatibility. Empty files (e.g. no previous logs) are not created.
- **TeardownReporter collects diagnostics on test failure**: When any test in a project fails, the teardown reporter automatically calls `collectDiagnosticLogs` before namespace deletion. Diagnostic collection runs on both CI and local; namespace deletion remains CI-only.
- **Per-container pod log collection**: Logs are collected per-container (init + app containers) instead of `--all-containers`, which fails entirely if any container hasn't started. Files saved to `pods/<pod-name>/<container-name>.log` and `pods/<pod-name>/<container-name>.previous.log`.

### Changed

- **TeardownReporter tracks test failures**: Added `_projectsWithFailures` set to track which projects had test failures, so diagnostic logs are only collected when needed.
- **TeardownReporter active on non-CI**: The reporter now processes `onTestEnd`/`onEnd` regardless of `CI` env var. Log collection runs always; namespace deletion is still gated on `CI=true`.

## [1.1.33]

### Added

- **Automatic Vault secret loading for local development**: Set `VAULT=1` or `VAULT=true` to automatically fetch secrets from HashiCorp Vault during global setup. Handles OIDC login, fetches global and per-workspace secrets, and injects them into `process.env`. Only secret key names are logged, never values. Configurable via `VAULT_ADDR` and `VAULT_BASE_PATH` env vars. Logs a Slack channel (`#rhdh-e2e-tests`) when permission is denied.

## [1.1.32]

### Fixed

- **Normalize `-dynamic` suffix in `extractPluginName`**: Plugins whose metadata `dynamicArtifact` is a local path (ending in `-dynamic`) were not matched during PR OCI resolution or config injection, because the metadata map key included the `-dynamic` suffix while OCI URL lookups did not. `extractPluginName` now strips the `-dynamic` suffix so local paths and OCI refs for the same logical plugin produce the same key. ([RHDHBUGS-2987](https://issues.redhat.com/browse/RHDHBUGS-2987))

## [1.1.31]

### Fixed

- **Replace `check_operator_status` with OLM label-based `wait_for_operator`**: `spec.displayName` varies across channels/versions, causing empty CSV matches and operator timeouts. Uses deterministic `operators.coreos.com/<package>.<namespace>` label selectors instead.
- **Add `startingCSV` pinning to `logic-operator.v1.37.2`**: Ensures the subscription installs the exact OSL version instead of whatever `stable` channel resolves to.
- **Add `prepack` lifecycle script**: Ensures `dist/` is built when the package is installed as a git dependency (Yarn 3 packs from source, skipping gitignored `dist/`).

## [1.1.30]

### Fixed

- **Revert `otplib` to 12.0.1**: Reverted otplib v13 upgrade due to breaking API changes affecting consumers. Kept at 12.0.1.

## [1.1.29]

### Changed

- **Pin all dependency versions**: Removed `^` range prefixes from all `dependencies` and `devDependencies` to use exact versions, preventing unexpected breaking changes from transitive updates. `peerDependencies` retain ranges for consumer flexibility.
- **Update all dependencies to latest versions**: Bumped all packages to their latest versions except `@keycloak/keycloak-admin-client` (pinned at 26.5.6 due to broken postinstall) and `otplib` (kept at 12.0.1 due to breaking API changes in v13). Notable major bumps: `eslint` 9→10, `@eslint/js` 9→10, `typescript` 5→6, `lint-staged` 15→16.
- **Update Yarn to 4.12.0**: Bumped `packageManager` from `yarn@3.8.7` to `yarn@4.12.0`.

### Fixed

- **Preserve error cause in re-thrown errors**: Added `{ cause: error }` to wrapped errors in `RHDHDeployment` and `KubernetesClientHelper` for better error chain traceability.
- **Use optional chaining in `APIHelper.deleteUserEntityFromAPI`**: Replaced verbose null check with optional chain (`r.metadata?.uid`).

## [1.1.28]

- **APIHelper.createGitHubRepoWithFile**: Ensure file creation happens after repository creation.

### Added

- **`GITHUB_API_ENDPOINTS.getOrg(owner)`**: Get GitHub organization
- **`GITHUB_API_ENDPOINTS.getRepo(owner, repo)`**: Get GitHub repository

## [1.1.27]

### Fixed

- **Pin `@keycloak/keycloak-admin-client` to 26.5.6**: Version 26.6.0 has a broken postinstall script that fails in CI environments with a `packageManager` field. Pinned to last known-good version.

## [1.1.26]

### Fixed

- **OSL operator switched to stable/logic-operator**: Switched from `alpha`/`logic-operator-rhel8` (legacy pre-1.37 package) to `stable`/`logic-operator` (GA package), matching the OS operator channel and avoiding version skew that caused Knative API incompatibilities.

## [1.1.25]

### Added

- **`UIhelper.dismissQuickstartIfVisible()`**: Optionally closes the RHDH quickstart drawer when its **Hide** control is visible, so e2e tests are not blocked by the overlay. Optional `waitHiddenMs` (default `5000`) controls how long to wait for the button to become hidden after click.

## [1.1.24]

### Added

- **Nightly E2E support with metadata-based OCI resolution**: `processPluginsForDeployment` resolves plugin packages to OCI refs using workspace metadata (`spec.dynamicArtifact`). Supports both nightly (metadata refs) and PR (`pr_` tags) flows automatically.
- **`generatePluginsFromMetadata`**: Auto-generates plugin entries from workspace metadata files when no user-provided `dynamic-plugins.yaml` exists.
- **`WorkspacePaths`**: New utility that resolves workspace config file paths relative to `e2e-tests/` directory.
- **Per-project namespace teardown**: `TeardownReporter` now deletes namespaces as soon as all tests in a project finish, freeing cluster resources early instead of waiting for the entire suite.

### Fixed

- **Route readiness race condition**: Added HTTP health check against the RHDH route after pod readiness, closing the gap between pod `Ready=True` and the OpenShift Router serving traffic.
- **Skip restart on fresh helm install**: `scaleDownAndRestart` is now only called on upgrades (existing deployment detected), avoiding unnecessary scale-down/up cycles on first install.
- **Boolean env var handling**: `CI`, `E2E_NIGHTLY_MODE`, and `RHDH_SKIP_PLUGIN_METADATA_INJECTION` now use strict comparison (`=== "true"`) instead of truthy checks, so `"false"` is no longer treated as `true`.
- **PR takes precedence over nightly mode**: `isNightlyJob()` returns `false` when `GIT_PR_NUMBER` is set, preventing broken combinations of PR images with nightly config.

## [1.1.23]

### Fixed

- Fixed popup flow for Keycloak sign in. Before, if the popup opened fast, the "popup" event could fire before the listener was attached resulting in test hanging and timeouts.

## [1.1.22]

### Added

- **disableWrappers option for rhdh.configure**: Allows listing plugins whose wrappers will be disabled in the dynamic plugins config to allow the use of PR images when a wrapper is enabled by default for the same plugin. This option is ignored if the `GIT_PR_NUMBER` environment variable is not set.

## [1.1.21]

### Fixed

- Updated occurrences of `BASE_URL` to `RHDH_BASE_URL`

## [1.1.20]

### Added

- **`OrchestratorPage`**: New page object for orchestrator e2e tests. Provides methods for selecting, running, and re-running Greeting and FailSwitch workflows, validating workflow table columns and row data, inspecting run details and status (Running / Completed / Failed), verifying all-runs filters and status icons, aborting running workflows, and checking entity-workflow integration (Workflows tab and linked workflow names). Exported from `@red-hat-developer-hub/e2e-test-utils/pages`.
- **`workflowsTable` locator helper**: Reusable Playwright locator for the workflows table, shared by `OrchestratorPage`.
- **`RbacApiHelper` — role & policy CRUD methods**: `createRoles(role)`, `getRoles()`, `updateRole(role, oldRole, newRole)`, and `createPolicies(policy)` join the existing delete helpers, giving full CRUD coverage for roles and policies.
- **`Role` interface**: Exported alongside `Policy` from `@red-hat-developer-hub/e2e-test-utils/helpers`.

## [1.1.19]

### Added

- **installOrchestrator(namespace?: string)**: Runs the orchestrator install script via a TypeScript wrapper; creates or reuses the given namespace (default `"orchestrator"`). Exported from `@red-hat-developer-hub/e2e-test-utils/orchestrator`.

## [1.1.18]

### Added

- **KeycloakHelper.createUsersAndGroups(realm: string, options?: { users?: KeycloakUserConfig[]; groups?: KeycloakGroupConfig[];})**: Create users and groups in a realm.
- **KeycloakHelper.deleteUsersAndGroups(realm: string, options?: { users?: Array<KeycloakUserConfig | string>; groups?: Array<KeycloakGroupConfig | string>;})**: Delete users and groups in a realm by their usernames / names or by their KeycloakConfigs. Intended for user and group cleanup in bulk.

### Fixed

- **KeycloakHelper.deleteUser** and **KeycloakHelper.deleteGroup**: Default Keycloak users/groups (see `DEFAULT_USERS` / `DEFAULT_GROUPS`) can no longer be deleted; attempting to delete them throws an error.

## [1.1.17]

### Added

- **KeycloakHelper.getGroupsOfUser(realm, username)**: Returns groups for a user in a realm; the user is resolved by `username` (id is resolved internally). Intended for e2e assertions that compare Backstage UI to Keycloak data (e.g. catalog users page).

## [1.1.16]

### Fixed

- **Duplicate plugin when no user `dynamic-plugins.yaml` (Keycloak auth, PR build)**: When the workspace had no `dynamic-plugins.yaml`, auto-generated config (with OCI URL) was merged with auth config (with local path). Because merge used exact `package` string match, the same plugin appeared twice and the backend failed with `ExtensionPoint with ID 'keycloak.transformer' is already registered`. The merge now uses a normalized plugin key so OCI and local path for the same logical plugin are deduplicated; the metadata-derived entry (e.g. OCI URL) wins.

## [1.1.15]

### Added

- **`RbacApiHelper`**: New HTTP client for the RHDH RBAC permission API (`/api/permission/`). Uses a static `build(token)` factory to asynchronously initialise a Playwright `APIRequestContext`. Provides `getPoliciesByRole()`, `getConditions()`, `getConditionsByRole()`, `deleteRole()`, `deletePolicy()`, and `deleteCondition()` for managing roles, policies, and conditional permission policies — primarily intended for `afterAll` cleanup. Exported from `@red-hat-developer-hub/e2e-test-utils/helpers`.
- **`AuthApiHelper`**: New helper for retrieving Backstage identity tokens from a running RHDH instance via the auth refresh endpoint (`/api/auth/{provider}/refresh`). Accepts an existing Playwright `Page` and exposes a single `getToken(provider?, environment?)` method. Defaults to the `oidc` provider and `production` environment. Typically used in `beforeAll` to obtain a token for `RbacApiHelper.build()`. Exported from `@red-hat-developer-hub/e2e-test-utils/helpers`.
- **`Response`** utility class (exported alongside `RbacApiHelper`): provides `Response.removeMetadataFromResponse(apiResponse)` to strip server-added `metadata` fields from policy arrays before passing them to delete endpoints.

## [1.1.14]

### Added

- **`deploy()` built-in protection**: `rhdh.deploy()` now automatically skips if the deployment already succeeded in the current test run. No code changes needed — existing `beforeAll` patterns work as before, but deployments are no longer repeated when Playwright restarts workers after test failures.
- **`test.runOnce(key, fn)`**: Execute any function exactly once per test run, even across worker restarts. Use for expensive pre-deploy operations (external services, setup scripts, data seeding) that `deploy()` alone doesn't cover. Safe to nest with `deploy()`'s built-in protection.
- **Teardown reporter**: Built-in Playwright reporter that automatically deletes Kubernetes namespaces after all tests complete. Active only in CI (`process.env.CI`).
- **`registerTeardownNamespace(projectName, namespace)`**: Register custom namespaces for automatic cleanup. Import from `@red-hat-developer-hub/e2e-test-utils/teardown`.

### Changed

- Namespace cleanup moved from worker fixture to teardown reporter to prevent premature deletion on test failures.

## [1.1.13]

### Added

- Support for GitHub authentication provider

### Changed

- `LoginHelper.loginAsGithubUser` now pulls default user credentials from the following vault keys: `VAULT_GH_USER_ID`, `VAULT_GH_USER_PASS`, `VAULT_GH_2FA_SECRET`
- `APIHelper.githubRequest` pulls default user token from vault key `VAULT_GITHUB_USER_TOKEN`

### Environment Variables

- `VAULT_GITHUB_OAUTH_OVERLAYS_APP_ID` - ID for GitHub OAuth application used as auth provider
- `VAULT_GITHUB_OAUTH_OVERLAYS_APP_SECRET`- Client secret for GitHub OAuth application
- `VAULT_GH_USER_ID` - GitHub user name
- `VAULT_GH_USER_PASS` - GitHub user password
- `VAULT_GH_2FA_SECRET` - GitHub user secret for 2 factor authentication
- `VAULT_GITHUB_USER_TOKEN` - Github user token

## [1.1.12]

### Changed

- **`deploy()` timeout is now configurable**: `deploy()` accepts an optional `{ timeout }` parameter to control the Playwright test timeout during deployment. Defaults to `600_000` (600s). Pass a custom number to override, `0` for no timeout (infinite), or `null` to skip setting the timeout entirely and let the consumer control it.

## [1.1.11]

### Added

- **`runQuietUnlessFailure()`**: New utility that captures command output silently on success and displays full output on failure for better debugging. Used in Keycloak deployment for `helm repo update` and `helm upgrade --install`.

## [1.1.10]

### Fixed

- **`plugins-list.yaml` parsing**: Parse as proper YAML instead of text splitting, correctly handling entries with build flags (e.g., `--embed-package`, `--suppress-native-package`) and YAML comments.

### Changed

- **Video recording**: Changed mode from `"on"` to `"retain-on-failure"` and reduced size from `1920x1080` to `1280x720` to save disk space.
- **Workers and retries**: Now configurable via `PLAYWRIGHT_WORKERS` (default: `"50%"`) and `PLAYWRIGHT_RETRIES` (default: `0`) environment variables.

## [1.1.9]

### Fixed

- **OCI URL replacement with user-provided `dynamic-plugins.yaml`**: When a workspace provides its own `dynamic-plugins.yaml`, plugin package paths were not replaced with OCI URLs for PR builds. Extracted shared `replaceWithOCIUrls()` function so both `generateDynamicPluginsConfigFromMetadata()` and `loadAndInjectPluginMetadata()` code paths now perform OCI replacement when `GIT_PR_NUMBER` is set.

## [1.1.8]

### Fixed

- Fixed namespace deletion race condition during test retries
- Improved 404 error detection for different Kubernetes client versions

### Changed

- Increased default timeouts (300s → 500s) and test timeout (600s)
- Reduced CI retries from 2 to 1
- Added pod diagnostics logging on timeout and periodic status updates

## [1.1.7]

### Fixed

- **Secrets with control characters**: Fixed `SyntaxError: Bad control character in string literal` when secrets contain newlines or special characters (e.g., GitHub App private keys)

### Dependencies

- Added `lodash.clonedeepwith@^4.5.0` for safe environment variable substitution

## [1.1.6]

### Added

- **"next" tag support**: Both Helm and Operator deployments now support `RHDH_VERSION=next`
  - Helm: Resolves "next" to semantic version by querying `rhdh-hub-rhel9` image tags
  - Operator: Uses `main` branch and `--next` flag instead of release branch

### Changed

- **Default values**: `RHDH_VERSION` defaults to `next` and `INSTALLATION_METHOD` defaults to `helm` when not set

### Environment Variables

- `RHDH_VERSION`: RHDH version to deploy (default: `next`)
- `INSTALLATION_METHOD`: Deployment method - `helm` or `operator` (default: `helm`)

## [1.1.5]

### Added

- **Plugin metadata auto-generation**: When `dynamic-plugins.yaml` doesn't exist, configuration is automatically generated from `metadata/*.yaml` files
- **OCI URL generation for PR builds**: When `GIT_PR_NUMBER` is set, local plugin paths are replaced with OCI URLs (e.g., `oci://ghcr.io/redhat-developer/rhdh-plugin-export-overlays/my-plugin:pr_1234__1.0.0`)
- Plugin metadata injection into existing `dynamic-plugins.yaml` configurations
- New utilities: `extractPluginName()`, `generatePluginsFromMetadata()`, `processPluginsForDeployment()`, `isNightlyJob()`
- **Early pod failure detection**: `waitForPodsWithFailureDetection()` in KubernetesClientHelper detects CrashLoopBackOff, ImagePullBackOff, init container failures, etc. within seconds instead of waiting for full timeout

### Changed

- Plugin versions for OCI URLs are fetched from source repo's `package.json` using `source.json` commit ref
- Metadata handling disabled for periodic builds (when `JOB_NAME` contains `periodic-`)
- Strict error handling for PR builds (fails if source files missing or fetch fails)
- Improved boxen formatting for YAML output
- RHDH and Keycloak deployments now use early failure detection for faster error reporting

### Environment Variables

- `GIT_PR_NUMBER`: Enables OCI URL generation for PR builds
- `RHDH_SKIP_PLUGIN_METADATA_INJECTION`: Disables all metadata handling

## [1.1.4]

### Fixed

- Keycloak: Use plain HTTP route to avoid certificate issues (#19)

### Security

- Bump `lodash` from 4.17.21 to 4.17.23
- Bump `tar` from 7.5.2 to 7.5.6

## [1.1.3]

### Added

- Comprehensive VitePress documentation site (#14)

### Fixed

- Corepack setup for Yarn 3 in CI workflow (#16)

## [1.1.2]

### Added

- Keycloak integration with modular auth configuration (#8)
- KeycloakHelper class for Keycloak deployment and management
- Support for guest and Keycloak authentication providers
- Automatic Keycloak deployment in global setup
- Default realm, client, groups, and users configuration
- Keycloak integration documentation (#9)

### Changed

- Improved RHDHDeployment class with `configure()` method
- Enhanced configuration merging for auth-specific configs
- Better environment variable handling

## [1.1.1]

### Added

- Playwright helpers: UIHelper, LoginHelper, APIHelper (#7)
- Page objects: CatalogPage, HomePage, CatalogImportPage, ExtensionsPage, NotificationPage

## [1.1.0]

### Added

- Initial release of `@red-hat-developer-hub/e2e-test-utils`
- RHDHDeployment class for RHDH deployment
- Playwright test fixtures (rhdh, uiHelper, loginHelper, baseURL)
- Base Playwright configuration with `defineConfig`
- KubernetesClientHelper for Kubernetes operations
- YAML merging utilities
- Environment variable substitution
- ESLint configuration factory
- TypeScript base configuration
- Support for Helm and Operator deployment methods

### Fixed

- Config file resolution for published package (#6)

## [1.0.0]

### Added

- Initial project setup
- Basic deployment functionality
- Playwright integration

---

## Migration Guides

### Migrating from 1.0.x to 1.1.x

1. **Update imports** - No changes required
2. **Configure authentication** - Use the new `auth` option:
   ```typescript
   await rhdh.configure({ auth: "keycloak" });
   ```
3. **Keycloak auto-deployment** - Keycloak is now automatically deployed unless `SKIP_KEYCLOAK_DEPLOYMENT=true`

### New Authentication Configuration

Before (1.0.x):

```typescript
// Manual Keycloak setup required
await rhdh.deploy();
```

After (1.1.x):

```typescript
// Keycloak is auto-deployed and configured
await rhdh.configure({ auth: "keycloak" });
await rhdh.deploy();
```
