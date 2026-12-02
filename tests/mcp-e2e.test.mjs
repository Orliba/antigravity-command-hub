import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const rootDir = path.resolve(import.meta.dirname, "..");
const serverPath = path.join(rootDir, "dist", "server.mjs");

class McpStdioClient {
  constructor(proc) {
    this.proc = proc;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = "";
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk) => this.onData(chunk));
  }

  onData(chunk) {
    this.buffer += chunk;
    while (true) {
      const idx = this.buffer.indexOf("\n");
      if (idx === -1) break;
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) {
          reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        } else {
          resolve(msg.result);
        }
      }
    }
  }

  request(method, params = {}) {
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.proc.stdin.write(payload);
    });
  }

  notify(method, params = {}) {
    const payload = JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n";
    this.proc.stdin.write(payload);
  }
}

test("MCP E2E: tools metadata, ui:// resource, and persistence roundtrip", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "cmdhub-e2e-"));
  const brainDir = path.join(tmpDir, "brain");
  const handoffsDir = path.join(tmpDir, "handoffs");
  const logsDir = path.join(brainDir, "conv-e2e-01", ".system_generated", "logs");
  await mkdir(logsDir, { recursive: true });
  await writeFile(
    path.join(logsDir, "transcript_full.jsonl"),
    [
      JSON.stringify({
        type: "USER_INPUT",
        content: "<USER_REQUEST>\n实现纯净接力测试\n</USER_REQUEST>",
      }),
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        thinking: "HIDDEN_THINKING",
        content: "已实现并通过验证。",
      }),
    ].join("\n"),
    "utf8",
  );

  const proc = spawn(
    process.execPath,
    [
      serverPath,
      `--data-dir=${tmpDir}`,
      `--brain-dir=${brainDir}`,
      `--handoffs-dir=${handoffsDir}`,
    ],
    {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        ANTIGRAVITY_LS_ADDRESS: "",
        ANTIGRAVITY_CSRF_TOKEN: "",
      },
    },
  );

  const client = new McpStdioClient(proc);
  try {
    const init = await client.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "test-client", version: "1.0.0" },
    });
    assert.equal(init.serverInfo.name, "command-hub");
    client.notify("notifications/initialized");

    const toolsRes = await client.request("tools/list");
    const openTool = toolsRes.tools.find((t) => t.name === "open_command_hub");
    assert.ok(openTool);
    assert.equal(openTool._meta?.ui?.resourceUri, "ui://command-hub/app.html");
    const entrypoints = openTool._meta?.["com.google.antigravity/ui"]?.entrypoints;
    assert.deepEqual(
      entrypoints.map((e) => e.type),
      ["aux_pane", "global"],
    );

    const appOnlyTools = toolsRes.tools.filter((t) => t.name !== "open_command_hub");
    assert.ok(appOnlyTools.length >= 10);
    const forkTool = appOnlyTools.find((t) => t.name === "hub_fork_conversation");
    assert.ok(forkTool);
    const cleanTool = appOnlyTools.find(
      (t) => t.name === "hub_clean_dialogue_handoff",
    );
    assert.ok(cleanTool);
    for (const tool of appOnlyTools) {
      assert.deepEqual(tool._meta?.ui?.visibility, ["app"]);
    }

    const resourcesRes = await client.request("resources/list");
    assert.equal(resourcesRes.resources.length, 1);
    assert.equal(resourcesRes.resources[0].mimeType, "text/html;profile=mcp-app");

    const readRes = await client.request("resources/read", {
      uri: "ui://command-hub/app.html",
    });
    assert.equal(readRes.contents.length, 1);
    assert.equal(readRes.contents[0].mimeType, "text/html;profile=mcp-app");
    const html = readRes.contents[0].text;
    assert.ok(html.includes("快捷指令台"));
    assert.ok(!/<script[^>]+src=/i.test(html));
    assert.ok(!/<link[^>]+href=["']https?:/i.test(html));

    const openRes = await client.request("tools/call", {
      name: "open_command_hub",
      arguments: {},
    });
    assert.equal(openRes.structuredContent.builtinCommands.length, 11);
    const sessionCmds = openRes.structuredContent.builtinCommands.filter(
      (c) => c.group === "session",
    );
    assert.deepEqual(
      sessionCmds.map((c) => c.id),
      ["clean-dialogue-handoff", "in-place-clean-compact", "new-parallel-session"],
    );
    assert.equal(sessionCmds[0].actionType, "send_current");
    assert.ok(sessionCmds[0].prompt.includes("clean-handoff-cli.mjs"));
    assert.equal(sessionCmds[1].actionType, "send_current");
    assert.ok(sessionCmds[1].prompt.includes("--in-place"));
    assert.equal(openRes.structuredContent.lsAvailable, false);

    const missingIdRes = await client.request("tools/call", {
      name: "hub_clean_dialogue_handoff",
      arguments: {},
    });
    assert.equal(missingIdRes.isError, true);

    const cleanRes = await client.request("tools/call", {
      name: "hub_clean_dialogue_handoff",
      arguments: { conversationId: "conv-e2e-01" },
    });
    assert.equal(cleanRes.structuredContent.createdVia, "client_fallback");
    assert.equal(cleanRes.structuredContent.conversationId, "conv-e2e-01");
    assert.equal(cleanRes.structuredContent.userTurns, 1);
    assert.equal(cleanRes.structuredContent.assistantTurns, 1);
    const cleanFileText = await readFile(cleanRes.structuredContent.savedPath, "utf8");
    assert.ok(cleanFileText.includes("实现纯净接力测试"));
    assert.ok(!cleanFileText.includes("HIDDEN_THINKING"));

    const savedRes = await client.request("tools/call", {
      name: "hub_save_custom_command",
      arguments: {
        title: "自定义测试按钮",
        group: "custom",
        prompt: "执行自定义测试指令",
        actionType: "send_current",
      },
    });
    assert.equal(savedRes.structuredContent.customCommands.length, 1);
    const savedId = savedRes.structuredContent.customCommands[0].id;

    const deletedRes = await client.request("tools/call", {
      name: "hub_delete_custom_command",
      arguments: { id: savedId },
    });
    assert.equal(deletedRes.structuredContent.customCommands.length, 0);
  } finally {
    proc.kill();
    await rm(tmpDir, { recursive: true, force: true });
  }
});
