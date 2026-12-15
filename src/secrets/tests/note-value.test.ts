/* eslint-disable playwright/expect-expect -- node:test assertions */

import assert from "node:assert/strict";
import test from "node:test";
import { stripTrailingLineEndings } from "../note-value.js";

test("keeps a value without trailing line endings", () => {
  assert.equal(stripTrailingLineEndings("value"), "value");
});

test("strips a trailing newline", () => {
  assert.equal(stripTrailingLineEndings("value\n"), "value");
});

test("strips a trailing CRLF", () => {
  assert.equal(stripTrailingLineEndings("value\r\n"), "value");
});

test("strips mixed trailing line endings", () => {
  assert.equal(stripTrailingLineEndings("value\r\n\n\r"), "value");
});

test("preserves interior newlines", () => {
  assert.equal(
    stripTrailingLineEndings("line one\nline two\n\n"),
    "line one\nline two",
  );
  assert.equal(
    stripTrailingLineEndings("line one\r\nline two"),
    "line one\r\nline two",
  );
});

test("keeps an empty string", () => {
  assert.equal(stripTrailingLineEndings(""), "");
});

test("strips a value made only of line endings", () => {
  assert.equal(stripTrailingLineEndings("\n\r\n\r"), "");
});

test("strips a long run of trailing line endings quickly", () => {
  const value = "a" + "\n".repeat(200_000) + "b" + "\n".repeat(200_000);
  const start = process.hrtime.bigint();

  const stripped = stripTrailingLineEndings(value);

  const elapsedMs = Number(process.hrtime.bigint() - start) / 1_000_000;
  assert.equal(stripped, "a" + "\n".repeat(200_000) + "b");
  assert.ok(elapsedMs < 1_000, `stripping took ${elapsedMs}ms`);
});
