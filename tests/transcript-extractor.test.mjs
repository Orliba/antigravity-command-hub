import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const rootDir = path.resolve(import.meta.dirname, "..");

async function loadExtractorModule(tmpDir) {
  const outfile = path.join(tmpDir, "extractor.mjs");
  await build({
    entryPoints: [path.join(rootDir, "src", "transcript-extractor.ts")],
    bundle: true,
    outfile,
    format: "esm",
    platform: "node",
    target: "node22",
  });
  return import(pathToFileURL(outfile).href);
}

test("extractCleanDialogue strips thinking/tool logs, keeps verbatim dialogue, and handles long truncation", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "cmdhub-extract-"));
  try {
    const { extractCleanDialogue } = await loadExtractorModule(tmpDir);
    const brainDir = path.join(tmpDir, "brain");
    const convId = "conv-abc-123456";
    const logsDir = path.join(brainDir, convId, ".system_generated", "logs");
    const handoffsDir = path.join(tmpDir, "handoffs");
    await mkdir(logsDir, { recursive: true });

    const lines = [
      JSON.stringify({
        type: "USER_INPUT",
        content:
          "<USER_REQUEST>\n必须使用 Python 3.13 和 UTF-8，不要改动旧接口。\n</USER_REQUEST>\n<ADDITIONAL_METADATA>noise-meta</ADDITIONAL_METADATA>",
      }),
      JSON.stringify({
        type: "SYSTEM_MESSAGE",
        content: "SECRET_SYSTEM_NOISE",
      }),
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        thinking: "INTERNAL_THINKING_SHOULD_BE_REMOVED",
        tool_calls: [{ name: "run_command" }],
      }),
      JSON.stringify({
        type: "GENERIC",
        content: "MASSIVE_TOOL_OUTPUT_NOISE ".repeat(40),
      }),
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        thinking: "MORE_HIDDEN_THOUGHTS",
        content: "收到，已确认约束：Python 3.13 + UTF-8，保留旧接口不变。",
      }),
      JSON.stringify({
        type: "USER_INPUT",
        content: "<USER_REQUEST>\n把超时改成 15 秒并跑测试。\n</USER_REQUEST>",
      }),
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        thinking: "THINKING_STEP_2",
        content: "已完成超时调整为 15 秒，3 个测试全部通过。",
      }),
    ];

    await writeFile(
      path.join(logsDir, "transcript_full.jsonl"),
      lines.join("\n"),
      "utf8",
    );

    const res = await extractCleanDialogue({
      brainDir,
      conversationId: convId,
      handoffsDir,
      maxInlineChars: 10000,
    });

    assert.equal(res.conversationId, convId);
    assert.equal(res.userTurns, 2);
    assert.equal(res.assistantTurns, 2);
    assert.ok(res.savedPercent > 40);

    const savedContent = await readFile(res.savedPath, "utf8");
    assert.ok(savedContent.includes("必须使用 Python 3.13 和 UTF-8，不要改动旧接口。"));
    assert.ok(savedContent.includes("已完成超时调整为 15 秒，3 个测试全部通过。"));
    assert.ok(!savedContent.includes("INTERNAL_THINKING_SHOULD_BE_REMOVED"));
    assert.ok(!savedContent.includes("MORE_HIDDEN_THOUGHTS"));
    assert.ok(!savedContent.includes("MASSIVE_TOOL_OUTPUT_NOISE"));
    assert.ok(!savedContent.includes("SECRET_SYSTEM_NOISE"));
    assert.ok(!savedContent.includes("noise-meta"));

    assert.ok(res.handoffPrompt.includes(res.savedPath));
    assert.ok(res.handoffPrompt.includes("必须使用 Python 3.13 和 UTF-8"));

    // Verify long transcript truncation fallback
    const longLines = [...lines];
    for (let i = 0; i < 20; i++) {
      longLines.push(
        JSON.stringify({
          type: "PLANNER_RESPONSE",
          thinking: "IGNORED",
          content: `第 ${i} 轮阶段结论：` + "细节内容".repeat(40),
        }),
      );
    }
    await writeFile(
      path.join(logsDir, "transcript_full.jsonl"),
      longLines.join("\n"),
      "utf8",
    );
    await assert.rejects(
      () =>
        extractCleanDialogue({
          brainDir,
          conversationId: "",
          handoffsDir,
        }),
      /conversationId/,
    );

    const longRes = await extractCleanDialogue({
      brainDir,
      conversationId: convId,
      handoffsDir,
      maxInlineChars: 2200,
    });
    assert.ok(longRes.handoffPrompt.includes("初始目标回顾"));
    assert.ok(longRes.handoffPrompt.includes("最近对话接力"));
    assert.ok(longRes.handoffPrompt.includes("第 19 轮阶段结论"));
    assert.ok(longRes.handoffPrompt.includes(longRes.savedPath));
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});
