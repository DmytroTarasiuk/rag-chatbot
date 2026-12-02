"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Chat from "@/components/Chat";
import { adminFetch, API_URL, ApiError, createWorkspace, DocumentRow, Workspace } from "@/lib/api";

const STORAGE_KEY = "groundwork:workspace";
type Tab = "knowledge" | "playground" | "conversations" | "gaps" | "leads" | "embed";

type Stats = {
  documents: number; chunks: number; conversations: number; leads: number; answers: number;
  unanswered: number; thumbs_up: number; thumbs_down: number; cost_usd: number; p50_latency_ms: number | null;
};

// The sandbox credentials live in localStorage; useSyncExternalStore reads them without a hydration mismatch.
const CHANGE_EVENT = "groundwork:workspace-change";

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

function saveWorkspace(ws: Workspace | null) {
  if (ws) localStorage.setItem(STORAGE_KEY, JSON.stringify(ws));
  else localStorage.removeItem(STORAGE_KEY);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export default function ConsolePage() {
  // undefined on the server (not loaded yet), string | null in the browser.
  const raw = useSyncExternalStore(subscribe, () => localStorage.getItem(STORAGE_KEY), () => undefined);
  const ws = useMemo(() => {
    if (!raw) return null;
    const saved = JSON.parse(raw) as Workspace;
    return new Date(saved.expires_at) > new Date() ? saved : null;
  }, [raw]);

  if (raw === undefined) return null;
  if (!ws) return <CreateWorkspace onCreated={saveWorkspace} />;
  return <Console ws={ws} onReset={() => saveWorkspace(null)} />;
}

function CreateWorkspace({ onCreated }: { onCreated: (w: Workspace) => void }) {
  const [name, setName] = useState("My Assistant");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="mx-auto max-w-xl px-6 py-20">
      <h1 className="text-3xl font-bold tracking-tight">Build an assistant from your docs</h1>
      <p className="mt-3 text-gray-600">
        Create a private sandbox, upload up to 10 documents (PDF, DOCX, Markdown, TXT, CSV, HTML) or crawl a website, and chat
        with it. No sign-up. The sandbox and everything in it is deleted automatically after 24 hours.
      </p>
      <form
        className="mt-8 flex gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            onCreated(await createWorkspace(name));
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required
          className="flex-1 rounded-xl border border-gray-300 px-4 py-3 text-sm" placeholder="Assistant name (e.g. your company)" />
        <button disabled={busy} className="rounded-xl bg-gray-900 px-5 py-3 text-sm font-medium text-white disabled:opacity-50">
          {busy ? "Creating…" : "Create sandbox"}
        </button>
      </form>
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      <p className="mt-6 text-xs text-gray-500">Please don&apos;t upload confidential or personal data to this public demo.</p>
    </div>
  );
}

function Console({ ws, onReset }: { ws: Workspace; onReset: () => void }) {
  const [tab, setTab] = useState<Tab>("knowledge");
  const [stats, setStats] = useState<Stats | null>(null);

  const refreshStats = useCallback(() => {
    adminFetch<{ stats: Stats }>(ws, "").then((r) => setStats(r.stats)).catch((e) => {
      if (e instanceof ApiError && /Invalid workspace/.test(e.message)) onReset();
    });
  }, [ws, onReset]);

  useEffect(() => {
    refreshStats();
  }, [refreshStats, tab]);

  const tabs: [Tab, string][] = [
    ["knowledge", "Knowledge"], ["playground", "Playground"], ["conversations", "Conversations"],
    ["gaps", `Knowledge gaps${stats?.unanswered ? ` (${stats.unanswered})` : ""}`], ["leads", `Leads${stats?.leads ? ` (${stats.leads})` : ""}`],
    ["embed", "Embed"],
  ];

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs font-medium uppercase tracking-wide text-gray-500">Sandbox workspace</div>
          <h1 className="text-2xl font-bold tracking-tight">{ws.name}</h1>
          <div className="mt-1 text-xs text-gray-500">Expires {new Date(ws.expires_at).toLocaleString()}</div>
        </div>
        {stats && (
          <div className="flex gap-6 text-sm">
            <Mini label="docs" value={stats.documents} />
            <Mini label="chunks" value={stats.chunks} />
            <Mini label="answers" value={stats.answers} />
            <Mini label="👍 / 👎" value={`${stats.thumbs_up} / ${stats.thumbs_down}`} />
            <Mini label="AI cost" value={`$${Number(stats.cost_usd).toFixed(3)}`} />
          </div>
        )}
        <button onClick={onReset} title="Forget this sandbox in this browser" className="text-xs text-gray-500 underline">Start over</button>
      </div>

      <div className="mt-6 flex gap-1 overflow-x-auto border-b border-gray-200">
        {tabs.map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)}
            className={`whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${tab === id ? "border-gray-900 text-gray-900" : "border-transparent text-gray-500 hover:text-gray-800"}`}>
            {label}
          </button>
        ))}
      </div>

      <div className="mt-6">
        {tab === "knowledge" && <Knowledge ws={ws} onChange={refreshStats} goPlay={() => setTab("playground")} />}
        {tab === "playground" && <Chat key={ws.bot_key} botKey={ws.bot_key} />}
        {tab === "conversations" && <Conversations ws={ws} />}
        {tab === "gaps" && <Gaps ws={ws} />}
        {tab === "leads" && <Leads ws={ws} />}
        {tab === "embed" && <Embed ws={ws} />}
      </div>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="text-right">
      <div className="font-semibold">{value}</div>
      <div className="text-xs text-gray-500">{label}</div>
    </div>
  );
}

function Knowledge({ ws, onChange, goPlay }: { ws: Workspace; onChange: () => void; goPlay: () => void }) {
  const [docs, setDocs] = useState<DocumentRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(() => adminFetch<DocumentRow[]>(ws, "/documents").then(setDocs).catch((e) => setError(e.message)), [ws]);

  useEffect(() => {
    load();
  }, [load]);

  // Poll while anything is still processing (or a crawl may still be adding pages).
  const [pollUntil, setPollUntil] = useState(0);
  useEffect(() => {
    const processing = docs.some((d) => d.status === "processing");
    if (!processing && Date.now() > pollUntil) return;
    const t = setTimeout(() => { load(); onChange(); }, 2000);
    return () => clearTimeout(t);
  }, [docs, pollUntil, load, onChange]);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    setError(null);
    for (const file of Array.from(files)) {
      const body = new FormData();
      body.append("file", file);
      try {
        await adminFetch(ws, "/documents", { method: "POST", body });
      } catch (e) {
        setError(`${file.name}: ${(e as Error).message}`);
      }
    }
    setUploading(false);
    if (fileInput.current) fileInput.current.value = "";
    load();
  }

  async function crawl() {
    setError(null);
    try {
      await adminFetch(ws, "/crawl", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
      setUrl("");
      setPollUntil(Date.now() + 60_000);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function remove(id: string) {
    await adminFetch(ws, `/documents/${id}`, { method: "DELETE" });
    load();
    onChange();
  }

  const ready = docs.filter((d) => d.status === "ready").length;

  return (
    <div className="grid gap-6 md:grid-cols-[1fr_1.4fr]">
      <div className="space-y-4">
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files); }}
          onClick={() => fileInput.current?.click()}
          className="cursor-pointer rounded-2xl border-2 border-dashed border-gray-300 bg-white p-8 text-center hover:border-gray-400"
        >
          <div className="font-semibold">{uploading ? "Uploading…" : "Drop files here or click to upload"}</div>
          <div className="mt-1 text-xs text-gray-500">PDF, DOCX, MD, TXT, CSV, HTML · up to 10 MB each</div>
          <input ref={fileInput} type="file" multiple hidden accept=".pdf,.docx,.md,.markdown,.txt,.csv,.html,.htm" onChange={(e) => upload(e.target.files)} />
        </div>
        <form className="rounded-2xl border border-gray-200 bg-white p-4" onSubmit={(e) => { e.preventDefault(); crawl(); }}>
          <div className="text-sm font-semibold">…or crawl a website</div>
          <div className="mt-1 text-xs text-gray-500">Pages under the same path are crawled (max 10 in the sandbox).</div>
          <div className="mt-3 flex gap-2">
            <input value={url} onChange={(e) => setUrl(e.target.value)} type="url" required placeholder="https://example.com/help/"
              className="flex-1 rounded-lg border border-gray-200 px-3 py-2 text-sm" />
            <button className="rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white">Crawl</button>
          </div>
        </form>
        {error && <p className="text-sm text-red-600">{error}</p>}
        {ready > 0 && (
          <button onClick={goPlay} className="w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-medium text-white hover:bg-indigo-500">
            Chat with your {ready} document{ready > 1 ? "s" : ""} →
          </button>
        )}
      </div>

      <div className="rounded-2xl border border-gray-200 bg-white">
        <div className="border-b border-gray-100 px-5 py-3 text-sm font-semibold">Knowledge base</div>
        {docs.length === 0 ? (
          <p className="px-5 py-8 text-sm text-gray-500">No documents yet.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {docs.map((d) => (
              <li key={d.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                <StatusDot status={d.status} />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{d.title}</div>
                  <div className="truncate text-xs text-gray-500">
                    {d.status === "failed" ? d.error : d.status === "processing" ? "Processing…" : `${d.chunk_count} chunks`}
                    {d.source_url && ` · ${d.source_url}`}
                  </div>
                </div>
                <button onClick={() => remove(d.id)} className="text-xs text-gray-400 hover:text-red-600">Remove</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function StatusDot({ status }: { status: DocumentRow["status"] }) {
  const cls = status === "ready" ? "bg-emerald-500" : status === "failed" ? "bg-red-500" : "animate-pulse bg-amber-400";
  return <span className={`h-2 w-2 shrink-0 rounded-full ${cls}`} />;
}

type ConvMessage = { id: string; role: string; content: string; grounded: boolean | null; latency_ms: number | null; feedback: number | null; created_at: string };

function Conversations({ ws }: { ws: Workspace }) {
  const [rows, setRows] = useState<{ id: string; created_at: string; messages: ConvMessage[] }[] | null>(null);
  useEffect(() => {
    adminFetch<typeof rows>(ws, "/conversations").then(setRows);
  }, [ws]);
  if (!rows) return <p className="text-sm text-gray-500">Loading…</p>;
  if (!rows.length) return <Empty text="No conversations yet. Try the Playground." />;
  return (
    <div className="space-y-4">
      {rows.map((c) => (
        <div key={c.id} className="rounded-2xl border border-gray-200 bg-white p-5">
          <div className="mb-3 text-xs text-gray-500">{new Date(c.created_at).toLocaleString()}</div>
          <div className="space-y-2 text-sm">
            {c.messages.map((m) => (
              <div key={m.id} className="flex gap-3">
                <span className={`w-16 shrink-0 text-xs font-semibold ${m.role === "user" ? "text-gray-500" : "text-indigo-600"}`}>{m.role === "user" ? "Visitor" : "Bot"}</span>
                <span className="whitespace-pre-wrap">
                  {m.content}
                  {m.role === "assistant" && m.grounded === false && <span className="ml-2 rounded bg-amber-50 px-1.5 text-xs text-amber-700">handed off</span>}
                  {m.feedback === 1 && " 👍"}
                  {m.feedback === -1 && " 👎"}
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function Gaps({ ws }: { ws: Workspace }) {
  const [rows, setRows] = useState<{ question: string; top_score: number | null; created_at: string }[] | null>(null);
  useEffect(() => {
    adminFetch<typeof rows>(ws, "/unanswered").then(setRows);
  }, [ws]);
  if (!rows) return <p className="text-sm text-gray-500">Loading…</p>;
  if (!rows.length) return <Empty text="No unanswered questions yet. Questions the bot can't answer from your docs will appear here." />;
  return (
    <div className="rounded-2xl border border-gray-200 bg-white">
      <p className="border-b border-gray-100 px-5 py-3 text-sm text-gray-600">
        Questions visitors asked that your documents don&apos;t cover. Each one is a document worth writing.
      </p>
      <ul className="divide-y divide-gray-100">
        {rows.map((r, i) => (
          <li key={i} className="flex justify-between gap-4 px-5 py-3 text-sm">
            <span>{r.question}</span>
            <span className="shrink-0 text-xs text-gray-400">{new Date(r.created_at).toLocaleString()}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Leads({ ws }: { ws: Workspace }) {
  const [rows, setRows] = useState<{ id: string; name: string | null; email: string; message: string | null; created_at: string }[] | null>(null);
  useEffect(() => {
    adminFetch<typeof rows>(ws, "/leads").then(setRows);
  }, [ws]);
  if (!rows) return <p className="text-sm text-gray-500">Loading…</p>;
  if (!rows.length) return <Empty text="No leads yet. When the bot can't answer, it offers a contact form; submissions show up here (and can be sent to a CRM webhook)." />;
  const csv = () => {
    const lines = [["name", "email", "message", "created_at"], ...rows.map((r) => [r.name ?? "", r.email, r.message ?? "", r.created_at])];
    const blob = new Blob([lines.map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "leads.csv";
    a.click();
  };
  return (
    <div className="rounded-2xl border border-gray-200 bg-white">
      <div className="flex justify-end border-b border-gray-100 px-5 py-3">
        <button onClick={csv} className="text-sm font-medium text-indigo-600">Export CSV</button>
      </div>
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase text-gray-500"><tr><th className="px-5 py-2">Name</th><th className="px-5 py-2">Email</th><th className="px-5 py-2">Message</th><th className="px-5 py-2">When</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-gray-100">
              <td className="px-5 py-2">{r.name ?? "-"}</td><td className="px-5 py-2">{r.email}</td>
              <td className="px-5 py-2">{r.message ?? "-"}</td><td className="px-5 py-2 text-xs text-gray-500">{new Date(r.created_at).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Embed({ ws }: { ws: Workspace }) {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const snippet = `<script src="${origin}/widget.js"\n        data-bot="${ws.bot_key}"\n        data-api="${API_URL}"\n        defer></script>`;
  const [copied, setCopied] = useState(false);
  return (
    <div className="max-w-3xl space-y-4">
      <p className="text-sm text-gray-600">Paste this before <code>&lt;/body&gt;</code> on any website (WordPress, Webflow, Shopify, plain HTML) to add the chat bubble.</p>
      <pre className="overflow-x-auto rounded-xl bg-gray-900 p-4 text-xs text-gray-100">{snippet}</pre>
      <button onClick={() => { navigator.clipboard.writeText(snippet); setCopied(true); }} className="rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white">
        {copied ? "Copied ✓" : "Copy snippet"}
      </button>
      <p className="text-xs text-gray-500">Sandbox bots stop working when the sandbox expires.</p>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="rounded-2xl border border-dashed border-gray-300 bg-white p-10 text-center text-sm text-gray-500">{text}</div>;
}
