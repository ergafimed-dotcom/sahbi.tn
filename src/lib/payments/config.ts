/**
 * Payment provider selection.
 *
 * The sandbox is EXPLICITLY opt-in (`PAYMENT_PROVIDER=sandbox`) so a deployed
 * site can never let anyone upgrade for free by clicking "pay". With no
 * provider configured the checkout answers "payment unavailable" and the
 * website shows a coming-soon state. A real gateway (Konnect, Paymee, Stripe…)
 * plugs in here with its own keys and webhook signature.
 */

export type PaymentProviderId = "sandbox" | "none";

export function configuredPaymentProvider(
  env: Record<string, string | undefined> = process.env,
): PaymentProviderId {
  return env.PAYMENT_PROVIDER?.trim().toLowerCase() === "sandbox" ? "sandbox" : "none";
}

/** The checkout was requested while no provider is configured. */
export class PaymentUnavailableError extends Error {
  constructor() {
    super("Le paiement n’est pas encore activé.");
  }
}
