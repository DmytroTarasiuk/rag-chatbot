/**
 * Groundwork chat widget. Embed with:
 *   <script src="https://YOUR-SITE/widget.js" data-bot="BOT_KEY" data-api="https://YOUR-API" defer></script>
 * Renders inside a Shadow DOM so host-page CSS can't break it (and vice versa).
 */

type Citation = { n: number; title: string; heading?: string | null; page?: number | null; url?: string | null; snippet: string };
type BotConfig = { name: string; greeting: string; color: string; suggestions: string[] };
type Done = { message_id: string; citations: Citation[]; handoff: boolean; grounded: boolean };

const script = document.currentScript as HTMLScriptElement | null;
const BOT = script?.dataset.bot ?? "";
const API = (script?.dataset.api ?? "").replace(/\/$/, "");
const OPEN = script?.dataset.open === "true";

const STYLES = `
:host { all: initial; }
* { box-sizing: border-box; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
.launcher { position: fixed; right: 20px; bottom: 20px; width: 56px; height: 56px; border-radius: 50%; border: 0;
  background: var(--c); color: #fff; cursor: pointer; box-shadow: 0 8px 24px rgba(0,0,0,.2); display: grid; place-items: center; z-index: 2147483646; }
.launcher svg { width: 26px; height: 26px; }
.panel { position: fixed; right: 20px; bottom: 88px; width: min(390px, calc(100vw - 32px)); height: min(600px, calc(100vh - 120px));
  background: #fff; border-radius: 16px; box-shadow: 0 16px 48px rgba(0,0,0,.18); display: none; flex-direction: column; overflow: hidden; z-index: 2147483647; color: #111827; }
.panel.open { display: flex; }
.head { background: var(--c); color: #fff; padding: 14px 16px; display: flex; align-items: center; justify-content: space-between; }
.head b { font-size: 15px; } .head small { display: block; opacity: .85; font-size: 11px; margin-top: 2px; }
.head button { background: none; border: 0; color: #fff; font-size: 22px; cursor: pointer; line-height: 1; }
.msgs { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 10px; background: #f9fafb; }
.m { max-width: 88%; padding: 10px 12px; border-radius: 14px; font-size: 14px; line-height: 1.5; white-space: pre-wrap; word-wrap: break-word; }
.u { align-self: flex-end; background: var(--c); color: #fff; border-bottom-right-radius: 4px; }
.a { align-self: flex-start; background: #fff; border: 1px solid #e5e7eb; border-bottom-left-radius: 4px; }
.cite { display: inline-block; min-width: 18px; padding: 0 5px; margin: 0 1px; border-radius: 6px; background: #eef2ff; color: var(--c);
  font-size: 11px; font-weight: 600; cursor: pointer; border: 0; vertical-align: 1px; }
.sources { margin-top: 8px; border-top: 1px solid #f3f4f6; padding-top: 6px; font-size: 12px; color: #4b5563; }
.src { margin-top: 4px; } .src summary { cursor: pointer; } .src p { margin: 4px 0 0; padding: 6px 8px; background: #f9fafb; border-radius: 6px; white-space: pre-wrap; }
.src a { color: var(--c); }
.tools { display: flex; gap: 6px; margin-top: 6px; } .tools button { background: none; border: 1px solid #e5e7eb; border-radius: 6px; cursor: pointer; font-size: 12px; padding: 2px 6px; }
.tools button.on { background: #eef2ff; border-color: var(--c); }
.sugg { display: flex; flex-wrap: wrap; gap: 6px; } .sugg button { border: 1px solid var(--c); color: var(--c); background: #fff; border-radius: 999px; padding: 5px 10px; font-size: 12px; cursor: pointer; }
.lead { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 10px; display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
.lead input, .lead textarea { border: 1px solid #d1d5db; border-radius: 8px; padding: 7px 9px; font-size: 13px; width: 100%; }
.lead button, .send { background: var(--c); color: #fff; border: 0; border-radius: 8px; padding: 8px 12px; cursor: pointer; font-size: 13px; }
form.in { display: flex; gap: 8px; padding: 10px; border-top: 1px solid #e5e7eb; background: #fff; }
form.in input { flex: 1; border: 1px solid #d1d5db; border-radius: 10px; padding: 10px 12px; font-size: 14px; outline-color: var(--c); }
.foot { text-align: center; font-size: 10px; color: #9ca3af; padding: 0 0 6px; background: #fff; }
.typing { color: #6b7280; font-style: italic; }
`;

const ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Parse a fetch() body as Server-Sent Events. */
async function* sse(res: Response): AsyncGenerator<{ event: string; data: any }> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) !== -1) {
      const raw = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let event = "message", data = "";
      for (const line of raw.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      if (data) yield { event, data: JSON.parse(data) };
    }
  }
}

/** Render answer text with [n] markers turned into clickable citation chips (text nodes only - no innerHTML). */
function renderAnswer(target: HTMLElement, text: string, citations: Citation[], onCite: (n: number) => void) {
  target.textContent = "";
  const valid = new Set(citations.map((c) => c.n));
  const parts = text.split(/(\[\d{1,2}\])/g);
  for (const part of parts) {
    const m = part.match(/^\[(\d{1,2})\]$/);
    if (m && valid.has(Number(m[1]))) {
      const b = el("button", "cite", m[1]);
      b.onclick = () => onCite(Number(m[1]));
      target.appendChild(b);
    } else if (!m) {
      target.appendChild(document.createTextNode(part));
    }
  }
}

async function init() {
  if (!BOT || !API) {
    console.warn("[groundwork] data-bot and data-api attributes are required");
    return;
  }
  let config: BotConfig = { name: "Assistant", greeting: "Hi! How can I help?", color: "#4f46e5", suggestions: [] };
  try {
    const r = await fetch(`${API}/v1/bots/${encodeURIComponent(BOT)}`);
    if (r.ok) config = await r.json();
  } catch { /* fall back to defaults */ }

  const host = el("div");
  host.id = "groundwork-widget";
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: "open" });
  const style = el("style");
  style.textContent = STYLES;
  root.appendChild(style);
  host.style.setProperty("--c", config.color);

  const launcher = el("button", "launcher");
  launcher.innerHTML = ICON;
  launcher.setAttribute("aria-label", `Chat with ${config.name}`);
  const panel = el("div", "panel");
  const head = el("div", "head");
  const title = el("div");
  title.append(el("b", "", config.name), el("small", "", "AI assistant · answers cite their sources"));
  const close = el("button", "", "×");
  close.setAttribute("aria-label", "Close chat");
  head.append(title, close);
  const msgs = el("div", "msgs");
  const form = el("form", "in");
  const input = el("input");
  input.placeholder = "Ask a question…";
  input.maxLength = 2000;
  const send = el("button", "send", "Send");
  send.type = "submit";
  form.append(input, send);
  const foot = el("div", "foot", "Powered by Groundwork · AI can make mistakes");
  panel.append(head, msgs, form, foot);
  root.append(launcher, panel);

  let conversationId: string | null = sessionStorage.getItem(`gw:${BOT}`);
  let busy = false;
  let leadShown = false;

  const scroll = () => (msgs.scrollTop = msgs.scrollHeight);
  const toggle = (open?: boolean) => {
    panel.classList.toggle("open", open);
    if (panel.classList.contains("open")) input.focus();
  };
  launcher.onclick = () => toggle();
  close.onclick = () => toggle(false);

  msgs.appendChild(el("div", "m a", config.greeting));
  if (config.suggestions.length) {
    const sugg = el("div", "sugg");
    for (const s of config.suggestions) {
      const b = el("button", "", s);
      b.onclick = () => { sugg.remove(); ask(s); };
      sugg.appendChild(b);
    }
    msgs.appendChild(sugg);
  }

  function showLeadForm() {
    if (leadShown) return;
    leadShown = true;
    const box = el("form", "lead");
    box.append(el("b", "", "Talk to the team"));
    const name = el("input"); name.placeholder = "Your name";
    const email = el("input"); email.type = "email"; email.required = true; email.placeholder = "Email *";
    const note = el("textarea"); note.rows = 2; note.placeholder = "What do you need help with?";
    const submit = el("button", "", "Send to team"); submit.type = "submit";
    box.append(name, email, note, submit);
    box.onsubmit = async (e) => {
      e.preventDefault();
      submit.disabled = true;
      const r = await fetch(`${API}/v1/leads`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ bot_key: BOT, name: name.value || null, email: email.value, message: note.value || null, conversation_id: conversationId }),
      });
      box.replaceWith(el("div", "m a", r.ok ? "Thanks! The team will get back to you by email." : "Sorry, that didn't work. Please check your email address."));
      if (!r.ok) leadShown = false;
      scroll();
    };
    msgs.appendChild(box);
    scroll();
  }

  function addSources(bubble: HTMLElement, citations: Citation[]): Map<number, HTMLDetailsElement> {
    const map = new Map<number, HTMLDetailsElement>();
    if (!citations.length) return map;
    const box = el("div", "sources", "Sources");
    for (const c of [...citations].sort((a, b) => a.n - b.n)) {
      const d = el("details", "src");
      const label = `[${c.n}] ${c.title}${c.heading ? " › " + c.heading : ""}${c.page ? ` (p. ${c.page})` : ""}`;
      d.appendChild(el("summary", "", label));
      d.appendChild(el("p", "", c.snippet + (c.snippet.length >= 600 ? "…" : "")));
      if (c.url && /^https?:\/\//.test(c.url)) {
        const a = el("a", "", "Open page ↗");
        a.href = c.url; a.target = "_blank"; a.rel = "noopener noreferrer";
        d.appendChild(a);
      }
      box.appendChild(d);
      map.set(c.n, d);
    }
    bubble.appendChild(box);
    return map;
  }

  function addFeedback(bubble: HTMLElement, messageId: string) {
    const tools = el("div", "tools");
    for (const [label, value] of [["👍", 1], ["👎", -1]] as const) {
      const b = el("button", "", label);
      b.setAttribute("aria-label", value === 1 ? "Helpful" : "Not helpful");
      b.onclick = () => {
        tools.querySelectorAll("button").forEach((x) => x.classList.remove("on"));
        b.classList.add("on");
        fetch(`${API}/v1/feedback`, { method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ bot_key: BOT, message_id: messageId, value }) });
      };
      tools.appendChild(b);
    }
    bubble.appendChild(tools);
  }

  async function ask(question: string) {
    if (busy || !question.trim()) return;
    busy = true;
    send.disabled = true;
    msgs.appendChild(el("div", "m u", question));
    const bubble = el("div", "m a");
    const textEl = el("div", "typing", "Searching the knowledge base…");
    bubble.appendChild(textEl);
    msgs.appendChild(bubble);
    scroll();

    let text = "";
    try {
      const res = await fetch(`${API}/v1/chat`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ bot_key: BOT, message: question, conversation_id: conversationId }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Something went wrong.");
      }
      for await (const { event, data } of sse(res)) {
        if (event === "meta") {
          conversationId = data.conversation_id;
          sessionStorage.setItem(`gw:${BOT}`, data.conversation_id);
        } else if (event === "token") {
          text += data.text;
          textEl.className = "";
          textEl.textContent = text;
          scroll();
        } else if (event === "done") {
          const done = data as Done;
          let details = new Map<number, HTMLDetailsElement>();
          renderAnswer(textEl, text, done.citations, (n) => { const d = details.get(n); if (d) { d.open = true; d.scrollIntoView({ block: "nearest" }); } });
          details = addSources(bubble, done.citations);
          addFeedback(bubble, done.message_id);
          if (done.handoff) showLeadForm();
        }
      }
    } catch (e) {
      textEl.className = "";
      textEl.textContent = (e as Error).message || "Network error. Please try again.";
    } finally {
      busy = false;
      send.disabled = false;
      scroll();
    }
  }

  form.onsubmit = (e) => {
    e.preventDefault();
    const q = input.value;
    input.value = "";
    ask(q);
  };
  if (OPEN) toggle(true);
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
export {};
