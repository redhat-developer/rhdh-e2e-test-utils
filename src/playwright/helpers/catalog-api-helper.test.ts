import assert from "node:assert";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it, mock } from "node:test";
import { request } from "@playwright/test";
import { CatalogApiHelper } from "./catalog-api-helper.js";

const baseUrl = "https://rhdh.example.com";
const token = "test-token";

describe("CatalogApiHelper", () => {
  afterEach(async () => {
    await CatalogApiHelper.dispose();
    mock.restoreAll();
  });

  it("entityExists returns false when catalog responds with 404", async () => {
    mock.method(request, "newContext", async () => ({
      get: async () => ({
        ok: () => false,
        status: () => 404,
        statusText: () => "Not Found",
      }),
      dispose: async () => {},
    }));

    const exists = await CatalogApiHelper.entityExists(
      baseUrl,
      token,
      "component",
      "missing-entity",
    );

    assert.strictEqual(exists, false);
  });

  it("entityExists returns true when entity is found", async () => {
    mock.method(request, "newContext", async () => ({
      get: async () => ({
        ok: () => true,
        status: () => 200,
        statusText: () => "OK",
        json: async () => ({ metadata: { name: "my-entity" } }),
      }),
      dispose: async () => {},
    }));

    const exists = await CatalogApiHelper.entityExists(
      baseUrl,
      token,
      "component",
      "my-entity",
    );

    assert.strictEqual(exists, true);
  });

  it("entityExists rethrows non-404 errors", async () => {
    mock.method(request, "newContext", async () => ({
      get: async () => ({
        ok: () => false,
        status: () => 500,
        statusText: () => "Internal Server Error",
      }),
      dispose: async () => {},
    }));

    await assert.rejects(
      () =>
        CatalogApiHelper.entityExists(baseUrl, token, "component", "my-entity"),
      /500/,
    );
  });

  it("getEntityDescription returns metadata.description", async () => {
    mock.method(request, "newContext", async () => ({
      get: async (url: string) => {
        assert.match(
          url,
          /\/api\/catalog\/entities\/by-name\/component\/default\/my-entity$/,
        );
        return {
          ok: () => true,
          status: () => 200,
          statusText: () => "OK",
          json: async () => ({
            metadata: { description: "updated description" },
          }),
        };
      },
      dispose: async () => {},
    }));

    const description = await CatalogApiHelper.getEntityDescription(
      baseUrl,
      token,
      "component",
      "my-entity",
    );

    assert.strictEqual(description, "updated description");
  });

  describe("against a real server", () => {
    async function withServer(
      respond: (requestCount: number) => "reset" | 200 | 503,
      run: (url: string, requestCount: () => number) => Promise<void>,
    ): Promise<void> {
      let count = 0;
      const server = createServer((req, res) => {
        const action = respond(++count);
        if (action === "reset") {
          req.socket.destroy();
          return;
        }
        res.writeHead(action, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            relations: [{ type: "hasMember", targetRef: "user:default/alice" }],
          }),
        );
      });
      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
      );
      try {
        const { port } = server.address() as AddressInfo;
        await run(`http://127.0.0.1:${port}`, () => count);
      } finally {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
    }

    it("getGroupMembers recovers when the connection is reset", async () => {
      await withServer(
        (n) => (n === 1 ? "reset" : 200),
        async (url, requestCount) => {
          assert.deepStrictEqual(
            await CatalogApiHelper.getGroupMembers(url, token, "my-group"),
            ["alice"],
          );
          assert.strictEqual(requestCount(), 2);
        },
      );
    });

    it("getGroupMembers rejects when the connection keeps being reset", async () => {
      await withServer(
        () => "reset",
        async (url, requestCount) => {
          await assert.rejects(
            CatalogApiHelper.getGroupMembers(url, token, "my-group"),
            /socket hang up|ECONNRESET/,
          );
          assert.strictEqual(requestCount(), 4);
        },
      );
    });

    it("getGroupMembers does not retry HTTP errors", async () => {
      await withServer(
        () => 503,
        async (url, requestCount) => {
          await assert.rejects(
            CatalogApiHelper.getGroupMembers(url, token, "my-group"),
            /503/,
          );
          assert.strictEqual(requestCount(), 1);
        },
      );
    });
  });
});
