"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

interface Msg {
  role: "user" | "assistant";
  text: string;
}

const GREETING: Msg = {
  role: "assistant",
  text: "Ahla 👋 Ana Sahbi app, le support de Sahbi de FX. Je réponds tout de suite sur les crédits, le code de session ou le compte. Kifach n3awnek?",
};

const QUICK_ACTIONS = ["Crédits", "Code CONNECT", "Un problème"] as const;

export function SupportWidget({ whatsappNumber }: { whatsappNumber: string | null }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([GREETING]);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const whatsappHref = whatsappNumber
    ? `https://wa.me/${whatsappNumber.replace(/\D/g, "")}?text=${encodeURIComponent(
        "Ahla ya Sahbi ! 3andi so2al 3la l compte mte3i.",
      )}`
    : null;

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    function onKey(event: KeyboardEvent): void {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, open]);

  async function send(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed || pending) return;
    setMessages((current) => [...current, { role: "user", text: trimmed }]);
    setInput("");
    setPending(true);
    try {
      const response = await fetch("/api/support", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: trimmed }),
      });
      const payload = (await response.json()) as { reply?: string; error?: string };
      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          text: payload.reply ?? payload.error ?? "Désolé, je n’ai pas pu répondre.",
        },
      ]);
    } catch {
      setMessages((current) => [
        ...current,
        { role: "assistant", text: "Connexion impossible. Réessaie, ou écris-nous sur WhatsApp." },
      ]);
    } finally {
      setPending(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void send(input);
  }

  return (
    <div className="fixed bottom-5 right-5 z-[80] flex flex-col items-end gap-3 print:hidden">
      {open ? (
        <div
          role="dialog"
          aria-label="Sahbi app, support"
          className="flex max-h-[min(32rem,calc(100dvh-7rem))] w-[22rem] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-3xl border-[3px] border-[#16130f] bg-[#fff8ec] text-[#16130f] shadow-[8px_8px_0_0_#16130f]"
        >
          <div className="flex items-center justify-between gap-3 bg-[#16130f] px-4 py-3 text-[#fff8ec]">
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-[#fff8ec] bg-[#00a884] text-sm font-black text-white"
              >
                S
              </span>
              <div className="leading-tight">
                <p className="text-sm font-black">Sahbi app</p>
                <p className="flex items-center gap-1.5 text-[10px] font-bold text-[#fff8ec]/60">
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[#00a884]" />
                  En ligne · support Sahbi de FX
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Fermer le support"
              className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-[#fff8ec]/30 text-lg leading-none transition hover:border-[#fff8ec]"
            >
              ×
            </button>
          </div>

          <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
            {messages.map((message, index) => (
              <p
                key={`${message.role}-${index}`}
                className={`max-w-[85%] whitespace-pre-wrap rounded-2xl border-2 px-3.5 py-2.5 text-[13px] font-medium leading-relaxed ${
                  message.role === "assistant"
                    ? "border-[#16130f]/15 bg-white"
                    : "ml-auto border-[#16130f] bg-[#00a884] text-white"
                }`}
              >
                {message.text}
              </p>
            ))}
            {pending ? (
              <p className="w-fit rounded-2xl border-2 border-[#16130f]/15 bg-white px-3.5 py-2.5 text-[13px] font-bold">
                …
              </p>
            ) : null}
          </div>

          <div className="border-t-2 border-[#16130f]/10 px-4 pb-4 pt-3">
            <div className="mb-3 flex flex-wrap gap-2">
              {QUICK_ACTIONS.map((action) => (
                <button
                  key={action}
                  type="button"
                  onClick={() => void send(action)}
                  disabled={pending}
                  className="rounded-full border-2 border-[#16130f] bg-white px-3 py-1.5 text-[10px] font-black uppercase tracking-[0.08em] transition hover:bg-[#ffc93c] disabled:opacity-50"
                >
                  {action}
                </button>
              ))}
            </div>

            <form onSubmit={onSubmit} className="flex items-center gap-2">
              <input
                ref={inputRef}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="Écris ta question…"
                aria-label="Ton message au support"
                className="min-w-0 flex-1 rounded-full border-2 border-[#16130f]/20 bg-white px-4 py-2.5 text-[13px] font-medium outline-none transition placeholder:text-[#16130f]/30 focus:border-[#16130f]"
              />
              <button
                type="submit"
                disabled={pending || !input.trim()}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-[#16130f] bg-[#00a884] text-sm font-black text-white transition disabled:opacity-40"
                aria-label="Envoyer"
              >
                →
              </button>
            </form>

            {whatsappHref ? (
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 block text-center text-[10px] font-black uppercase tracking-[0.1em] text-[#16130f]/50 underline underline-offset-4 hover:text-[#00a884]"
              >
                Parler à un humain sur WhatsApp
              </a>
            ) : null}
          </div>
        </div>
      ) : null}

      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label={open ? "Fermer le support" : "Ouvrir le support Sahbi app"}
        className="flex items-center gap-2 rounded-full border-[3px] border-[#16130f] bg-[#00a884] px-5 py-3 text-xs font-black uppercase tracking-[0.12em] text-white shadow-[5px_5px_0_0_#16130f] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none"
      >
        <span aria-hidden="true" className="text-base leading-none">
          {open ? "×" : "💬"}
        </span>
        {open ? "Fermer" : "Aide"}
      </button>
    </div>
  );
}
