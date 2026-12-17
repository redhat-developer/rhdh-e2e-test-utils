import { describe, it } from "node:test";
import assert from "node:assert";
import { parseImageReference } from "./image-reference.js";

const DIGEST = "sha256:" + "a".repeat(64);

describe("parseImageReference", () => {
  it("splits registry, repository and tag", () => {
    assert.deepStrictEqual(
      parseImageReference("quay.io/rhdh-community/rhdh:pr-5699-be9a90d5"),
      {
        registry: "quay.io",
        repository: "rhdh-community/rhdh",
        tag: "pr-5699-be9a90d5",
      },
    );
  });

  it("supports a registry port and nested repositories", () => {
    assert.deepStrictEqual(
      parseImageReference("localhost:5000/rhdh/rhdh-hub:next"),
      { registry: "localhost:5000", repository: "rhdh/rhdh-hub", tag: "next" },
    );
  });

  it("parses a digest reference", () => {
    assert.deepStrictEqual(
      parseImageReference(`quay.io/rhdh-community/rhdh@${DIGEST}`),
      {
        registry: "quay.io",
        repository: "rhdh-community/rhdh",
        digest: DIGEST,
      },
    );
  });

  it("parses a reference with both a tag and a digest", () => {
    assert.deepStrictEqual(
      parseImageReference(`quay.io/rhdh-community/rhdh:pr-5699@${DIGEST}`),
      {
        registry: "quay.io",
        repository: "rhdh-community/rhdh",
        tag: "pr-5699",
        digest: DIGEST,
      },
    );
  });

  it("trims surrounding whitespace", () => {
    assert.deepStrictEqual(
      parseImageReference("  quay.io/rhdh/rhdh-hub:2.2  "),
      { registry: "quay.io", repository: "rhdh/rhdh-hub", tag: "2.2" },
    );
  });

  it("rejects an empty value", () => {
    assert.throws(() => parseImageReference("   "), /RHDH_IMAGE is empty/);
  });

  it("rejects a reference without a tag or digest", () => {
    assert.throws(
      () => parseImageReference("quay.io/rhdh-community/rhdh"),
      /must include a tag or a digest/,
    );
  });

  it("rejects a malformed digest", () => {
    assert.throws(
      () => parseImageReference("quay.io/rhdh/rhdh-hub@sha256:nothex"),
      /digest must be/,
    );
  });

  it("rejects a reference without a registry", () => {
    assert.throws(
      () => parseImageReference("rhdh-community/rhdh:next"),
      /registry looks invalid/,
    );
  });
});
