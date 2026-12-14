/**
 * Demo account store for session codes, credits and token usage.
 *
 * Process-level in-memory singleton, like the sandbox store: it makes the
 * whole flow testable locally without touching a real database. Before going
 * live, move this behind Supabase (accounts, credit_ledger, token_usage) and
 * keep the same AccountStore interface.
 */

import { randomBytes, randomUUID } from "node:crypto";

import {
  CREDIT_RULES,
  SHORT_CODE_ALPHABET,
  SHORT_CODE_LENGTH,
  creditsForTokens,
  normalizeSessionCode,
  normalizeShortCode,
  sessionCodeBody,
  type Account,
  type AccountStore,
  type AccountSummary,
  type CreditEntry,
  type ShortCodeClaim,
} from "@/lib/contracts/account";

const MAX_CODES_PER_ACCOUNT = 10;
const MAX_HISTORY = 200;

function newSessionCode(): string {
  return `CONNECT:${randomBytes(16).toString("hex")}`;
}

function newReferralCode(existing: Set<string>): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(6);
  let code = "";
  for (const byte of bytes) code += alphabet[byte % alphabet.length];
  const full = `SAHBI-${code}`;
  return existing.has(full) ? newReferralCode(existing) : full;
}

/** Six unambiguous characters, unique among the existing refs. */
function newShortCode(existing: Set<string>): string {
  for (;;) {
    const bytes = randomBytes(SHORT_CODE_LENGTH);
    let code = "";
    for (const byte of bytes) code += SHORT_CODE_ALPHABET[byte % SHORT_CODE_ALPHABET.length];
    if (!existing.has(code)) return code;
  }
}

function entry(kind: CreditEntry["kind"], label: string, amount: number): CreditEntry {
  return { id: randomUUID(), kind, label, amount, at: new Date().toISOString() };
}

function pushHistory(account: Account, item: CreditEntry): void {
  account.history.unshift(item);
  if (account.history.length > MAX_HISTORY) account.history.length = MAX_HISTORY;
}

function summary(account: Account): AccountSummary {
  return { account };
}

/** Free accounts get at most 4 referral rewards. */
function referralRewards(account: Account): number {
  return account.history.filter(
    (item) => item.kind === "referral" && item.amount > 0,
  ).length;
}

export function createAccountStore(): AccountStore {
  const accounts = new Map<string, Account>();
  const codeIndex = new Map<string, string>();
  const referralIndex = new Map<string, string>();
  const shortIndex = new Map<string, string>();
  const claims = new Map<string, { claimedAt: string; claimCount: number }>();

  function byCode(code: string): Account {
    const normalized = normalizeSessionCode(code);
    const id = codeIndex.get(normalized);
    const account = id ? accounts.get(id) : undefined;
    if (!account) throw new Error("Code de session inconnu.");
    return account;
  }

  function createAccount(primaryCode: string, referredBy: string | null): Account {
    const short = newShortCode(new Set(shortIndex.keys()));
    const account: Account = {
      id: randomUUID(),
      codes: [primaryCode],
      refs: { [primaryCode]: short },
      referralCode: newReferralCode(new Set(referralIndex.keys())),
      referredBy,
      plan: "free",
      credits: CREDIT_RULES.welcome,
      tokensUsed: 0,
      messages: 0,
      history: [],
      createdAt: new Date().toISOString(),
    };
    pushHistory(
      account,
      entry("welcome", `Bienvenue: ${CREDIT_RULES.welcome} crédits offerts`, CREDIT_RULES.welcome),
    );
    accounts.set(account.id, account);
    codeIndex.set(primaryCode, account.id);
    shortIndex.set(short, account.id);
    referralIndex.set(account.referralCode, account.id);
    return account;
  }

  return {
    openSession({ code, referral }) {
      const normalized = normalizeSessionCode(code);
      if (sessionCodeBody(normalized).length < 4) {
        throw new Error("Le code de session est trop court.");
      }

      const existingId = codeIndex.get(normalized);
      if (existingId) {
        return { summary: summary(accounts.get(existingId)!), created: false };
      }

      const referralCode = referral?.trim().toUpperCase();
      const inviterId = referralCode ? referralIndex.get(referralCode) : undefined;
      const account = createAccount(normalized, inviterId ? referralCode! : null);

      if (inviterId) {
        const inviter = accounts.get(inviterId)!;
        if (referralRewards(inviter) < CREDIT_RULES.maxReferralRewards) {
          inviter.credits += CREDIT_RULES.referral;
          pushHistory(
            inviter,
            entry("referral", `Ami invité: +${CREDIT_RULES.referral} crédits`, CREDIT_RULES.referral),
          );
        }
      }

      return { summary: summary(account), created: true };
    },

    get(code) {
      const normalized = normalizeSessionCode(code);
      const id = codeIndex.get(normalized);
      return id ? summary(accounts.get(id)!) : null;
    },

    resolveShortCode(ref) {
      const id = shortIndex.get(normalizeShortCode(ref));
      if (!id) return null;
      const account = accounts.get(id)!;
      const primary = account.codes[0];
      return primary ? { code: primary } : null;
    },

    claimShortCode(ref) {
      const key = normalizeShortCode(ref);
      const id = shortIndex.get(key);
      if (!id) return null;
      const account = accounts.get(id)!;
      const primary = account.codes[0];
      if (!primary) return null;
      const previous = claims.get(key);
      const claim: ShortCodeClaim = {
        code: primary,
        claimedAt: new Date().toISOString(),
        claimCount: (previous?.claimCount ?? 0) + 1,
      };
      claims.set(key, { claimedAt: claim.claimedAt, claimCount: claim.claimCount });
      return claim;
    },

    addAccount(code) {
      const account = byCode(code);
      if (account.plan === "free") {
        throw new Error("Les sessions supplémentaires sont réservées aux plans Pro et Studio Pro.");
      }
      if (account.codes.length >= MAX_CODES_PER_ACCOUNT) {
        throw new Error(`Maximum ${MAX_CODES_PER_ACCOUNT} comptes liés.`);
      }
      const next = newSessionCode();
      const short = newShortCode(new Set(shortIndex.keys()));
      account.codes.push(next);
      account.refs[next] = short;
      codeIndex.set(next, account.id);
      shortIndex.set(short, account.id);
      account.credits += CREDIT_RULES.addAccount;
      pushHistory(
        account,
        entry("add-account", `Compte ajouté: +${CREDIT_RULES.addAccount} crédits`, CREDIT_RULES.addAccount),
      );
      return summary(account);
    },

    getReferral(code) {
      return { referralCode: byCode(code).referralCode };
    },

    simulateFriendSignup(code) {
      const account = byCode(code);
      createAccount(newSessionCode(), account.referralCode);
      if (referralRewards(account) < CREDIT_RULES.maxReferralRewards) {
        account.credits += CREDIT_RULES.referral;
        pushHistory(
          account,
          entry("referral", `Ami invité: +${CREDIT_RULES.referral} crédits`, CREDIT_RULES.referral),
        );
      }
      return summary(account);
    },

    recordUsage(code, tokens, label) {
      const account = byCode(code);
      const safeTokens = Math.max(1, Math.round(tokens));
      const cost = creditsForTokens(safeTokens);
      if (account.credits < cost) {
        throw new Error(
          `Pas assez de crédits: ${cost} requis, ${account.credits} disponibles.`,
        );
      }
      account.credits -= cost;
      account.tokensUsed += safeTokens;
      account.messages += 1;
      pushHistory(account, entry("usage", `${label}: ${safeTokens} tokens`, -cost));
      return { summary: summary(account), cost };
    },

    charge(code, credits, label) {
      const account = byCode(code);
      if (account.credits < 1) throw new Error("Solde épuisé.");
      const charge = Math.min(Math.max(1, Math.round(credits)), account.credits);
      account.credits -= charge;
      pushHistory(account, entry("usage", `${label}: -${charge} crédits`, -charge));
      return summary(account);
    },

    adjustCredits(code, change) {
      const account = byCode(code);
      const delta =
        change.absoluteCredits !== undefined
          ? change.absoluteCredits - account.credits
          : (change.amount ?? 0);
      if (delta === 0) return summary(account);
      if (account.credits + delta < 0) {
        throw new Error(
          `Solde insuffisant: ${account.credits} disponibles, ajustement ${delta}.`,
        );
      }
      account.credits += delta;
      pushHistory(
        account,
        entry("admin", `${change.reason ?? "Ajustement manuel"} (${delta})`, delta),
      );
      return summary(account);
    },

    reset() {
      accounts.clear();
      codeIndex.clear();
      referralIndex.clear();
      shortIndex.clear();
      claims.clear();
    },
  };
}

let store: AccountStore | null = null;

export function getAccountStore(): AccountStore {
  store ??= createAccountStore();
  return store;
}
