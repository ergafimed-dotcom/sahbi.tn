"use client";

/**
 * Motion primitives shared by the /lab concepts.
 *
 * Most pieces read the current concept's CSS variables (`--accent`, `--card`,
 * `--fg`...). ChatPhone is the exception: it uses WhatsApp's own light/dark
 * palette so the phone mock stays faithful to the real app.
 */

import {
  animate,
  motion,
  useInView,
  useReducedMotion,
  useSpring,
  type Variants,
} from "motion/react";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react";

import type { PhoneMode } from "./types";

const EASE = [0.16, 1, 0.3, 1] as const;

export const fadeUp: Variants = {
  hidden: { opacity: 0, y: 26 },
  show: { opacity: 1, y: 0, transition: { duration: 0.7, ease: EASE } },
};

export const stagger: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.08, delayChildren: 0.05 } },
};

/** Fade + lift once the element scrolls into view. */
export function Reveal({
  children,
  className,
  delay = 0,
  y = 26,
  once = true,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
  y?: number;
  once?: boolean;
}) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once, margin: "-80px" }}
      transition={{ duration: 0.7, ease: EASE, delay }}
    >
      {children}
    </motion.div>
  );
}

/** Word-by-word mask reveal for headlines. */
export function KineticText({
  text,
  className,
  delay = 0,
  once = true,
}: {
  text: string;
  className?: string;
  delay?: number;
  once?: boolean;
}) {
  const words = text.split(" ");
  return (
    <span className={className}>
      {words.map((word, index) => (
        <span
          key={`${word}-${index}`}
          className="inline-block overflow-hidden pb-[0.08em] align-bottom"
        >
          <motion.span
            className="inline-block"
            initial={{ y: "115%" }}
            whileInView={{ y: "0%" }}
            viewport={{ once, margin: "-40px" }}
            transition={{ duration: 0.8, ease: EASE, delay: delay + index * 0.055 }}
          >
            {word}
            {index < words.length - 1 ? "\u00A0" : ""}
          </motion.span>
        </span>
      ))}
    </span>
  );
}

/** Infinite CSS marquee; content is duplicated for a seamless loop. */
export function Marquee({
  children,
  className = "",
  duration = 32,
  reverse = false,
}: {
  children: ReactNode;
  className?: string;
  duration?: number;
  reverse?: boolean;
}) {
  return (
    <div className={`lab-marquee-host overflow-hidden ${className}`}>
      <div
        className={`lab-marquee ${reverse ? "lab-marquee-reverse" : ""}`}
        style={{ "--dur": `${duration}s` } as CSSProperties}
        aria-hidden="true"
      >
        <div className="flex shrink-0 items-center">{children}</div>
        <div className="flex shrink-0 items-center">{children}</div>
      </div>
    </div>
  );
}

/** Button that follows the cursor a little. */
export function Magnetic({
  children,
  className = "",
  strength = 14,
}: {
  children: ReactNode;
  className?: string;
  strength?: number;
}) {
  const reduce = useReducedMotion();
  const x = useSpring(0, { stiffness: 260, damping: 20, mass: 0.4 });
  const y = useSpring(0, { stiffness: 260, damping: 20, mass: 0.4 });

  function handleMove(event: MouseEvent<HTMLDivElement>): void {
    if (reduce) return;
    const rect = event.currentTarget.getBoundingClientRect();
    x.set(((event.clientX - rect.left) / rect.width - 0.5) * strength * 2);
    y.set(((event.clientY - rect.top) / rect.height - 0.5) * strength * 2);
  }

  function handleLeave(): void {
    x.set(0);
    y.set(0);
  }

  return (
    <motion.div
      className={`inline-flex ${className}`}
      style={{ x, y }}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
    >
      {children}
    </motion.div>
  );
}

/** Counts up to `to` when scrolled into view. */
export function CountUp({
  to,
  suffix = "",
  prefix = "",
  duration = 1.5,
  className = "",
}: {
  to: number;
  suffix?: string;
  prefix?: string;
  duration?: number;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: "-40px" });
  const [value, setValue] = useState(0);

  useEffect(() => {
    if (!inView) return;
    const controls = animate(0, to, {
      duration,
      ease: EASE,
      onUpdate: (latest) => setValue(Math.round(latest)),
    });
    return () => controls.stop();
  }, [inView, to, duration]);

  return (
    <span ref={ref} className={className}>
      {prefix}
      {value}
      {suffix}
    </span>
  );
}

/** WhatsApp's own palette in both themes | kept separate from the landing page. */
const WA: Record<
  PhoneMode,
  {
    frame: string;
    bezel: string;
    header: string;
    chat: string;
    incoming: string;
    outgoing: string;
    fg: string;
    muted: string;
    line: string;
    accent: string;
    composer: string;
    input: string;
    tick: string;
  }
> = {
  light: {
    frame: "#ffffff",
    bezel: "#e9edef",
    header: "#f0f2f5",
    chat: "#efeae2",
    incoming: "#ffffff",
    outgoing: "#d9fdd3",
    fg: "#111b21",
    muted: "#667781",
    line: "#e4e7e9",
    accent: "#00a884",
    composer: "#ffffff",
    input: "#f0f2f5",
    tick: "#53bdeb",
  },
  dark: {
    frame: "#1f2c34",
    bezel: "#101b21",
    header: "#202c33",
    chat: "#0b141a",
    incoming: "#202c33",
    outgoing: "#005c4b",
    fg: "#e9edef",
    muted: "#8696a0",
    line: "#2a3942",
    accent: "#00a884",
    composer: "#2a3942",
    input: "#111b21",
    tick: "#53bdeb",
  },
};

function WaIcon({ d, size = 16 }: { d: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

const CHAT: ReadonlyArray<{ from: "user" | "bot"; text: string; time: string }> = [
  { from: "user", text: "Sahbi, 3andi rendez-vous m3a l'médecin jeudi 14:30.", time: "14:28" },
  { from: "bot", text: "Mrigel 👌 N'dhakrek jeudi 14:30. Nzid reminder 30 min 9bel ?", time: "14:29" },
  { from: "user", text: "Ey. W zid ktibli email l'client.", time: "14:30" },
  { from: "bot", text: "Done ✓ Reminder + email ready. Kol chay fi WhatsApp.", time: "14:30" },
];

/** A faithful WhatsApp conversation mock with a real light/dark palette. */
export function ChatPhone({
  className = "",
  mode = "light",
}: {
  className?: string;
  mode?: PhoneMode;
}) {
  const reduce = useReducedMotion();
  const t = WA[mode];

  return (
    <div className={`relative ${className}`}>
      <div
        className="relative rounded-[2.4rem] border-2 p-1.5 shadow-[0_30px_80px_-30px_rgb(0_0_0/0.55)]"
        style={{ borderColor: t.bezel, background: t.frame }}
      >
        <div
          className="relative overflow-hidden rounded-[1.9rem]"
          style={{ background: t.chat }}
        >
          {/* status bar */}
          <div
            className="flex items-center justify-between px-5 pb-1 pt-2.5 text-[10px] font-semibold"
            style={{ background: t.header, color: t.fg }}
          >
            <span>9:41</span>
            <span className="flex items-center gap-1.5">
              <WaIcon d="M2 20h3v-4H2zM7 20h3V12H7zM12 20h3V8h-3zM17 20h3V4h-3z" size={11} />
              <WaIcon d="M2 8.5a15 15 0 0 1 20 0M5 12a10 10 0 0 1 14 0M8.5 15.5a5 5 0 0 1 7 0M12 19h.01" size={11} />
              <span className="flex h-2.5 w-5 items-center rounded-[3px] border p-px">
                <span className="h-full w-3/4 rounded-[1px]" style={{ background: t.fg }} />
              </span>
            </span>
          </div>

          {/* chat header */}
          <div
            className="flex items-center gap-2.5 border-b px-3 pb-2.5 pt-2"
            style={{ background: t.header, borderColor: t.line }}
          >
            <span className="lab-arabic flex h-9 w-9 items-center justify-center rounded-full text-sm font-black text-white" style={{ background: t.accent }}>
              ص
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold leading-tight" style={{ color: t.fg }}>
                Sahbi
              </p>
              <p className="truncate text-[10px] leading-tight" style={{ color: t.muted }}>
                en ligne · dialecte tunisien / FR / AR / EN
              </p>
            </div>
            <span style={{ color: t.muted }} className="flex items-center gap-2.5">
              <WaIcon d="M21 15a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM23 7l-7 5 7 5z" size={16} />
              <WaIcon d="M12 5h.01M12 12h.01M12 19h.01" size={16} />
            </span>
          </div>

          {/* messages */}
          <div className="flex min-h-[18.5rem] flex-col gap-2 px-3 py-4 sm:min-h-[20.5rem]">
            {CHAT.map((message, index) => {
              const outgoing = message.from === "user";
              return (
                <motion.div
                  key={message.text}
                  className={`max-w-[88%] rounded-lg px-2.5 pb-1.5 pt-2 text-[11px] leading-snug shadow-[0_1px_0.5px_rgba(0,0,0,0.13)] ${
                    outgoing ? "self-end rounded-br-none" : "self-start rounded-bl-none"
                  }`}
                  style={{
                    background: outgoing ? t.outgoing : t.incoming,
                    color: t.fg,
                  }}
                  initial={reduce ? { opacity: 1 } : { opacity: 0, y: 10, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ duration: 0.45, ease: EASE, delay: reduce ? 0 : 0.35 + index * 0.85 }}
                >
                  <span>{message.text}</span>
                  <span className="ml-2 inline-flex items-center gap-0.5 align-baseline text-[9px]" style={{ color: t.muted }}>
                    {message.time}
                    {outgoing ? (
                      <span style={{ color: t.tick }}>
                        <WaIcon d="M1 12l4 4 8-9M9 12l4 4 10-11" size={13} />
                      </span>
                    ) : null}
                  </span>
                </motion.div>
              );
            })}

            {/* typing indicator */}
            <div
              className="flex w-fit items-center gap-1 self-start rounded-lg px-3 py-2.5 shadow-[0_1px_0.5px_rgba(0,0,0,0.13)]"
              style={{ background: t.incoming }}
              aria-label="Sahbi écrit…"
            >
              {[0, 1, 2].map((dot) => (
                <motion.span
                  key={dot}
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ background: t.muted }}
                  animate={reduce ? undefined : { y: [0, -3, 0], opacity: [0.5, 1, 0.5] }}
                  transition={{ duration: 0.9, repeat: Infinity, delay: dot * 0.15 }}
                />
              ))}
            </div>
          </div>

          {/* composer */}
          <div
            className="flex items-center gap-2 border-t px-2.5 py-2"
            style={{ background: t.composer, borderColor: t.line }}
          >
            <span style={{ color: t.muted }} className="flex items-center gap-2">
              <WaIcon d="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01" size={17} />
              <WaIcon d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" size={16} />
            </span>
            <div
              className="flex h-8 flex-1 items-center rounded-full px-3 text-[11px]"
              style={{ background: t.input, color: t.muted }}
            >
              Message
            </div>
            <span style={{ color: t.muted }}>
              <WaIcon d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" size={17} />
            </span>
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white"
              style={{ background: t.accent }}
            >
              <WaIcon d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8" size={15} />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** White QR tile; the SVG is generated on the server with the real link. */
export function QrCard({
  svg,
  className = "",
  label,
}: {
  svg: string | null;
  className?: string;
  label?: string;
}) {
  return (
    <div
      className={`rounded-2xl bg-white p-2.5 shadow-[0_18px_40px_-24px_rgb(0_0_0/0.6)] [&_svg]:block [&_svg]:h-auto [&_svg]:w-full ${className}`}
    >
      {svg ? (
        <div dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        <div className="flex aspect-square items-center justify-center rounded-xl border border-dashed border-neutral-300 p-3 text-center text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
          QR à configurer
        </div>
      )}
      {label ? (
        <p className="mt-2 text-center text-[9px] font-bold uppercase tracking-[0.18em] text-neutral-500">
          {label}
        </p>
      ) : null}
    </div>
  );
}
