import assert from "node:assert/strict";
import { test } from "node:test";
import { KubeConfig } from "@kubernetes/client-node";
import type { Suite } from "@playwright/test/reporter";
import { KubernetesClientHelper } from "../utils/kubernetes-client.js";
import TeardownReporter from "./teardown-reporter.js";

// eslint-disable-next-line playwright/expect-expect -- node:test assertions
test("keeps namespaces on request without skipping failure diagnostics", async (t) => {
  for (const key of ["CI", "E2E_KEEP_NAMESPACES"]) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  process.env.CI = "true";
  t.mock.method(KubeConfig.prototype, "loadFromDefault", () => {});
  t.mock.method(KubeConfig.prototype, "makeApiClient", () => ({}));
  const collect = t.mock.method(
    KubernetesClientHelper.prototype,
    "collectDiagnosticLogs",
    async () => {},
  );
  const remove = t.mock.method(
    KubernetesClientHelper.prototype,
    "deleteNamespace",
    async () => {},
  );
  const suite = {
    allTests: () => [{ parent: { project: () => ({ name: "orchestrator" }) } }],
  } as Suite;

  process.env.E2E_KEEP_NAMESPACES = "true";
  const keepReporter = new TeardownReporter();
  keepReporter.onBegin(undefined, suite);
  await keepReporter.onEnd();
  assert.equal(collect.mock.callCount(), 1);
  assert.equal(remove.mock.callCount(), 0);

  delete process.env.E2E_KEEP_NAMESPACES;
  const defaultReporter = new TeardownReporter();
  defaultReporter.onBegin(undefined, suite);
  await defaultReporter.onEnd();
  assert.equal(remove.mock.callCount(), 1);
});
