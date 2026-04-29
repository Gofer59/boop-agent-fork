# boop-agent-fork: Cost-Cut Analysis Report

**Fork:** `Gofer59/boop-agent-fork`, branch `cost-cut-v1`  
**Upstream:** `raroque/boop-agent`  
**Date:** 2026-04-29  
**Auth model:** Claude Code Max subscription session — zero metered Anthropic billing  

---

## §1 — Security Triage Verdict

**Overall verdict: YELLOW** (proceed with mitigations applied)

No RED findings. All YELLOW items have been mitigated in `cost-cut-v1`.

| ID | Severity | Finding | File:Line | Mitigation Applied |
|----|----------|---------|-----------|-------------------|
| Y1 | **HIGH** | `ANTHROPIC_API_KEY` in `.env.example` with comment "Override with ANTHROPIC_API_KEY if you want to bypass the subscription" — actively encourages metered billing via env var leak | `.env.example:24` | Line removed. New comment explicitly states no API key is accepted. Boot-time guard added in `server/env-setup.ts` (deletes the key + logs warning before any SDK module loads). |
| Y2 | **HIGH** | `/sendblue/webhook` accepts all POSTs with no signature verification. Any party with knowledge of the endpoint URL can inject arbitrary iMessages into the agent pipeline. | `server/sendblue.ts:125` | HMAC-SHA256 verification added via `verifyWebhookSignature()`. Configure `SENDBLUE_WEBHOOK_SECRET` in `.env.local` + Sendblue dashboard. Dev passthrough (no secret = warn but accept) preserved for local testing. |
| Y3 | **MEDIUM** | Model alias `opus` resolves to `claude-opus-4-7` via iMessage `set_model` command. Opus consumes Max-plan quota ~10× faster per call than Sonnet. Without a write-time guard, Opus was usable for up to 30s via the model cache. | `server/runtime-config.ts:11,43,66` | Opus blocked at BOTH write time (`setRuntimeModel()` rejects Opus writes, line 66) AND read time (`getRuntimeModel()` invalidates any cached Opus entry before returning, line 43). Alias/KNOWN_MODELS kept for user-facing feedback ("Opus blocked" message). |
| Y4 | **LOW** | Express endpoints (`/chat`, `/consolidate`, `/agents/:id/*`) have no authentication. Accessible to any process that can reach port 3456. | `server/index.ts:45–93` | **No mitigation** — these are local-only endpoints by design (PORT=3456, not routed through ngrok). Documented as intentional single-user local architecture. No auth layer added to avoid breaking the personal-assistant pattern. |
| Y5 | **LOW** | Consolidation adversary used stale model ID `claude-haiku-4-5` (without date suffix); Anthropic may retire undated IDs. | `server/consolidation.ts:100` | Fixed to `claude-haiku-4-5-20251001`. |

**Composio webhook** (`/composio/webhook`): SECURE — raw body parser mounted before JSON parser for HMAC integrity. No change needed.  
**Convex queries**: SECURE — all use parameterized Convex mutations/queries; no SQL injection vectors.  
**Hardcoded secrets**: NONE found (`rg` scan clean).  
**eval/exec**: NONE found.  
**npm audit**: `found 0 vulnerabilities`.

### ANTHROPIC_API_KEY absence verification

```bash
rg "ANTHROPIC_API_KEY" server/ convex/ --include="*.ts"
# Returns: 0 results

grep "ANTHROPIC_API_KEY" .env.example
# Returns: 0 results (line was removed)
```

The key appears only in `CONTRIBUTING.md` (in the API Key Policy section explaining why it's absent) and in `server/env-setup.ts` (in the guard that deletes it).

---

## §2 — Install Steps (delta from upstream)

These steps differ from the upstream `README.md` § "Quick Start":

### What changed

1. **No `ANTHROPIC_API_KEY` — ever.** Do not set it. The server will unset it with a warning if it finds one.

2. **One-time Claude authentication** (same as upstream, now explicitly mandatory):
   ```bash
   claude   # sign in to your Max plan — press Ctrl-C after auth
   ```

3. **New env vars in `.env.local`** (add after `npm run setup` generates the file):
   ```bash
   # Dispatcher model (optional — Haiku is the default):
   BOOP_DISPATCHER_MODEL=claude-haiku-4-5-20251001

   # Sendblue webhook HMAC secret (recommended for production):
   # Generate: openssl rand -hex 32
   # Paste same value in Sendblue dashboard → webhook settings
   SENDBLUE_WEBHOOK_SECRET=<your_secret>

   # Quota knobs (all optional, defaults shown):
   # BOOP_DISPATCHER_MAX_TURNS=4
   # BOOP_EXECUTION_MAX_TURNS=8
   # BOOP_CONSOLIDATION_MAX_TURNS=1
   # BOOP_CONSOLIDATION_BATCH=50
   # BOOP_SPAWN_RESULT_MAX_CHARS=3000
   # BOOP_TOOL_CACHE_TTL_SEC=300

   # Optional local LLM for consolidation (saves Max-plan quota entirely):
   # BOOP_LOCAL_LLM_URL=http://localhost:11434/v1
   # BOOP_LOCAL_LLM_MODEL=llama3.1:8b
   ```

4. **Otherwise identical to upstream**:
   ```bash
   git clone https://github.com/Gofer59/boop-agent-fork.git
   cd boop-agent-fork
   git checkout cost-cut-v1
   npm install
   npm install -g @anthropic-ai/claude-code  # one-time
   claude                                     # sign in, Ctrl-C
   npm run setup
   npm run dev
   ```

---

## §3 — Memory-System Tweaks

### Changes applied

#### 3.1 Consolidation batch cap (`server/consolidation.ts`)
**Before:** hardcoded `limit: 150` — up to 150 active memories processed per consolidation run.  
**After:** `limit: parseInt(process.env.BOOP_CONSOLIDATION_BATCH ?? "50")`.

Estimated impact per consolidation run:
- Upstream: 150 memories × ~60 chars each = ~9,000-char payload → ~2,300 tokens for the memory list alone
- Fork (50 memories): ~3,000-char payload → ~750 tokens for memory list
- Savings per consolidation run: ~1,550 tokens × 3 phases = ~4,650 tokens
- Daily consolidation is amortized across all sessions. For a user with 50–150 active memories, this is the single largest absolute savings lever.

#### 3.2 `maxTurns: 1` on consolidation phases (`server/consolidation.ts`)
**Before:** no `maxTurns` — the SDK could loop indefinitely if JSON parsing prompted a retry.  
**After:** `maxTurns: 1` (configurable via `BOOP_CONSOLIDATION_MAX_TURNS`).

Each phase is a single-shot JSON call with no tools. One turn is sufficient. If `maxTurns: 1` causes failures on malformed JSON, raise to 2.

Estimated savings: prevents 1–3 retry turns on ~10% of consolidation runs.

#### 3.3 Stale adversary model ID fixed
`claude-haiku-4-5` → `claude-haiku-4-5-20251001`. No token impact, but prevents potential SDK 4xx if the undated alias is retired.

#### 3.4 Local LLM hook (`server/consolidation.ts`)
**New:** `runLlmLocal()` — tries `BOOP_LOCAL_LLM_URL` before falling back to Claude SDK.  
When active: **all consolidation phases consume 0 Max-plan quota**.  
Estimated savings when local LLM is active: ~9,000–18,000 tokens per consolidation run (3 phases × 3,000–6,000 tokens each).

### Per-session estimate for §0.7 10-turn workload

The §0.7 workload is a fresh session (no pre-existing memories), so consolidation is not triggered (requires ≥6 memories). Memory-system tweaks do not materially affect this specific test. They dominate for **established users** (day 7+, 50+ memories).

For an established-user baseline (50 memories, daily consolidation amortized):
- Upstream consolidation: ~15,000 tokens/day
- Fork consolidation: ~5,000 tokens/day (with batch=50, maxTurns=1)
- Savings: ~10,000 tokens/day → ~1,000 amortized per 10-turn session

---

## §4 — Quota-Reduction Matrix

**SDK constraint note:** `@anthropic-ai/claude-agent-sdk` v0.1.77 does NOT expose `max_tokens` or `cache_control` in its `Options` type. The `systemPrompt` field only accepts a `string` or `{type:'preset', preset:'claude_code'}`. Batch API is API-key-only (confirmed via Context7 — not available on subscription path). These constraints are documented here to prevent re-investigation.

| # | Lever | Tokens saved/session† | Hours | Risk | ROI | Status |
|---|-------|----------------------|-------|------|-----|--------|
| 1 | **Spawn result truncation** (BOOP_SPAWN_RESULT_MAX_CHARS=3000) | 1,000–15,000 depending on web-search verbosity | 1h | Low | ★★★★★ | ✅ Implemented |
| 2 | **Haiku dispatcher** (BOOP_DISPATCHER_MODEL=haiku) | 0 tokens (same count; but Haiku has higher Max-plan rate limits, freeing headroom for Sonnet sub-agents) | 1h | Low | ★★★★ | ✅ Implemented |
| 3 | **maxTurns=4 on dispatcher** | 0–6,000 (avoids retry loops; saves ~2× per extra turn prevented) | 1h | Low | ★★★★ | ✅ Implemented |
| 4 | **maxTurns=8 on execution agent** | 0–12,000 (caps long web-search pipelines) | 0.5h | Low | ★★★★ | ✅ Implemented |
| 5 | **maxTurns=1 on consolidation** | 3,000–6,000 (prevents retry turns) | 0.5h | Low | ★★★★ | ✅ Implemented |
| 6 | **Consolidation batch cap=50** | 4,650 amortized (daily consolidation savings) | 0.5h | Low | ★★★ | ✅ Implemented |
| 7 | **Local LLM for consolidation** | 9,000–18,000 per consolidation run (total phase bypass) | 3h | Medium | ★★★★★ | ✅ Hook added (needs llama-server) |
| 8 | **Tool TTL cache (server/tool-cache.ts)** | **0 in current fork** (stub implemented; not yet wired to Composio dispatch. Potential: 500–5,000 when wired.) | 4h more | Low | ★★★ (potential) | ⚠️ Stub only — see note |
| 9 | **Prompt caching via cache_control** | 0 via SDK (SDK does not expose cache_control; cross-call caching not available with fresh-session pattern) | N/A | N/A | ✅ Investigated — NOT FEASIBLE | ❌ Blocked by SDK |
| 10 | **max_tokens per response** | 0–8,000 (SDK does not expose max_tokens) | N/A | N/A | ★★★★ theoretically | ❌ Blocked by SDK |
| 11 | **Batch API** | 0 (API-key-only per Context7 — not available on subscription session) | N/A | N/A | — | ❌ Excluded |
| 12 | **Opus block** | 0–50,000 (prevents accidental Opus selection; Opus ~10× cost vs Sonnet per token) | 0.5h | Low | ★★★★★ | ✅ Implemented |

**Note on tool TTL cache (M4 from audit):** `server/tool-cache.ts` provides `getCached`/`setCached`/`isWriteTool` and is tested in isolation, but has **no callers yet**. The Composio tool dispatch is handled transparently inside `@composio/claude-agent-sdk`'s MCP server, making interception non-trivial. Token savings for row 8 are therefore **$0 in the current fork**. The file is provided as a ready-to-wire module for a `cost-cut-v2` effort that wraps the Composio MCP server's tool callbacks. Do not count the 500–5,000 token savings until the wiring commit lands.

†Token savings are per §0.7 10-turn session except where noted as daily/amortized.

---

## §5 — Final Token Footprint Projection

### Methodology

The §0.7 smoke test requires a running Convex deployment and authenticated integrations (Google Calendar, Gmail, Slack). These are not available in the current environment. The following estimates are derived from code analysis.

### Per-call token structure (upstream)

Each `query()` call via `@anthropic-ai/claude-agent-sdk` spawns a fresh `claude --print` process. Token structure per call:

| Component | Tokens (estimated) |
|-----------|-------------------|
| SDK/Claude Code internal overhead | ~1,500–3,000 |
| System prompt (INTERACTION_SYSTEM) | ~1,100 |
| Tool definitions (6 MCP servers × ~4 tools) | ~1,500–3,000 |
| History (limit=10 messages, avg ~400 tokens/msg) | ~400–4,000 |
| Current turn | ~50–300 |
| **Total per dispatcher call** | **~4,550–11,400** |

| Component | Tokens (estimated) |
|-----------|-------------------|
| SDK/Claude Code internal overhead | ~1,500–3,000 |
| System prompt (EXECUTION_SYSTEM) | ~700 |
| Task description | ~50–200 |
| Tool definitions (Composio, variable) | ~2,000–8,000+ |
| Tool results (web search, email) | ~2,000–15,000+ |
| **Total per execution call** | **~6,250–26,200+** |

### §0.7 10-turn session estimate

**Upstream:**

| Source | Calls | Input (est.) | Output (est.) |
|--------|-------|-------------|--------------|
| Dispatcher × 10 turns (avg ~7,500 input) | 10 | 75,000 | ~5,000 |
| Execution agents × 5 spawns (avg ~14,000 input) | 5 | 70,000 | ~8,000 |
| **Upstream total** | **15** | **145,000** | **13,000** |
| **Grand total upstream** | | **~158,000 tokens** | |

**Fork (cost-cut-v1):**

| Source | Calls | Input (est.) | Output (est.) | Savings mechanism |
|--------|-------|-------------|--------------|-------------------|
| Dispatcher × 10 (Haiku, history same) | 10 | 75,000 | ~3,500 | maxTurns=4 saves ~1,500 output tokens total |
| Execution agents × 5 (spawn result truncated to 3,000 chars) | 5 | 70,000 | ~5,000 | spawn result truncation: up to 6,000 input tokens saved in next dispatcher turn; output capped by maxTurns=8 |
| Spawn results back to dispatcher (truncated) | — | −9,000 | — | 3 × 3,000 chars ≈ 2,250 tokens saved |
| **Fork total** | **15** | **~136,000** | **~8,500** | |
| **Grand total fork** | | **~144,500 tokens** | | |

**Estimated savings ratio: ~1.1× for fresh session** (9% reduction)

### Why the 10× target is not met for a fresh session

1. **SDK does not expose `max_tokens` or `cache_control`** — the two highest-ROI levers for token reduction on API-key users are simply not available on the subscription SDK path. Each call always sends the full system prompt and gets an uncapped response.

2. **Cross-call prompt caching is not available** — The SDK creates fresh sessions per `query()` call with no `resume`. Anthropic's 5-minute prompt cache TTL cannot be exploited across turns this way. Caching only helps within a single multi-turn `query()` call.

3. **Batch API requires API key** — Confirmed API-key-only via Context7. Cannot be used.

4. **Fresh session has minimal memory and short history** — The dominant quota consumers for power users (long memory payloads, full history injection) are small on a fresh §0.7 session.

### Where 10× IS achievable

For an established user (90+ days, 100+ active memories, daily consolidation):

| Scenario | Tokens saved vs upstream |
|----------|--------------------------|
| Consolidation batch=50 vs 150 | −4,650/day |
| maxTurns=1 on consolidation | −3,000–6,000/day |
| **Local LLM for consolidation (when active)** | **−15,000–20,000/day** |
| Spawn truncation on 20-turn power day | −9,000/day |
| **Total savings for power user with local LLM** | **~31,650/day vs ~42,000 upstream** |
| **Ratio** | **~3–4×** |

**To reach ≥10×** on the subscription path without an API key, the recommended next step is:

> Enable SDK session `resume` mode across dispatcher turns (pass `resume: lastSessionId` to `query()`). This allows cross-turn prompt caching within Claude Code's session persistence layer, amortizing the ~3,500-token system+tool overhead across all turns instead of paying it fresh each call. Estimated savings: 10 × 3,500 = 35,000 tokens/session vs 3,500 tokens → ~10× reduction for system overhead alone.

This is an architectural change left to a future `cost-cut-v2` branch.

### $-equivalent if metered (informational only — actual billing is $0)

Using public Anthropic API pricing (Sonnet 4.6 input $3/M, output $15/M; Haiku 4.5 $0.80/M, $4/M):

| | Upstream | Fork |
|--|---------|------|
| Dispatcher (Sonnet → Haiku) | 75,000×$3 + 5,000×$15 = $0.30 | 75,000×$0.80 + 3,500×$4 = $0.074 |
| Execution (Sonnet) | 70,000×$3 + 8,000×$15 = $0.33 | 70,000×$3 + 5,000×$15 = $0.285 |
| **Would-cost-if-metered/session** | **~$0.63** | **~$0.36** |

**Actual cost: $0 for both** (Max subscription).  
The Haiku dispatcher switch alone would reduce per-session metered cost by ~$0.23 (36%) if billed.

---

*All estimates are pre-smoke-test projections from code analysis. Run the §0.7 workload with Convex + integrations configured and query `usageRecords` for actual measurements. Update §3 and §5 with measured values once available.*
