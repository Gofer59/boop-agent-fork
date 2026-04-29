import { createHash } from "node:crypto";

interface CacheEntry {
  result: unknown;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();

function ttlMs(): number {
  const sec = parseInt(process.env.BOOP_TOOL_CACHE_TTL_SEC ?? "300", 10);
  return sec * 1000;
}

// Tools that mutate external state — never cache these.
const WRITE_TOOLS = new Set([
  "GMAIL_SEND_EMAIL",
  "GOOGLECALENDAR_CREATE_EVENT",
  "GOOGLECALENDAR_UPDATE_EVENT",
  "GOOGLECALENDAR_DELETE_EVENT",
  "SLACK_SENDS_A_MESSAGE_AS_A_BOT_USER",
  "save_draft",
  "write_memory",
  "COMPOSIO_MULTI_EXECUTE_TOOL",
]);

export function toolCacheKey(toolName: string, args: unknown): string {
  const hash = createHash("sha256")
    .update(toolName + ":" + JSON.stringify(args))
    .digest("hex")
    .slice(0, 16);
  return `${toolName}:${hash}`;
}

export function isWriteTool(toolName: string): boolean {
  const upper = toolName.toUpperCase();
  return (
    WRITE_TOOLS.has(toolName) ||
    upper.includes("SEND") ||
    upper.includes("CREATE") ||
    upper.includes("UPDATE") ||
    upper.includes("DELETE") ||
    upper.includes("WRITE") ||
    upper.includes("POST")
  );
}

export function getCached(key: string): unknown | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    cache.delete(key);
    return null;
  }
  return entry.result;
}

export function setCached(key: string, result: unknown): void {
  const ttl = ttlMs();
  if (ttl <= 0) return; // caching disabled
  cache.set(key, { result, expiresAt: Date.now() + ttl });
}

// Periodically evict expired entries so the map doesn't grow unbounded.
const EVICT_INTERVAL_MS = 60_000;
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of cache) {
    if (entry.expiresAt < now) cache.delete(key);
  }
}, EVICT_INTERVAL_MS).unref();
