/**
 * Single source for the external apps Sahbi supports per user.
 * Kept dependency-free so both the session layer and the integration
 * bookkeeping can import it without a cycle.
 */

export const INTEGRATION_PROVIDERS = [
  "gmail",
  "github",
  "outlook",
  "notion",
  "canva",
  "slack",
  "google_calendar",
  "google_drive",
] as const;

export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number];

/** Composio toolkit slug per provider. */
export const TOOLKIT_BY_PROVIDER: Record<IntegrationProvider, string> = {
  gmail: "gmail",
  github: "github",
  outlook: "outlook",
  notion: "notion",
  canva: "canva",
  slack: "slack",
  google_calendar: "googlecalendar",
  google_drive: "googledrive",
};

/** Every toolkit a Sahbi session may expose to its agent. */
export const ALL_TOOLKITS: readonly string[] = [
  ...new Set(Object.values(TOOLKIT_BY_PROVIDER)),
];

export function isIntegrationProvider(value: string): value is IntegrationProvider {
  return (INTEGRATION_PROVIDERS as readonly string[]).includes(value);
}
