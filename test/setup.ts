// Tests must not depend on, or reach, whatever the build machine has configured.
// Vercel runs them during the build with the production variables present.
for (const name of [
  "ANTHROPIC_API_KEY",
  "RESEND_API_KEY",
  "CONTACT_TO_EMAIL",
  "CONTACT_FROM_EMAIL",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "KV_REST_API_URL",
  "KV_REST_API_TOKEN",
  "CLAUDE_MODEL",
  "MAX_TOKENS",
  "PER_IP_PER_MINUTE",
  "PER_IP_PER_DAY",
  "DAILY_MESSAGE_CAP",
  "CONTACT_PER_IP_PER_DAY",
  "DAILY_CONTACT_CAP",
  "SITE_MODE",
  "PERSONAL_AGENT_PROTOCOL",
  "VERCEL_ENV",
]) {
  delete process.env[name];
}
