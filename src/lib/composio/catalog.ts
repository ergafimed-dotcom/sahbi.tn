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

/** Human-facing app names: never show raw provider keys in a reply. */
export const INTEGRATION_LABELS: Record<IntegrationProvider, string> = {
  gmail: "Gmail",
  github: "GitHub",
  outlook: "Outlook",
  notion: "Notion",
  canva: "Canva",
  slack: "Slack",
  google_calendar: "Google Calendar",
  google_drive: "Google Drive",
};

/** Shown next to each app when explaining what Sahbi can do with it. */
export const INTEGRATION_SERVICES: Record<IntegrationProvider, string> = {
  gmail: "بريدك: قراءة، بحث، وإرسال كي تأكد",
  github: "المستودعات، الـissues والـpull requests",
  outlook: "بريد Microsoft والتقويم",
  notion: "الصفحات وقواعد البيانات",
  canva: "التصاميم",
  slack: "القنوات والرسائل",
  google_calendar: "المواعيد والأحداث",
  google_drive: "الملفات والمجلدات",
};

export function integrationLabel(provider: string): string {
  return isIntegrationProvider(provider) ? INTEGRATION_LABELS[provider] : provider;
}

/** Every toolkit a Sahbi session may expose to its agent. */
export const ALL_TOOLKITS: readonly string[] = [
  ...new Set(Object.values(TOOLKIT_BY_PROVIDER)),
];

export function isIntegrationProvider(value: string): value is IntegrationProvider {
  return (INTEGRATION_PROVIDERS as readonly string[]).includes(value);
}
