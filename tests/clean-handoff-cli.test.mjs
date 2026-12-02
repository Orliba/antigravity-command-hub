import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const rootDir = path.resolve(import.meta.dirname, "..");
const cliPath = path.join(rootDir, "dist", "clean-handoff-cli.mjs");

test("clean-handoff-cli strictly binds to ANTIGRAVITY_CONVERSATION_ID even when another session is newer", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "cmdhub-cli-"));
  const brainDir = path.join(tmpDir, "brain");
  const handoffsDir = path.join(tmpDir, "handoffs");
  const targetId = "conv-research-model";
  const otherId = "conv-plugin-builder";

  const targetLogs = path.join(brainDir, targetId, ".system_generated", "logs");
  const otherLogs = path.join(brainDir, otherId, ".system_generated", "logs");
  await mkdir(targetLogs, { recursive: true });
  await mkdir(otherLogs, { recursive: true });

  await writeFile(
    path.join(targetLogs, "transcript_full.jsonl"),
    [
      JSON.stringify({
        type: "USER_INPUT",
        content: "<USER_REQUEST>\n分析 Transformer 模型结构与实验超参\n</USER_REQUEST>",
      }),
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        thinking: "TARGET_THINKING",
        content: "模型结论：学习率 1e-4，batch size 32。",
      }),
    ].join("\n"),
    "utf8",
  );

  // Wait briefly so the other conversation has a strictly newer mtime.
  await new Promise((r) => setTimeout(r, 30));
  await writeFile(
    path.join(otherLogs, "transcript_full.jsonl"),
    [
      JSON.stringify({
        type: "USER_INPUT",
        content: "<USER_REQUEST>\n做插件的无关对话\n</USER_REQUEST>",
      }),
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        content: "插件已部署完成。",
      }),
    ].join("\n"),
    "utf8",
  );

  const calls = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      calls.push({ url: req.url, body });
      res.writeHead(200, { "Content-Type": "application/json" });
      if (req.url?.endsWith("/GetConversation")) {
        res.end(
          JSON.stringify({
            id: targetId,
            annotations: { title: "新模型研究" },
          }),
        );
      } else {
        res.end(
          JSON.stringify({
            conversation: {
              id: "conv-new-handoff",
              annotations: { title: body.title },
            },
          }),
        );
      }
    });
  });

  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();

    const { stdout } = await execFileAsync(
      process.execPath,
      [cliPath, `--brain-dir=${brainDir}`, `--handoffs-dir=${handoffsDir}`],
      {
        env: {
          ...process.env,
          ANTIGRAVITY_CONVERSATION_ID: targetId,
          ANTIGRAVITY_PROJECT_ID: "proj-research",
          ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${addr.port}`,
          ANTIGRAVITY_CSRF_TOKEN: "csrf-ok",
        },
      },
    );

    const out = JSON.parse(stdout);
    assert.equal(out.ok, true);
    assert.equal(out.sourceConversationId, targetId);
    assert.equal(out.newConversationId, "conv-new-handoff");
    assert.equal(out.newTitle, "[纯净接力] 新模型研究");

    const savedMd = await readFile(out.savedPath, "utf8");
    assert.ok(savedMd.includes("分析 Transformer 模型结构与实验超参"));
    assert.ok(savedMd.includes("模型结论：学习率 1e-4"));
    assert.ok(!savedMd.includes("做插件的无关对话"));
    assert.ok(!savedMd.includes("TARGET_THINKING"));

    assert.equal(calls.length, 2);
    assert.equal(calls[0].body.conversationId, targetId);
    assert.equal(calls[1].body.projectId, "proj-research");
    assert.equal(calls[1].body.title, "[纯净接力] 新模型研究");
    assert.ok(calls[1].body.prompt[0].text.includes("分析 Transformer 模型结构与实验超参"));
    assert.ok(!calls[1].body.prompt[0].text.includes("做插件的无关对话"));

    // Verify --in-place mode archives clean dialogue without touching ConversationService.
    const callsBeforeInPlace = calls.length;
    const { stdout: inPlaceStdout } = await execFileAsync(
      process.execPath,
      [
        cliPath,
        "--in-place",
        `--brain-dir=${brainDir}`,
        `--handoffs-dir=${handoffsDir}`,
      ],
      {
        env: {
          ...process.env,
          ANTIGRAVITY_CONVERSATION_ID: targetId,
          ANTIGRAVITY_LS_ADDRESS: "",
          ANTIGRAVITY_CSRF_TOKEN: "",
        },
      },
    );
    const inPlaceOut = JSON.parse(inPlaceStdout);
    assert.equal(inPlaceOut.ok, true);
    assert.equal(inPlaceOut.mode, "in_place");
    assert.equal(inPlaceOut.sourceConversationId, targetId);
    assert.equal(calls.length, callsBeforeInPlace);
    const inPlaceSaved = await readFile(inPlaceOut.savedPath, "utf8");
    assert.ok(inPlaceSaved.includes("分析 Transformer 模型结构与实验超参"));
    assert.ok(!inPlaceSaved.includes("TARGET_THINKING"));
  } finally {
    server.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
});
