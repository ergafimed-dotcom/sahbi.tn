/**
 * Checkout catalogue (pure): turns a requested item into the amount and the
 * credits the server will charge. The client never sends a price.
 *
 * Same numbers as PLAN_DEFINITIONS / CREDIT_PACKS (and bot_config):
 * Pro 49 first month / 70 monthly / 700 yearly, Studio Pro 100 / 140 / 1400,
 * packs up to 10 TND.
 */

import {
  CREDIT_PACKS,
  PLAN_DEFINITIONS,
  type AccountPlan,
} from "@/lib/contracts/plans";

export type PaidPlan = Exclude<AccountPlan, "free">;
export type BillingPeriod = "monthly" | "yearly";

export type CheckoutItem =
  | { kind: "plan"; plan: PaidPlan; period: BillingPeriod }
  | { kind: "pack"; packId: string };

export interface ResolvedCheckout {
  kind: "plan" | "pack";
  plan?: PaidPlan;
  period?: BillingPeriod;
  packId?: string;
  amountTnd: number;
  credits: number;
  /** True when the promotional first-month price applies. */
  firstMonth: boolean;
  label: { fr: string; ar: string };
}

/** A refused checkout (bad item, already higher plan...). */
export class CheckoutError extends Error {}

export function isPaidPlan(value: unknown): value is PaidPlan {
  return value === "pro" || value === "studio-pro";
}

export function isBillingPeriod(value: unknown): value is BillingPeriod {
  return value === "monthly" || value === "yearly";
}

/** Reads an untrusted JSON item into a CheckoutItem (null when invalid). */
export function parseCheckoutItem(value: unknown): CheckoutItem | null {
  if (typeof value !== "object" || value === null) return null;
  const item = value as Record<string, unknown>;
  if (item.kind === "plan" && isPaidPlan(item.plan) && isBillingPeriod(item.period)) {
    return { kind: "plan", plan: item.plan, period: item.period };
  }
  if (item.kind === "pack" && typeof item.packId === "string" && item.packId.length > 0) {
    return { kind: "pack", packId: item.packId };
  }
  return null;
}

export function resolveCheckoutItem(
  item: CheckoutItem,
  context: { currentPlan: AccountPlan; hasPaidBefore: boolean },
): ResolvedCheckout {
  if (item.kind === "pack") {
    const pack = CREDIT_PACKS.find((candidate) => candidate.id === item.packId);
    if (!pack) throw new CheckoutError("Pack inconnu.");
    if (pack.priceTnd > 10) throw new CheckoutError("Pack au-delà de 10 TND.");
    return {
      kind: "pack",
      packId: pack.id,
      amountTnd: pack.priceTnd,
      credits: pack.credits,
      firstMonth: false,
      label: {
        fr: `${pack.name} · ${pack.credits} crédits`,
        ar: `${pack.name} · ${pack.credits} نقطة`,
      },
    };
  }

  if (context.currentPlan === "studio-pro" && item.plan === "pro") {
    throw new CheckoutError("Tu es déjà sur un plan supérieur.");
  }

  const definition = PLAN_DEFINITIONS[item.plan];
  if (!definition.price) throw new CheckoutError("Ce plan n’a pas de tarif.");

  const firstMonth =
    item.period === "monthly" && !context.hasPaidBefore && context.currentPlan === "free";
  const amountTnd =
    item.period === "yearly"
      ? definition.price.yearlyTnd
      : firstMonth
        ? definition.price.firstMonthTnd
        : definition.price.monthlyTnd;

  return {
    kind: "plan",
    plan: item.plan,
    period: item.period,
    amountTnd,
    credits: 0,
    firstMonth,
    label: {
      fr: `${definition.name} · ${
        item.period === "yearly" ? "12 mois" : firstMonth ? "1er mois" : "1 mois"
      }`,
      ar: `${definition.name} · ${
        item.period === "yearly" ? "12 شهر" : firstMonth ? "الشهر الأول" : "شهر"
      }`,
    },
  };
}
