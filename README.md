# Antigravity Command Hub · 快捷指令台

An interactive **MCP App plugin** for **Google Antigravity** (App & IDE) that puts one-click workflows, **anti-amnesia clean-dialogue handoff**, **in-place clean archiving**, session management, and customizable shortcut buttons right in the side pane.

一款专为 **Google Antigravity** 打造的交互式侧边栏 **MCP App 插件**，提供一键快捷指令、**去噪纯净对话接力（防失忆）**、**原地去噪压缩**、会话管理以及面板内自定义按钮。

---

## Core Features / 核心特性

1. **Anti-Amnesia Session Controls / 防失忆会话控制**
   - **纯净接力新会话 (Clean Dialogue Handoff)**: Strips 90%+ noise (`thinking` traces, tool outputs, system messages) from the active session's transcript in milliseconds, keeps **100% verbatim user prompts & final assistant replies**, persists a `*_clean.md` anchor file, and opens a fresh `[纯净接力]` session automatically. Strictly bound to `ANTIGRAVITY_CONVERSATION_ID` (zero cross-session mix-ups).
   - **原地去噪压缩 (In-Place Clean Archive)**: Runs `--in-place` without switching sessions—saves the lossless `*_clean.md` anchor file so you can safely run `/compact` to free context without losing earlier decisions. Built-in always-on rule (`rules/AGENTS.md`) requires the agent to read the referenced `*_clean.md` file before acting after compaction or handoff instead of guessing from summaries.
   - **新开并行会话 (New Parallel Session)**: Spawns a clean parallel session instantly.
2. **One-Click Engineering, Debug & Research Workflows / 一键工程与科研工作流**
   - **先盘问再规划 (Plan + Grill-Me)**: Works across research, engineering, design, and coding.
   - **双方案并行 (Worktree Parallel)**, **多 Agent 编排 + 验收 (Orchestrator + Verifier)**, **深度推演 / 严审 (Deep Review)**
   - **真实网页核验 (Browser Subagent)**, **看我当前屏幕 (Desktop Screenshot)**
   - **沉淀到全局记忆 (Save Memory)**, **学术文献检索 / 论文拆解 (Paper Research)**
3. **Session Manager Tab / 会话管理标签页**
   - Zero-token local management via `ConversationService`: search, include archived, **Pin / Star / Archive / Inline Rename**, plus per-card 1-click **纯净接力**.
4. **In-Panel Custom Buttons / 面板内自定义按钮**
   - Create, edit, delete custom buttons, hide/restore built-ins, filter via real-time search, and persist collapsed groups locally.
5. **Quick Access via `/hub` / 超短斜杠唤醒**
   - Type `/hub` in any chat input box to pop open the Command Hub panel immediately.

---

## Installation / 安装方式

### Option 1: One-line `npx` install (Recommended / 推荐)

From npm (once published):
```bash
npx antigravity-command-hub
```

Or directly from GitHub:
```bash
npx github:Orliba/antigravity-command-hub
```

To uninstall:
```bash
npx antigravity-command-hub --uninstall
```

### Option 2: Antigravity CLI (`agy`)

```bash
git clone https://github.com/Orliba/antigravity-command-hub.git
agy plugin install ./antigravity-command-hub
```

### Option 3: Manual Copy / 手动安装

Copy `plugin.json`, `mcp_config.json`, `assets/`, `rules/`, `skills/`, and `dist/` into:
- Windows: `%USERPROFILE%\.gemini\config\plugins\command-hub\`
- macOS / Linux: `~/.gemini/config/plugins/command-hub/`

---

## Usage / 使用方法

1. Type **`/hub`** in any Antigravity chat to open the panel directly.
2. Or click **`+`** in the right auxiliary pane and select **「快捷指令台」** (or open it from the left sidebar).
3. Click any button to trigger it in one click, or click **`+ 新增`** to add your own reusable commands.

---

## Development & Testing / 本地开发与测试

```bash
npm install
npm run build
npm test
```

License: [MIT](./LICENSE)
