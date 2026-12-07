import { describe, it } from "node:test";
import assert from "node:assert";
import {
  parseOpensslSClientOutput,
  resolvedKeyExchangeGroup,
} from "./s-client.js";

const HYBRID_OK = `CONNECTED[000]
---
Certificate chain
 0 s:CN=localhost
---
Protocol: TLSv1.3
Negotiated TLS1.3 group: X25519MLKEM768
Peer Temp Key: X25519, 253 bits
---
Verify return code: 0 (ok)
---`;

const CLASSICAL_OK = `CONNECTED[000]
---
Certificate chain
 0 s:CN=localhost
---
Protocol: TLSv1.3
Peer Temp Key: X25519, 253 bits
---
Verify return code: 0 (ok)
---`;

const HANDSHAKE_FAILED = `CONNECTED[000]
---
Protocol: TLSv1.3
error:10000066:SSL routines:SSL_CONNECT:handshake failure
Verify return code: 0 (ok)
---`;

describe("parseOpensslSClientOutput", () => {
  it("reads the negotiated hybrid group from a successful handshake", () => {
    const result = parseOpensslSClientOutput(HYBRID_OK);
    assert.strictEqual(result.protocol, "TLSv1.3");
    assert.strictEqual(result.negotiatedGroup, "X25519MLKEM768");
    assert.strictEqual(result.hasHandshakeError, false);
    assert.strictEqual(resolvedKeyExchangeGroup(result), "X25519MLKEM768");
  });

  it("falls back to the peer temp key for a classical group", () => {
    const result = parseOpensslSClientOutput(CLASSICAL_OK);
    assert.strictEqual(result.negotiatedGroup, undefined);
    assert.strictEqual(result.hasHandshakeError, false);
    assert.strictEqual(resolvedKeyExchangeGroup(result), "X25519");
  });

  it("flags handshake errors", () => {
    const result = parseOpensslSClientOutput(HANDSHAKE_FAILED);
    assert.strictEqual(result.hasHandshakeError, true);
  });

  it("treats output without a protocol line as a failed handshake", () => {
    const result = parseOpensslSClientOutput(
      "error: unable to find pod: no resources found",
    );
    assert.strictEqual(result.protocol, undefined);
    assert.strictEqual(result.hasHandshakeError, true);
  });
});
