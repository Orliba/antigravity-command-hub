import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

type CommandGroupId = "session" | "workflow" | "debug" | "research" | "custom";
type CommandActionType =
  | "send_current"
  | "send_new"
  | "instant_fork"
  | "clean_handoff";

interface CommandGroupMeta {
  id: CommandGroupId;
  label: string;
}

interface HubCommand {
  id: string;
  title: string;
  group: CommandGroupId;
  description: string;
  prompt: string;
  actionType: CommandActionType;
  builtin: boolean;
}

interface HubStatePayload {
  groups: CommandGroupMeta[];
  builtinCommands: HubCommand[];
  customCommands: HubCommand[];
  hiddenBuiltinIds: string[];
  collapsedGroups: CommandGroupId[];
  lsAvailable: boolean;
  contextIds?: { projectId?: string; conversationId?: string };
  defaultTab?: "commands" | "conversations";
}

interface ConversationRecord {
  id: string;
  metadata?: {
    createTime?: string;
    projectId?: string;
    parentConversationId?: string;
  };
  annotations?: {
    title?: string;
    archived?: boolean;
    pinned?: boolean;
    starred?: boolean;
  };
  state?: {
    summary?: string;
    runState?: string;
    updateTime?: string;
  };
}

const app = new App({ name: "快捷指令台", version: "1.0.0" }, {});

let state: HubStatePayload | null = null;
let conversations: ConversationRecord[] = [];
let convAvailable = true;
let convError: string | undefined;
let activeTab: "commands" | "conversations" = "commands";
let searchQuery = "";
let convQuery = "";
let includeArchived = false;
let showBuiltinManager = false;
let editingConvId: string | null = null;
let toastTimer: number | undefined;

const el = {
  tabCommands: document.getElementById("tab-commands") as HTMLButtonElement,
  tabConversations: document.getElementById("tab-conversations") as HTMLButtonElement,
  viewCommands: document.getElementById("view-commands") as HTMLElement,
  viewConversations: document.getElementById("view-conversations") as HTMLElement,
  globalHint: document.getElementById("global-hint") as HTMLElement,
  cmdSearch: document.getElementById("cmd-search") as HTMLInputElement,
  btnAddCmd: document.getElementById("btn-add-cmd") as HTMLButtonElement,
  btnManageBuiltins: document.getElementById("btn-manage-builtins") as HTMLButtonElement,
  customEditor: document.getElementById("custom-editor") as HTMLElement,
  editorHeading: document.getElementById("editor-heading") as HTMLElement,
  customForm: document.getElementById("custom-form") as HTMLFormElement,
  editId: document.getElementById("edit-id") as HTMLInputElement,
  editTitle: document.getElementById("edit-title") as HTMLInputElement,
  editGroup: document.getElementById("edit-group") as HTMLSelectElement,
  editAction: document.getElementById("edit-action") as HTMLSelectElement,
  editDesc: document.getElementById("edit-desc") as HTMLInputElement,
  editPrompt: document.getElementById("edit-prompt") as HTMLTextAreaElement,
  btnCloseEditor: document.getElementById("btn-close-editor") as HTMLButtonElement,
  btnCancelEditor: document.getElementById("btn-cancel-editor") as HTMLButtonElement,
  builtinManager: document.getElementById("builtin-manager") as HTMLElement,
  builtinList: document.getElementById("builtin-list") as HTMLElement,
  btnResetBuiltins: document.getElementById("btn-reset-builtins") as HTMLButtonElement,
  btnCloseBuiltins: document.getElementById("btn-close-builtins") as HTMLButtonElement,
  commandsContainer: document.getElementById("commands-container") as HTMLElement,
  convSearch: document.getElementById("conv-search") as HTMLInputElement,
  convArchived: document.getElementById("conv-archived") as HTMLInputElement,
  btnConvRefresh: document.getElementById("btn-conv-refresh") as HTMLButtonElement,
  btnConvNew: document.getElementById("btn-conv-new") as HTMLButtonElement,
  convFallback: document.getElementById("conv-fallback") as HTMLElement,
  convList: document.getElementById("conv-list") as HTMLElement,
  toast: document.getElementById("toast") as HTMLElement,
};

function canMessageHost(): boolean {
  return Boolean(app.getHostCapabilities()?.message);
}

function showToast(msg: string, isError = false) {
  el.toast.textContent = msg;
  el.toast.classList.toggle("error", isError);
  el.toast.classList.add("visible");
  if (toastTimer) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    el.toast.classList.remove("visible");
  }, 2400);
}

function applyHostContext(ctx: ReturnType<App["getHostContext"]>) {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.setAttribute("data-theme", ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

function updateCapabilityBanner() {
  const hasMessage = canMessageHost();
  el.globalHint.classList.toggle("hidden", hasMessage);
}

function populateGroupSelect() {
  if (!state) return;
  el.editGroup.innerHTML = "";
  for (const g of state.groups) {
    const opt = document.createElement("option");
    opt.value = g.id;
    opt.textContent = g.label;
    el.editGroup.appendChild(opt);
  }
  el.editGroup.value = "custom";
}

function setActiveTab(tab: "commands" | "conversations") {
  activeTab = tab;
  const isCmd = tab === "commands";
  el.tabCommands.classList.toggle("active", isCmd);
  el.tabCommands.setAttribute("aria-selected", String(isCmd));
  el.tabConversations.classList.toggle("active", !isCmd);
  el.tabConversations.setAttribute("aria-selected", String(!isCmd));
  el.viewCommands.classList.toggle("hidden", !isCmd);
  el.viewConversations.classList.toggle("hidden", isCmd);
  if (!isCmd) {
    void loadConversations();
  }
}

async function callAppTool<T extends Record<string, unknown>>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<T | null> {
  try {
    const res = await app.callServerTool({ name, arguments: args });
    if (res.isError) {
      const msg = res.content?.[0]?.type === "text" ? res.content[0].text : "调用失败";
      showToast(msg, true);
      return null;
    }
    return (res.structuredContent as T | undefined) ?? null;
  } catch (err) {
    showToast(err instanceof Error ? err.message : "请求失败", true);
    return null;
  }
}

async function hydrateState() {
  const data = await callAppTool<HubStatePayload>("hub_get_state");
  if (data) {
    applyState(data);
  }
}

function applyState(next: HubStatePayload) {
  state = next;
  populateGroupSelect();
  updateCapabilityBanner();
  if (next.defaultTab && next.defaultTab !== activeTab) {
    setActiveTab(next.defaultTab);
  }
  renderCommands();
  renderBuiltinManager();
}

async function executeCommand(cmd: HubCommand, btnEl?: HTMLButtonElement) {
  if (btnEl) {
    btnEl.disabled = true;
  }
  try {
    if (cmd.actionType === "clean_handoff") {
      const targetConvId = state?.contextIds?.conversationId;
      if (targetConvId) {
        showToast("正在剥离思考与日志，生成纯净接力...");
        const res = await callAppTool<{
          available: boolean;
          createdVia?: string;
          error?: string;
          savedPercent?: number;
          handoffPrompt?: string;
        }>("hub_clean_dialogue_handoff", { conversationId: targetConvId });

        if (res?.createdVia === "rpc" && !res.error) {
          showToast(`已建纯净接力（压缩 ${res.savedPercent ?? 0}%，已落盘）`);
          return;
        }
        if (res?.handoffPrompt && canMessageHost()) {
          const msgRes = await app.sendMessage({
            role: "user",
            content: [{ type: "text", text: res.handoffPrompt }],
            _meta: { "com.google.antigravity/message": { target: "new" } },
          } as Parameters<App["sendMessage"]>[0]);
          if (!msgRes.isError) {
            showToast(`已开纯净接力新会话（压缩 ${res.savedPercent ?? 0}%，已落盘）`);
            return;
          }
        }
      }
      if (canMessageHost()) {
        const res = await app.sendMessage({
          role: "user",
          content: [{ type: "text", text: cmd.prompt }],
        });
        if (!res.isError) {
          showToast(`已发送：${cmd.title}`);
          return;
        }
      }
      showToast("请在对话右侧「+」打开或前往会话管理点击对应会话的「纯净接力」", true);
      return;
    }

    if (cmd.actionType === "instant_fork") {
      showToast("正在秒建分支会话...");
      const forked = await callAppTool<{
        available: boolean;
        error?: string;
        conversation?: ConversationRecord;
      }>("hub_fork_conversation", {});

      if (forked?.available && !forked.error) {
        const newTitle =
          forked.conversation?.annotations?.title?.trim() || "[分支] 新分支会话";
        showToast(`已秒建分支：${newTitle}`);
        return;
      }

      if (canMessageHost()) {
        const res = await app.sendMessage({
          role: "user",
          content: [{ type: "text", text: cmd.prompt }],
          _meta: { "com.google.antigravity/message": { target: "new" } },
        } as Parameters<App["sendMessage"]>[0]);
        if (res.isError) {
          showToast("分叉会话失败", true);
          return;
        }
        showToast("已开启分叉新会话");
        return;
      }

      showToast(forked?.error || "当前环境无法直连分叉会话", true);
      return;
    }

    if (cmd.actionType === "send_new") {
      if (state?.lsAvailable) {
        showToast("正在创建并行会话...");
        const created = await callAppTool<{ available: boolean; error?: string }>(
          "hub_create_conversation",
          { projectOnly: true },
        );
        if (created?.available && !created.error) {
          showToast(`已秒建并行会话：${cmd.title}`);
          return;
        }
      }
      if (canMessageHost()) {
        const res = await app.sendMessage({
          role: "user",
          content: [{ type: "text", text: cmd.prompt }],
          _meta: { "com.google.antigravity/message": { target: "new" } },
        } as Parameters<App["sendMessage"]>[0]);
        if (res.isError) {
          showToast("新开并行会话失败", true);
          return;
        }
        showToast(`已新开并行会话：${cmd.title}`);
        return;
      }
      showToast("当前环境无法创建并行会话", true);
      return;
    }

    if (!canMessageHost()) {
      showToast("全局视图无绑定对话，请在对话右侧「+」打开", true);
      return;
    }

    const res = await app.sendMessage({
      role: "user",
      content: [{ type: "text", text: cmd.prompt }],
    });
    if (res.isError) {
      showToast("发送失败，宿主拒绝了消息", true);
      return;
    }
    showToast(`已发送：${cmd.title}`);
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
    }
  }
}

function createChevronSvg(collapsed: boolean): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("class", `chevron${collapsed ? " collapsed" : ""}`);
  const poly = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
  poly.setAttribute("points", "6 9 12 15 18 9");
  svg.appendChild(poly);
  return svg;
}

function openEditor(cmd?: HubCommand) {
  el.customEditor.classList.remove("hidden");
  if (cmd) {
    el.editorHeading.textContent = "编辑自定义指令";
    el.editId.value = cmd.id;
    el.editTitle.value = cmd.title;
    el.editGroup.value = cmd.group;
    el.editAction.value = cmd.actionType;
    el.editDesc.value = cmd.description;
    el.editPrompt.value = cmd.prompt;
  } else {
    el.editorHeading.textContent = "新增自定义指令";
    el.editId.value = "";
    el.editTitle.value = "";
    el.editGroup.value = "custom";
    el.editAction.value = "send_current";
    el.editDesc.value = "";
    el.editPrompt.value = "";
  }
  el.editTitle.focus();
}

function closeEditor() {
  el.customEditor.classList.add("hidden");
}

function renderCommands() {
  if (!state) return;
  el.commandsContainer.innerHTML = "";
  const hiddenSet = new Set(state.hiddenBuiltinIds);
  const collapsedSet = new Set(state.collapsedGroups);
  const query = searchQuery.trim().toLowerCase();
  const hasMessage = canMessageHost();

  const allCommands: HubCommand[] = [
    ...state.builtinCommands.filter((c) => !hiddenSet.has(c.id)),
    ...state.customCommands,
  ];

  let renderedCount = 0;

  for (const group of state.groups) {
    const items = allCommands.filter((c) => {
      if (c.group !== group.id) return false;
      if (!query) return true;
      return (
        c.title.toLowerCase().includes(query) ||
        c.description.toLowerCase().includes(query) ||
        c.prompt.toLowerCase().includes(query)
      );
    });

    if (items.length === 0) continue;
    renderedCount += items.length;

    const section = document.createElement("section");
    section.className = "group-section";

    const isCollapsed = !query && collapsedSet.has(group.id);
    const header = document.createElement("button");
    header.type = "button";
    header.className = "group-header";

    const left = document.createElement("span");
    left.className = "group-title-left";
    left.appendChild(createChevronSvg(isCollapsed));
    const labelSpan = document.createElement("span");
    labelSpan.textContent = group.label;
    left.appendChild(labelSpan);

    const countSpan = document.createElement("span");
    countSpan.className = "group-count";
    countSpan.textContent = `${items.length} 项`;

    header.appendChild(left);
    header.appendChild(countSpan);
    header.addEventListener("click", async () => {
      if (!state) return;
      const next = new Set(state.collapsedGroups);
      if (next.has(group.id)) {
        next.delete(group.id);
      } else {
        next.add(group.id);
      }
      const updated = await callAppTool<HubStatePayload>("hub_set_collapsed_groups", {
        groups: [...next],
      });
      if (updated) applyState(updated);
    });
    section.appendChild(header);

    if (!isCollapsed) {
      const grid = document.createElement("div");
      grid.className = "cmd-grid";

      for (const cmd of items) {
        const card = document.createElement("div");
        card.className = "cmd-card";

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "cmd-card-btn";
        const canRun =
          cmd.actionType === "send_new" ||
          cmd.actionType === "instant_fork" ||
          cmd.actionType === "clean_handoff"
            ? hasMessage || state.lsAvailable
            : hasMessage;
        btn.disabled = !canRun;
        btn.title = cmd.prompt;

        const head = document.createElement("div");
        head.className = "cmd-head";

        const titleEl = document.createElement("span");
        titleEl.className = "cmd-title";
        titleEl.textContent = cmd.title;
        head.appendChild(titleEl);

        if (cmd.id === "clean-dialogue-handoff" || cmd.actionType === "clean_handoff") {
          const badge = document.createElement("span");
          badge.className = "badge success";
          badge.textContent = "精准接力";
          head.appendChild(badge);
        } else if (cmd.id === "in-place-clean-compact") {
          const badge = document.createElement("span");
          badge.className = "badge info";
          badge.textContent = "原地去噪";
          head.appendChild(badge);
        } else if (cmd.actionType === "instant_fork") {
          const badge = document.createElement("span");
          badge.className = "badge success";
          badge.textContent = "秒建";
          head.appendChild(badge);
        } else if (cmd.actionType === "send_new") {
          const badge = document.createElement("span");
          badge.className = "badge info";
          badge.textContent = "新会话";
          head.appendChild(badge);
        } else if (!cmd.builtin) {
          const badge = document.createElement("span");
          badge.className = "badge";
          badge.textContent = "自定义";
          head.appendChild(badge);
        }

        btn.appendChild(head);

        if (cmd.description) {
          const descEl = document.createElement("span");
          descEl.className = "cmd-desc";
          descEl.textContent = cmd.description;
          btn.appendChild(descEl);
        }

        btn.addEventListener("click", () => void executeCommand(cmd, btn));
        card.appendChild(btn);

        if (!cmd.builtin) {
          const actions = document.createElement("div");
          actions.className = "cmd-actions";

          const editBtn = document.createElement("button");
          editBtn.type = "button";
          editBtn.className = "btn btn-xs";
          editBtn.textContent = "编辑";
          editBtn.addEventListener("click", () => openEditor(cmd));

          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "btn btn-xs btn-danger";
          delBtn.textContent = "删除";
          delBtn.addEventListener("click", async () => {
            const updated = await callAppTool<HubStatePayload>(
              "hub_delete_custom_command",
              { id: cmd.id },
            );
            if (updated) {
              applyState(updated);
              showToast(`已删除：${cmd.title}`);
            }
          });

          actions.appendChild(editBtn);
          actions.appendChild(delBtn);
          card.appendChild(actions);
        }

        grid.appendChild(card);
      }

      section.appendChild(grid);
    }

    el.commandsContainer.appendChild(section);
  }

  if (renderedCount === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = query
      ? "没有匹配的指令，换个关键词或点「+ 新增」创建一个。"
      : "当前没有可显示的指令，可在「管理内置」中恢复或点「+ 新增」。";
    el.commandsContainer.appendChild(empty);
  }
}

function renderBuiltinManager() {
  if (!state) return;
  el.builtinManager.classList.toggle("hidden", !showBuiltinManager);
  if (!showBuiltinManager) return;

  el.builtinList.innerHTML = "";
  const hiddenSet = new Set(state.hiddenBuiltinIds);
  for (const cmd of state.builtinCommands) {
    const row = document.createElement("label");
    row.className = "builtin-row";

    const left = document.createElement("span");
    left.textContent = cmd.title;

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = !hiddenSet.has(cmd.id);
    cb.addEventListener("change", async () => {
      const updated = await callAppTool<HubStatePayload>("hub_toggle_builtin", {
        id: cmd.id,
        hidden: !cb.checked,
      });
      if (updated) applyState(updated);
    });

    row.appendChild(left);
    row.appendChild(cb);
    el.builtinList.appendChild(row);
  }
}

async function loadConversations() {
  const res = await callAppTool<{
    available: boolean;
    error?: string;
    conversations?: ConversationRecord[];
  }>("hub_list_conversations", {
    pageSize: 40,
    includeArchived,
  });
  if (!res) return;
  convAvailable = res.available;
  convError = res.error;
  conversations = res.conversations ?? [];
  renderConversations();
}

function formatRunState(runState?: string): string {
  switch (runState) {
    case "RUN_STATE_RUNNING":
      return "运行中";
    case "RUN_STATE_CANCELLING":
      return "取消中";
    default:
      return "空闲";
  }
}

function formatTime(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function updateConvAnnotation(
  conversationId: string,
  annotations: Record<string, unknown>,
  successMsg: string,
) {
  const res = await callAppTool<{ available: boolean; error?: string }>(
    "hub_update_conversation",
    { conversationId, annotations },
  );
  if (res && !res.error) {
    showToast(successMsg);
    editingConvId = null;
    await loadConversations();
  }
}

function renderConversations() {
  el.convFallback.innerHTML = "";
  el.convFallback.classList.toggle("hidden", convAvailable && !convError);

  if (!convAvailable || convError) {
    const msg = document.createElement("span");
    msg.textContent =
      convError ?? "无法直接读取本地会话列表（可能未向 MCP 子进程透传服务地址）。";
    el.convFallback.appendChild(msg);

    if (canMessageHost()) {
      const fallbackBtn = document.createElement("button");
      fallbackBtn.type = "button";
      fallbackBtn.className = "btn btn-xs";
      fallbackBtn.textContent = "让当前对话代查";
      fallbackBtn.addEventListener("click", async () => {
        await app.sendMessage({
          role: "user",
          content: [
            {
              type: "text",
              text: "请使用 `conversations` 技能帮我列出最近的本地会话，方便我整理、重命名或归档。",
            },
          ],
        });
        showToast("已请当前对话代查会话列表");
      });
      el.convFallback.appendChild(fallbackBtn);
    }
  }

  el.convList.innerHTML = "";
  const q = convQuery.trim().toLowerCase();
  const filtered = conversations.filter((c) => {
    if (!q) return true;
    const title = (c.annotations?.title ?? "").toLowerCase();
    const summary = (c.state?.summary ?? "").toLowerCase();
    return title.includes(q) || summary.includes(q) || c.id.toLowerCase().includes(q);
  });

  if (filtered.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = convAvailable
      ? "暂无符合条件的会话。"
      : "直连会话列表暂不可用，可点击上方「让当前对话代查」。";
    el.convList.appendChild(empty);
    return;
  }

  const currentId = state?.contextIds?.conversationId;
  for (const conv of filtered) {
    const card = document.createElement("div");
    card.className = "conv-card";

    const displayTitle =
      conv.annotations?.title?.trim() ||
      conv.state?.summary?.trim() ||
      `未命名会话 (${conv.id.slice(0, 8)})`;

    if (editingConvId === conv.id) {
      const form = document.createElement("form");
      form.className = "inline-rename";
      const input = document.createElement("input");
      input.className = "input";
      input.value = conv.annotations?.title ?? displayTitle;
      input.required = true;
      const saveBtn = document.createElement("button");
      saveBtn.type = "submit";
      saveBtn.className = "btn btn-primary btn-xs";
      saveBtn.textContent = "保存";
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn btn-xs";
      cancelBtn.textContent = "取消";
      cancelBtn.addEventListener("click", () => {
        editingConvId = null;
        renderConversations();
      });
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const nextTitle = input.value.trim();
        if (nextTitle) {
          void updateConvAnnotation(conv.id, { title: nextTitle }, "已重命名会话");
        }
      });
      form.appendChild(input);
      form.appendChild(saveBtn);
      form.appendChild(cancelBtn);
      card.appendChild(form);
    } else {
      const top = document.createElement("div");
      top.className = "conv-top";
      const titleEl = document.createElement("span");
      titleEl.className = "conv-title";
      titleEl.textContent = displayTitle;
      top.appendChild(titleEl);

      if (conv.id === currentId) {
        const curBadge = document.createElement("span");
        curBadge.className = "badge success";
        curBadge.textContent = "当前";
        top.appendChild(curBadge);
      }
      card.appendChild(top);
    }

    const meta = document.createElement("div");
    meta.className = "conv-meta";
    const statusText = document.createElement("span");
    statusText.textContent = formatRunState(conv.state?.runState);
    meta.appendChild(statusText);

    if (conv.state?.updateTime) {
      const timeSpan = document.createElement("span");
      timeSpan.textContent = formatTime(conv.state.updateTime);
      meta.appendChild(timeSpan);
    }
    const idSpan = document.createElement("span");
    idSpan.textContent = conv.id.slice(0, 8);
    meta.appendChild(idSpan);
    card.appendChild(meta);

    const actions = document.createElement("div");
    actions.className = "conv-actions";

    const pinned = Boolean(conv.annotations?.pinned);
    const starred = Boolean(conv.annotations?.starred);
    const archived = Boolean(conv.annotations?.archived);

    const mkActionBtn = (
      label: string,
      active: boolean,
      onClick: () => void,
    ) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `btn btn-xs${active ? " conv-action-active" : ""}`;
      b.textContent = label;
      b.addEventListener("click", onClick);
      return b;
    };

    actions.appendChild(
      mkActionBtn(pinned ? "已置顶" : "置顶", pinned, () =>
        void updateConvAnnotation(
          conv.id,
          { pinned: !pinned },
          pinned ? "已取消置顶" : "已置顶会话",
        ),
      ),
    );
    actions.appendChild(
      mkActionBtn(starred ? "已标星" : "标星", starred, () =>
        void updateConvAnnotation(
          conv.id,
          { starred: !starred },
          starred ? "已取消标星" : "已标星会话",
        ),
      ),
    );
    actions.appendChild(
      mkActionBtn(archived ? "取消归档" : "归档", archived, () =>
        void updateConvAnnotation(
          conv.id,
          { archived: !archived },
          archived ? "已恢复会话" : "已归档会话",
        ),
      ),
    );
    actions.appendChild(
      mkActionBtn("纯净接力", false, async () => {
        showToast("正在生成纯净接力新会话...");
        const res = await callAppTool<{
          available: boolean;
          createdVia?: string;
          error?: string;
          savedPercent?: number;
          handoffPrompt?: string;
        }>("hub_clean_dialogue_handoff", { conversationId: conv.id });

        if (res?.createdVia === "rpc" && !res.error) {
          showToast(`已建纯净接力（压缩 ${res.savedPercent ?? 0}%）`);
          await loadConversations();
          return;
        }
        if (res?.handoffPrompt && canMessageHost()) {
          const msgRes = await app.sendMessage({
            role: "user",
            content: [{ type: "text", text: res.handoffPrompt }],
            _meta: { "com.google.antigravity/message": { target: "new" } },
          } as Parameters<App["sendMessage"]>[0]);
          if (!msgRes.isError) {
            showToast(`已开纯净接力新会话（压缩 ${res.savedPercent ?? 0}%）`);
            return;
          }
        }
        showToast(res?.error || "纯净接力失败", true);
      }),
    );
    actions.appendChild(
      mkActionBtn("重命名", editingConvId === conv.id, () => {
        editingConvId = conv.id;
        renderConversations();
      }),
    );

    card.appendChild(actions);
    el.convList.appendChild(card);
  }
}

function wireEvents() {
  el.tabCommands.addEventListener("click", () => setActiveTab("commands"));
  el.tabConversations.addEventListener("click", () => setActiveTab("conversations"));

  el.cmdSearch.addEventListener("input", () => {
    searchQuery = el.cmdSearch.value;
    renderCommands();
  });

  el.btnAddCmd.addEventListener("click", () => openEditor());
  el.btnCloseEditor.addEventListener("click", closeEditor);
  el.btnCancelEditor.addEventListener("click", closeEditor);

  el.customForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      id: el.editId.value || undefined,
      title: el.editTitle.value.trim(),
      group: el.editGroup.value,
      actionType: el.editAction.value,
      description: el.editDesc.value.trim(),
      prompt: el.editPrompt.value.trim(),
    };
    const updated = await callAppTool<HubStatePayload>(
      "hub_save_custom_command",
      payload,
    );
    if (updated) {
      applyState(updated);
      closeEditor();
      showToast("已保存自定义指令");
    }
  });

  el.btnManageBuiltins.addEventListener("click", () => {
    showBuiltinManager = !showBuiltinManager;
    renderBuiltinManager();
  });
  el.btnCloseBuiltins.addEventListener("click", () => {
    showBuiltinManager = false;
    renderBuiltinManager();
  });
  el.btnResetBuiltins.addEventListener("click", async () => {
    const updated = await callAppTool<HubStatePayload>("hub_reset_builtins");
    if (updated) {
      applyState(updated);
      showToast("已恢复全部内置指令");
    }
  });

  el.convSearch.addEventListener("input", () => {
    convQuery = el.convSearch.value;
    renderConversations();
  });
  el.convArchived.addEventListener("change", () => {
    includeArchived = el.convArchived.checked;
    void loadConversations();
  });
  el.btnConvRefresh.addEventListener("click", () => void loadConversations());
  el.btnConvNew.addEventListener("click", async () => {
    if (canMessageHost()) {
      const res = await app.sendMessage({
        role: "user",
        content: [{ type: "text", text: "你好，请先简要确认当前工作区状态，然后等待我输入任务。" }],
        _meta: { "com.google.antigravity/message": { target: "new" } },
      } as Parameters<App["sendMessage"]>[0]);
      if (!res.isError) {
        showToast("已新建空白并行会话");
        void loadConversations();
      }
      return;
    }
    const res = await callAppTool<{ error?: string }>("hub_create_conversation", {
      projectOnly: true,
    });
    if (res && !res.error) {
      showToast("已新建空白会话");
      void loadConversations();
    }
  });
}

async function boot() {
  wireEvents();

  app.ontoolinput = () => {};
  app.ontoolresult = (result) => {
    const structured = result?.structuredContent as HubStatePayload | undefined;
    if (structured?.builtinCommands) {
      applyState(structured);
    }
  };
  app.onhostcontextchanged = (ctx) => applyHostContext(ctx);

  await app.connect();
  applyHostContext(app.getHostContext());
  updateCapabilityBanner();

  if (!state) {
    await hydrateState();
  }
}

void boot();
