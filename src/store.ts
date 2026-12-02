import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import {
  COMMAND_GROUPS,
  DEFAULT_COMMANDS,
  VALID_GROUP_IDS,
  type CommandActionType,
  type CommandGroupId,
  type HubCommand,
} from "./default-commands.js";

export interface CustomCommandInput {
  id?: string;
  title: string;
  group?: CommandGroupId;
  description?: string;
  prompt: string;
  actionType?: CommandActionType;
}

export interface PersistedStoreData {
  version: 1;
  customCommands: HubCommand[];
  hiddenBuiltinIds: string[];
  collapsedGroups: CommandGroupId[];
}

export interface HubStateSnapshot {
  groups: typeof COMMAND_GROUPS;
  builtinCommands: HubCommand[];
  customCommands: HubCommand[];
  hiddenBuiltinIds: string[];
  collapsedGroups: CommandGroupId[];
}

/**
 * Persistent JSON store for custom commands, hidden built-ins, and collapsed UI groups.
 */
export class CommandStore {
  private readonly filePath: string;
  private readonly builtinCommands: readonly HubCommand[];
  private readonly builtinIds: Set<string>;
  private data: PersistedStoreData = cloneDefault();
  private loaded = false;

  constructor(
    dataDir: string,
    builtinCommands: readonly HubCommand[] = DEFAULT_COMMANDS,
  ) {
    this.filePath = path.join(dataDir, "commands.json");
    this.builtinCommands = builtinCommands;
    this.builtinIds = new Set(builtinCommands.map((c) => c.id));
  }

  async load(): Promise<HubStateSnapshot> {
    if (this.loaded) {
      return this.getState();
    }
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedStoreData>;
      this.data = normalizeStoreData(parsed, this.builtinIds);
    } catch {
      this.data = cloneDefault();
    }
    this.loaded = true;
    return this.getState();
  }

  getState(): HubStateSnapshot {
    return {
      groups: COMMAND_GROUPS,
      builtinCommands: this.builtinCommands.map((c) => ({ ...c })),
      customCommands: this.data.customCommands.map((c) => ({ ...c })),
      hiddenBuiltinIds: [...this.data.hiddenBuiltinIds],
      collapsedGroups: [...this.data.collapsedGroups],
    };
  }

  async saveCustomCommand(input: CustomCommandInput): Promise<HubStateSnapshot> {
    await this.load();
    const title = input.title.trim();
    const prompt = input.prompt.trim();
    if (!title) {
      throw new Error("Command title cannot be empty.");
    }
    if (!prompt) {
      throw new Error("Command prompt cannot be empty.");
    }

    const group: CommandGroupId =
      input.group && VALID_GROUP_IDS.has(input.group) ? input.group : "custom";
    const actionType: CommandActionType =
      input.actionType === "send_new" ? "send_new" : "send_current";
    const description = (input.description ?? "").trim();

    const trimmedId = input.id?.trim();
    const existingIndex = trimmedId
      ? this.data.customCommands.findIndex((c) => c.id === trimmedId)
      : -1;

    const record: HubCommand = {
      id:
        existingIndex >= 0
          ? this.data.customCommands[existingIndex].id
          : `custom-${crypto.randomUUID().slice(0, 8)}`,
      title,
      group,
      description,
      prompt,
      actionType,
      builtin: false,
    };

    if (existingIndex >= 0) {
      this.data.customCommands[existingIndex] = record;
    } else {
      this.data.customCommands.push(record);
    }

    await this.persist();
    return this.getState();
  }

  async deleteCustomCommand(id: string): Promise<HubStateSnapshot> {
    await this.load();
    this.data.customCommands = this.data.customCommands.filter((c) => c.id !== id);
    await this.persist();
    return this.getState();
  }

  async setBuiltinHidden(id: string, hidden: boolean): Promise<HubStateSnapshot> {
    await this.load();
    if (!this.builtinIds.has(id)) {
      return this.getState();
    }
    const next = new Set(this.data.hiddenBuiltinIds);
    if (hidden) {
      next.add(id);
    } else {
      next.delete(id);
    }
    this.data.hiddenBuiltinIds = [...next];
    await this.persist();
    return this.getState();
  }

  async resetBuiltins(): Promise<HubStateSnapshot> {
    await this.load();
    this.data.hiddenBuiltinIds = [];
    await this.persist();
    return this.getState();
  }

  async setCollapsedGroups(groups: string[]): Promise<HubStateSnapshot> {
    await this.load();
    this.data.collapsedGroups = groups.filter((g): g is CommandGroupId =>
      VALID_GROUP_IDS.has(g as CommandGroupId),
    );
    await this.persist();
    return this.getState();
  }

  private async persist(): Promise<void> {
    const dir = path.dirname(this.filePath);
    await mkdir(dir, { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmpPath, JSON.stringify(this.data, null, 2), "utf8");
    await rename(tmpPath, this.filePath);
  }
}

function cloneDefault(): PersistedStoreData {
  return {
    version: 1,
    customCommands: [],
    hiddenBuiltinIds: [],
    collapsedGroups: [],
  };
}

function normalizeStoreData(
  raw: Partial<PersistedStoreData>,
  builtinIds: Set<string>,
): PersistedStoreData {
  const customCommands: HubCommand[] = Array.isArray(raw.customCommands)
    ? raw.customCommands
        .filter(
          (item): item is HubCommand =>
            Boolean(item) &&
            typeof item.id === "string" &&
            typeof item.title === "string" &&
            typeof item.prompt === "string" &&
            item.title.trim().length > 0 &&
            item.prompt.trim().length > 0,
        )
        .map((item) => ({
          id: item.id,
          title: item.title.trim(),
          group: VALID_GROUP_IDS.has(item.group) ? item.group : "custom",
          description:
            typeof item.description === "string" ? item.description.trim() : "",
          prompt: item.prompt.trim(),
          actionType: item.actionType === "send_new" ? "send_new" : "send_current",
          builtin: false,
        }))
    : [];

  const hiddenBuiltinIds = Array.isArray(raw.hiddenBuiltinIds)
    ? [
        ...new Set(
          raw.hiddenBuiltinIds.filter(
            (id) => typeof id === "string" && builtinIds.has(id),
          ),
        ),
      ]
    : [];

  const collapsedGroups = Array.isArray(raw.collapsedGroups)
    ? [
        ...new Set(
          raw.collapsedGroups.filter(
            (g): g is CommandGroupId =>
              typeof g === "string" && VALID_GROUP_IDS.has(g as CommandGroupId),
          ),
        ),
      ]
    : [];

  return {
    version: 1,
    customCommands,
    hiddenBuiltinIds,
    collapsedGroups,
  };
}
