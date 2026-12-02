import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps";
import { z } from "zod";
import { CommandStore, type HubStateSnapshot } from "./store.js";
import { ConversationClient } from "./conversation-client.js";
import { buildDefaultCommands, COMMAND_GROUPS } from "./default-commands.js";
import { extractCleanDialogue } from "./transcript-extractor.js";

export const APP_URI = "ui://command-hub/app.html";

const ENTRYPOINT_META = {
  ui: { resourceUri: APP_URI },
  "com.google.antigravity/ui": {
    entrypoints: [
      { type: "aux_pane", title: "快捷指令台" },
      { type: "global", title: "快捷指令台" },
    ],
  },
};

const APP_ONLY_META = {
  ui: { visibility: ["app"] },
};

const GROUP_ENUM = ["session", "workflow", "debug", "research", "custom"] as const;

const OpenHubArgsSchema = z.object({
  tab: z.enum(["commands", "conversations"]).optional(),
});

const SaveCommandArgsSchema = z.object({
  id: z.string().optional(),
  title: z.string().min(1),
  group: z.enum(GROUP_ENUM).optional(),
  description: z.string().optional(),
  prompt: z.string().min(1),
  actionType: z.enum(["send_current", "send_new"]).optional(),
});

const DeleteCommandArgsSchema = z.object({
  id: z.string().min(1),
});

const ToggleBuiltinArgsSchema = z.object({
  id: z.string().min(1),
  hidden: z.boolean(),
});

const CollapsedGroupsArgsSchema = z.object({
  groups: z.array(z.string()),
});

const ListConversationsArgsSchema = z.object({
  pageSize: z.number().int().min(1).max(100).optional(),
  includeArchived: z.boolean().optional(),
  projectOnly: z.boolean().optional(),
});

const UpdateConversationArgsSchema = z.object({
  conversationId: z.string().min(1),
  annotations: z.object({
    title: z.string().optional(),
    archived: z.boolean().optional(),
    pinned: z.boolean().optional(),
    starred: z.boolean().optional(),
    tags: z.array(z.string()).optional(),
    conversationGroupId: z.string().optional(),
  }),
});

const CreateConversationArgsSchema = z.object({
  title: z.string().optional(),
  prompt: z.string().optional(),
  projectOnly: z.boolean().optional(),
});

const ForkConversationArgsSchema = z.object({
  title: z.string().optional(),
});

interface ToolSpec {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  _meta: Record<string, unknown>;
  handler: (args: Record<string, unknown>) => Promise<{
    content: Array<{ type: "text"; text: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  }>;
}

function parseCliArgs(argv: string[]): {
  dataDir: string;
  htmlPath: string;
  cliScriptPath: string;
  handoffsDir: string;
  brainDir?: string;
} {
  const selfDir = path.dirname(fileURLToPath(import.meta.url));
  let dataDir = path.resolve(selfDir, "..", "data");
  let htmlPath = path.resolve(selfDir, "app.html");
  const cliScriptPath = path.resolve(selfDir, "clean-handoff-cli.mjs");
  let handoffsDir: string | undefined;
  let brainDir: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--data-dir=")) {
      dataDir = arg.slice("--data-dir=".length);
    } else if (arg === "--data-dir" && argv[i + 1]) {
      dataDir = argv[++i];
    } else if (arg.startsWith("--html-path=")) {
      htmlPath = arg.slice("--html-path=".length);
    } else if (arg === "--html-path" && argv[i + 1]) {
      htmlPath = argv[++i];
    } else if (arg.startsWith("--handoffs-dir=")) {
      handoffsDir = arg.slice("--handoffs-dir=".length);
    } else if (arg === "--handoffs-dir" && argv[i + 1]) {
      handoffsDir = argv[++i];
    } else if (arg.startsWith("--brain-dir=")) {
      brainDir = arg.slice("--brain-dir=".length);
    } else if (arg === "--brain-dir" && argv[i + 1]) {
      brainDir = argv[++i];
    }
  }

  return {
    dataDir,
    htmlPath,
    cliScriptPath,
    handoffsDir: handoffsDir ?? path.join(dataDir, "handoffs"),
    brainDir,
  };
}

function buildAppState(
  snapshot: HubStateSnapshot,
  client: ConversationClient,
  defaultTab: "commands" | "conversations" = "commands",
): Record<string, unknown> {
  return {
    ...snapshot,
    lsAvailable: client.isAvailable(),
    contextIds: client.getContextIds(),
    defaultTab,
  };
}

function jsonTextResult(
  summary: string,
  structuredContent: Record<string, unknown>,
  isError = false,
) {
  return {
    content: [{ type: "text" as const, text: summary }],
    structuredContent,
    ...(isError ? { isError: true } : {}),
  };
}

function buildToolRegistry(
  store: CommandStore,
  client: ConversationClient,
  runtimePaths: { handoffsDir: string; brainDir?: string },
): ToolSpec[] {
  const groupListSchema = {
    type: "string",
    enum: COMMAND_GROUPS.map((g) => g.id),
  };

  return [
    {
      name: "open_command_hub",
      title: "快捷指令台",
      description:
        "打开 Antigravity 快捷指令台面板，一键触发纯净对话接力、原地去噪压缩、多 Agent 工程流、网页/屏幕核验、文献检索、会话管理及自定义指令。",
      inputSchema: {
        type: "object",
        properties: {
          tab: {
            type: "string",
            enum: ["commands", "conversations"],
            description: "初始展示的标签页（可选）",
          },
        },
        additionalProperties: false,
      },
      _meta: ENTRYPOINT_META,
      handler: async (rawArgs) => {
        const parsed = OpenHubArgsSchema.parse(rawArgs);
        const snapshot = await store.load();
        const defaultTab = parsed.tab ?? "commands";
        const visibleBuiltins =
          snapshot.builtinCommands.length - snapshot.hiddenBuiltinIds.length;
        return jsonTextResult(
          `已打开「快捷指令台」（内置可用 ${visibleBuiltins} 项，自定义 ${snapshot.customCommands.length} 项）。`,
          buildAppState(snapshot, client, defaultTab),
        );
      },
    },
    {
      name: "hub_get_state",
      title: "读取指令台状态",
      description: "App-only: 读取所有指令、隐藏状态与环境变量可用性。",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      _meta: APP_ONLY_META,
      handler: async () => {
        const snapshot = await store.load();
        return jsonTextResult("OK", buildAppState(snapshot, client));
      },
    },
    {
      name: "hub_save_custom_command",
      title: "保存自定义指令",
      description: "App-only: 新增或更新自定义快捷指令。",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          title: { type: "string" },
          group: groupListSchema,
          description: { type: "string" },
          prompt: { type: "string" },
          actionType: { type: "string", enum: ["send_current", "send_new"] },
        },
        required: ["title", "prompt"],
        additionalProperties: false,
      },
      _meta: APP_ONLY_META,
      handler: async (rawArgs) => {
        const parsed = SaveCommandArgsSchema.parse(rawArgs);
        const snapshot = await store.saveCustomCommand(parsed);
        return jsonTextResult("已保存自定义指令。", buildAppState(snapshot, client));
      },
    },
    {
      name: "hub_delete_custom_command",
      title: "删除自定义指令",
      description: "App-only: 删除指定自定义指令。",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
        additionalProperties: false,
      },
      _meta: APP_ONLY_META,
      handler: async (rawArgs) => {
        const parsed = DeleteCommandArgsSchema.parse(rawArgs);
        const snapshot = await store.deleteCustomCommand(parsed.id);
        return jsonTextResult("已删除自定义指令。", buildAppState(snapshot, client));
      },
    },
    {
      name: "hub_toggle_builtin",
      title: "切换内置指令显示",
      description: "App-only: 隐藏或恢复内置快捷指令。",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          hidden: { type: "boolean" },
        },
        required: ["id", "hidden"],
        additionalProperties: false,
      },
      _meta: APP_ONLY_META,
      handler: async (rawArgs) => {
        const parsed = ToggleBuiltinArgsSchema.parse(rawArgs);
        const snapshot = await store.setBuiltinHidden(parsed.id, parsed.hidden);
        return jsonTextResult("已更新内置指令状态。", buildAppState(snapshot, client));
      },
    },
    {
      name: "hub_reset_builtins",
      title: "恢复全部内置指令",
      description: "App-only: 恢复所有被隐藏的内置指令。",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      _meta: APP_ONLY_META,
      handler: async () => {
        const snapshot = await store.resetBuiltins();
        return jsonTextResult("已恢复全部内置指令。", buildAppState(snapshot, client));
      },
    },
    {
      name: "hub_set_collapsed_groups",
      title: "保存分组折叠状态",
      description: "App-only: 持久化分组折叠状态。",
      inputSchema: {
        type: "object",
        properties: {
          groups: { type: "array", items: { type: "string" } },
        },
        required: ["groups"],
        additionalProperties: false,
      },
      _meta: APP_ONLY_META,
      handler: async (rawArgs) => {
        const parsed = CollapsedGroupsArgsSchema.parse(rawArgs);
        const snapshot = await store.setCollapsedGroups(parsed.groups);
        return jsonTextResult("已更新分组折叠状态。", buildAppState(snapshot, client));
      },
    },
    {
      name: "hub_list_conversations",
      title: "读取本地会话列表",
      description: "App-only: 通过本地 ConversationService 列出最近会话。",
      inputSchema: {
        type: "object",
        properties: {
          pageSize: { type: "integer" },
          includeArchived: { type: "boolean" },
          projectOnly: { type: "boolean" },
        },
        additionalProperties: false,
      },
      _meta: APP_ONLY_META,
      handler: async (rawArgs) => {
        const parsed = ListConversationsArgsSchema.parse(rawArgs);
        const res = await client.listConversations(parsed);
        return jsonTextResult(
          res.error ?? "OK",
          {
            available: res.available,
            error: res.error,
            conversations: res.data?.conversations ?? [],
            nextPageToken: res.data?.nextPageToken,
            contextIds: client.getContextIds(),
          },
          Boolean(res.error && res.available),
        );
      },
    },
    {
      name: "hub_update_conversation",
      title: "更新会话标注",
      description: "App-only: 置顶、标星、归档或重命名本地会话。",
      inputSchema: {
        type: "object",
        properties: {
          conversationId: { type: "string" },
          annotations: {
            type: "object",
            properties: {
              title: { type: "string" },
              archived: { type: "boolean" },
              pinned: { type: "boolean" },
              starred: { type: "boolean" },
              tags: { type: "array", items: { type: "string" } },
              conversationGroupId: { type: "string" },
            },
          },
        },
        required: ["conversationId", "annotations"],
        additionalProperties: false,
      },
      _meta: APP_ONLY_META,
      handler: async (rawArgs) => {
        const parsed = UpdateConversationArgsSchema.parse(rawArgs);
        const res = await client.updateConversation(parsed);
        return jsonTextResult(
          res.error ?? "已更新会话状态。",
          {
            available: res.available,
            error: res.error,
            conversation: res.data?.conversation,
          },
          Boolean(res.error),
        );
      },
    },
    {
      name: "hub_create_conversation",
      title: "创建新会话",
      description: "App-only: 通过本地 ConversationService 创建新会话。",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string" },
          prompt: { type: "string" },
          projectOnly: { type: "boolean" },
        },
        additionalProperties: false,
      },
      _meta: APP_ONLY_META,
      handler: async (rawArgs) => {
        const parsed = CreateConversationArgsSchema.parse(rawArgs);
        const res = await client.createConversation(parsed);
        return jsonTextResult(
          res.error ?? "已创建新会话。",
          {
            available: res.available,
            error: res.error,
            conversation: res.data?.conversation,
          },
          Boolean(res.error),
        );
      },
    },
    {
      name: "hub_fork_conversation",
      title: "秒建分叉会话",
      description: "App-only: 后端直连创建 [分支] 新会话，不触发冗余模型思考。",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string" },
        },
        additionalProperties: false,
      },
      _meta: APP_ONLY_META,
      handler: async (rawArgs) => {
        const parsed = ForkConversationArgsSchema.parse(rawArgs);
        const res = await client.forkConversation(parsed);
        return jsonTextResult(
          res.error ?? "已创建分叉会话。",
          {
            available: res.available,
            error: res.error,
            conversation: res.data?.conversation,
            sourceTitle: res.data?.sourceTitle,
          },
          Boolean(res.error && res.available),
        );
      },
    },
    {
      name: "hub_clean_dialogue_handoff",
      title: "纯净对话接力",
      description:
        "App-only: 根据明确的 conversationId 提取该会话纯对话原文与结论并落盘，在有本地服务时自动创建 [纯净接力] 会话，否则返回交接文本供前端开新会话。",
      inputSchema: {
        type: "object",
        properties: {
          conversationId: { type: "string" },
        },
        required: ["conversationId"],
        additionalProperties: false,
      },
      _meta: APP_ONLY_META,
      handler: async (rawArgs) => {
        const targetId =
          typeof rawArgs.conversationId === "string"
            ? rawArgs.conversationId.trim()
            : "";
        if (!targetId) {
          return jsonTextResult(
            "必须提供明确的 conversationId，禁止跨会话提取。",
            { error: "conversationId is required." },
            true,
          );
        }

        const extracted = await extractCleanDialogue({
          brainDir: runtimePaths.brainDir,
          conversationId: targetId,
          handoffsDir: runtimePaths.handoffsDir,
        });

        if (!client.isAvailable()) {
          return jsonTextResult("已提取纯净对话上下文（前端接力）。", {
            available: false,
            createdVia: "client_fallback",
            ...extracted,
          });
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

        return jsonTextResult(
          createRes.error ?? "已创建纯净对话接力会话。",
          {
            available: createRes.available,
            createdVia: createRes.error ? "client_fallback" : "rpc",
            error: createRes.error,
            conversation: createRes.data?.conversation,
            ...extracted,
          },
          false,
        );
      },
    },
  ];
}

async function main() {
  const { dataDir, htmlPath, cliScriptPath, handoffsDir, brainDir } = parseCliArgs(
    process.argv.slice(2),
  );
  const store = new CommandStore(dataDir, buildDefaultCommands(cliScriptPath));
  const client = new ConversationClient();
  const tools = buildToolRegistry(store, client, { handoffsDir, brainDir });
  const toolMap = new Map(tools.map((t) => [t.name, t]));

  const server = new Server(
    { name: "command-hub", version: "1.0.0" },
    { capabilities: { tools: {}, resources: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map(({ name, title, description, inputSchema, _meta }) => ({
      name,
      title,
      description,
      inputSchema,
      _meta,
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const tool = toolMap.get(request.params.name);
    if (!tool) {
      return jsonTextResult(`Unknown tool: ${request.params.name}`, {}, true);
    }
    try {
      const args = (request.params.arguments ?? {}) as Record<string, unknown>;
      return await tool.handler(args);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return jsonTextResult(`Tool error: ${msg}`, { error: msg }, true);
    }
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: APP_URI,
        name: "快捷指令台 UI",
        description: "Antigravity Command Hub MCP App HTML UI",
        mimeType: RESOURCE_MIME_TYPE,
        _meta: { ui: { prefersBorder: false } },
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri !== APP_URI) {
      throw new Error(`Resource not found: ${request.params.uri}`);
    }
    const html = await readFile(htmlPath, "utf8");
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: { ui: { prefersBorder: false } },
        },
      ],
    };
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("[command-hub] fatal error:", err);
  process.exit(1);
});
