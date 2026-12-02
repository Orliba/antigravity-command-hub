import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ConversationClient } from "./conversation-client.js";
import { extractCleanDialogue } from "./transcript-extractor.js";

function parseArgs(argv: string[]): {
  conversationId?: string;
  brainDir?: string;
  handoffsDir: string;
  inPlace: boolean;
} {
  let conversationId = process.env.ANTIGRAVITY_CONVERSATION_ID;
  let brainDir: string | undefined;
  let handoffsDir: string | undefined;
  let inPlace = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--in-place") {
      inPlace = true;
    } else if (arg.startsWith("--conversation-id=")) {
      conversationId = arg.slice("--conversation-id=".length);
    } else if (arg === "--conversation-id" && argv[i + 1]) {
      conversationId = argv[++i];
    } else if (arg.startsWith("--brain-dir=")) {
      brainDir = arg.slice("--brain-dir=".length);
    } else if (arg === "--brain-dir" && argv[i + 1]) {
      brainDir = argv[++i];
    } else if (arg.startsWith("--handoffs-dir=")) {
      handoffsDir = arg.slice("--handoffs-dir=".length);
    } else if (arg === "--handoffs-dir" && argv[i + 1]) {
      handoffsDir = argv[++i];
    }
  }

  const cwdAgentsDir = path.join(process.cwd(), ".agents");
  const resolvedHandoffsDir =
    handoffsDir ??
    (existsSync(cwdAgentsDir)
      ? path.join(cwdAgentsDir, "handoffs")
      : path.join(
          os.homedir(),
          ".gemini",
          "antigravity",
          "plugin_data",
          "command-hub",
          "handoffs",
        ));

  return { conversationId, brainDir, handoffsDir: resolvedHandoffsDir, inPlace };
}

async function main() {
  const { conversationId, brainDir, handoffsDir, inPlace } = parseArgs(
    process.argv.slice(2),
  );

  if (!conversationId?.trim()) {
    console.error(
      "ERROR: 未检测到当前会话 ID（ANTIGRAVITY_CONVERSATION_ID），无法执行精确纯净接力。",
    );
    process.exit(1);
  }

  const extracted = await extractCleanDialogue({
    brainDir,
    conversationId: conversationId.trim(),
    handoffsDir,
  });

  if (inPlace) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: "in_place",
          sourceConversationId: extracted.conversationId,
          savedPath: extracted.savedPath,
          userTurns: extracted.userTurns,
          assistantTurns: extracted.assistantTurns,
          originalBytes: extracted.originalBytes,
          cleanBytes: extracted.cleanBytes,
          savedPercent: extracted.savedPercent,
          nextStep:
            "可在输入框发送 /compact 压缩释放上下文窗口；完整纯净原话与结论已永久落盘，随时可 read_file 精确找回。",
        },
        null,
        2,
      ),
    );
    return;
  }

  const client = new ConversationClient();
  if (!client.isAvailable()) {
    console.error(
      `SAVED_PATH=${extracted.savedPath}\nERROR: 已导出纯净记录，但缺少 ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN，无法自动创建新会话。`,
    );
    process.exit(1);
  }

  let sourceTitle = "";
  const convRes = await client.getConversation(extracted.conversationId);
  if (convRes.data?.conversation) {
    sourceTitle =
      convRes.data.conversation.annotations?.title?.trim() ||
      convRes.data.conversation.state?.summary?.trim() ||
      "";
  }

  const cleanTitle = sourceTitle.replace(/^\[(分支|接力|纯净接力)\]\s*/, "");
  const branchTitle = cleanTitle
    ? `[纯净接力] ${cleanTitle}`
    : "[纯净接力] 对话接力";

  const createRes = await client.createConversation({
    title: branchTitle,
    prompt: extracted.handoffPrompt,
    projectOnly: true,
    tags: ["clean-handoff"],
  });

  if (createRes.error || !createRes.data?.conversation?.id) {
    console.error(
      `SAVED_PATH=${extracted.savedPath}\nERROR: ${createRes.error || "CreateConversation 未返回新会话 ID"}`,
    );
    process.exit(1);
  }

  const newConv = createRes.data.conversation;
  const finalTitle = newConv.annotations?.title?.trim() || branchTitle;
  console.log(
    JSON.stringify(
      {
        ok: true,
        mode: "handoff",
        sourceConversationId: extracted.conversationId,
        newConversationId: newConv.id,
        newTitle: finalTitle,
        savedPath: extracted.savedPath,
        userTurns: extracted.userTurns,
        assistantTurns: extracted.assistantTurns,
        originalBytes: extracted.originalBytes,
        cleanBytes: extracted.cleanBytes,
        savedPercent: extracted.savedPercent,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
