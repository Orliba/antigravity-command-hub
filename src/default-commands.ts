import os from "node:os";
import path from "node:path";

/**
 * Built-in command definitions for the open-source Antigravity Command Hub MCP App.
 */

export type CommandGroupId =
  | "session"
  | "workflow"
  | "debug"
  | "research"
  | "custom";

export type CommandActionType =
  | "send_current"
  | "send_new"
  | "instant_fork"
  | "clean_handoff";

export interface CommandGroupMeta {
  id: CommandGroupId;
  label: string;
}

export interface HubCommand {
  id: string;
  title: string;
  group: CommandGroupId;
  description: string;
  prompt: string;
  actionType: CommandActionType;
  builtin: boolean;
}

export const COMMAND_GROUPS: readonly CommandGroupMeta[] = [
  { id: "session", label: "会话与上下文" },
  { id: "workflow", label: "规划与多 Agent 工程" },
  { id: "debug", label: "调试与核验" },
  { id: "research", label: "记忆与科研" },
  { id: "custom", label: "我的自定义" },
];

export const VALID_GROUP_IDS = new Set<CommandGroupId>(
  COMMAND_GROUPS.map((g) => g.id),
);

export function getDefaultCliScriptPath(): string {
  return path
    .join(
      os.homedir(),
      ".gemini",
      "config",
      "plugins",
      "command-hub",
      "dist",
      "clean-handoff-cli.mjs",
    )
    .replace(/\\/g, "/");
}

export function buildDefaultCommands(
  cliScriptPath = getDefaultCliScriptPath(),
): HubCommand[] {
  const normalizedCli = cliScriptPath.replace(/\\/g, "/");
  return [
    {
      id: "clean-dialogue-handoff",
      title: "纯净接力新会话",
      group: "session",
      description: "去思考与日志，100% 保留当前会话原话与结论并落盘开新会话",
      prompt: `直接运行以下单行命令执行当前会话的纯净对话接力（不要额外分析，若本地端口被沙盒拦截请仅对该命令用 BypassSandbox 重试一次，运行后直接汇报输出的新会话标题、ID 与落盘路径）：\nnode "${normalizedCli}"`,
      actionType: "send_current",
      builtin: true,
    },
    {
      id: "in-place-clean-compact",
      title: "原地去噪压缩",
      group: "session",
      description: "不换会话：剥离思考与日志并落盘纯净原话锚点，配合 /compact 零失忆",
      prompt: `直接运行以下单行命令执行当前会话的原地去噪存档（不换会话，不要额外分析，运行后直接汇报压缩率与纯净记录文件路径，并提醒可发送 /compact 释放上下文）：\nnode "${normalizedCli}" --in-place`,
      actionType: "send_current",
      builtin: true,
    },
    {
      id: "new-parallel-session",
      title: "新开并行会话",
      group: "session",
      description: "秒建干净的独立并行会话，适合另起支线或新任务",
      prompt: "新并行会话已就绪，请等待我的指令，无需扫描工作区。",
      actionType: "send_new",
      builtin: true,
    },
    {
      id: "plan-grill",
      title: "先盘问再规划",
      group: "workflow",
      description: "先盘问模糊点、前提假设与风险，再给分步计划（适用科研/工程/代码）",
      prompt:
        "立即进入 Plan + Grill-Me 模式（适用科研、工程、方案与代码）：先别直接动手执行或下最终结论，先盘问当前目标中的模糊点、隐含假设、约束边界与路线分歧，提出关键澄清问题并给出简洁分步计划，等我确认后再推进。",
      actionType: "send_current",
      builtin: true,
    },
    {
      id: "worktree-parallel",
      title: "双方案并行",
      group: "workflow",
      description: "启用 worktree-parallel 隔离对比方案 A / B",
      prompt:
        "直接按 `worktree-parallel` 技能执行：快速明确方案 A/B 差异后并行开双隔离工作区实现、跑测并对比择优。",
      actionType: "send_current",
      builtin: true,
    },
    {
      id: "orchestrator-verify",
      title: "多 Agent 编排 + 验收",
      group: "workflow",
      description: "启用 orchestrator 并行拆解并强制独立验收",
      prompt:
        "直接按 `orchestrator` 技能执行：拆解并行子任务推进，完成后安排独立 Verifier 跑测验收，减少前置铺垫。",
      actionType: "send_current",
      builtin: true,
    },
    {
      id: "deep-review",
      title: "深度推演 / 严审",
      group: "workflow",
      description: "直击要点审查架构、边界条件与潜在风险",
      prompt:
        "直接对当前方案/代码做严审：跳过背景复述，按 Critical/Major/Minor 列出 Bug、边界漏洞和具体改法。",
      actionType: "send_current",
      builtin: true,
    },
    {
      id: "browser-verify",
      title: "真实网页核验",
      group: "debug",
      description: "直接唤起 browser 子代理核验网页渲染与交互",
      prompt:
        "不要前置猜测或 `curl` 探测，立即调用 `browser` 子代理打开目标页面核验渲染与交互并如实汇报。",
      actionType: "send_current",
      builtin: true,
    },
    {
      id: "desktop-screenshot",
      title: "看我当前屏幕",
      group: "debug",
      description: "直接触发 desktop-screenshot 截屏查看当前界面",
      prompt:
        "不要多余铺垫，立即按 `desktop-screenshot` 技能直接执行截屏命令（需确认）并读取截屏文件分析界面。",
      actionType: "send_current",
      builtin: true,
    },
    {
      id: "save-memory",
      title: "沉淀到全局记忆",
      group: "research",
      description: "提炼本轮新偏好、本机路径与避坑经验写入项目记忆文件",
      prompt:
        "立即按 `memory` 技能或工作区记忆规范提炼本轮新偏好、环境路径或避坑经验，精简追加到项目 `.agents/MEMORY.md`（或用户配置的全局记忆文件中），避免重复记录。",
      actionType: "send_current",
      builtin: true,
    },
    {
      id: "paper-research",
      title: "学术文献检索 / 论文拆解",
      group: "research",
      description: "直接检索论文或拆解英文长难句与方法结论",
      prompt:
        "直接针对当前问题或文献内容执行：查论文请直接调用科学文献技能出结果，读论文请直接拆解长难句、方法与核心结论。",
      actionType: "send_current",
      builtin: true,
    },
  ];
}

export const DEFAULT_COMMANDS: readonly HubCommand[] = buildDefaultCommands();
