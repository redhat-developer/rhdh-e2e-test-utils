import { describe, it } from "node:test";
import assert from "node:assert";
import { parseImageReference, setHelmImage } from "./image-reference.js";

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

describe("setHelmImage", () => {
  it("creates the image tree at top level", () => {
    const values: Record<string, unknown> = {};
    setHelmImage(values, {
      registry: "quay.io",
      repository: "rhdh/rhdh-hub",
      tag: "next",
    });
    assert.deepStrictEqual(values, {
      image: {
        registry: "quay.io",
        repository: "rhdh/rhdh-hub",
        tag: "next",
        digest: "",
      },
    });
  });

  it("keeps unrelated values in the same trees", () => {
    const values: Record<string, unknown> = {
      upstream: {
        ingress: { host: "rhdh.example.com" },
        backstage: { appConfig: { app: { title: "RHDH" } } },
      },
      extraEnvFrom: [{ secretRef: { name: "secrets" } }],
    };
    setHelmImage(values, {
      registry: "quay.io",
      repository: "rhdh/rhdh-hub",
      tag: "pr-1",
    });
    assert.deepStrictEqual(values, {
      upstream: {
        ingress: { host: "rhdh.example.com" },
        backstage: {
          appConfig: { app: { title: "RHDH" } },
        },
      },
      extraEnvFrom: [{ secretRef: { name: "secrets" } }],
      image: {
        registry: "quay.io",
        repository: "rhdh/rhdh-hub",
        tag: "pr-1",
        digest: "",
      },
    });
  });

  it("overrides an existing image tag but keeps its other fields", () => {
    const values: Record<string, unknown> = {
      image: {
        pullPolicy: "Always",
        tag: "old",
        digest: "sha256:" + "c".repeat(64),
      },
    };
    setHelmImage(values, {
      registry: "quay.io",
      repository: "rhdh/rhdh-hub",
      tag: "new",
    });
    assert.deepStrictEqual(values, {
      image: {
        pullPolicy: "Always",
        tag: "new",
        registry: "quay.io",
        repository: "rhdh/rhdh-hub",
        digest: "",
      },
    });
  });

  it("adds a digest without dropping the existing tag", () => {
    const values: Record<string, unknown> = {
      image: { tag: "next" },
    };
    setHelmImage(values, {
      registry: "quay.io",
      repository: "rhdh/rhdh-hub",
      digest: "sha256:" + "b".repeat(64),
    });
    const image = values.image as Record<string, unknown>;
    assert.strictEqual(image.tag, "next");
    assert.strictEqual(image.digest, "sha256:" + "b".repeat(64));
  });

  it("clears digest for tag-only overrides", () => {
    const values: Record<string, unknown> = {
      image: {
        registry: "quay.io",
        repository: "rhdh-community/rhdh",
        tag: "next",
        digest: DIGEST,
      },
    };
    setHelmImage(values, {
      registry: "quay.io",
      repository: "rhdh/rhdh-hub",
      tag: "pr-5699",
    });
    const image = values.image as Record<string, unknown>;
    assert.deepStrictEqual(image.digest, "");
    assert.strictEqual(image.tag, "pr-5699");
  });

  it("keeps both tag and digest when both are set", () => {
    const values: Record<string, unknown> = {};
    setHelmImage(values, {
      registry: "quay.io",
      repository: "rhdh/rhdh-hub",
      tag: "pr-5699",
      digest: DIGEST,
    });
    assert.deepStrictEqual(values, {
      image: {
        registry: "quay.io",
        repository: "rhdh/rhdh-hub",
        tag: "pr-5699",
        digest: DIGEST,
      },
    });
  });
});
