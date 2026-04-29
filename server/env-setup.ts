// Loads .env.local (priority) then .env (fallback) from the project root.
// Imported for side effects — must run before any module reads process.env.
import { config } from "dotenv";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

for (const name of [".env.local", ".env"]) {
  const path = resolve(root, name);
  if (existsSync(path)) config({ path });
}

// SUBSCRIPTION LOCK — this fork routes exclusively through the Claude Code
// Max subscription session. A leaked ANTHROPIC_API_KEY would silently re-enable
// metered Anthropic billing. Detect and remove it before any SDK module loads.
if (process.env.ANTHROPIC_API_KEY) {
  console.warn(
    "[boop-fork] WARNING: ANTHROPIC_API_KEY is set in the environment. " +
      "This fork runs exclusively on the Claude Code Max subscription session. " +
      "Unsetting ANTHROPIC_API_KEY to prevent accidental metered billing. " +
      "Remove it from your .env.local / shell exports.",
  );
  delete process.env.ANTHROPIC_API_KEY;
}
