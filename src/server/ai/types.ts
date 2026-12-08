// Provider-neutral conversation model used by the agent. Adapters translate it
// to each vendor's wire format, so the rest of the app never depends on one vendor.

export type AgentPart =
  | { type: "text"; text: string }
  /** Reference to an uploaded file; resolved to bytes/text right before a request. */
  | { type: "file_ref"; fileId: string; name: string; kind: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; id: string; name: string; content: string; isError?: boolean };

export interface AgentMessage {
  role: "user" | "assistant";
  parts: AgentPart[];
}

/** Parts after file references are resolved. */
export type ResolvedPart =
  | { type: "text"; text: string }
  | { type: "image"; mime: string; data: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; id: string; name: string; content: string; isError?: boolean };

export interface ResolvedMessage {
  role: "user" | "assistant";
  parts: ResolvedPart[];
  /** Opaque vendor content for assistant turns produced during the current exchange (e.g. thinking blocks). */
  native?: unknown;
}

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ProviderRequest {
  /** Stable instructions (cache-friendly). */
  system: string;
  /** Per-request context: time, memory, profile snapshot. */
  context: string;
  messages: ResolvedMessage[];
  tools: ToolSpec[];
  signal?: AbortSignal;
  maxTokens?: number;
}

export type ProviderEvent =
  | { type: "text"; delta: string }
  | {
      type: "turn_end";
      stopReason: "end" | "tool_use" | "max_tokens" | "refusal" | "other";
      text: string;
      toolCalls: { id: string; name: string; input: unknown }[];
      native?: unknown;
    };

export interface ChatProvider {
  id: string;
  model: string;
  vision: boolean;
  stream(req: ProviderRequest): AsyncIterable<ProviderEvent>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    public retryable: boolean,
    public userMessage: string,
  ) {
    super(message);
  }
}
