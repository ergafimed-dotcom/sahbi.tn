/**
 * Payment provider adapter.
 *
 * Fulfilment (complete_payment) and prices (plans.ts) are provider-independent:
 * an adapter only creates the hosted checkout and maps the provider webhook to
 * a VerifiedPaymentEvent. To add Konnect, Paymee or Stripe later:
 *   1. implement PaymentProvider in ./providers/<name>.ts,
 *   2. register it in getPaymentProvider(),
 *   3. add its env keys to SERVER_ENV and .env.local.example,
 *   4. point its webhook at /api/payments/webhook.
 * Keep the provider disabled until its keys exist and a real test payment
 * passed: `enabled: false` makes the checkout answer "payment unavailable".
 */

import { createSandboxProvider } from "./providers/sandbox";

export class PaymentUnavailableError extends Error {
  constructor(providerId = "") {
    super(
      providerId
        ? `Le paiement ${providerId} n’est pas configuré.`
        : "Le paiement n’est pas encore activé.",
    );
  }
}

export interface CheckoutRequest {
  intentId: string;
  token: string;
  amountTnd: number;
  origin: string;
  label: { fr: string; ar: string };
}

export interface CheckoutSession {
  url: string;
  providerRef: string;
}

export interface VerifiedPaymentEvent {
  intentId: string;
  status: "paid" | "failed";
  providerRef?: string;
  amountTnd?: number;
}

export interface PaymentProvider {
  readonly id: string;
  readonly enabled: boolean;
  createCheckout(input: CheckoutRequest): Promise<CheckoutSession>;
  verifyWebhook(input: {
    rawBody: string;
    headers: Record<string, string>;
  }): Promise<VerifiedPaymentEvent | null>;
}

export function paymentProviderId(
  env: Record<string, string | undefined> = process.env,
): string {
  const value = (env.PAYMENT_PROVIDER ?? "").trim().toLowerCase();
  return value || "none";
}

/** An adapter whose keys are not configured yet: it refuses, never charges. */
function disabled(id: string): PaymentProvider {
  const fail = (): never => {
    throw new PaymentUnavailableError(id);
  };
  return {
    id,
    enabled: false,
    async createCheckout() {
      return fail();
    },
    async verifyWebhook() {
      return fail();
    },
  };
}

export function getPaymentProvider(
  env: Record<string, string | undefined> = process.env,
): PaymentProvider {
  const id = paymentProviderId(env);
  switch (id) {
    case "sandbox":
      return createSandboxProvider(env);
    case "konnect":
    case "paymee":
    case "stripe":
      // Real adapters plug in here once their keys exist and are tested.
      return disabled(id);
    default:
      return disabled("");
  }
}
