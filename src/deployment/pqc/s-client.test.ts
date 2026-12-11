import { describe, it } from "node:test";
import assert from "node:assert";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  getRhdhPodName,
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

/**
 * Stand-in for `oc get pod -l <selector>`. `ocBin()` honours OC_PATH, so the
 * helper runs against this script instead of a cluster.
 */
function fakeOc(script: string): string {
  const path = join(mkdtempSync(join(tmpdir(), "pqc-oc-")), "oc");
  writeFileSync(path, `#!/bin/sh\n${script}\n`);
  chmodSync(path, 0o755);
  return path;
}

function withFakeOc(script: string, run: () => void): void {
  // The stand-in is a POSIX shell script; Windows has no /bin/sh.
  if (process.platform === "win32") {
    return;
  }

  const previous = process.env.OC_PATH;
  process.env.OC_PATH = fakeOc(script);
  try {
    run();
  } finally {
    if (previous === undefined) {
      delete process.env.OC_PATH;
    } else {
      process.env.OC_PATH = previous;
    }
  }
}

/** Reads the `-l` argument out of the argv the helper builds. */
const SELECTOR_FROM_ARGV = `
sel=""; prev=""
for a in "$@"; do
  if [ "$prev" = "-l" ]; then sel="$a"; fi
  prev="$a"
done
`;

describe("getRhdhPodName", () => {
  it("tries the operator selector when the helm selector matches no pod", () => {
    withFakeOc(
      `${SELECTOR_FROM_ARGV}
if [ "$sel" = "app.kubernetes.io/name=developer-hub" ]; then
  exit 0
fi
echo backstage-developer-hub-7d9f`,
      () => {
        assert.strictEqual(
          getRhdhPodName("orchestrator"),
          "backstage-developer-hub-7d9f",
        );
      },
    );
  });

  it("surfaces an oc failure instead of reporting a missing hub pod", () => {
    withFakeOc(
      `${SELECTOR_FROM_ARGV}
echo "error: connection refused" >&2
exit 1`,
      () => {
        assert.throws(
          () => getRhdhPodName("orchestrator"),
          /connection refused/u,
        );
      },
    );
  });

  it("names both selectors when no hub pod exists", () => {
    withFakeOc("exit 0", () => {
      assert.throws(
        () => getRhdhPodName("orchestrator"),
        /No RHDH hub pod found in orchestrator \(tried selectors: .+, .+\)/u,
      );
    });
  });
});
