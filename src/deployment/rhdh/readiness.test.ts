import { describe, it } from "node:test";
import assert from "node:assert";
import {
  APP_ROOT_ELEMENT,
  routeCheckTimeoutMs,
  servesApp,
} from "./readiness.js";

describe("servesApp", () => {
  const shell = `<html><body>${APP_ROOT_ELEMENT}</div></body></html>`;

  it("accepts a successful response carrying the app root element", () => {
    assert.strictEqual(servesApp(true, shell), true);
  });

  it("rejects a successful response that is not the app", () => {
    assert.strictEqual(
      servesApp(true, "<html>Application is not available</html>"),
      false,
    );
  });

  it("rejects an error response even when it carries the element", () => {
    assert.strictEqual(servesApp(false, shell), false);
  });
});

describe("routeCheckTimeoutMs", () => {
  it("has no deadline of its own without an explicit timeout", () => {
    assert.strictEqual(routeCheckTimeoutMs(undefined, 900_000), 0);
  });

  it("gives the route check what the pod wait left", () => {
    assert.strictEqual(routeCheckTimeoutMs(500, 200_000), 300_000);
  });

  it("keeps a floor when the pod wait used the whole timeout", () => {
    assert.strictEqual(routeCheckTimeoutMs(500, 499_000), 30_000);
  });
});
