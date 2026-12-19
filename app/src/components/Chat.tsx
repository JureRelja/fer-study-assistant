"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { MessageContent, Source, StreamEvent, SubjectOption } from "@/lib/types";

type Item =
  | { kind: "user"; text: string }
  | { kind: "options"; options: SubjectOption[]; chosen?: string }
  | { kind: "answer"; text: string; sources: Source[]; error?: string; streaming?: boolean };

type SessionRow = { id: string; title: string | null; subject_code: string | null; updated_at: string; subjects: { title: string } | null };

// Anonymous per-browser id (no login yet); sessions are tied to it.
function getClientId() {
  let v = localStorage.getItem("fer-client-id");
  if (!v) { v = crypto.randomUUID(); localStorage.setItem("fer-client-id", v); }
  return v;
}
const noop = () => () => {};
function useClientId() {
  return useSyncExternalStore(noop, getClientId, () => null);
}

// Rebuild the UI list from stored messages.
function toItems(messages: { role: string; content: MessageContent }[]): Item[] {
  const items: Item[] = [];
  for (const { content: c } of messages) {
    if (c.kind === "text") items.push({ kind: "user", text: c.text });
    else if (c.kind === "options") items.push({ kind: "options", options: c.options });
    else if (c.kind === "subject") {
      const opt = [...items].reverse().find((i) => i.kind === "options") as Extract<Item, { kind: "options" }> | undefined;
      if (opt) opt.chosen = c.code;
    } else if (c.kind === "answer") items.push({ kind: "answer", text: c.text, sources: c.sources, error: c.error });
  }
  return items;
}

export default function Chat() {
  const clientId = useClientId();
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [subject, setSubject] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const loadSessions = useCallback(async () => {
    if (!clientId) return;
    const r = await fetch(`/api/sessions?clientId=${clientId}`);
    if (r.ok) setSessions(await r.json());
  }, [clientId]);

  useEffect(() => {
    if (!clientId) return;
    fetch(`/api/sessions?clientId=${clientId}`).then((r) => (r.ok ? r.json() : [])).then(setSessions);
  }, [clientId]);
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: "smooth" }); }, [items]);

  async function openSession(id: string) {
    if (!clientId || busy) return;
    const r = await fetch(`/api/sessions/${id}?clientId=${clientId}`);
    if (!r.ok) return;
    const j = await r.json();
    setSessionId(id);
    setSubject(j.session.subjectTitle);
    setItems(toItems(j.messages));
    setError(null);
  }

  function newChat() {
    if (busy) return;
    setSessionId(null); setSubject(null); setItems([]); setError(null);
  }

  // Streams an answer into a new "answer" item.
  async function streamAnswer(body: object) {
    setItems((it) => [...it, { kind: "answer", text: "", sources: [], streaming: true }]);
    type Answer = Extract<Item, { kind: "answer" }>;
    const patch = (fn: (a: Answer) => Answer) =>
      setItems((it) => { const c = [...it]; c[c.length - 1] = fn(c[c.length - 1] as Answer); return c; });

    const r = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok || !r.body) {
      const msg = (await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`;
      patch((a) => ({ ...a, error: msg, streaming: false }));
      return;
    }
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += value;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!line) continue;
        const e = JSON.parse(line) as StreamEvent;
        if (e.type === "sources") patch((a) => ({ ...a, sources: e.sources }));
        else if (e.type === "delta") patch((a) => ({ ...a, text: a.text + e.text }));
        else if (e.type === "error") patch((a) => ({ ...a, error: e.message }));
      }
    }
    patch((a) => ({ ...a, streaming: false }));
  }

  async function send() {
    const text = input.trim();
    if (!text || !clientId || busy) return;
    setInput(""); setBusy(true); setError(null);
    setItems((it) => [...it, { kind: "user", text }]);
    try {
      if (!sessionId || !subject) {
        // New question without a subject yet: ask the server for subject options.
        const r = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ clientId, text }) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error);
        setSessionId(j.sessionId);
        setItems((it) => [...it, { kind: "options", options: j.options }]);
      } else {
        await streamAnswer({ clientId, sessionId, text });
      }
      loadSessions();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function choose(opt: SubjectOption, index: number) {
    if (!clientId || !sessionId || busy) return;
    setBusy(true); setError(null);
    setSubject(opt.title);
    setItems((it) => it.map((x, i) => (i === index && x.kind === "options" ? { ...x, chosen: opt.code } : x)));
    try {
      await streamAnswer({ clientId, sessionId, subjectCode: opt.code });
      loadSessions();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-zinc-200 p-3 md:flex dark:border-zinc-800">
        <button onClick={newChat} className="mb-3 rounded-lg border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900">
          + Novi razgovor
        </button>
        <div className="flex-1 space-y-1 overflow-y-auto">
          {sessions.map((s) => (
            <button key={s.id} onClick={() => openSession(s.id)}
              className={`block w-full truncate rounded-md px-2 py-1.5 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-900 ${s.id === sessionId ? "bg-zinc-200 dark:bg-zinc-800" : ""}`}>
              <div className="truncate">{s.title ?? "Bez naslova"}</div>
              {s.subjects && <div className="truncate text-xs text-zinc-500">{s.subjects.title}</div>}
            </button>
          ))}
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="border-b border-zinc-200 px-6 py-3 text-sm dark:border-zinc-800">
          <span className="font-semibold">FER asistent za učenje</span>
          {subject && <span className="ml-2 text-zinc-500">· {subject}</span>}
        </header>

        <div className="flex-1 overflow-y-auto px-4 py-6">
          <div className="mx-auto max-w-3xl space-y-5">
            {items.length === 0 && (
              <p className="pt-24 text-center text-zinc-500">Postavi pitanje iz gradiva, npr. „Što je virtualna metoda?” ili „Kako radi Fourierova transformacija?”</p>
            )}
            {items.map((it, i) => {
              if (it.kind === "user")
                return <div key={i} className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl bg-blue-600 px-4 py-2 text-white">{it.text}</div>;
              if (it.kind === "options")
                return (
                  <div key={i}>
                    <p className="mb-2 text-sm text-zinc-500">{it.chosen ? "Odabrani predmet:" : "Iz kojeg je predmeta pitanje?"}</p>
                    <div className="flex flex-wrap gap-2">
                      {it.options.map((o) => (
                        <button key={o.code} disabled={!!it.chosen || busy} onClick={() => choose(o, i)}
                          className={`rounded-full border px-3 py-1.5 text-sm transition ${it.chosen === o.code ? "border-blue-600 bg-blue-600 text-white" : it.chosen ? "border-zinc-200 text-zinc-400 dark:border-zinc-800" : "border-zinc-300 hover:border-blue-600 hover:text-blue-600 dark:border-zinc-700"}`}>
                          {o.title} <span className="opacity-60">({o.code})</span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              return (
                <div key={i} className="rounded-2xl border border-zinc-200 bg-white px-5 py-4 dark:border-zinc-800 dark:bg-zinc-900">
                  {it.text ? (
                    <div className="prose prose-sm max-w-none dark:prose-invert [&_p]:my-2 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_code]:rounded [&_code]:bg-zinc-100 [&_code]:px-1 dark:[&_code]:bg-zinc-800 [&_pre]:overflow-x-auto [&_h3]:font-semibold">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{it.text}</ReactMarkdown>
                    </div>
                  ) : it.streaming && !it.error ? (
                    <p className="animate-pulse text-sm text-zinc-500">Tražim u materijalima…</p>
                  ) : null}
                  {it.error && <p className="mt-2 text-sm text-red-600">Greška: {it.error}</p>}
                  {it.sources.length > 0 && (
                    <details className="mt-3 text-xs text-zinc-500" open={!it.streaming}>
                      <summary className="cursor-pointer">Izvori ({it.sources.length})</summary>
                      <ol className="mt-1 space-y-0.5">
                        {it.sources.map((s) => (
                          <li key={s.n}>[{s.n}] <a href={`${s.url}#page=${s.pages.split("–")[0]}`} target="_blank" rel="noreferrer" className="underline hover:text-blue-600">{s.title}</a>, str. {s.pages}</li>
                        ))}
                      </ol>
                    </details>
                  )}
                </div>
              );
            })}
            {error && <p className="text-sm text-red-600">Greška: {error}</p>}
            <div ref={bottom} />
          </div>
        </div>

        <form onSubmit={(e) => { e.preventDefault(); send(); }} className="border-t border-zinc-200 p-4 dark:border-zinc-800">
          <div className="mx-auto flex max-w-3xl gap-2">
            <textarea value={input} onChange={(e) => setInput(e.target.value)} rows={1}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
              placeholder={subject ? `Nastavi razgovor o predmetu ${subject}…` : "Postavi pitanje…"}
              className="flex-1 resize-none rounded-xl border border-zinc-300 bg-white px-4 py-2.5 outline-none focus:border-blue-600 dark:border-zinc-700 dark:bg-zinc-900" />
            <button type="submit" disabled={busy || !input.trim()} className="rounded-xl bg-blue-600 px-4 font-medium text-white disabled:opacity-40">
              Pošalji
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
