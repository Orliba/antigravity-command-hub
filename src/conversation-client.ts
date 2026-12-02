/**
 * Thin Connect HTTP+JSON client for Antigravity's local ConversationService.
 */

export interface ConversationAnnotations {
  title?: string;
  archived?: boolean;
  pinned?: boolean;
  starred?: boolean;
  tags?: string[];
  conversationGroupId?: string;
}

export interface ConversationRecord {
  id: string;
  metadata?: {
    createTime?: string;
    projectId?: string;
    environmentId?: string;
    parentConversationId?: string;
    rootConversationId?: string;
    tags?: string[];
  };
  annotations?: ConversationAnnotations;
  state?: {
    summary?: string;
    runState?: string;
    updateTime?: string;
  };
}

export interface ConversationServiceEnv {
  address?: string;
  csrfToken?: string;
  projectId?: string;
  conversationId?: string;
}

export interface ServiceResult<T> {
  available: boolean;
  error?: string;
  data?: T;
}

export class ConversationClient {
  private readonly getEnv: () => ConversationServiceEnv;
  private readonly timeoutMs: number;

  constructor(
    getEnv: () => ConversationServiceEnv = readProcessEnv,
    timeoutMs = 5000,
  ) {
    this.getEnv = getEnv;
    this.timeoutMs = timeoutMs;
  }

  /**
   * Returns true when both ANTIGRAVITY_LS_ADDRESS and ANTIGRAVITY_CSRF_TOKEN are present.
   */
  isAvailable(): boolean {
    const env = this.getEnv();
    return Boolean(env.address?.trim() && env.csrfToken?.trim());
  }

  /**
   * Returns current project & conversation context identifiers if exposed by host.
   */
  getContextIds(): { projectId?: string; conversationId?: string } {
    const env = this.getEnv();
    return {
      projectId: env.projectId || undefined,
      conversationId: env.conversationId || undefined,
    };
  }

  async listConversations(options?: {
    pageSize?: number;
    includeArchived?: boolean;
    projectOnly?: boolean;
  }): Promise<ServiceResult<{ conversations: ConversationRecord[]; nextPageToken?: string }>> {
    const env = this.getEnv();
    const body: Record<string, unknown> = {
      pageSize: Math.min(Math.max(options?.pageSize ?? 30, 1), 100),
      includeArchived: Boolean(options?.includeArchived),
    };
    if (options?.projectOnly && env.projectId) {
      body.projectId = env.projectId;
    }
    return this.call<{ conversations?: ConversationRecord[]; nextPageToken?: string }>(
      "ListConversations",
      body,
    ).then((res) => {
      if (!res.available) {
        return { available: false, error: res.error };
      }
      return {
        available: true,
        error: res.error,
        data: {
          conversations: res.data?.conversations ?? [],
          nextPageToken: res.data?.nextPageToken,
        },
      };
    });
  }

  async updateConversation(params: {
    conversationId: string;
    annotations: ConversationAnnotations;
  }): Promise<ServiceResult<{ conversation?: ConversationRecord }>> {
    if (!params.conversationId.trim()) {
      return { available: this.isAvailable(), error: "conversationId is required." };
    }
    return this.call<ConversationRecord>("UpdateConversation", {
      conversationId: params.conversationId,
      annotations: params.annotations,
    }).then((res) => ({
      available: res.available,
      error: res.error,
      data: res.data ? { conversation: res.data } : undefined,
    }));
  }

  async getConversation(
    conversationId: string,
  ): Promise<ServiceResult<{ conversation?: ConversationRecord }>> {
    if (!conversationId.trim()) {
      return { available: this.isAvailable(), error: "conversationId is required." };
    }
    return this.call<ConversationRecord>("GetConversation", {
      conversationId,
    }).then((res) => ({
      available: res.available,
      error: res.error,
      data: res.data ? { conversation: res.data } : undefined,
    }));
  }

  async createConversation(params: {
    title?: string;
    prompt?: string;
    projectOnly?: boolean;
    model?: string;
    tags?: string[];
  }): Promise<ServiceResult<{ conversation?: ConversationRecord }>> {
    const env = this.getEnv();
    const body: Record<string, unknown> = {};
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
    return this.call<{ conversation?: ConversationRecord }>(
      "CreateConversation",
      body,
    );
  }

  /**
   * Instantly creates a branched conversation in the current project without triggering an LLM turn.
   */
  async forkConversation(params?: {
    title?: string;
    conversationId?: string;
  }): Promise<
    ServiceResult<{ conversation?: ConversationRecord; sourceTitle?: string }>
  > {
    if (!this.isAvailable()) {
      return {
        available: false,
        error:
          "当前 MCP 子进程未获取到 ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN 环境变量。",
      };
    }

    const env = this.getEnv();
    const targetId = params?.conversationId?.trim() || env.conversationId?.trim();
    let source: ConversationRecord | undefined;

    if (targetId) {
      const getRes = await this.getConversation(targetId);
      if (getRes.data?.conversation) {
        source = getRes.data.conversation;
      }
    }

    const rawSourceTitle =
      source?.annotations?.title?.trim() || source?.state?.summary?.trim() || "";
    const cleanSourceTitle = rawSourceTitle.replace(/^\[分支\]\s*/, "");
    const branchTitle =
      params?.title?.trim() ||
      (cleanSourceTitle ? `[分支] ${cleanSourceTitle}` : "[分支] 新分支会话");

    const createRes = await this.createConversation({
      title: branchTitle,
      projectOnly: true,
      tags: ["fork"],
    });

    return {
      available: createRes.available,
      error: createRes.error,
      data: {
        conversation: createRes.data?.conversation,
        sourceTitle: cleanSourceTitle || undefined,
      },
    };
  }

  private async call<T>(
    method: string,
    payload: Record<string, unknown>,
  ): Promise<ServiceResult<T>> {
    const env = this.getEnv();
    const address = env.address?.trim();
    const csrfToken = env.csrfToken?.trim();
    if (!address || !csrfToken) {
      return {
        available: false,
        error:
          "当前 MCP 子进程未获取到 ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN 环境变量。",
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
          "x-antigravity-csrf-token": csrfToken,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const text = await response.text();
      if (!response.ok) {
        return {
          available: true,
          error: `ConversationService/${method} failed (${response.status}): ${text.slice(0, 240)}`,
        };
      }
      const data = text ? (JSON.parse(text) as T) : ({} as T);
      return { available: true, data };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        available: false,
        error: `无法连接本地 ConversationService: ${message}`,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

function readProcessEnv(): ConversationServiceEnv {
  return {
    address: process.env.ANTIGRAVITY_LS_ADDRESS,
    csrfToken: process.env.ANTIGRAVITY_CSRF_TOKEN,
    projectId: process.env.ANTIGRAVITY_PROJECT_ID,
    conversationId: process.env.ANTIGRAVITY_CONVERSATION_ID,
  };
}
