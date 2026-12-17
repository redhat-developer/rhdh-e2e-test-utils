/* eslint-disable @typescript-eslint/naming-convention, playwright/expect-expect, playwright/no-conditional-in-test -- node:test fixtures model CLI and environment keys */

import assert from "node:assert/strict";
import test from "node:test";
import { BitwardenClient, type BitwardenCommandRunner } from "../bitwarden.js";
import type { ExpandedSecretSelector } from "../config.js";

const selectors: ExpandedSecretSelector[] = [
  {
    prefix: "global/",
    optional: false,
    destination: {
      kind: "environment",
      stripPrefix: "global/",
      requirePrefix: "VAULT_",
      keyTransform: "legacy-env",
    },
  },
  {
    prefix: "workspaces/backstage/",
    optional: true,
    destination: {
      kind: "environment",
      stripPrefix: "workspaces/backstage/",
      requirePrefix: "VAULT_",
      keyTransform: "legacy-env",
    },
  },
];

function result(stdout = "", status = 0) {
  return { status, stdout, stderr: status === 0 ? "" : "synthetic failure" };
}

test("requires an unlocked BW_SESSION before any Bitwarden command", async () => {
  let called = false;
  const runner: BitwardenCommandRunner = async () => {
    called = true;
    return result();
  };

  await assert.rejects(
    () =>
      new BitwardenClient({
        env: { PATH: "/bin" },
        runner,
      }).read("rhdh-plugin-export-overlays", selectors),
    /BW_SESSION.*unlocked/i,
  );
  assert.equal(called, false);
});

test("rejects the denied AWS collection before any Bitwarden command", async () => {
  let called = false;
  const runner: BitwardenCommandRunner = async () => {
    called = true;
    return result();
  };

  await assert.rejects(
    () =>
      new BitwardenClient({
        env: { BW_SESSION: "synthetic-session" },
        runner,
      }).read("rhdh-aws-credentials" as never, [selectors[0]!]),
    /rhdh-aws-credentials.*Bitwarden/i,
  );
  assert.equal(called, false);
});

test("syncs and reads only exact-prefix items from the selected collection", async () => {
  const calls: Array<{ args: readonly string[]; env?: NodeJS.ProcessEnv }> = [];
  const runner: BitwardenCommandRunner = async (_command, args, options) => {
    calls.push({ args, env: options?.env });
    if (args[0] === "--version") return result("2026.5.0\n");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[0] === "list" && args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "other-collection",
            name: "Other",
            organizationId: "other-org",
          },
          {
            id: "collection-id",
            name: "Rhdh Plugin Export Overlays Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[0] === "list" && args[1] === "items") {
      assert.deepEqual(args.slice(0, 4), [
        "list",
        "items",
        "--collectionid",
        "collection-id",
      ]);
      return result(
        JSON.stringify(
          args.at(-1) === "global/"
            ? [{ id: "global-id" }, { id: "false-positive" }]
            : [{ id: "workspace-id" }],
        ),
      );
    }
    if (args[0] === "get" && args[1] === "item" && args[2] === "global-id") {
      return result(
        JSON.stringify({
          id: "global-id",
          name: "global/VAULT_GITHUB_TOKEN",
          notes: "synthetic-token",
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
        }),
      );
    }
    if (
      args[0] === "get" &&
      args[1] === "item" &&
      args[2] === "false-positive"
    ) {
      return result(
        JSON.stringify({
          id: "false-positive",
          name: "global-other/VAULT_NOT_SELECTED",
          notes: "not-selected",
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
        }),
      );
    }
    if (args[0] === "get" && args[1] === "item" && args[2] === "workspace-id") {
      return result(
        JSON.stringify({
          id: "workspace-id",
          name: "workspaces/backstage/VAULT_GH_USER_ID",
          notes: "synthetic-user",
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
        }),
      );
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };

  const secrets = await new BitwardenClient({
    env: { BW_SESSION: "synthetic-session", PATH: "/bin" },
    runner,
  }).read("rhdh-plugin-export-overlays", selectors);

  assert.deepEqual(secrets, [
    {
      id: "global-id",
      name: "global/VAULT_GITHUB_TOKEN",
      value: "synthetic-token",
      selector: selectors[0],
    },
    {
      id: "workspace-id",
      name: "workspaces/backstage/VAULT_GH_USER_ID",
      value: "synthetic-user",
      selector: selectors[1],
    },
  ]);
  assert.equal(calls[0]?.args[0], "--version");
  assert.equal(
    calls.every((call) => call.env?.BW_SESSION === "synthetic-session"),
    true,
  );
});

test("reads complete list results without fetching each note again", async () => {
  const calls: readonly string[][] = [];
  const runner: BitwardenCommandRunner = async (_command, args) => {
    (calls as string[][]).push([...args]);
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[1] === "items") {
      return result(
        JSON.stringify([
          {
            id: "item-id",
            name: "global/VAULT_TOKEN",
            notes: "synthetic",
            type: 2,
            collectionIds: ["collection-id"],
            organizationId: "org-id",
          },
        ]),
      );
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };

  const secrets = await new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  }).read("rhdh-qe", [selectors[0]!]);

  assert.equal(secrets[0]?.value, "synthetic");
  assert.equal(
    calls.some((args) => args[0] === "get" && args[1] === "item"),
    false,
  );
});

test("strips trailing line endings from note-backed values and keeps interior lines", async () => {
  const runner: BitwardenCommandRunner = async (_command, args) => {
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[1] === "items") {
      return result(
        JSON.stringify([
          {
            id: "single-id",
            name: "global/VAULT_AWS",
            notes: "synthetic-aws\r\n",
            type: 2,
            collectionIds: ["collection-id"],
            organizationId: "org-id",
          },
          {
            id: "multiline-id",
            name: "global/VAULT_PEM",
            notes: "line one\nline two\n\n",
            type: 2,
            collectionIds: ["collection-id"],
            organizationId: "org-id",
          },
        ]),
      );
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };

  const secrets = await new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  }).read("rhdh-qe", [selectors[0]!]);

  assert.deepEqual(
    secrets.map(({ name, value }) => ({ name, value })),
    [
      { name: "global/VAULT_AWS", value: "synthetic-aws" },
      { name: "global/VAULT_PEM", value: "line one\nline two" },
    ],
  );
});

test("accepts an attachment item whose notes field is absent", async () => {
  const contents = "-----BEGIN CERTIFICATE-----\nline\n";
  const runner = attachmentRunner(
    {
      id: "item-id",
      name: "global/VAULT_CERT_PEM",
      type: 2,
      collectionIds: ["collection-id"],
      organizationId: "org-id",
      attachments: [{ id: "attachment-id", fileName: "VAULT_CERT_PEM" }],
    },
    result(contents),
  );

  const [secret] = await new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  }).read("rhdh-qe", [attachmentSelector()]);

  assert.equal(secret?.value, contents);
});

test("rejects duplicate exact item names before returning secrets", async () => {
  const runner: BitwardenCommandRunner = async (_command, args) => {
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[1] === "items") {
      return result(JSON.stringify([{ id: "one" }, { id: "two" }]));
    }
    return result(
      JSON.stringify({
        id: args[2],
        name: "global/VAULT_DUPLICATE",
        notes: "synthetic",
        type: 2,
        collectionIds: ["collection-id"],
        organizationId: "org-id",
      }),
    );
  };

  await assert.rejects(
    () =>
      new BitwardenClient({
        env: { BW_SESSION: "synthetic-session" },
        runner,
      }).read("rhdh-qe", [selectors[0]!]),
    /duplicate.*item name/i,
  );
});

test("rejects non-note items and items assigned to multiple collections", async () => {
  const runner: BitwardenCommandRunner = async (_command, args) => {
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[1] === "items") return result(JSON.stringify([{ id: "item-id" }]));
    return result(
      JSON.stringify({
        id: "item-id",
        name: "global/VAULT_TOKEN",
        notes: "synthetic",
        type: 1,
        collectionIds: ["collection-id", "other-id"],
        organizationId: "org-id",
      }),
    );
  };

  await assert.rejects(
    () =>
      new BitwardenClient({
        env: { BW_SESSION: "synthetic-session" },
        runner,
      }).read("rhdh-qe", [selectors[0]!]),
    /secure note.*selected collection/i,
  );
});

test("fails required selectors and permits empty optional selectors", async () => {
  const runner: BitwardenCommandRunner = async (_command, args) => {
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    return result("[]");
  };

  await assert.rejects(
    () =>
      new BitwardenClient({
        env: { BW_SESSION: "synthetic-session" },
        runner,
      }).read("rhdh-qe", [selectors[0]!]),
    /required prefix.*global\//i,
  );

  const secrets = await new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  }).read("rhdh-qe", [selectors[1]!]);
  assert.deepEqual(secrets, []);
});

function attachmentSelector(): ExpandedSecretSelector {
  return selectors[0]!;
}

function attachmentRunner(
  item: Record<string, unknown>,
  attachmentResult = result("synthetic-attachment"),
  calls: Array<readonly string[]> = [],
): BitwardenCommandRunner {
  return async (_command, args) => {
    calls.push(args);
    if (args[0] === "--version") return result("2026.5.0\n");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[0] === "list" && args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[0] === "list" && args[1] === "items") {
      return result(JSON.stringify([{ id: item.id }]));
    }
    if (args[0] === "get" && args[1] === "item") {
      return result(JSON.stringify(item));
    }
    if (args[0] === "get" && args[1] === "attachment") {
      return attachmentResult;
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };
}

test("reads one attachment through the raw Bitwarden command", async () => {
  const calls: Array<readonly string[]> = [];
  const runner = attachmentRunner(
    {
      id: "item-id",
      name: "global/VAULT_CERT_PEM",
      notes: null,
      type: 2,
      collectionIds: ["collection-id"],
      organizationId: "org-id",
      attachments: [{ id: "attachment-id", fileName: "VAULT_CERT_PEM" }],
    },
    result("synthetic-attachment"),
    calls,
  );

  const [secret] = await new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  }).read("rhdh-qe", [attachmentSelector()]);

  assert.equal(secret?.value, "synthetic-attachment");
  assert.deepEqual(calls.at(-1), [
    "get",
    "attachment",
    "VAULT_CERT_PEM",
    "--itemid",
    "item-id",
    "--raw",
  ]);
});

test("preserves multiline attachment contents", async () => {
  const contents =
    "-----BEGIN CERTIFICATE-----\nline\n-----END CERTIFICATE-----\n";
  const runner = attachmentRunner(
    {
      id: "item-id",
      name: "global/VAULT_CERT_PEM",
      notes: "",
      type: 2,
      collectionIds: ["collection-id"],
      organizationId: "org-id",
      attachments: [{ id: "attachment-id", fileName: "VAULT_CERT_PEM" }],
    },
    result(contents),
  );

  const [secret] = await new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  }).read("rhdh-qe", [attachmentSelector()]);

  assert.equal(secret?.value, contents);
});

test("rejects items with multiple attachments", async () => {
  const runner = attachmentRunner({
    id: "item-id",
    name: "global/VAULT_CERT_PEM",
    notes: null,
    type: 2,
    collectionIds: ["collection-id"],
    organizationId: "org-id",
    attachments: [
      { id: "attachment-id", fileName: "VAULT_CERT_PEM" },
      { id: "other-attachment-id", fileName: "other" },
    ],
  });

  await assert.rejects(
    () =>
      new BitwardenClient({
        env: { BW_SESSION: "synthetic-session" },
        runner,
      }).read("rhdh-qe", [attachmentSelector()]),
    /exactly one attachment/i,
  );
});

test("rejects invalid attachment metadata", async () => {
  const runner = attachmentRunner({
    id: "item-id",
    name: "global/VAULT_CERT_PEM",
    notes: null,
    type: 2,
    collectionIds: ["collection-id"],
    organizationId: "org-id",
    attachments: [{ id: "attachment-id" }],
  });

  await assert.rejects(
    () =>
      new BitwardenClient({
        env: { BW_SESSION: "synthetic-session" },
        runner,
      }).read("rhdh-qe", [attachmentSelector()]),
    /invalid attachment metadata/i,
  );
});

test("rejects an attachment filename that does not match the sanitized item basename", async () => {
  const runner = attachmentRunner({
    id: "item-id",
    name: "global/VAULT_CERT key",
    notes: null,
    type: 2,
    collectionIds: ["collection-id"],
    organizationId: "org-id",
    attachments: [{ id: "attachment-id", fileName: "VAULT_CERT-key" }],
  });

  await assert.rejects(
    () =>
      new BitwardenClient({
        env: { BW_SESSION: "synthetic-session" },
        runner,
      }).read("rhdh-qe", [attachmentSelector()]),
    /attachment filename.*basename/i,
  );
});

test("rejects a non-empty note combined with an attachment", async () => {
  const runner = attachmentRunner({
    id: "item-id",
    name: "global/VAULT_CERT_PEM",
    notes: "synthetic-note",
    type: 2,
    collectionIds: ["collection-id"],
    organizationId: "org-id",
    attachments: [{ id: "attachment-id", fileName: "VAULT_CERT_PEM" }],
  });

  await assert.rejects(
    () =>
      new BitwardenClient({
        env: { BW_SESSION: "synthetic-session" },
        runner,
      }).read("rhdh-qe", [attachmentSelector()]),
    /notes.*attachment/i,
  );
});

test("rejects non-string note metadata on attachment-backed items", async () => {
  const runner = attachmentRunner({
    id: "item-id",
    name: "global/VAULT_CERT_PEM",
    notes: 42,
    type: 2,
    collectionIds: ["collection-id"],
    organizationId: "org-id",
    attachments: [{ id: "attachment-id", fileName: "VAULT_CERT_PEM" }],
  });

  await assert.rejects(
    () =>
      new BitwardenClient({
        env: { BW_SESSION: "synthetic-session" },
        runner,
      }).read("rhdh-qe", [attachmentSelector()]),
    (error: unknown) => {
      assert(error instanceof Error);
      assert.equal(
        error.message,
        "Bitwarden item global/VAULT_CERT_PEM has notes and an attachment; notes must be absent or empty (selector global/)",
      );
      assert.doesNotMatch(error.message, /synthetic-attachment/);
      return true;
    },
  );
});

test("does not expose attachment command output when the command fails", async () => {
  const attachmentPayload = "synthetic-private-attachment";
  const runner = attachmentRunner(
    {
      id: "item-id",
      name: "global/VAULT_CERT_PEM",
      notes: null,
      type: 2,
      collectionIds: ["collection-id"],
      organizationId: "org-id",
      attachments: [{ id: "attachment-id", fileName: "VAULT_CERT_PEM" }],
    },
    { status: 1, stdout: attachmentPayload, stderr: attachmentPayload },
  );

  await assert.rejects(
    () =>
      new BitwardenClient({
        env: { BW_SESSION: "synthetic-session" },
        runner,
      }).read("rhdh-qe", [attachmentSelector()]),
    (error: unknown) => {
      assert(error instanceof Error);
      assert.match(error.message, /attachment read failed/i);
      assert.doesNotMatch(error.message, /synthetic-private-attachment/);
      return true;
    },
  );
});

test("reads an exact rotation item with revision metadata", async () => {
  const runner: BitwardenCommandRunner = async (_command, args) => {
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[0] === "list" && args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[0] === "list" && args[1] === "items") {
      assert.deepEqual(args.slice(0, 4), [
        "list",
        "items",
        "--collectionid",
        "collection-id",
      ]);
      return result(JSON.stringify([{ id: "item-id" }]));
    }
    if (args[0] === "get" && args[1] === "item") {
      return result(
        JSON.stringify({
          id: "item-id",
          name: "rhdh/test",
          notes: "old-value",
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
          revisionDate: "2026-09-10T10:00:00.000Z",
        }),
      );
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };

  const item = await new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  }).readItem("rhdh-qe", "rhdh/test");

  assert.equal(item.value, "old-value");
  assert.equal(item.storage, "note");
  assert.equal(item.revisionDate, "2026-09-10T10:00:00.000Z");
});

test("does not treat deletion read errors as a missing item", async () => {
  let deleted = false;
  const runner: BitwardenCommandRunner = async (_command, args) => {
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[0] === "list" && args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[0] === "list" && args[1] === "items")
      return result(JSON.stringify([{ id: "item-id" }]));
    if (args[0] === "get" && args[1] === "item") {
      if (deleted) throw new Error("Bitwarden read failed after deletion");
      return result(
        JSON.stringify({
          id: "item-id",
          name: "rhdh/test",
          notes: "old-value",
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
          revisionDate: "revision-1",
        }),
      );
    }
    if (args[0] === "delete" && args[1] === "item") {
      deleted = true;
      return result();
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };
  const client = new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  });
  const item = await client.readItem("rhdh-qe", "rhdh/test");

  await assert.rejects(() => client.deleteItem(item), /item read failed/i);
});

test("filters fuzzy search results before reading the exact item", async () => {
  const calls: string[][] = [];
  const runner: BitwardenCommandRunner = async (_command, args) => {
    calls.push([...args]);
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[1] === "items") {
      return result(
        JSON.stringify([
          { id: "login-id", name: "rhdh/test-login", type: 1 },
          { id: "item-id", name: "rhdh/test" },
        ]),
      );
    }
    if (args[0] === "get" && args[2] === "item-id") {
      return result(
        JSON.stringify({
          id: "item-id",
          name: "rhdh/test",
          notes: "old-value",
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
          revisionDate: "revision-1",
        }),
      );
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };

  const item = await new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  }).readItem("rhdh-qe", "rhdh/test");

  assert.equal(item.id, "item-id");
  assert.equal(
    calls.some((args) => args.includes("login-id")),
    false,
  );
});

test("updates and verifies a note-backed rotation item without changing its metadata", async () => {
  let value = "old-value";
  let revision = "2026-09-10T10:00:00.000Z";
  const editInputs: string[] = [];
  const commands: string[] = [];
  const runner: BitwardenCommandRunner = async (_command, args, options) => {
    commands.push(args[0]!);
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[0] === "list" && args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[0] === "list" && args[1] === "items")
      return result(JSON.stringify([{ id: "item-id" }]));
    if (args[0] === "get" && args[1] === "item") {
      return result(
        JSON.stringify({
          id: "item-id",
          name: "rhdh/test",
          notes: value,
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
          revisionDate: revision,
        }),
      );
    }
    if (args[0] === "edit") {
      assert.equal(args[1], "item");
      assert.equal(args[2], "item-id");
      const payload = JSON.parse(
        Buffer.from(options?.input ?? "", "base64").toString("utf8"),
      ) as Record<string, unknown>;
      assert.equal(payload.notes, "new-value");
      assert.deepEqual(payload.collectionIds, ["collection-id"]);
      assert.equal(commands.includes("encode"), false);
      editInputs.push(options?.input ?? "");
      value = "new-value";
      revision = "2026-09-10T11:00:00.000Z";
      return result(
        JSON.stringify({
          id: "item-id",
          name: "rhdh/test",
          notes: value,
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
          revisionDate: revision,
        }),
      );
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };

  const client = new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  });
  const item = await client.readItem("rhdh-qe", "rhdh/test");
  const updated = await client.updateItem(item, "new-value");

  assert.equal(editInputs.length, 1);
  assert.equal(updated.value, "new-value");
  assert.equal(updated.revisionDate, "2026-09-10T11:00:00.000Z");
});

test("rewrites a stored note that differs only by a trailing line ending", async () => {
  let value = "new-value\r\n";
  let revision = "revision-1";
  const editInputs: string[] = [];
  const runner: BitwardenCommandRunner = async (_command, args, options) => {
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[1] === "items") return result(JSON.stringify([{ id: "item-id" }]));
    if (args[0] === "get" && args[1] === "item") {
      return result(
        JSON.stringify({
          id: "item-id",
          name: "rhdh/test",
          notes: value,
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
          revisionDate: revision,
        }),
      );
    }
    if (args[0] === "edit" && args[1] === "item" && args[2] === "item-id") {
      const payload = JSON.parse(
        Buffer.from(options?.input ?? "", "base64").toString("utf8"),
      ) as Record<string, unknown>;
      editInputs.push(String(payload.notes));
      value = "new-value";
      revision = "revision-2";
      return result(
        JSON.stringify({
          id: "item-id",
          name: "rhdh/test",
          notes: value,
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
          revisionDate: revision,
        }),
      );
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };

  const client = new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  });
  const existing = await client.readItem("rhdh-qe", "rhdh/test");
  assert.equal(existing.value, "new-value");

  const updated = await client.updateItem(existing, "new-value\n");

  assert.deepEqual(editInputs, ["new-value"]);
  assert.equal(updated.value, "new-value");
  assert.equal(updated.revisionDate, "revision-2");

  const unchanged = await client.updateItem(updated, "new-value");
  assert.equal(unchanged.revisionDate, "revision-2");
  assert.deepEqual(editInputs, ["new-value"]);
});

test("rejects a note update whose mutation response contains the old value", async () => {
  let reads = 0;
  const runner: BitwardenCommandRunner = async (_command, args) => {
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[1] === "items") return result(JSON.stringify([{ id: "item-id" }]));
    if (args[0] === "get") {
      reads++;
      return result(
        JSON.stringify({
          id: "item-id",
          name: "rhdh/test",
          notes: reads > 2 ? "new-value" : "old-value",
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
          revisionDate: reads > 2 ? "revision-3" : "revision-1",
        }),
      );
    }
    if (args[0] === "encode") return result("encoded");
    if (args[0] === "edit") {
      return result(
        JSON.stringify({
          id: "item-id",
          name: "rhdh/test",
          notes: "old-value",
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
          revisionDate: "revision-3",
        }),
      );
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };
  const client = new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  });
  const existing = await client.readItem("rhdh-qe", "rhdh/test");

  await assert.rejects(
    () => client.updateItem(existing, "new-value"),
    /read-back verification failed/i,
  );
});

test("rejects a note update whose edit response keeps a trailing line ending", async () => {
  const runner: BitwardenCommandRunner = async (_command, args, options) => {
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[1] === "items") return result(JSON.stringify([{ id: "item-id" }]));
    if (args[0] === "get" && args[1] === "item") {
      return result(
        JSON.stringify({
          id: "item-id",
          name: "rhdh/test",
          notes: "old-value",
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
          revisionDate: "revision-1",
        }),
      );
    }
    if (args[0] === "edit" && args[1] === "item" && args[2] === "item-id") {
      const payload = JSON.parse(
        Buffer.from(options?.input ?? "", "base64").toString("utf8"),
      ) as Record<string, unknown>;
      assert.equal(payload.notes, "new-value");
      return result(
        JSON.stringify({
          id: "item-id",
          name: "rhdh/test",
          notes: "new-value\n",
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
          revisionDate: "revision-2",
        }),
      );
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };
  const client = new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  });
  const existing = await client.readItem("rhdh-qe", "rhdh/test");

  await assert.rejects(
    () => client.updateItem(existing, "new-value"),
    /read-back verification failed/i,
  );
});

test("updates and verifies an attachment-backed rotation item", async () => {
  let attachmentPresent = true;
  let attachmentValue = "old-certificate";
  let revision = "2026-09-10T10:00:00.000Z";
  const runner: BitwardenCommandRunner = async (_command, args) => {
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[0] === "list" && args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[0] === "list" && args[1] === "items") {
      return result(JSON.stringify([{ id: "item-id" }]));
    }
    if (args[0] === "get" && args[1] === "item") {
      return result(
        JSON.stringify({
          id: "item-id",
          name: "rhdh/certificate.pem",
          notes: null,
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
          revisionDate: revision,
          attachments: attachmentPresent
            ? [{ id: "attachment-id", fileName: "certificate.pem" }]
            : [],
        }),
      );
    }
    if (args[0] === "get" && args[1] === "attachment") {
      return result(attachmentValue);
    }
    if (args[0] === "delete" && args[1] === "attachment") {
      attachmentPresent = false;
      return result();
    }
    if (args[0] === "create" && args[1] === "attachment") {
      attachmentPresent = true;
      attachmentValue = "new-certificate";
      revision = "2026-09-10T11:00:00.000Z";
      return result();
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };

  const client = new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  });
  const item = await client.readItem("rhdh-qe", "rhdh/certificate.pem");
  const updated = await client.updateItem(item, "new-certificate");
  assert.equal(updated.storage, "attachment");
  assert.equal(updated.value, "new-certificate");
});

test("creates a note-backed item and verifies it without putting the value in arguments", async () => {
  const storedValue = "new-value";
  const calls: Array<{ args: readonly string[]; input?: string }> = [];
  const runner: BitwardenCommandRunner = async (_command, args, options) => {
    calls.push({ args, input: options?.input });
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[0] === "list" && args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[0] === "create" && args[1] === "item") {
      const payload = JSON.parse(
        Buffer.from(options?.input ?? "", "base64").toString("utf8"),
      ) as Record<string, unknown>;
      assert.equal(payload.notes, storedValue);
      return result(
        JSON.stringify({
          ...payload,
          id: "created-item-id",
          revisionDate: "revision-1",
        }),
      );
    }
    if (args[0] === "get" && args[1] === "item") {
      return result(
        JSON.stringify({
          id: "created-item-id",
          name: "rhdh/test",
          notes: storedValue,
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
          revisionDate: "revision-1",
        }),
      );
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };

  const created = await new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  }).createItem("rhdh-qe", "rhdh/test", storedValue, "note");

  assert.equal(created.value, storedValue);
  assert.equal(created.storage, "note");
  assert.equal(
    calls.every(({ args }) => !args.includes(storedValue)),
    true,
  );
  assert.equal(
    calls.some(
      ({ args, input }) => args[0] === "create" && input !== undefined,
    ),
    true,
  );
});

test("stores note values without trailing line endings", async () => {
  let createPayload: Record<string, unknown> | undefined;
  const runner: BitwardenCommandRunner = async (_command, args, options) => {
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[0] === "list" && args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[0] === "create" && args[1] === "item") {
      createPayload = JSON.parse(
        Buffer.from(options?.input ?? "", "base64").toString("utf8"),
      ) as Record<string, unknown>;
      return result(
        JSON.stringify({
          ...createPayload,
          id: "created-item-id",
          revisionDate: "revision-1",
        }),
      );
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };

  const created = await new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  }).createItem("rhdh-qe", "rhdh/test", "new-value\n", "note");

  assert.equal(created.value, "new-value");
  assert.equal(createPayload?.notes, "new-value");
});

test("rejects a created note whose read-back keeps a trailing line ending", async () => {
  const commands: string[] = [];
  const runner: BitwardenCommandRunner = async (_command, args, options) => {
    commands.push(args.join(" "));
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[0] === "create" && args[1] === "item") {
      const payload = JSON.parse(
        Buffer.from(options?.input ?? "", "base64").toString("utf8"),
      ) as Record<string, unknown>;
      assert.equal(payload.notes, "new-value");
      return result(
        JSON.stringify({
          ...payload,
          id: "created-item-id",
          notes: "new-value\n",
          revisionDate: "revision-1",
        }),
      );
    }
    if (args[0] === "delete" && args[1] === "item") {
      assert.equal(args[2], "created-item-id");
      return result();
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };

  await assert.rejects(
    () =>
      new BitwardenClient({
        env: { BW_SESSION: "synthetic-session" },
        runner,
      }).createItem("rhdh-qe", "rhdh/test", "new-value", "note"),
    /read-back verification failed/i,
  );
  assert.ok(commands.includes("delete item created-item-id"));
});

test("does not hide attachment cleanup failure after a provider write", async () => {
  const runner: BitwardenCommandRunner = async (_command, args, options) => {
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[0] === "list" && args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[0] === "create" && args[1] === "item") {
      assert.match(options?.input ?? "", /^[A-Za-z0-9+/]+=*$/);
      return result(JSON.stringify({ id: "created-item-id" }));
    }
    if (args[0] === "create" && args[1] === "attachment") return result();
    if (args[0] === "delete" && args[1] === "item") return result();
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };

  await assert.rejects(
    () =>
      new BitwardenClient({
        env: { BW_SESSION: "synthetic-session" },
        runner,
        removeTemporaryDirectory: async () => {
          throw new Error("temporary cleanup failed");
        },
      }).createItem("rhdh-qe", "rhdh/cert.pem", "certificate", "attachment"),
    /temporary cleanup failed/i,
  );
});

test("converts a note-backed item to an attachment-backed item", async () => {
  let storage: "note" | "attachment" = "note";
  let value = "old-value";
  const runner: BitwardenCommandRunner = async (_command, args, options) => {
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[0] === "list" && args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[0] === "list" && args[1] === "items") {
      return result(JSON.stringify([{ id: "item-id" }]));
    }
    if (args[0] === "get" && args[1] === "item") {
      return result(
        JSON.stringify({
          id: "item-id",
          name: "rhdh/test",
          notes: storage === "note" ? value : null,
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
          revisionDate: storage === "note" ? "revision-1" : "revision-2",
          ...(storage === "attachment"
            ? { attachments: [{ id: "attachment-id", fileName: "test" }] }
            : {}),
        }),
      );
    }
    if (args[0] === "edit" && args[1] === "item") {
      const payload = JSON.parse(
        Buffer.from(options?.input ?? "", "base64").toString("utf8"),
      ) as Record<string, unknown>;
      assert.equal(payload.notes, null);
      return result();
    }
    if (args[0] === "create" && args[1] === "attachment") {
      storage = "attachment";
      value = "new-value";
      return result();
    }
    if (args[0] === "get" && args[1] === "attachment") {
      return result(value);
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };

  const client = new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  });
  const existing = await client.readItem("rhdh-qe", "rhdh/test");
  const updated = await client.updateItem(existing, "new-value", "attachment");
  assert.equal(updated.storage, "attachment");
  assert.equal(updated.value, "new-value");
});

test("rejects an attachment-to-note conversion whose read-back keeps a trailing line ending", async () => {
  let storage: "note" | "attachment" = "attachment";
  let noteValue: string | null = null;
  let attachmentPresent = true;
  const commands: string[] = [];
  const editPayloads: Array<Record<string, unknown>> = [];
  const runner: BitwardenCommandRunner = async (_command, args, options) => {
    commands.push(args.join(" "));
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[0] === "list" && args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[0] === "list" && args[1] === "items")
      return result(JSON.stringify([{ id: "item-id" }]));
    if (args[0] === "get" && args[1] === "item") {
      return result(
        JSON.stringify({
          id: "item-id",
          name: "rhdh/cert.pem",
          notes: storage === "note" ? noteValue : null,
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
          revisionDate: storage === "note" ? "revision-2" : "revision-1",
          attachments:
            storage === "attachment" && attachmentPresent
              ? [{ id: "attachment-id", fileName: "cert.pem" }]
              : [],
        }),
      );
    }
    if (args[0] === "get" && args[1] === "attachment")
      return result("old-certificate");
    if (args[0] === "edit" && args[1] === "item") {
      const payload = JSON.parse(
        Buffer.from(options?.input ?? "", "base64").toString("utf8"),
      ) as Record<string, unknown>;
      editPayloads.push(payload);
      if (payload.notes === null) {
        storage = "attachment";
        noteValue = null;
        attachmentPresent = false;
      } else {
        storage = "note";
        noteValue = `${String(payload.notes)}\n`;
      }
      return result();
    }
    if (args[0] === "delete" && args[1] === "attachment") {
      attachmentPresent = false;
      return result();
    }
    if (args[0] === "create" && args[1] === "attachment") {
      attachmentPresent = true;
      return result();
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };

  const client = new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  });
  const existing = await client.readItem("rhdh-qe", "rhdh/cert.pem");
  assert.equal(existing.storage, "attachment");

  await assert.rejects(
    () => client.updateItem(existing, "new-value", "note"),
    /read-back verification failed/i,
  );
  assert.deepEqual(
    editPayloads.map(({ notes }) => notes),
    ["new-value", null],
  );
  assert.equal(storage, "attachment");
  assert.equal(attachmentPresent, true);
  assert.equal(
    commands.filter((command) => command.startsWith("create attachment"))
      .length,
    1,
  );
});

test("restores a note when note-to-attachment edit loses its response", async () => {
  let storage: "note" | "attachment" = "note";
  let value = "old-value";
  let edits = 0;
  const runner: BitwardenCommandRunner = async (_command, args, options) => {
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[0] === "list" && args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[0] === "list" && args[1] === "items")
      return result(JSON.stringify([{ id: "item-id" }]));
    if (args[0] === "get" && args[1] === "item") {
      return result(
        JSON.stringify({
          id: "item-id",
          name: "rhdh/test",
          notes: storage === "note" ? value : null,
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
          revisionDate: storage === "note" ? "revision-1" : "revision-2",
          ...(storage === "attachment"
            ? { attachments: [{ id: "attachment-id", fileName: "test" }] }
            : {}),
        }),
      );
    }
    if (args[0] === "edit" && args[1] === "item") {
      edits++;
      const payload = JSON.parse(
        Buffer.from(options?.input ?? "", "base64").toString("utf8"),
      ) as Record<string, unknown>;
      storage = payload.notes === null ? "attachment" : "note";
      value = typeof payload.notes === "string" ? payload.notes : value;
      if (edits === 1) throw new Error("response lost after edit");
      return result();
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };

  const client = new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  });
  const existing = await client.readItem("rhdh-qe", "rhdh/test");

  await assert.rejects(
    () => client.updateItem(existing, "new-value", "attachment"),
    /update failed/i,
  );
  assert.equal(edits, 2);
  assert.equal(storage, "note");
  assert.equal(value, "old-value");
});

test("restores the raw stored note when note-to-attachment conversion fails", async () => {
  let storage: "note" | "attachment" = "note";
  let value = "old\n";
  const editPayloads: Array<Record<string, unknown>> = [];
  const runner: BitwardenCommandRunner = async (_command, args, options) => {
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[0] === "list" && args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[0] === "list" && args[1] === "items")
      return result(JSON.stringify([{ id: "item-id" }]));
    if (args[0] === "get" && args[1] === "item") {
      return result(
        JSON.stringify({
          id: "item-id",
          name: "rhdh/test",
          notes: storage === "note" ? value : null,
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
          revisionDate: storage === "note" ? "revision-1" : "revision-2",
          ...(storage === "attachment"
            ? { attachments: [{ id: "attachment-id", fileName: "test" }] }
            : {}),
        }),
      );
    }
    if (args[0] === "edit" && args[1] === "item") {
      const payload = JSON.parse(
        Buffer.from(options?.input ?? "", "base64").toString("utf8"),
      ) as Record<string, unknown>;
      editPayloads.push(payload);
      storage = payload.notes === null ? "attachment" : "note";
      if (typeof payload.notes === "string") value = payload.notes;
      return result();
    }
    if (args[0] === "create" && args[1] === "attachment") {
      throw new Error("attachment upload failed");
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };

  const client = new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  });
  const existing = await client.readItem("rhdh-qe", "rhdh/test");
  assert.equal(existing.value, "old");

  await assert.rejects(
    () => client.updateItem(existing, "new-value", "attachment"),
    /attachment update failed/i,
  );
  assert.equal(editPayloads.length, 2);
  assert.equal(editPayloads[0]?.notes, null);
  assert.equal(editPayloads[1]?.notes, "old\n");
  assert.equal(storage, "note");
  assert.equal(value, "old\n");
});

test("deletes an uploaded attachment before restoring a note after read-back failure", async () => {
  let storage: "note" | "attachment" = "note";
  let value = "old-value";
  let uploaded = false;
  let verificationReadFailed = false;
  const commands: string[] = [];
  const runner: BitwardenCommandRunner = async (_command, args, options) => {
    commands.push(args.join(" "));
    if (args[0] === "--version") return result("2026.5.0");
    if (args[0] === "status")
      return result(JSON.stringify({ status: "unlocked" }));
    if (args[0] === "sync") return result();
    if (args[0] === "list" && args[1] === "collections") {
      return result(
        JSON.stringify([
          {
            id: "collection-id",
            name: "Rhdh Qe Ci Secrets",
            organizationId: "org-id",
          },
        ]),
      );
    }
    if (args[0] === "list" && args[1] === "items")
      return result(JSON.stringify([{ id: "item-id" }]));
    if (args[0] === "get" && args[1] === "item") {
      if (uploaded && !verificationReadFailed) {
        verificationReadFailed = true;
        throw new Error("post-upload read failed");
      }
      return result(
        JSON.stringify({
          id: "item-id",
          name: "rhdh/test",
          notes: storage === "note" ? value : null,
          type: 2,
          collectionIds: ["collection-id"],
          organizationId: "org-id",
          revisionDate: storage === "note" ? "revision-1" : "revision-2",
          ...(uploaded
            ? {
                attachments: [
                  { id: "uploaded-attachment-id", fileName: "test" },
                ],
              }
            : {}),
        }),
      );
    }
    if (args[0] === "edit" && args[1] === "item") {
      const payload = JSON.parse(
        Buffer.from(options?.input ?? "", "base64").toString("utf8"),
      ) as Record<string, unknown>;
      storage = payload.notes === null ? "attachment" : "note";
      value = typeof payload.notes === "string" ? payload.notes : value;
      return result();
    }
    if (args[0] === "create" && args[1] === "attachment") {
      uploaded = true;
      return result();
    }
    if (args[0] === "delete" && args[1] === "attachment") {
      assert.equal(args[2], "uploaded-attachment-id");
      uploaded = false;
      return result();
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };

  const client = new BitwardenClient({
    env: { BW_SESSION: "synthetic-session" },
    runner,
  });
  const existing = await client.readItem("rhdh-qe", "rhdh/test");

  await assert.rejects(
    () => client.updateItem(existing, "new-value", "attachment"),
    /item read failed/i,
  );
  assert.equal(storage, "note");
  assert.equal(value, "old-value");
  assert.equal(uploaded, false);
  assert.ok(commands.indexOf("delete attachment uploaded-attachment-id") > -1);
  assert.ok(
    commands.indexOf("delete attachment uploaded-attachment-id") <
      commands.lastIndexOf("edit item item-id"),
  );
});
