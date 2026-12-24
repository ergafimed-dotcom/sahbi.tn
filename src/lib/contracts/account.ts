/**
 * Account, session-code and credit contracts.
 *
 * A person opens the website account with the CONNECT code Sahbi sends on
 * WhatsApp. Credits are the unit shown to people; tokens are the real usage.
 */

import { FREE_CREDIT_RULES, TOKENS_PER_CREDIT, type AccountPlan } from "./plans";

export const SESSION_CODE_PREFIX = "CONNECT:";

export const CREDIT_RULES = {
  /** One-time grant when an account is first opened (Free plan). */
  welcome: FREE_CREDIT_RULES.welcome,
  /** Bonus for every extra session code linked to the same account (paid). */
  addAccount: 35,
  /** Bonus when a friend opens an account with your referral code. */
  referral: FREE_CREDIT_RULES.referral,
  /** Referral rewards a Free account can receive. */
  maxReferralRewards: FREE_CREDIT_RULES.maxReferralRewards,
  /** Free credits right after the welcome grant and the 4 referrals. */
  freeCreditCap: FREE_CREDIT_RULES.cap,
  /** Internal basis: 1 credit = 2 500 tokens (never shown to users). */
  tokensPerCredit: TOKENS_PER_CREDIT,
} as const;

export type CreditKind =
  | "welcome"
  | "add-account"
  | "referral"
  | "usage"
  | "integration"
  | "purchase"
  | "topup"
  | "admin"
  | "bonus";


export interface CreditEntry {
  id: string;
  kind: CreditKind;
  label: string;
  /** Signed amount: positive credit, negative usage. */
  amount: number;
  at: string;
}

export interface Account {
  id: string;
  /** Every session code that opens this account (the first one is primary). */
  codes: string[];
  /** Short human code per session code, e.g. { "CONNECT:61bd…": "IF654C" }. */
  refs: Record<string, string>;
  referralCode: string;
  referredBy: string | null;
  /** Billing tier of the credit owner (Free, Pro, Studio Pro). */
  plan: AccountPlan;
  credits: number;
  tokensUsed: number;
  messages: number;
  history: CreditEntry[];
  createdAt: string;
}

export interface AccountSummary {
  account: Account;
}

/** A WhatsApp identity linked to this account. */
export interface LinkedIdentity {
  platform: string;
  /** Already masked, e.g. +216****56. */
  phone: string;
  updatedAt: string;
}

/** An external identity (Gmail, GitHub...) linked for the paid +35 reward. */
export interface LinkedAccountIdentity {
  provider: string;
  identifier: string;
  verifiedAt: string;
}

/** Host referral shown on /compte: pending until the invitee verifies. */
export interface ReferralRewardView {
  id: string;
  status: "pending" | "qualified" | "capped";
  amount: number;
  createdAt: string;
  qualifiedAt: string | null;
}

/** Personal memory summary for /compte (Pally-like assistant experience). */
export interface AccountMemorySummary {
  /** True when a WhatsApp identity is linked and the memory can be read. */
  linked: boolean;
  preferences: Array<{ key: string; value: string }>;
  openCommitments: Array<{ title: string; status: string; dueAt: string | null }>;
  peopleCount: number;
}

/** Result of claiming a short ref (QR scan or WhatsApp link). */
export interface ShortCodeClaim {
  code: string;
  claimedAt: string;
  claimCount: number;
}

/** Storage-agnostic operations used by the account API (Supabase or demo). */
export interface AccountStore {
  openSession(input: { code: string; referral?: string }): Promise<{
    summary: AccountSummary;
    created: boolean;
  }> | {
    summary: AccountSummary;
    created: boolean;
  };
  get(code: string): Promise<AccountSummary | null> | AccountSummary | null;
  /** Resolves a short ref (IF654C) to its full session code. */
  resolveShortCode(ref: string): Promise<{ code: string } | null> | { code: string } | null;
  /** Records that a short ref was opened (QR scan / WhatsApp link). */
  claimShortCode(ref: string): Promise<ShortCodeClaim | null> | ShortCodeClaim | null;
  addAccount(code: string): Promise<AccountSummary> | AccountSummary;
  getReferral(code: string): Promise<{ referralCode: string }> | { referralCode: string };
  simulateFriendSignup(code: string): Promise<AccountSummary> | AccountSummary;
  recordUsage(
    code: string,
    tokens: number,
    label: string,
  ): Promise<{ summary: AccountSummary; cost: number }> | { summary: AccountSummary; cost: number };
  /** Charges a fixed credit cost for a generated item (image...). */
  charge(code: string, credits: number, label: string): Promise<AccountSummary> | AccountSummary;
  /** Manual balance change (admin endpoint): delta by default, absolute on request. */
  adjustCredits(
    code: string,
    change: { amount?: number; absoluteCredits?: number; reason?: string },
  ): Promise<AccountSummary> | AccountSummary;
  reset(): void;
}

/** Adds the CONNECT prefix when missing, trims and lowercases the body. */
export function normalizeSessionCode(input: string): string {
  const compact = input.trim().replace(/\s+/g, "");
  if (!compact) return "";
  const withoutPrefix = compact.toUpperCase().startsWith(SESSION_CODE_PREFIX)
    ? compact.slice(SESSION_CODE_PREFIX.length)
    : compact;
  return `${SESSION_CODE_PREFIX}${withoutPrefix.toLowerCase()}`;
}

export function sessionCodeBody(code: string): string {
  return normalizeSessionCode(code).slice(SESSION_CODE_PREFIX.length);
}

export function maskSessionCode(code: string): string {
  const body = sessionCodeBody(code);
  if (body.length <= 10) return normalizeSessionCode(code);
  return `${SESSION_CODE_PREFIX}${body.slice(0, 6)}…${body.slice(-4)}`;
}

/** Unambiguous alphabet for the 6-character short refs (no I, O, 0, 1). */
export const SHORT_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const SHORT_CODE_LENGTH = 6;

export function normalizeShortCode(input: string): string {
  return input
    .trim()
    .toUpperCase()
    .replace(/^WA[.\-_\s]?ME[.\-_\s]?REF[-._\s]?/, "")
    .replace(/^SAHBI[-_\s]?/, "")
    .replace(/^REF[\s:_-]*/, "")
    .replace(/[^A-Z0-9]/g, "");
}

/** Rough token estimate: ~4 characters per token. */
export function estimateTokens(text: string): number {
  const length = Array.from(text).length;
  return Math.max(1, Math.ceil(length / 4));
}

export function creditsForTokens(tokens: number): number {
  return Math.max(1, Math.ceil(tokens / CREDIT_RULES.tokensPerCredit));
}
