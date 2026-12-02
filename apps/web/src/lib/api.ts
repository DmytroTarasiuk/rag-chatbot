export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").replace(/\/$/, "");
export const DEMO_BOT_KEY = process.env.NEXT_PUBLIC_DEMO_BOT_KEY ?? "demo-quillmate";
export const GITHUB_URL = process.env.NEXT_PUBLIC_GITHUB_URL ?? "https://github.com/DmytroTarasiuk/rag-chatbot";
export const UPWORK_URL = process.env.NEXT_PUBLIC_UPWORK_URL ?? "";

export type Citation = {
  n: number;
  chunk_id: string;
  document_id: string;
  title: string;
  heading?: string | null;
  page?: number | null;
  url?: string | null;
  snippet: string;
  score: number;
};

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
  citations?: Citation[];
  handoff?: boolean;
  grounded?: boolean;
  latencyMs?: number;
  topScore?: number;
  messageId?: string;
  pending?: boolean;
};

export type Workspace = { id: string; name: string; bot_key: string; admin_token: string; expires_at: string };

export type DocumentRow = {
  id: string;
  title: string;
  source_type: "file" | "url";
  source_url: string | null;
  status: "processing" | "ready" | "failed";
  error: string | null;
  chunk_count: number;
  created_at: string;
};

export class ApiError extends Error {}

async function handle<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const detail = typeof body.detail === "string" ? body.detail : `Request failed (${res.status})`;
    throw new ApiError(detail);
  }
  return res.json();
}

export function adminFetch<T>(ws: Workspace, path: string, init: RequestInit = {}): Promise<T> {
  return fetch(`${API_URL}/v1/workspaces/${ws.id}${path}`, {
    ...init,
    headers: { ...(init.headers ?? {}), Authorization: `Bearer ${ws.admin_token}` },
  }).then((r) => handle<T>(r));
}

export function createWorkspace(name: string): Promise<Workspace> {
  return fetch(`${API_URL}/v1/workspaces`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  }).then((r) => handle<Workspace>(r));
}

export function botConfig(botKey: string) {
  return fetch(`${API_URL}/v1/bots/${encodeURIComponent(botKey)}`).then((r) =>
    handle<{ name: string; greeting: string; color: string; suggestions: string[] }>(r),
  );
}

export function sendFeedback(botKey: string, messageId: string, value: 1 | -1) {
  return fetch(`${API_URL}/v1/feedback`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ bot_key: botKey, message_id: messageId, value }),
  });
}

export function sendLead(botKey: string, body: { name?: string; email: string; message?: string; conversation_id?: string | null }) {
  return fetch(`${API_URL}/v1/leads`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ bot_key: botKey, ...body }),
  }).then((r) => handle<{ ok: boolean }>(r));
}

export type ChatEvent =
  | { event: "meta"; data: { conversation_id: string } }
  | { event: "status"; data: { stage: string; chunks: number; top_score: number } }
  | { event: "token"; data: { text: string } }
  | { event: "error"; data: { message: string } }
  | {
      event: "done";
      data: { message_id: string; citations: Citation[]; handoff: boolean; grounded: boolean; latency_ms: number };
    };

/** POST /v1/chat and yield parsed Server-Sent Events. */
export async function* streamChat(
  botKey: string,
  message: string,
  conversationId: string | null,
  signal?: AbortSignal,
): AsyncGenerator<ChatEvent> {
  const res = await fetch(`${API_URL}/v1/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ bot_key: botKey, message, conversation_id: conversationId }),
    signal,
  });
  if (!res.ok || !res.body) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(typeof body.detail === "string" ? body.detail : "The assistant is unavailable right now.");
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) !== -1) {
      const raw = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let event = "message";
      let data = "";
      for (const line of raw.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      if (data) yield { event, data: JSON.parse(data) } as ChatEvent;
    }
  }
}
