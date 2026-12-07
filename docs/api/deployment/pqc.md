# PQC TLS helpers

Verify a TLS 1.3 handshake **from inside the RHDH hub pod** against an in-cluster
Service (east-west traffic, TLS terminated by the peer's OpenSSL, not by a Route).

Import from `@red-hat-developer-hub/e2e-test-utils/pqc`.

## `TLS_GROUPS`

| Key       | Value          |
| --------- | -------------- |
| `classical` | `X25519`     |
| `hybrid`    | `X25519MLKEM768` |

## `runOpensslSClientFromRhdhPod(options)`

| Option    | Type             | Notes                                                     |
| --------- | ---------------- | --------------------------------------------------------- |
| `namespace` | `string`       | Namespace the RHDH hub pod runs in                       |
| `host`      | `string`         | Service DNS name, e.g. `kafka-pq.<ns>.svc.cluster.local` |
| `port`      | `number`         | Required: TLS terminates in the peer pod, not on a Route |
| `group`     | `TlsGroup`       | `TLS_GROUPS.hybrid` or `TLS_GROUPS.classical`            |
| `method`    | `DeploymentMethod` | Optional. Pass `rhdh.deploymentConfig.method` so the operator hub-pod label is used when the install method comes from `configure({ method })` rather than `INSTALLATION_METHOD`. Falls back to `INSTALLATION_METHOD`, then to probing both selectors. |

Returns `OpensslSClientResult`:

| Field              | Meaning                                  |
| ------------------ | ---------------------------------------- |
| `raw`              | Full `s_client` output                   |
| `protocol`         | e.g. `TLSv1.3`                           |
| `negotiatedGroup`  | `Negotiated TLS1.3 group:` line          |
| `peerTempKey`      | `Peer Temp Key:` line                    |
| `verifyReturnCode` | `Verify return code:` line               |
| `hasHandshakeError`| True when the handshake failed or never completed |

The hub pod is found by label for both installs: Helm
(`app.kubernetes.io/name=developer-hub`) and Operator
(`rhdh.redhat.com/app=backstage-developer-hub`).

`runOpensslSClientFromRhdhPod()` throws when the pod cannot be found or the
command cannot be run. Only genuine `s_client` output is parsed as a handshake
result, so a caller that checks `!hasHandshakeError` cannot record a handshake
that never happened.

## `parseOpensslSClientOutput(raw)`

Turns saved `s_client` output into an `OpensslSClientResult`.

## `resolvedKeyExchangeGroup(result)`

Returns the negotiated key-exchange name, falling back to the peer temp key when
the peer does not report a negotiated group.

## Example

```ts
import { expect } from "@red-hat-developer-hub/e2e-test-utils/test";
import {
  TLS_GROUPS,
  resolvedKeyExchangeGroup,
  runOpensslSClientFromRhdhPod,
} from "@red-hat-developer-hub/e2e-test-utils/pqc";

const tls = runOpensslSClientFromRhdhPod({
  namespace: rhdh.deploymentConfig.namespace,
  host: `kafka-pq.${rhdh.deploymentConfig.namespace}.svc.cluster.local`,
  port: 9093,
  group: TLS_GROUPS.hybrid,
  method: rhdh.deploymentConfig.method,
});

expect(tls.hasHandshakeError).toBe(false);
expect(tls.protocol).toMatch(/TLSv1\.3/iu);
expect(resolvedKeyExchangeGroup(tls)?.toLowerCase()).toBe(
  TLS_GROUPS.hybrid.toLowerCase(),
);
```
