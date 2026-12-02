import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const rootDir = path.resolve(import.meta.dirname, "..");

async function loadClientModule(tmpDir) {
  const outfile = path.join(tmpDir, "client.mjs");
  await build({
    entryPoints: [path.join(rootDir, "src", "conversation-client.ts")],
    bundle: true,
    outfile,
    format: "esm",
    platform: "node",
    target: "node22",
  });
  return import(pathToFileURL(outfile).href);
}

test("ConversationClient handles missing env gracefully and sends Connect headers", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "cmdhub-client-"));
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      requests.push({
        url: req.url,
        headers: req.headers,
        body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      if (req.url?.endsWith("/ListConversations")) {
        res.end(
          JSON.stringify({
            conversations: [{ id: "conv-1", annotations: { title: "Demo" } }],
          }),
        );
      } else if (req.url?.endsWith("/GetConversation")) {
        res.end(
          JSON.stringify({
            id: "conv-1",
            annotations: { title: "主线任务" },
          }),
        );
      } else if (req.url?.endsWith("/UpdateConversation")) {
        res.end(
          JSON.stringify({
            id: "conv-1",
            annotations: { title: "Demo", pinned: true },
          }),
        );
      } else {
        res.end(
          JSON.stringify({
            conversation: {
              id: "conv-2",
              annotations: { title: "[分支] 主线任务" },
            },
          }),
        );
      }
    });
  });

  try {
    const { ConversationClient } = await loadClientModule(tmpDir);

    const unavailable = new ConversationClient(() => ({}));
    assert.equal(unavailable.isAvailable(), false);
    const missingRes = await unavailable.listConversations();
    assert.equal(missingRes.available, false);
    assert.ok(missingRes.error);

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    const client = new ConversationClient(() => ({
      address: `127.0.0.1:${addr.port}`,
      csrfToken: "csrf-secret",
      projectId: "proj-1",
      conversationId: "conv-1",
    }));

    assert.equal(client.isAvailable(), true);
    const listRes = await client.listConversations({
      pageSize: 10,
      includeArchived: true,
      projectOnly: true,
    });
    assert.equal(listRes.available, true);
    assert.equal(listRes.data.conversations.length, 1);

    const updRes = await client.updateConversation({
      conversationId: "conv-1",
      annotations: { pinned: true },
    });
    assert.equal(updRes.available, true);
    assert.equal(updRes.data.conversation.annotations.pinned, true);

    const createRes = await client.createConversation({
      title: "[分支] 测试",
      prompt: "上下文摘要",
    });
    assert.equal(createRes.available, true);
    assert.equal(createRes.data.conversation.id, "conv-2");

    const forkRes = await client.forkConversation();
    assert.equal(forkRes.available, true);
    assert.equal(forkRes.data.sourceTitle, "主线任务");
    assert.equal(forkRes.data.conversation.id, "conv-2");

    const noIdClient = new ConversationClient(() => ({
      address: `127.0.0.1:${addr.port}`,
      csrfToken: "csrf-secret",
      projectId: "proj-1",
    }));
    const noIdForkRes = await noIdClient.forkConversation();
    assert.equal(noIdForkRes.available, true);
    assert.equal(noIdForkRes.data.sourceTitle, undefined);

    assert.equal(requests.length, 6);
    assert.equal(
      requests[0].url,
      "/product.v1.ConversationService/ListConversations",
    );
    assert.equal(requests[0].headers["connect-protocol-version"], "1");
    assert.equal(requests[0].headers["x-antigravity-csrf-token"], "csrf-secret");
    assert.equal(requests[0].body.projectId, "proj-1");
    assert.equal(requests[2].body.prompt[0].text, "上下文摘要");
    assert.equal(
      requests[3].url,
      "/product.v1.ConversationService/GetConversation",
    );
    assert.equal(
      requests[4].url,
      "/product.v1.ConversationService/CreateConversation",
    );
    assert.equal(requests[4].body.title, "[分支] 主线任务");
    assert.deepEqual(requests[4].body.tags, ["fork"]);
    assert.equal(requests[4].body.prompt, undefined);
    assert.equal(
      requests[5].url,
      "/product.v1.ConversationService/CreateConversation",
    );
    assert.equal(requests[5].body.title, "[分支] 新分支会话");
  } finally {
    server.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
});
