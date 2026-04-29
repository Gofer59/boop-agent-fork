import { api } from "../convex/_generated/api.js";
import { convex } from "./convex-client.js";

const MODEL_KEY = "model";
const MODEL_TTL_MS = 30 * 1000;
let cached: { at: number; value: string } | null = null;

// User-friendly aliases the agent can pass through from iMessage. Resolved to
// canonical Anthropic model IDs before being handed to the SDK.
export const MODEL_ALIASES: Record<string, string> = {
  opus: "claude-opus-4-7",
  "opus 4.7": "claude-opus-4-7",
  sonnet: "claude-sonnet-4-6",
  "sonnet 4.6": "claude-sonnet-4-6",
  haiku: "claude-haiku-4-5-20251001",
  "haiku 4.5": "claude-haiku-4-5-20251001",
};

export const KNOWN_MODELS = new Set<string>([
  "claude-opus-4-7",
  "claude-sonnet-4-6",
  "claude-haiku-4-5-20251001",
]);

export function resolveModelInput(input: string): string | null {
  const lower = input.trim().toLowerCase();
  if (KNOWN_MODELS.has(lower)) return lower;
  return MODEL_ALIASES[lower] ?? null;
}

function envFallback(): string {
  return process.env.BOOP_MODEL ?? "claude-sonnet-4-6";
}

// Returns the model for the lightweight dispatcher agent.
// Deliberately separate from getRuntimeModel() so iMessage `set_model` only
// affects the execution/judge layer, not the dispatch routing.
export function getDispatcherModel(): string {
  return process.env.BOOP_DISPATCHER_MODEL ?? "claude-haiku-4-5-20251001";
}

export async function getRuntimeModel(): Promise<string> {
  // Re-validate cached entry — it could pre-date this fork's Opus block deployment.
  if (cached && Date.now() - cached.at < MODEL_TTL_MS) {
    if (!cached.value.toLowerCase().includes("opus")) return cached.value;
    cached = null; // invalidate stale Opus entry; fall through to re-read
  }
  let stored: string | null = null;
  try {
    stored = await convex.query(api.settings.get, { key: MODEL_KEY });
  } catch (err) {
    console.warn("[runtime-config] settings:get failed", err);
  }
  // Re-validate even though set_model writes through resolveModelInput — the
  // settings table is also writable via the Convex dashboard and other
  // mutations, and a bad value here would surface as an opaque SDK 4xx on the
  // next turn instead of falling back gracefully.
  let final = stored && KNOWN_MODELS.has(stored) ? stored : envFallback();
  // Block Opus on this fork — it consumes Max-plan quota far faster than Sonnet.
  // Users who need Opus should remove this guard explicitly.
  // Case-insensitive: covers "claude-Opus-4-7" written directly to Convex dashboard.
  if (final.toLowerCase().includes("opus")) {
    console.warn(`[runtime-config] Opus blocked in this fork — falling back to Sonnet.`);
    final = "claude-sonnet-4-6";
  }
  cached = { at: Date.now(), value: final };
  return final;
}

export async function setRuntimeModel(model: string): Promise<void> {
  // Block Opus at write time — prevents the 30-second cache-bypass window.
  if (model.toLowerCase().includes("opus")) {
    console.warn(
      `[runtime-config] Opus blocked in this fork — set_model("${model}") ignored. Use sonnet or haiku.`,
    );
    return;
  }
  await convex.mutation(api.settings.set, { key: MODEL_KEY, value: model });
  cached = { at: Date.now(), value: model };
}

export async function clearRuntimeModel(): Promise<void> {
  await convex.mutation(api.settings.clear, { key: MODEL_KEY });
  cached = null;
}
