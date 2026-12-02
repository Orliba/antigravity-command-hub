import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export interface CleanDialogueOptions {
  brainDir?: string;
  conversationId: string;
  handoffsDir: string;
  maxInlineChars?: number;
}

export interface CleanDialogueResult {
  conversationId: string;
  transcriptPath: string;
  savedPath: string;
  originalBytes: number;
  cleanBytes: number;
  savedPercent: number;
  userTurns: number;
  assistantTurns: number;
  handoffPrompt: string;
}

interface DialogueTurn {
  role: "user" | "assistant";
  index: number;
  text: string;
}

interface RawTranscriptEntry {
  type?: string;
  content?: unknown;
}

/**
 * Extracts pure user requests and final assistant replies from Antigravity's
 * transcript_full.jsonl (stripping thinking, tool calls, and system messages),
 * persists an anchor Markdown file, and builds a ready-to-send handoff prompt.
 */
export async function extractCleanDialogue(
  options: CleanDialogueOptions,
): Promise<CleanDialogueResult> {
  const brainDir =
    options.brainDir?.trim() ||
    path.join(os.homedir(), ".gemini", "antigravity", "brain");
  const { conversationId, transcriptPath } = await locateTranscriptFile(
    brainDir,
    options.conversationId,
  );

  const rawText = await readFile(transcriptPath, "utf8");
  const originalBytes = Buffer.byteLength(rawText, "utf8");
  const turns = parseDialogueTurns(rawText);

  if (turns.length === 0) {
    throw new Error("当前会话日志中未找到可提取的纯对话内容。");
  }

  const userTurns = turns.filter((t) => t.role === "user").length;
  const assistantTurns = turns.filter((t) => t.role === "assistant").length;

  const formattedTurns = turns.map((turn) => {
    const label = turn.role === "user" ? `### 用户 #${turn.index}` : `### 助手 #${turn.index}`;
    return `${label}\n\n${turn.text}`;
  });

  const bodyMarkdown = formattedTurns.join("\n\n---\n\n");
  const cleanBytes = Buffer.byteLength(bodyMarkdown, "utf8");
  const savedPercent =
    originalBytes > 0
      ? Math.max(0, Math.round(((originalBytes - cleanBytes) / originalBytes) * 1000) / 10)
      : 0;

  const exportedAt = new Date().toISOString();
  const cleanMarkdown = [
    `# 纯净对话接力记录（去思考与工具日志）`,
    ``,
    `- **原会话 ID**: \`${conversationId}\``,
    `- **导出时间**: ${exportedAt}`,
    `- **对话轮次**: 用户 ${userTurns} 轮 / 助手 ${assistantTurns} 轮`,
    `- **体积压缩**: ${formatBytes(originalBytes)} → ${formatBytes(cleanBytes)}（已剥离 ${savedPercent}% 思考与日志噪声）`,
    ``,
    `---`,
    ``,
    bodyMarkdown,
    ``,
  ].join("\n");

  await mkdir(options.handoffsDir, { recursive: true });
  const fileName = `${formatTimestampSlug(new Date())}_${sanitizeIdPrefix(conversationId)}_clean.md`;
  const savedPath = path.join(options.handoffsDir, fileName);
  await writeFile(savedPath, cleanMarkdown, "utf8");

  const maxInlineChars = options.maxInlineChars ?? 14000;
  const handoffPrompt = buildHandoffPrompt({
    conversationId,
    savedPath,
    originalBytes,
    cleanBytes,
    savedPercent,
    turns,
    formattedTurns,
    cleanMarkdown,
    maxInlineChars,
  });

  return {
    conversationId,
    transcriptPath,
    savedPath,
    originalBytes,
    cleanBytes,
    savedPercent,
    userTurns,
    assistantTurns,
    handoffPrompt,
  };
}

async function locateTranscriptFile(
  brainDir: string,
  conversationId: string,
): Promise<{ conversationId: string; transcriptPath: string }> {
  const cleanId = conversationId?.trim();
  if (!cleanId) {
    throw new Error("必须指定明确的 conversationId，禁止跨会话猜测日志。");
  }

  const resolved = await pickTranscriptInConvDir(path.join(brainDir, cleanId));
  if (!resolved) {
    throw new Error(
      `未找到会话 ${cleanId} 的日志文件 (${path.join(brainDir, cleanId, ".system_generated", "logs")})。`,
    );
  }

  return { conversationId: cleanId, transcriptPath: resolved };
}

async function pickTranscriptInConvDir(convDir: string): Promise<string | null> {
  const logsDir = path.join(convDir, ".system_generated", "logs");
  for (const name of ["transcript_full.jsonl", "transcript.jsonl"]) {
    const candidate = path.join(logsDir, name);
    try {
      const s = await stat(candidate);
      if (s.isFile() && s.size > 0) {
        return candidate;
      }
    } catch {
      // Ignore missing candidates and fall through.
    }
  }
  return null;
}

function parseDialogueTurns(rawText: string): DialogueTurn[] {
  const turns: DialogueTurn[] = [];
  let userIdx = 0;
  let assistantIdx = 0;

  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    let entry: RawTranscriptEntry;
    try {
      entry = JSON.parse(trimmed) as RawTranscriptEntry;
    } catch {
      continue;
    }

    if (entry.type === "USER_INPUT" && typeof entry.content === "string") {
      const userText = extractUserRequestText(entry.content);
      if (userText) {
        userIdx += 1;
        turns.push({ role: "user", index: userIdx, text: userText });
      }
    } else if (
      entry.type === "PLANNER_RESPONSE" &&
      typeof entry.content === "string"
    ) {
      const assistantText = entry.content.trim();
      if (assistantText) {
        assistantIdx += 1;
        turns.push({ role: "assistant", index: assistantIdx, text: assistantText });
      }
    }
  }

  return turns;
}

function extractUserRequestText(rawContent: string): string {
  const match = rawContent.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  if (match) {
    return match[1].trim();
  }
  return rawContent
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, "")
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, "")
    .replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/g, "")
    .trim();
}

function buildHandoffPrompt(params: {
  conversationId: string;
  savedPath: string;
  originalBytes: number;
  cleanBytes: number;
  savedPercent: number;
  turns: DialogueTurn[];
  formattedTurns: string[];
  cleanMarkdown: string;
  maxInlineChars: number;
}): string {
  const header = [
    "这是从原会话无损导出的「纯净对话接力上下文」（已剥离全部思考过程、工具日志与系统噪声）：",
    `- 原会话 ID：\`${params.conversationId}\``,
    `- 完整纯净记录文件（如后续再次压缩或需要回溯细节，请直接 \`read_file\`）：\`${params.savedPath}\``,
    `- 体积变化：${formatBytes(params.originalBytes)} → ${formatBytes(params.cleanBytes)}（已去噪 ${params.savedPercent}%）`,
    "",
    "请先用 2-3 句话确认已完整接手上下文，并等待我发出下一步指令（不要擅自修改文件）。",
    "",
  ].join("\n");

  if (params.cleanMarkdown.length <= params.maxInlineChars) {
    return `${header}${params.cleanMarkdown}`;
  }

  // Long dialogue fallback: keep opening user goals + trailing ~10000 chars of recent turns.
  const openingUserTurns = params.turns
    .filter((t) => t.role === "user")
    .slice(0, 2)
    .map((t) => `### 初始需求 #${t.index}\n\n${t.text}`)
    .join("\n\n");

  const recentBudget = Math.max(4000, params.maxInlineChars - openingUserTurns.length - 1200);
  const recentBlocks: string[] = [];
  let usedChars = 0;
  for (let i = params.formattedTurns.length - 1; i >= 0; i--) {
    const block = params.formattedTurns[i];
    if (recentBlocks.length > 0 && usedChars + block.length > recentBudget) {
      break;
    }
    recentBlocks.unshift(block);
    usedChars += block.length + 7;
  }

  return [
    header,
    "## 初始目标回顾",
    "",
    openingUserTurns,
    "",
    "---",
    "",
    `## 最近对话接力（中间较早轮次已完整保存在 \`${params.savedPath}\`）`,
    "",
    recentBlocks.join("\n\n---\n\n"),
  ].join("\n");
}

function formatTimestampSlug(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function sanitizeIdPrefix(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 8) || "session";
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}
