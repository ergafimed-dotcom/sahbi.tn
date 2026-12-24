import { describe, expect, it, vi } from "vitest";

import type { ConversationTurn, StoredLesson } from "@/lib/learning/contracts";
import {
  buildCritiqueTranscript,
  cleanLessonText,
  CRITIQUE_MAX_LESSONS,
  CRITIQUE_SYSTEM_PROMPT,
  critiqueRecentConversations,
  normalizeCritiqueSignature,
  parseCritiqueResponse,
} from "@/lib/learning/critique";

function stored(overrides: Partial<StoredLesson> & { id: string }): StoredLesson {
  return {
    id: overrides.id,
    category: overrides.category ?? "tone",
    lesson: overrides.lesson ?? "قاعدة موجودة",
    signature: overrides.signature ?? `sig-${overrides.id}`,
    confidence: overrides.confidence ?? 0.75,
    evidence: overrides.evidence ?? 3,
    status: overrides.status ?? "active",
    lastSeenAt: overrides.lastSeenAt ?? "2026-12-14T10:00:00.000Z",
  };
}

const now = new Date("2026-12-24T06:00:00.000Z");

describe("parseCritiqueResponse", () => {
  it("validates, clamps and prefixes proposals from a JSON array", () => {
    const raw = JSON.stringify([
      {
        category: "tone",
        lesson: "جاوب بجملة واحدة أولاً بعدها التفاصيل.",
        signature: "answer-first",
        confidence: 0.99,
      },
      {
        category: "dialect",
        lesson: "استعمل كلمات تونسية طبيعية بلا فصحى.",
        signature: "critique-darja-natural",
        confidence: 0.1,
      },
    ]);

    const lessons = parseCritiqueResponse(raw);

    expect(lessons).toHaveLength(2);
    expect(lessons[0]).toMatchObject({
      category: "tone",
      signature: "critique-answer-first",
      confidence: 0.9,
      evidence: 1,
    });
    expect(lessons[1]).toMatchObject({
      category: "dialect",
      signature: "critique-darja-natural",
      confidence: 0.55,
    });
  });

  it("accepts fenced JSON and a wrapped { lessons } object", () => {
    const fenced = [
      "Voici:",
      "```json",
      JSON.stringify([
        {
          category: "reasoning",
          lesson: "إذا ما عندكش المعلومة قولها بصراحة.",
          signature: "critique-be-honest",
        },
      ]),
      "```",
    ].join("\n");
    expect(parseCritiqueResponse(fenced)).toHaveLength(1);

    const wrapped = JSON.stringify({
      lessons: [
        {
          category: "tone",
          lesson: "ما تعاودش نفس المقدمة في كل جواب.",
          signature: "critique-no-template",
        },
      ],
    });
    expect(parseCritiqueResponse(wrapped)[0]?.signature).toBe("critique-no-template");
  });

  it("rejects invalid JSON, unknown categories and unsafe text", () => {
    expect(parseCritiqueResponse("pas du json")).toEqual([]);
    expect(
      parseCritiqueResponse(
        JSON.stringify([
          {
            category: "invented",
            lesson: "قاعدة مقترحة صحيحة الطول.",
            signature: "critique-bad-cat",
          },
          {
            category: "tone",
            lesson: "شوف الرابط https://example.com/private قبل ما تجاوب.",
            signature: "critique-link",
          },
          {
            category: "tone",
            lesson: "بعثلي على a@b.com ولا 12345678.",
            signature: "critique-contact",
          },
          { category: "tone", lesson: "قصير", signature: "critique-short" },
        ]),
      ),
    ).toEqual([]);
  });

  it("deduplicates against existing lessons and between proposals", () => {
    const existing = [
      stored({
        id: "known",
        category: "reasoning",
        signature: "review-before-send",
        lesson: "راجع الجواب قبل الإرسال وتأكد من فهم الطلب.",
      }),
    ];
    const raw = JSON.stringify([
      {
        category: "reasoning",
        lesson: "راجع الجواب قبل الإرسال وتأكد من فهم الطلب.",
        signature: "critique-review",
      },
      {
        category: "tone",
        lesson: "جاوب بجملة واحدة أولاً بعدها التفاصيل.",
        signature: "critique-answer-first",
      },
      {
        category: "tone",
        lesson: "جاوب بجملة واحدة أولاً بعدها التفاصيل.",
        signature: "critique-answer-first-copy",
      },
    ]);

    const lessons = parseCritiqueResponse(raw, existing);
    expect(lessons.map((lesson) => lesson.signature)).toEqual(["critique-answer-first"]);
  });

  it("keeps at most CRITIQUE_MAX_LESSONS proposals", () => {
    const proposals = Array.from({ length: 8 }, (_, index) => ({
      category: "tone",
      lesson: `قاعدة مختلفة رقم ${["ألف", "باء", "تاء", "ثاء", "جيم", "حاء", "خاء", "دال"][index]} للتحسين.`,
      signature: `critique-rule-${index}`,
      confidence: 0.7,
    }));
    expect(parseCritiqueResponse(JSON.stringify(proposals))).toHaveLength(CRITIQUE_MAX_LESSONS);
  });
});

describe("cleanLessonText and normalizeCritiqueSignature", () => {
  it("collapses whitespace and rejects links, digits and tiny text", () => {
    expect(cleanLessonText("  - جاوب   باختصار  ")).toBe("جاوب باختصار");
    expect(cleanLessonText("شوف https://x.tn")).toBeNull();
    expect(cleanLessonText("قصير")).toBeNull();
  });

  it("always yields a prefixed slug, falling back to a stable hash", () => {
    expect(normalizeCritiqueSignature("Answer First!", "x")).toBe("critique-answer-first");
    expect(normalizeCritiqueSignature(undefined, "جاوب بجملة")).toMatch(/^critique-[0-9a-f]{10}$/);
    expect(normalizeCritiqueSignature("...", "نفس السؤال")).toBe(
      normalizeCritiqueSignature(undefined, "نفس السؤال"),
    );
  });
});

describe("buildCritiqueTranscript", () => {
  it("scrubs private details, labels roles and orders oldest to newest", () => {
    const turns: ConversationTurn[] = [
      {
        role: "user",
        text: "علاش الماء يغلي؟ شوف https://x.tn ولا 12345678",
        createdAt: "2026-12-24T05:00:00.000Z",
      },
      {
        role: "assistant",
        text: "الماء يغلي على 100 درجة.",
        createdAt: "2026-12-24T05:00:05.000Z",
      },
    ];

    const transcript = buildCritiqueTranscript(turns);
    const lines = transcript.split("\n");

    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^المستخدم:/);
    expect(lines[1]).toMatch(/^صاحبي:/);
    expect(transcript).not.toContain("https://");
    expect(transcript).not.toContain("12345678");
  });

  it("keeps the newest turns when the budget is exceeded", () => {
    const turns: ConversationTurn[] = Array.from({ length: 200 }, (_, index) => ({
      role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
      text: `قديم${index} ` + "كلمة ".repeat(120),
      createdAt: "2026-12-24T05:00:00.000Z",
    }));
    turns[turns.length - 1] = {
      role: "assistant",
      text: "آخر جواب جديد",
      createdAt: "2026-12-24T05:00:00.000Z",
    };

    const transcript = buildCritiqueTranscript(turns);
    const lines = transcript.split("\n");
    expect(transcript.length).toBeLessThanOrEqual(24_000 + 400);
    expect(lines[lines.length - 1]).toContain("آخر جواب جديد");
    expect(transcript).not.toContain("قديم0 ");
    expect(transcript).toContain("قديم130 ");
  });
});

describe("critiqueRecentConversations", () => {
  it("calls the model chain with the critique prompt and returns parsed lessons", async () => {
    const generate = vi.fn(async () => ({
      text: JSON.stringify([
        {
          category: "dialect",
          lesson: "ما تخلطش الفصحى مع الدارجة في نفس الجملة.",
          signature: "critique-no-fusha-mix",
          confidence: 0.8,
        },
      ]),
      latencyMs: 12,
      target: {
        task: "writing" as const,
        provider: "gemini" as const,
        model: "gemini-3.5-flash-lite",
        keyAlias: "test",
      },
    }));

    const lessons = await critiqueRecentConversations(
      {
        now,
        turns: [
          { role: "user", text: "شنوة الحال؟", createdAt: "2026-12-24T05:00:00.000Z" },
          { role: "assistant", text: "الحمد لله، سوف نجيبك لاحقاً.", createdAt: "2026-12-24T05:00:02.000Z" },
        ],
      },
      { generate: generate as never },
    );

    expect(generate).toHaveBeenCalledTimes(1);
    const [task, input] = generate.mock.calls[0] as unknown as [string, { systemPrompt: string; userMessage: string }];
    expect(task).toBe("writing");
    expect(input.systemPrompt).toBe(CRITIQUE_SYSTEM_PROMPT);
    expect(input.systemPrompt).toContain("DONNÉES");
    expect(input.userMessage).toContain("صاحبي:");
    expect(lessons).toHaveLength(1);
    expect(lessons[0]).toMatchObject({ signature: "critique-no-fusha-mix", confidence: 0.8 });
  });

  it("returns [] without calling the model when there is no usable turn", async () => {
    const generate = vi.fn();
    const lessons = await critiqueRecentConversations(
      { now, turns: [{ role: "user", text: "   ", createdAt: "2026-12-24T05:00:00.000Z" }] },
      { generate: generate as never },
    );
    expect(lessons).toEqual([]);
    expect(generate).not.toHaveBeenCalled();
  });
});
