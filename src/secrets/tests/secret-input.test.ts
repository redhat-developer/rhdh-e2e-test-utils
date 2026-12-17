/* eslint-disable playwright/expect-expect -- node:test assertions */

import assert from "node:assert/strict";
import test from "node:test";
import { Readable } from "node:stream";
import { readSecretInput, resolveSecretValue } from "../secret-input.js";

test("reads a UTF-8 file and reports its raw byte size", async () => {
  const result = await readSecretInput({
    fromFile: "synthetic.txt",
    readFile: async () => Buffer.from("line one\nline two\n", "utf8"),
  });

  assert.deepEqual(result, {
    value: "line one\nline two\n",
    byteLength: 18,
    storage: "attachment",
  });
});

test("reads stdin when selected and rejects a second input source", async () => {
  const result = await readSecretInput({
    fromStdin: true,
    stdin: Readable.from([Buffer.from("synthetic")]),
  });
  assert.equal(result.value, "synthetic");
  assert.equal(result.byteLength, 9);
  assert.equal(result.storage, "note");

  await assert.rejects(
    () =>
      readSecretInput({
        fromFile: "secret.txt",
        fromStdin: true,
        readFile: async () => Buffer.from("ignored"),
      }),
    /exactly one/i,
  );
});

test("returns stdin raw for the caller to normalize per target", async () => {
  const result = await readSecretInput({
    fromStdin: true,
    stdin: Readable.from([Buffer.from("synthetic\r\n")]),
  });

  assert.deepEqual(result, {
    value: "synthetic\r\n",
    byteLength: 11,
    storage: "note",
  });
});

test("accepts line-ending-only stdin raw and leaves normalization to the target", async () => {
  const result = await readSecretInput({
    fromStdin: true,
    stdin: Readable.from([Buffer.from("\n")]),
  });

  assert.deepEqual(result, {
    value: "\n",
    byteLength: 1,
    storage: "note",
  });
  assert.throws(() => resolveSecretValue(result, "note"), /allow-empty/i);
});

test("strips trailing line endings when resolving a note value", async () => {
  for (const suffix of ["\n", "\r\n", "\n\n"]) {
    const result = resolveSecretValue(
      {
        value: `synthetic${suffix}`,
        byteLength: Buffer.byteLength(`synthetic${suffix}`, "utf8"),
        storage: "note",
      },
      "note",
    );
    assert.deepEqual(result, {
      value: "synthetic",
      byteLength: 9,
      storage: "note",
    });
  }

  const multiline = resolveSecretValue(
    {
      value: "line one\nline two\n",
      byteLength: 18,
      storage: "note",
    },
    "note",
  );
  assert.equal(multiline.value, "line one\nline two");
});

test("keeps attachment values byte-exact", async () => {
  const file = await readSecretInput({
    fromFile: "secret.pem",
    readFile: async () => Buffer.from("-----BEGIN KEY-----\nkey\n", "utf8"),
  });

  assert.equal(file.value, "-----BEGIN KEY-----\nkey\n");
  assert.equal(file.storage, "attachment");
  assert.deepEqual(resolveSecretValue(file, "attachment"), {
    value: "-----BEGIN KEY-----\nkey\n",
    byteLength: 24,
    storage: "attachment",
  });
});

test("resolves the same input for either target form", async () => {
  const file = await readSecretInput({
    fromFile: "secret.txt",
    readFile: async () => Buffer.from("synthetic\n", "utf8"),
  });

  assert.deepEqual(resolveSecretValue(file, "note"), {
    value: "synthetic",
    byteLength: 9,
    storage: "note",
  });
  assert.deepEqual(resolveSecretValue(file, "attachment"), {
    value: "synthetic\n",
    byteLength: 10,
    storage: "attachment",
  });
});

test("requires explicit confirmation when the resolved value is empty", async () => {
  const lineEnding = {
    value: "\n",
    byteLength: 1,
    storage: "note" as const,
  };

  assert.throws(() => resolveSecretValue(lineEnding, "note"), /allow-empty/i);
  assert.deepEqual(resolveSecretValue(lineEnding, "note", true), {
    value: "",
    byteLength: 0,
    storage: "note",
  });

  assert.deepEqual(resolveSecretValue(lineEnding, "attachment"), {
    value: "\n",
    byteLength: 1,
    storage: "attachment",
  });

  assert.throws(
    () =>
      resolveSecretValue(
        { value: "", byteLength: 0, storage: "attachment" },
        "attachment",
      ),
    /allow-empty/i,
  );
  assert.deepEqual(
    resolveSecretValue(
      { value: "", byteLength: 0, storage: "attachment" },
      "attachment",
      true,
    ),
    { value: "", byteLength: 0, storage: "attachment" },
  );
});

test("rejects terminal stdin before waiting for input", async () => {
  let iterated = false;
  const terminalStdin = {
    isTTY: true,
    [Symbol.asyncIterator]() {
      iterated = true;
      return {
        next: async () => ({ done: true as const, value: undefined }),
      };
    },
  };

  await assert.rejects(
    () => readSecretInput({ fromStdin: true, stdin: terminalStdin }),
    /piped.*stdin|stdin.*piped/i,
  );
  assert.equal(iterated, false);
});

test("rejects missing input and invalid UTF-8", async () => {
  await assert.rejects(
    () => readSecretInput({ readFile: async () => Buffer.from("") }),
    /exactly one/i,
  );
  await assert.rejects(
    () =>
      readSecretInput({
        fromFile: "secret.txt",
        readFile: async () => Buffer.from([0xc3, 0x28]),
      }),
    /UTF-8/i,
  );
});

test("rejects an empty raw value unless allowEmpty is set", async () => {
  await assert.rejects(
    () =>
      readSecretInput({
        fromFile: "empty.txt",
        readFile: async () => Buffer.alloc(0),
      }),
    /allow-empty/i,
  );

  const result = await readSecretInput({
    fromFile: "empty.txt",
    allowEmpty: true,
    readFile: async () => Buffer.alloc(0),
  });

  assert.deepEqual(result, {
    value: "",
    byteLength: 0,
    storage: "attachment",
  });
  assert.throws(() => resolveSecretValue(result, "attachment"), /allow-empty/i);
});

test("preserves a UTF-8 BOM during validation", async () => {
  const result = await readSecretInput({
    fromFile: "bom.txt",
    readFile: async () => Buffer.from([0xef, 0xbb, 0xbf, 0x76]),
  });
  assert.equal(result.value, "\ufeffv");
  assert.equal(Buffer.byteLength(result.value, "utf8"), 4);
});
