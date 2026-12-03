/* eslint-disable @typescript-eslint/naming-convention, playwright/expect-expect -- mock environment keys and node:test assertions */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

const digest = `sha256:${"0".repeat(64)}`;
const csv = "logic-operator.v1.2.3";

function candidateInstaller(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "osl-install-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(
    join(dir, "oc"),
    String.raw`#!/bin/bash
set -eu
echo "$*" >> "$MOCK_DIR/calls"
case "$*" in
  whoami) echo tester ;;
  *"get catalogsource "*) echo '{"status":{"connectionState":{"lastObservedState":"READY"}}}' ;;
  *"create -f -") cat > "$MOCK_DIR/subscription" ;;
  *"get subscription logic-operator-rhel8 "*) ;;
  *"get subscription serverless-operator "*json)
    echo '{"spec":{"name":"serverless-operator","channel":"stable","source":"redhat-operators","sourceNamespace":"openshift-marketplace","installPlanApproval":"Automatic"}}' ;;
  *"get subscription serverless-operator "*installedCSV*) echo serverless-operator.v1.0 ;;
  *"get subscription logic-operator "*installedCSV*)
    if [[ -f "$MOCK_DIR/approved" ]]; then echo "$LOGIC_OPERATOR_STARTING_CSV"; fi ;;
  *"get subscription logic-operator "*installPlanRef*) echo plan-candidate ;;
  *"get subscription logic-operator "*json)
    if [[ -f "$MOCK_DIR/subscription" ]]; then
      source=osl-rc-logic
      [[ "$CASE" != mismatch ]] || source=redhat-operators
      jq -n --arg source "$source" --arg csv "$LOGIC_OPERATOR_STARTING_CSV"         '{spec:{name:"logic-operator", channel:"candidate", source:$source, sourceNamespace:"openshift-marketplace", installPlanApproval:"Manual", startingCSV:$csv}}'
    fi ;;
  *"get installplan plan-candidate "*)
    other=serverless-operator.v1.0
    [[ "$CASE" != unrelated ]] || other=unrelated-operator.v1.0
    jq -n --arg csv "$LOGIC_OPERATOR_STARTING_CSV" --arg other "$other"       '{spec:{approved:false, clusterServiceVersionNames:[$csv,$other]}}' ;;
  *"patch installplan plan-candidate "*) touch "$MOCK_DIR/approved" ;;
  *"get csv serverless-operator.v1.0 "*) echo '{"status":{"phase":"Succeeded"}}' ;;
  *"get csv "${csv}" "*)
    image="registry.example/logic@$LOGIC_OPERATOR_IMAGE_DIGEST"
    [[ "$CASE" != digest ]] || image="registry.example/logic:latest"
    jq -n --arg image "$image" '{status:{phase:"Succeeded"},spec:{install:{spec:{deployments:[{spec:{template:{spec:{containers:[{image:$image}]}}}}]}}}}' ;;
  *) echo "Unexpected oc call: $*" >&2; exit 2 ;;
esac
`,
    { mode: 0o700 },
  );
  return {
    calls: () => readFileSync(join(dir, "calls"), "utf-8"),
    manifest: () => readFileSync(join(dir, "subscription"), "utf-8"),
    run: (scenario = "candidate") =>
      spawnSync(
        "bash",
        [
          join(import.meta.dirname, "install-orchestrator.sh"),
          "--install-logic-candidate",
        ],
        {
          encoding: "utf-8",
          timeout: 5000,
          env: {
            ...process.env,
            ...{
              PATH: `${dir}:${process.env.PATH}`,
              MOCK_DIR: dir,
              CASE: scenario,
              LOGIC_OPERATOR_SOURCE: "osl-rc-logic",
              LOGIC_OPERATOR_CHANNEL: "candidate",
              LOGIC_OPERATOR_STARTING_CSV: csv,
              LOGIC_OPERATOR_IMAGE_DIGEST: digest,
            },
          },
        },
      ),
  };
}

test("installs the exact candidate and does not approve a plan again on retry", (t) => {
  const installer = candidateInstaller(t);
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = installer.run();
    assert.equal(result.status, 0, result.stderr);
  }
  assert.match(installer.manifest(), /installPlanApproval: Manual/);
  assert.match(installer.manifest(), /startingCSV: logic-operator\.v1\.2\.3/);
  assert.equal((installer.calls().match(/patch installplan/g) ?? []).length, 1);
});

test("does not approve a plan for an unrelated operator or a different source", (t) => {
  for (const scenario of ["unrelated", "mismatch"]) {
    const installer = candidateInstaller(t);
    const result = installer.run(scenario);
    assert.equal(result.status, 1, result.stderr);
    assert.match(
      result.stderr,
      /refusing to approve InstallPlan|does not have the requested/,
    );
    assert.doesNotMatch(installer.calls(), /patch installplan/);
  }
});

test("rejects an installed CSV with the wrong operator image digest", (t) => {
  const result = candidateInstaller(t).run("digest");
  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
    /does not contain the expected operator image digest/,
  );
});
