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
logic_name=logic-operator
case "$CASE" in renamed|mismatch|duplicate) logic_name=my-logic ;; esac
serverless='{"metadata":{"name":"serverless-operator"},"spec":{"name":"serverless-operator","channel":"stable","source":"redhat-operators","sourceNamespace":"openshift-marketplace","installPlanApproval":"Automatic"}}'
logic=""
if [[ "$logic_name" != logic-operator || -f "$MOCK_DIR/subscription" ]]; then
  source=osl-rc-logic
  [[ "$CASE" != mismatch ]] || source=redhat-operators
  logic=$(jq -n --arg name "$logic_name" --arg source "$source" --arg csv "$LOGIC_OPERATOR_STARTING_CSV" '{metadata:{name:$name},spec:{name:"logic-operator",channel:"candidate",source:$source,sourceNamespace:"openshift-marketplace",installPlanApproval:"Manual",startingCSV:$csv}}')
fi
case "$*" in
  whoami) echo tester ;;
  "get subscription serverless-operator -n openshift-operators"|"get subscription logic-operator -n openshift-operators") ;;
  "get csv -n openshift-operators -l operators.coreos.com/"*) echo Succeeded ;;
  "get crd sonataflows.sonataflow.org"|"get namespace orchestrator") ;;
  "config set-context --current --namespace=orchestrator") exit 1 ;;
  *"get catalogsource "*) echo '{"status":{"connectionState":{"lastObservedState":"READY"}}}' ;;
  *"create -f -") cat > "$MOCK_DIR/subscription" ;;
  *"get subscription logic-operator-rhel8 "*) ;;
  *"get subscriptions -o json")
    {
      printf '%s\n' "$serverless" "$logic"
      if [[ "$CASE" == legacy-renamed ]]; then
        echo '{"metadata":{"name":"my-legacy-logic"},"spec":{"name":"logic-operator-rhel8"}}'
      fi
      if [[ "$CASE" == duplicate ]]; then jq '.metadata.name = "other-logic"' <<< "$logic"; fi
    } | jq -s '{items:.}'
    ;;
  *"get subscription serverless-operator "*json) echo "$serverless" ;;
  *"get subscription serverless-operator "*installedCSV*) echo serverless-operator.v1.0 ;;
  *"get subscription $logic_name "*installedCSV*)
    if [[ "$CASE" == transient && ! -f "$MOCK_DIR/status-failed" ]]; then
      touch "$MOCK_DIR/status-failed"
      exit 1
    fi
    if [[ -f "$MOCK_DIR/approved" ]]; then echo "$LOGIC_OPERATOR_STARTING_CSV"; fi ;;
  *"get subscription $logic_name "*installPlanRef*) echo plan-candidate ;;
  *"get subscription $logic_name "*json) echo "$logic" ;;
  *"get subscription logic-operator "*json) ;;
  *"get installplan plan-candidate "*)
    other=serverless-operator.v1.0
    [[ "$CASE" != unrelated ]] || other=unrelated-operator.v1.0
    jq -n --arg csv "$LOGIC_OPERATOR_STARTING_CSV" --arg other "$other"       '{spec:{approved:false, clusterServiceVersionNames:[$csv,$other]}}' ;;
  *"patch installplan plan-candidate "*) touch "$MOCK_DIR/approved" ;;
  *"get csv serverless-operator.v1.0 "*) echo '{"status":{"phase":"Succeeded"}}' ;;
  *"get csv "${csv}" "*)
    image="registry.example/logic@$LOGIC_OPERATOR_IMAGE_DIGEST"
    [[ "$CASE" != digest ]] || image="registry.example/logic:latest"
    sidecar="registry.example/proxy:latest"
    if [[ "$CASE" == sidecar-digest ]]; then
      image="registry.example/logic:latest"
      sidecar="registry.example/proxy@$LOGIC_OPERATOR_IMAGE_DIGEST"
    fi
    jq -n --arg image "$image" --arg sidecar "$sidecar" '{status:{phase:"Succeeded"},spec:{install:{spec:{deployments:[{spec:{template:{spec:{containers:[{name:"manager",image:$image},{name:"kube-rbac-proxy",image:$sidecar}]}}}}]}}}}' ;;
  *) echo "Unexpected oc call: $*" >&2; exit 2 ;;
esac
`,
    { mode: 0o700 },
  );
  writeFileSync(join(dir, "sleep"), "#!/bin/bash\nexit 0\n", { mode: 0o700 });
  return {
    calls: () => readFileSync(join(dir, "calls"), "utf-8"),
    manifest: () => readFileSync(join(dir, "subscription"), "utf-8"),
    run: (
      scenario = "candidate",
      args = ["--install-logic-candidate"],
      env: NodeJS.ProcessEnv = {},
    ) =>
      spawnSync(
        "bash",
        [join(import.meta.dirname, "install-orchestrator.sh"), ...args],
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
            ...env,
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

test("does not approve a plan for an unrelated operator", (t) => {
  const installer = candidateInstaller(t);
  const result = installer.run("unrelated");
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /refusing to approve InstallPlan/);
  assert.doesNotMatch(installer.calls(), /patch installplan/);
});

test("rejects an installed CSV with the wrong operator image digest", (t) => {
  const result = candidateInstaller(t).run("digest");
  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
    /does not contain the expected operator image digest/,
  );
});

test("rejects a digest that matches only a sidecar", (t) => {
  const result = candidateInstaller(t).run("sidecar-digest");
  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
    /does not contain the expected operator image digest/,
  );
});

test("reuses a matching Logic Subscription with a different resource name", (t) => {
  const installer = candidateInstaller(t);
  const result = installer.run("renamed");
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /Installed Subscription openshift-operators\/my-logic/,
  );
  assert.doesNotMatch(installer.calls(), /create -f -/);
});

test("does not create or approve a Logic Subscription when the package conflicts", (t) => {
  for (const scenario of ["mismatch", "duplicate"]) {
    const installer = candidateInstaller(t);
    const result = installer.run(scenario);
    assert.equal(result.status, 1, result.stderr);
    assert.match(
      result.stderr,
      /does not have the requested|multiple Subscriptions/,
    );
    assert.doesNotMatch(installer.calls(), /create -f -|patch installplan/);
  }
});

test("rejects the legacy Logic package regardless of Subscription name", (t) => {
  const installer = candidateInstaller(t);
  const result = installer.run("legacy-renamed");
  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
    /cannot install the Logic candidate alongside logic-operator-rhel8/,
  );
  assert.doesNotMatch(installer.calls(), /create -f -|patch installplan/);
});

test("retries a failed installed CSV lookup before reading the plan", (t) => {
  const installer = candidateInstaller(t);
  const result = installer.run("transient");
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    installer.calls(),
    /installedCSV[^\n]*\n[^\n]*installedCSV[^\n]*\n[^\n]*installPlanRef/,
  );
});

test("optional candidate settings alone do not switch a GA install into candidate mode", (t) => {
  for (const [channel, imageDigest] of [
    ["candidate", ""],
    ["", digest],
  ]) {
    const installer = candidateInstaller(t);
    const result = installer.run("ga", ["orchestrator"], {
      LOGIC_OPERATOR_SOURCE: "",
      LOGIC_OPERATOR_STARTING_CSV: "",
      LOGIC_OPERATOR_CHANNEL: channel,
      LOGIC_OPERATOR_IMAGE_DIGEST: imageDigest,
    });
    assert.match(result.stderr, /Failed to set context/);
    assert.doesNotMatch(
      installer.calls(),
      /get catalogsource|patch installplan/,
    );
  }
});
