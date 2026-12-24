/**
 * Minimal cron tick for Sahbi's durable job loop.
 *
 * Every 5 minutes Cloudflare calls `scheduled`; this worker then calls
 * GET /api/jobs/run on the Vercel app with the shared Bearer secret. No
 * retries and no queue: the tick is idempotent (jobs are claimed atomically)
 * and the next run is 5 minutes away.
 *
 * Bindings:
 *   JOBS_TICK_URL    [vars]   default https://sahbi-tn.vercel.app/api/jobs/run
 *   JOBS_TICK_SECRET [secret] must equal CRON_SECRET (or SAHBI_MCP_SECRET)
 *                             of the Vercel project
 */

const DEFAULT_URL = "https://sahbi-tn.vercel.app/api/jobs/run";

async function tick(env) {
  const secret = typeof env.JOBS_TICK_SECRET === "string" ? env.JOBS_TICK_SECRET : "";
  const url =
    typeof env.JOBS_TICK_URL === "string" && env.JOBS_TICK_URL ? env.JOBS_TICK_URL : DEFAULT_URL;
  if (!secret) {
    // Never log a value, only the missing binding.
    console.error("jobs-tick: JOBS_TICK_SECRET is not configured");
    return;
  }

  const response = await fetch(url, {
    method: "GET",
    headers: { authorization: `Bearer ${secret}` },
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error(`jobs-tick: ${response.status} ${detail.slice(0, 200)}`);
  }
}

const jobsTick = {
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(tick(env));
  },
};

export default jobsTick;
