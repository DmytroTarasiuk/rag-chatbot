"use client";

import { FormEvent, Fragment, useEffect, useRef, useState } from "react";
import { botConfig, ChatTurn, Citation, sendFeedback, sendLead, streamChat } from "@/lib/api";

type Props = {
  botKey: string;
  /** Show retrieval details (scores, latency) under each answer: useful for technical reviewers. */
  showDebug?: boolean;
  height?: string;
};

export default function Chat({ botKey, showDebug = true, height = "h-[620px]" }: Props) {
  const [config, setConfig] = useState<{ name: string; greeting: string; color: string; suggestions: string[] } | null>(null);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Citation | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [leadState, setLeadState] = useState<"hidden" | "open" | "sent">("hidden");
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Parents render <Chat key={botKey}> so switching bots remounts with fresh state.
    botConfig(botKey).then(setConfig).catch(() => setError("Could not reach the assistant API."));
  }, [botKey]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [turns, leadState]);

  async function ask(question: string) {
    if (busy || !question.trim()) return;
    setBusy(true);
    setError(null);
    setTurns((t) => [...t, { role: "user", content: question }, { role: "assistant", content: "", pending: true }]);
    const update = (patch: Partial<ChatTurn>) =>
      setTurns((t) => [...t.slice(0, -1), { ...t[t.length - 1], ...patch }]);
    let text = "";
    try {
      for await (const { event, data } of streamChat(botKey, question, conversationId)) {
        if (event === "meta") setConversationId(data.conversation_id);
        else if (event === "status") update({ topScore: data.top_score });
        else if (event === "token") {
          text += data.text;
          update({ content: text });
        } else if (event === "error") setError(data.message);
        else if (event === "done") {
          update({
            pending: false,
            citations: data.citations,
            handoff: data.handoff,
            grounded: data.grounded,
            latencyMs: data.latency_ms,
            messageId: data.message_id,
          });
          if (data.citations?.length) setSelected(data.citations[0]);
          if (data.handoff) setLeadState((s) => (s === "sent" ? s : "open"));
        }
      }
    } catch (e) {
      update({ pending: false, content: text || "Sorry, something went wrong." });
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const q = input;
    setInput("");
    ask(q);
  }

  const color = config?.color ?? "#4f46e5";

  return (
    <div className={`grid ${height} overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm md:grid-cols-[1fr_340px]`}>
      <div className="flex min-h-0 flex-col">
        <div className="flex items-center gap-3 border-b border-gray-100 px-5 py-3">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
          <div>
            <div className="text-sm font-semibold">{config?.name ?? "Assistant"}</div>
            <div className="text-xs text-gray-500">Answers only from the knowledge base · every claim is cited</div>
          </div>
        </div>

        <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-gray-50/60 px-5 py-4">
          {config && (
            <Bubble role="assistant" color={color}>
              {config.greeting}
            </Bubble>
          )}
          {config && turns.length === 0 && config.suggestions.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {config.suggestions.map((s) => (
                <button
                  key={s}
                  onClick={() => ask(s)}
                  className="rounded-full border bg-white px-3 py-1.5 text-xs font-medium hover:bg-gray-50"
                  style={{ borderColor: color, color }}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
          {turns.map((t, i) => (
            <div key={i}>
              <Bubble role={t.role} color={color}>
                {t.role === "assistant" ? (
                  t.pending && !t.content ? (
                    <span className="italic text-gray-400">Searching the knowledge base…</span>
                  ) : (
                    <AnswerText text={t.content} citations={t.citations ?? []} onCite={setSelected} selected={selected} />
                  )
                ) : (
                  t.content
                )}
              </Bubble>
              {t.role === "assistant" && !t.pending && (
                <div className="mt-1.5 flex flex-wrap items-center gap-2 pl-1 text-[11px] text-gray-500">
                  {t.grounded === false && <Badge tone="amber">Declined · handed off</Badge>}
                  {t.citations && t.citations.length > 0 && <Badge tone="green">{t.citations.length} cited source{t.citations.length > 1 ? "s" : ""}</Badge>}
                  {showDebug && t.latencyMs !== undefined && <span>{(t.latencyMs / 1000).toFixed(1)}s</span>}
                  {showDebug && t.topScore !== undefined && <span>top relevance {t.topScore.toFixed(2)}</span>}
                  {t.messageId && <Feedback botKey={botKey} messageId={t.messageId} />}
                </div>
              )}
            </div>
          ))}
          {leadState === "open" && (
            <LeadForm
              color={color}
              onSubmit={async (v) => {
                await sendLead(botKey, { ...v, conversation_id: conversationId });
                setLeadState("sent");
              }}
            />
          )}
          {leadState === "sent" && (
            <Bubble role="assistant" color={color}>
              Thanks! The team will get back to you by email.
            </Bubble>
          )}
        </div>

        {error && <div className="border-t border-red-100 bg-red-50 px-5 py-2 text-xs text-red-700">{error}</div>}
        <form onSubmit={onSubmit} className="flex gap-2 border-t border-gray-100 p-3">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            maxLength={2000}
            placeholder="Ask a question…"
            className="flex-1 rounded-xl border border-gray-200 px-4 py-2.5 text-sm outline-none focus:border-gray-400"
          />
          <button
            disabled={busy || !input.trim()}
            className="rounded-xl px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50"
            style={{ background: color }}
          >
            Send
          </button>
        </form>
      </div>

      <aside className="hidden min-h-0 flex-col border-l border-gray-100 bg-white md:flex">
        <div className="border-b border-gray-100 px-5 py-3 text-xs font-semibold uppercase tracking-wide text-gray-500">
          Source inspector
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 text-sm">
          {selected ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <span className="rounded-md px-2 py-0.5 text-xs font-bold text-white" style={{ background: color }}>
                  [{selected.n}]
                </span>
                <span className="font-semibold">{selected.title}</span>
              </div>
              {selected.heading && <div className="text-xs text-gray-500">Section: {selected.heading}</div>}
              {selected.page && <div className="text-xs text-gray-500">Page {selected.page}</div>}
              <div className="text-xs text-gray-500">
                Reranker relevance: <b className="text-gray-800">{selected.score.toFixed(2)}</b>
              </div>
              <blockquote className="whitespace-pre-wrap rounded-lg border-l-4 bg-gray-50 p-3 text-[13px] leading-relaxed text-gray-700" style={{ borderColor: color }}>
                {selected.snippet}
              </blockquote>
              {selected.url && (
                <a href={selected.url} target="_blank" rel="noopener noreferrer" className="text-xs font-medium underline" style={{ color }}>
                  Open original page ↗
                </a>
              )}
            </div>
          ) : (
            <p className="text-gray-500">
              Click a citation like <span className="rounded bg-indigo-50 px-1.5 text-xs font-semibold text-indigo-600">1</span> in an answer to
              see the exact passage it came from.
            </p>
          )}
        </div>
      </aside>
    </div>
  );
}

function Bubble({ role, color, children }: { role: "user" | "assistant"; color: string; children: React.ReactNode }) {
  return role === "user" ? (
    <div className="flex justify-end">
      <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md px-4 py-2.5 text-sm text-white" style={{ background: color }}>
        {children}
      </div>
    </div>
  ) : (
    <div className="max-w-[90%] whitespace-pre-wrap rounded-2xl rounded-bl-md border border-gray-200 bg-white px-4 py-2.5 text-sm leading-relaxed">
      {children}
    </div>
  );
}

function AnswerText({ text, citations, onCite, selected }: { text: string; citations: Citation[]; onCite: (c: Citation) => void; selected: Citation | null }) {
  const byN = new Map(citations.map((c) => [c.n, c]));
  const parts = text.split(/(\[\d{1,2}\])/g);
  return (
    <>
      {parts.map((p, i) => {
        const m = p.match(/^\[(\d{1,2})\]$/);
        if (!m) return <Fragment key={i}>{p}</Fragment>;
        const c = byN.get(Number(m[1]));
        if (!c) return citations.length ? null : <Fragment key={i}>{p}</Fragment>;
        const active = selected?.chunk_id === c.chunk_id;
        return (
          <button
            key={i}
            onClick={() => onCite(c)}
            title={`${c.title}${c.heading ? " › " + c.heading : ""}`}
            className={`mx-0.5 rounded-md px-1.5 align-[1px] text-[11px] font-semibold ${active ? "bg-indigo-600 text-white" : "bg-indigo-50 text-indigo-600 hover:bg-indigo-100"}`}
          >
            {c.n}
          </button>
        );
      })}
    </>
  );
}

function Badge({ tone, children }: { tone: "green" | "amber"; children: React.ReactNode }) {
  const cls = tone === "green" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700";
  return <span className={`rounded-full px-2 py-0.5 font-medium ${cls}`}>{children}</span>;
}

function Feedback({ botKey, messageId }: { botKey: string; messageId: string }) {
  const [value, setValue] = useState<1 | -1 | null>(null);
  const vote = (v: 1 | -1) => {
    setValue(v);
    sendFeedback(botKey, messageId, v);
  };
  return (
    <span className="ml-auto flex gap-1">
      {([1, -1] as const).map((v) => (
        <button
          key={v}
          onClick={() => vote(v)}
          aria-label={v === 1 ? "Helpful" : "Not helpful"}
          className={`rounded px-1.5 py-0.5 ${value === v ? "bg-gray-200" : "hover:bg-gray-100"}`}
        >
          {v === 1 ? "👍" : "👎"}
        </button>
      ))}
    </span>
  );
}

function LeadForm({ color, onSubmit }: { color: string; onSubmit: (v: { name?: string; email: string; message?: string }) => Promise<void> }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setSending(true);
        try {
          await onSubmit({ name: name || undefined, email, message: message || undefined });
        } catch (err) {
          setError((err as Error).message);
          setSending(false);
        }
      }}
      className="max-w-[90%] space-y-2 rounded-2xl border border-gray-200 bg-white p-4 text-sm"
    >
      <div className="font-semibold">Talk to the team</div>
      <p className="text-xs text-gray-500">This is how the bot captures leads instead of guessing. In production this goes to a CRM or webhook.</p>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" className="w-full rounded-lg border border-gray-200 px-3 py-2" />
      <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required placeholder="Email *" className="w-full rounded-lg border border-gray-200 px-3 py-2" />
      <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={2} placeholder="What do you need help with?" className="w-full rounded-lg border border-gray-200 px-3 py-2" />
      {error && <div className="text-xs text-red-600">{error}</div>}
      <button disabled={sending} className="rounded-lg px-4 py-2 text-white disabled:opacity-50" style={{ background: color }}>
        Send to team
      </button>
    </form>
  );
}
