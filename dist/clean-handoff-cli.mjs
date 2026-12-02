// src/clean-handoff-cli.ts
import { existsSync } from "node:fs";
import os2 from "node:os";
import path2 from "node:path";

// src/conversation-client.ts
var ConversationClient = class {
  getEnv;
  timeoutMs;
  constructor(getEnv = readProcessEnv, timeoutMs = 5e3) {
    this.getEnv = getEnv;
    this.timeoutMs = timeoutMs;
  }
  /**
   * Returns true when both ANTIGRAVITY_LS_ADDRESS and ANTIGRAVITY_CSRF_TOKEN are present.
   */
  isAvailable() {
    const env = this.getEnv();
    return Boolean(env.address?.trim() && env.csrfToken?.trim());
  }
  /**
   * Returns current project & conversation context identifiers if exposed by host.
   */
  getContextIds() {
    const env = this.getEnv();
    return {
      projectId: env.projectId || void 0,
      conversationId: env.conversationId || void 0
    };
  }
  async listConversations(options) {
    const env = this.getEnv();
    const body = {
      pageSize: Math.min(Math.max(options?.pageSize ?? 30, 1), 100),
      includeArchived: Boolean(options?.includeArchived)
    };
    if (options?.projectOnly && env.projectId) {
      body.projectId = env.projectId;
    }
    return this.call(
      "ListConversations",
      body
    ).then((res) => {
      if (!res.available) {
        return { available: false, error: res.error };
      }
      return {
        available: true,
        error: res.error,
        data: {
          conversations: res.data?.conversations ?? [],
          nextPageToken: res.data?.nextPageToken
        }
      };
    });
  }
  async updateConversation(params) {
    if (!params.conversationId.trim()) {
      return { available: this.isAvailable(), error: "conversationId is required." };
    }
    return this.call("UpdateConversation", {
      conversationId: params.conversationId,
      annotations: params.annotations
    }).then((res) => ({
      available: res.available,
      error: res.error,
      data: res.data ? { conversation: res.data } : void 0
    }));
  }
  async getConversation(conversationId) {
    if (!conversationId.trim()) {
      return { available: this.isAvailable(), error: "conversationId is required." };
    }
    return this.call("GetConversation", {
      conversationId
    }).then((res) => ({
      available: res.available,
      error: res.error,
      data: res.data ? { conversation: res.data } : void 0
    }));
  }
  async createConversation(params) {
    const env = this.getEnv();
    const body = {};
    if (params.title?.trim()) {
      body.title = params.title.trim();
    }
    if (params.model?.trim()) {
      body.model = params.model.trim();
    }
    if (params.tags?.length) {
      body.tags = params.tags;
    }
    if (params.projectOnly !== false && env.projectId) {
      body.projectId = env.projectId;
    }
    if (params.prompt?.trim()) {
      body.prompt = [{ text: params.prompt.trim() }];
    }
    return this.call(
      "CreateConversation",
      body
    );
  }
  /**
   * Instantly creates a branched conversation in the current project without triggering an LLM turn.
   */
  async forkConversation(params) {
    if (!this.isAvailable()) {
      return {
        available: false,
        error: "\u5F53\u524D MCP \u5B50\u8FDB\u7A0B\u672A\u83B7\u53D6\u5230 ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN \u73AF\u5883\u53D8\u91CF\u3002"
      };
    }
    const env = this.getEnv();
    const targetId = params?.conversationId?.trim() || env.conversationId?.trim();
    let source;
    if (targetId) {
      const getRes = await this.getConversation(targetId);
      if (getRes.data?.conversation) {
        source = getRes.data.conversation;
      }
    }
    const rawSourceTitle = source?.annotations?.title?.trim() || source?.state?.summary?.trim() || "";
    const cleanSourceTitle = rawSourceTitle.replace(/^\[分支\]\s*/, "");
    const branchTitle = params?.title?.trim() || (cleanSourceTitle ? `[\u5206\u652F] ${cleanSourceTitle}` : "[\u5206\u652F] \u65B0\u5206\u652F\u4F1A\u8BDD");
    const createRes = await this.createConversation({
      title: branchTitle,
      projectOnly: true,
      tags: ["fork"]
    });
    return {
      available: createRes.available,
      error: createRes.error,
      data: {
        conversation: createRes.data?.conversation,
        sourceTitle: cleanSourceTitle || void 0
      }
    };
  }
  async call(method, payload) {
    const env = this.getEnv();
    const address = env.address?.trim();
    const csrfToken = env.csrfToken?.trim();
    if (!address || !csrfToken) {
      return {
        available: false,
        error: "\u5F53\u524D MCP \u5B50\u8FDB\u7A0B\u672A\u83B7\u53D6\u5230 ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN \u73AF\u5883\u53D8\u91CF\u3002"
      };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const url = `http://${address}/product.v1.ConversationService/${method}`;
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Connect-Protocol-Version": "1",
          "x-antigravity-csrf-token": csrfToken
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      const text = await response.text();
      if (!response.ok) {
        return {
          available: true,
          error: `ConversationService/${method} failed (${response.status}): ${text.slice(0, 240)}`
        };
      }
      const data = text ? JSON.parse(text) : {};
      return { available: true, data };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        available: false,
        error: `\u65E0\u6CD5\u8FDE\u63A5\u672C\u5730 ConversationService: ${message}`
      };
    } finally {
      clearTimeout(timer);
    }
  }
};
function readProcessEnv() {
  return {
    address: process.env.ANTIGRAVITY_LS_ADDRESS,
    csrfToken: process.env.ANTIGRAVITY_CSRF_TOKEN,
    projectId: process.env.ANTIGRAVITY_PROJECT_ID,
    conversationId: process.env.ANTIGRAVITY_CONVERSATION_ID
  };
}

// src/transcript-extractor.ts
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
async function extractCleanDialogue(options) {
  const brainDir = options.brainDir?.trim() || path.join(os.homedir(), ".gemini", "antigravity", "brain");
  const { conversationId, transcriptPath } = await locateTranscriptFile(
    brainDir,
    options.conversationId
  );
  const rawText = await readFile(transcriptPath, "utf8");
  const originalBytes = Buffer.byteLength(rawText, "utf8");
  const turns = parseDialogueTurns(rawText);
  if (turns.length === 0) {
    throw new Error("\u5F53\u524D\u4F1A\u8BDD\u65E5\u5FD7\u4E2D\u672A\u627E\u5230\u53EF\u63D0\u53D6\u7684\u7EAF\u5BF9\u8BDD\u5185\u5BB9\u3002");
  }
  const userTurns = turns.filter((t) => t.role === "user").length;
  const assistantTurns = turns.filter((t) => t.role === "assistant").length;
  const formattedTurns = turns.map((turn) => {
    const label = turn.role === "user" ? `### \u7528\u6237 #${turn.index}` : `### \u52A9\u624B #${turn.index}`;
    return `${label}

${turn.text}`;
  });
  const bodyMarkdown = formattedTurns.join("\n\n---\n\n");
  const cleanBytes = Buffer.byteLength(bodyMarkdown, "utf8");
  const savedPercent = originalBytes > 0 ? Math.max(0, Math.round((originalBytes - cleanBytes) / originalBytes * 1e3) / 10) : 0;
  const exportedAt = (/* @__PURE__ */ new Date()).toISOString();
  const cleanMarkdown = [
    `# \u7EAF\u51C0\u5BF9\u8BDD\u63A5\u529B\u8BB0\u5F55\uFF08\u53BB\u601D\u8003\u4E0E\u5DE5\u5177\u65E5\u5FD7\uFF09`,
    ``,
    `- **\u539F\u4F1A\u8BDD ID**: \`${conversationId}\``,
    `- **\u5BFC\u51FA\u65F6\u95F4**: ${exportedAt}`,
    `- **\u5BF9\u8BDD\u8F6E\u6B21**: \u7528\u6237 ${userTurns} \u8F6E / \u52A9\u624B ${assistantTurns} \u8F6E`,
    `- **\u4F53\u79EF\u538B\u7F29**: ${formatBytes(originalBytes)} \u2192 ${formatBytes(cleanBytes)}\uFF08\u5DF2\u5265\u79BB ${savedPercent}% \u601D\u8003\u4E0E\u65E5\u5FD7\u566A\u58F0\uFF09`,
    ``,
    `---`,
    ``,
    bodyMarkdown,
    ``
  ].join("\n");
  await mkdir(options.handoffsDir, { recursive: true });
  const fileName = `${formatTimestampSlug(/* @__PURE__ */ new Date())}_${sanitizeIdPrefix(conversationId)}_clean.md`;
  const savedPath = path.join(options.handoffsDir, fileName);
  await writeFile(savedPath, cleanMarkdown, "utf8");
  const maxInlineChars = options.maxInlineChars ?? 14e3;
  const handoffPrompt = buildHandoffPrompt({
    conversationId,
    savedPath,
    originalBytes,
    cleanBytes,
    savedPercent,
    turns,
    formattedTurns,
    cleanMarkdown,
    maxInlineChars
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
    handoffPrompt
  };
}
async function locateTranscriptFile(brainDir, conversationId) {
  const cleanId = conversationId?.trim();
  if (!cleanId) {
    throw new Error("\u5FC5\u987B\u6307\u5B9A\u660E\u786E\u7684 conversationId\uFF0C\u7981\u6B62\u8DE8\u4F1A\u8BDD\u731C\u6D4B\u65E5\u5FD7\u3002");
  }
  const resolved = await pickTranscriptInConvDir(path.join(brainDir, cleanId));
  if (!resolved) {
    throw new Error(
      `\u672A\u627E\u5230\u4F1A\u8BDD ${cleanId} \u7684\u65E5\u5FD7\u6587\u4EF6 (${path.join(brainDir, cleanId, ".system_generated", "logs")})\u3002`
    );
  }
  return { conversationId: cleanId, transcriptPath: resolved };
}
async function pickTranscriptInConvDir(convDir) {
  const logsDir = path.join(convDir, ".system_generated", "logs");
  for (const name of ["transcript_full.jsonl", "transcript.jsonl"]) {
    const candidate = path.join(logsDir, name);
    try {
      const s = await stat(candidate);
      if (s.isFile() && s.size > 0) {
        return candidate;
      }
    } catch {
    }
  }
  return null;
}
function parseDialogueTurns(rawText) {
  const turns = [];
  let userIdx = 0;
  let assistantIdx = 0;
  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let entry;
    try {
      entry = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (entry.type === "USER_INPUT" && typeof entry.content === "string") {
      const userText = extractUserRequestText(entry.content);
      if (userText) {
        userIdx += 1;
        turns.push({ role: "user", index: userIdx, text: userText });
      }
    } else if (entry.type === "PLANNER_RESPONSE" && typeof entry.content === "string") {
      const assistantText = entry.content.trim();
      if (assistantText) {
        assistantIdx += 1;
        turns.push({ role: "assistant", index: assistantIdx, text: assistantText });
      }
    }
  }
  return turns;
}
function extractUserRequestText(rawContent) {
  const match = rawContent.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  if (match) {
    return match[1].trim();
  }
  return rawContent.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, "").replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, "").replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/g, "").trim();
}
function buildHandoffPrompt(params) {
  const header = [
    "\u8FD9\u662F\u4ECE\u539F\u4F1A\u8BDD\u65E0\u635F\u5BFC\u51FA\u7684\u300C\u7EAF\u51C0\u5BF9\u8BDD\u63A5\u529B\u4E0A\u4E0B\u6587\u300D\uFF08\u5DF2\u5265\u79BB\u5168\u90E8\u601D\u8003\u8FC7\u7A0B\u3001\u5DE5\u5177\u65E5\u5FD7\u4E0E\u7CFB\u7EDF\u566A\u58F0\uFF09\uFF1A",
    `- \u539F\u4F1A\u8BDD ID\uFF1A\`${params.conversationId}\``,
    `- \u5B8C\u6574\u7EAF\u51C0\u8BB0\u5F55\u6587\u4EF6\uFF08\u5982\u540E\u7EED\u518D\u6B21\u538B\u7F29\u6216\u9700\u8981\u56DE\u6EAF\u7EC6\u8282\uFF0C\u8BF7\u76F4\u63A5 \`read_file\`\uFF09\uFF1A\`${params.savedPath}\``,
    `- \u4F53\u79EF\u53D8\u5316\uFF1A${formatBytes(params.originalBytes)} \u2192 ${formatBytes(params.cleanBytes)}\uFF08\u5DF2\u53BB\u566A ${params.savedPercent}%\uFF09`,
    "",
    "\u8BF7\u5148\u7528 2-3 \u53E5\u8BDD\u786E\u8BA4\u5DF2\u5B8C\u6574\u63A5\u624B\u4E0A\u4E0B\u6587\uFF0C\u5E76\u7B49\u5F85\u6211\u53D1\u51FA\u4E0B\u4E00\u6B65\u6307\u4EE4\uFF08\u4E0D\u8981\u64C5\u81EA\u4FEE\u6539\u6587\u4EF6\uFF09\u3002",
    ""
  ].join("\n");
  if (params.cleanMarkdown.length <= params.maxInlineChars) {
    return `${header}${params.cleanMarkdown}`;
  }
  const openingUserTurns = params.turns.filter((t) => t.role === "user").slice(0, 2).map((t) => `### \u521D\u59CB\u9700\u6C42 #${t.index}

${t.text}`).join("\n\n");
  const recentBudget = Math.max(4e3, params.maxInlineChars - openingUserTurns.length - 1200);
  const recentBlocks = [];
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
    "## \u521D\u59CB\u76EE\u6807\u56DE\u987E",
    "",
    openingUserTurns,
    "",
    "---",
    "",
    `## \u6700\u8FD1\u5BF9\u8BDD\u63A5\u529B\uFF08\u4E2D\u95F4\u8F83\u65E9\u8F6E\u6B21\u5DF2\u5B8C\u6574\u4FDD\u5B58\u5728 \`${params.savedPath}\`\uFF09`,
    "",
    recentBlocks.join("\n\n---\n\n")
  ].join("\n");
}
function formatTimestampSlug(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}
function sanitizeIdPrefix(id) {
  return id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 8) || "session";
}
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

// src/clean-handoff-cli.ts
function parseArgs(argv) {
  let conversationId = process.env.ANTIGRAVITY_CONVERSATION_ID;
  let brainDir;
  let handoffsDir;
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
  const cwdAgentsDir = path2.join(process.cwd(), ".agents");
  const resolvedHandoffsDir = handoffsDir ?? (existsSync(cwdAgentsDir) ? path2.join(cwdAgentsDir, "handoffs") : path2.join(
    os2.homedir(),
    ".gemini",
    "antigravity",
    "plugin_data",
    "command-hub",
    "handoffs"
  ));
  return { conversationId, brainDir, handoffsDir: resolvedHandoffsDir, inPlace };
}
async function main() {
  const { conversationId, brainDir, handoffsDir, inPlace } = parseArgs(
    process.argv.slice(2)
  );
  if (!conversationId?.trim()) {
    console.error(
      "ERROR: \u672A\u68C0\u6D4B\u5230\u5F53\u524D\u4F1A\u8BDD ID\uFF08ANTIGRAVITY_CONVERSATION_ID\uFF09\uFF0C\u65E0\u6CD5\u6267\u884C\u7CBE\u786E\u7EAF\u51C0\u63A5\u529B\u3002"
    );
    process.exit(1);
  }
  const extracted = await extractCleanDialogue({
    brainDir,
    conversationId: conversationId.trim(),
    handoffsDir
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
          nextStep: "\u53EF\u5728\u8F93\u5165\u6846\u53D1\u9001 /compact \u538B\u7F29\u91CA\u653E\u4E0A\u4E0B\u6587\u7A97\u53E3\uFF1B\u5B8C\u6574\u7EAF\u51C0\u539F\u8BDD\u4E0E\u7ED3\u8BBA\u5DF2\u6C38\u4E45\u843D\u76D8\uFF0C\u968F\u65F6\u53EF read_file \u7CBE\u786E\u627E\u56DE\u3002"
        },
        null,
        2
      )
    );
    return;
  }
  const client = new ConversationClient();
  if (!client.isAvailable()) {
    console.error(
      `SAVED_PATH=${extracted.savedPath}
ERROR: \u5DF2\u5BFC\u51FA\u7EAF\u51C0\u8BB0\u5F55\uFF0C\u4F46\u7F3A\u5C11 ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN\uFF0C\u65E0\u6CD5\u81EA\u52A8\u521B\u5EFA\u65B0\u4F1A\u8BDD\u3002`
    );
    process.exit(1);
  }
  let sourceTitle = "";
  const convRes = await client.getConversation(extracted.conversationId);
  if (convRes.data?.conversation) {
    sourceTitle = convRes.data.conversation.annotations?.title?.trim() || convRes.data.conversation.state?.summary?.trim() || "";
  }
  const cleanTitle = sourceTitle.replace(/^\[(分支|接力|纯净接力)\]\s*/, "");
  const branchTitle = cleanTitle ? `[\u7EAF\u51C0\u63A5\u529B] ${cleanTitle}` : "[\u7EAF\u51C0\u63A5\u529B] \u5BF9\u8BDD\u63A5\u529B";
  const createRes = await client.createConversation({
    title: branchTitle,
    prompt: extracted.handoffPrompt,
    projectOnly: true,
    tags: ["clean-handoff"]
  });
  if (createRes.error || !createRes.data?.conversation?.id) {
    console.error(
      `SAVED_PATH=${extracted.savedPath}
ERROR: ${createRes.error || "CreateConversation \u672A\u8FD4\u56DE\u65B0\u4F1A\u8BDD ID"}`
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
        savedPercent: extracted.savedPercent
      },
      null,
      2
    )
  );
}
main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
