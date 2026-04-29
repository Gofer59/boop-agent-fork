# boop-agent-fork Runner Prompt

## ⚠️ MAX SUBSCRIPTION ONLY — NEVER SET ANTHROPIC_API_KEY

All Claude calls route through the `claude` CLI Max subscription session.  
**Zero metered Anthropic billing. Zero API key usage.**

If `ANTHROPIC_API_KEY` appears anywhere in your environment (`.env.local`, shell `export`, Docker env, CI secrets, process manager config) — **remove it immediately before running**. The server detects and unsets it at startup with a warning, but the safest approach is to never have it present.

Authenticate once with:
```bash
claude   # sign in to your Max plan, then Ctrl-C
```

---

## PURPOSE OF THIS PROMPT

This is a self-contained re-run prompt for an AI agent (Claude Code or compatible) to reproduce the full `boop-agent-fork` cost-cut workflow on a fresh machine. It embeds the verified upstream facts from the original audit so the agent does not need to re-fetch or re-infer them.

Paste this entire file as the prompt, or run:
```bash
claude -p "$(cat boop-agent-runner.prompt.md)" --model claude-sonnet-4-6 --dangerously-skip-permissions
```

---

## §0 — UPSTREAM FACTS (verified 2026-04-29 — do NOT re-infer)

### §0.1 What boop-agent IS
- iMessage-based personal agent built on the **Claude Agent SDK** (`@anthropic-ai/claude-agent-sdk ^0.1.0`).
- Architecture: `iMessage → Sendblue webhook → Interaction agent (dispatcher) → spawned Execution sub-agents → Memory store + Composio integrations`.
- **Interaction agent** (`server/interaction-agent.ts`) — pure dispatcher. Tools: `recall`, `write_memory`, `spawn_agent`, automation/draft tools. Web/files/integrations DENIED to it.
- **Execution agent** (`server/execution-agent.ts`) — spawned per task with only the requested integrations loaded. Returns one tight answer.
- **Memory** (`server/memory/`) — three tiers (short / long / permanent), post-turn extraction, decay, daily 3-phase adversarial consolidation (proposer Sonnet → adversary Haiku → judge Sonnet). Stored in Convex.
- Optional vector recall via Voyage or OpenAI embeddings (env keys); falls back to substring search.
- Automations (cron-via-`croner`), draft-and-send for external actions, heartbeat+retry, debug dashboard (React+Vite at `:5173`).
- Composio integration layer (~1000 toolkits, OAuth handled).
- License: **MIT**. Stars: ~609. Active (last push 2026-04-29).
- README explicitly warns: *"Not optimized for cost or security. Use at your own risk."*

### §0.2 Stack
- **TypeScript ~99%** (393 KB TS, 26 KB JS). NO Python or Rust in the upstream tree.
- Node engine: `>=20`.
- Persistence: **Convex** (tables: `messages`, `executionAgents`, `agentLogs`, `memoryEvents`, `settings`, `usageRecords`, plus 7 others).
- Server: Express 5 + tsx watch.
- Debug UI: Vite + React 19 + Tailwind 4.
- Key deps: `@anthropic-ai/claude-agent-sdk`, `@composio/claude-agent-sdk`, `@modelcontextprotocol/sdk`, `convex`, `croner`, `zod`, `ws`.

### §0.3 Model usage in upstream (baseline — do NOT re-introduce)
- Default: `BOOP_MODEL=claude-sonnet-4-6` (env fallback).
- Runtime override via iMessage `set_model` → Convex `settings` table.
- Consolidation adversary: `claude-haiku-4-5` (stale ID — fixed to `claude-haiku-4-5-20251001` in fork).
- **No `max_tokens` caps anywhere in upstream.**
- **No `cache_control` anywhere in upstream.**

### §0.4 Auth model — CLAUDE CODE MAX SUBSCRIPTION ONLY
- The `@anthropic-ai/claude-agent-sdk` uses the local `claude` CLI session when `ANTHROPIC_API_KEY` is NOT set.
- **HARD CONSTRAINT:** NEVER read or set `ANTHROPIC_API_KEY`. The fork boot-time guard in `server/env-setup.ts` detects and unsets it.
- Marginal Anthropic spend: **$0**. The optimization target is the Max plan rate-limit quota (tokens/time-window), not dollars.

### §0.5 Install / run (upstream)
```bash
git clone https://github.com/raroque/boop-agent.git
cd boop-agent
npm install
npm install -g @anthropic-ai/claude-code  # one-time
claude                                     # sign in, Ctrl-C
npm run setup
npm run dev
# Dashboard: http://localhost:5173
```

### §0.6 Required env vars
- Convex: `CONVEX_DEPLOYMENT`, `CONVEX_URL`, `VITE_CONVEX_URL` (auto by `npm run setup`)
- Sendblue: `SENDBLUE_API_KEY`, `SENDBLUE_API_SECRET`, `SENDBLUE_FROM_NUMBER`
- Model: `BOOP_MODEL` (default `claude-sonnet-4-6`), `BOOP_DISPATCHER_MODEL` (fork default `claude-haiku-4-5-20251001`)
- **REMOVED in fork:** `ANTHROPIC_API_KEY`
- Optional: `VOYAGE_API_KEY`/`OPENAI_API_KEY` (embeddings only — non-Anthropic), `COMPOSIO_API_KEY`

### §0.7 Smoke-test workload (10-turn script)

Run through dashboard Chat tab (`:5173`) — no Sendblue cost.

| # | Message | Expected behavior |
|---|---------|------------------|
| 1 | "What's on my calendar today?" | spawn google-calendar sub-agent |
| 2 | "Remember that I prefer espresso over drip." | write_memory only |
| 3 | "What did I tell you about coffee?" | recall, no spawn |
| 4 | "Summarize the last 5 emails from Sarah." | spawn gmail |
| 5 | "Draft a reply to her saying I'll be late." | draft-and-send path |
| 6 | "Every weekday at 9am summarize my unread Slack DMs." | create_automation |
| 7 | "Cancel that automation." | delete_automation |
| 8 | "What automations do I have?" | list_automations |
| 9 | "Tell me three things you remember about me." | recall, multi-fact |
| 10 | "Goodnight." | terse direct reply, no spawn |

After each run, capture from Convex `usageRecords` table:
```
inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, model, source, durationMs
```

Compute: `total_tokens = inputTokens + outputTokens`. Run on UPSTREAM first, then FORK. Report savings ratio.

### §0.8 SDK constraint findings (discovered during implementation)
- `@anthropic-ai/claude-agent-sdk` v0.1.77 Options type does NOT expose `max_tokens` or `cache_control`.
- `systemPrompt` only accepts `string | {type:'preset', preset:'claude_code', append?:string}`.
- **Batch API is API-key-only** — not available on subscription session.
- Available SDK options for quota control: `maxTurns`, `model`, `maxBudgetUsd` (metered only), `extraArgs`.

### §0.9 Key files
- `server/interaction-agent.ts` — dispatcher, uses `getDispatcherModel()` in fork
- `server/execution-agent.ts` — execution agent
- `server/consolidation.ts` — 3-phase memory consolidation
- `server/runtime-config.ts` — model selection, Opus block, `getDispatcherModel()`
- `server/env-setup.ts` — dotenv loader + ANTHROPIC_API_KEY guard
- `server/sendblue.ts` — Sendblue router, HMAC guard
- `server/tool-cache.ts` — NEW: TTL tool-result dedup cache
- `.env.example` — no ANTHROPIC_API_KEY; new quota env vars documented
- `CONTRIBUTING.md` — API Key Policy section added

---

## TASK

Reproduce the cost-cut fork on a fresh machine. Steps:

### 1. Clone the fork and verify
```bash
gh repo fork raroque/boop-agent --clone --fork-name boop-agent-fork
cd boop-agent-fork
git checkout -b cost-cut-v1  # or: git checkout cost-cut-v1 if already exists
```

Verify ANTHROPIC_API_KEY is absent:
```bash
rg "ANTHROPIC_API_KEY" server/ convex/ --include="*.ts"  # expect: 0 results
grep "ANTHROPIC_API_KEY" .env.example                     # expect: 0 results
```

Verify boot guard is present:
```bash
rg "delete process.env.ANTHROPIC_API_KEY" server/env-setup.ts  # expect: 1 match
```

### 2. If reproducing from upstream (not from the fork)

Apply these changes in order, as atomic commits:

**Commit 1: Security + subscription lock**
- `server/env-setup.ts`: add ANTHROPIC_API_KEY boot guard (after dotenv load)
- `.env.example`: remove `ANTHROPIC_API_KEY` line; add `BOOP_DISPATCHER_MODEL`, `BOOP_ADVERSARY_MODEL`, quota knobs, `SENDBLUE_WEBHOOK_SECRET`
- `CONTRIBUTING.md`: add API Key Policy section
- `server/sendblue.ts`: import `createHmac`, `timingSafeEqual` from `node:crypto`; add `verifyWebhookSignature()` function; call it at start of webhook handler
- `server/runtime-config.ts`: add `getDispatcherModel()` function; add Opus block in `getRuntimeModel()`; fix adversary model ID

**Commit 2: Model routing + maxTurns + spawn truncation**
- `server/interaction-agent.ts`: import `getDispatcherModel` instead of `getRuntimeModel`; use `getDispatcherModel()` for `requestedModel`; add `maxTurns: parseInt(process.env.BOOP_DISPATCHER_MAX_TURNS ?? "4")` to query options; add spawn result truncation (BOOP_SPAWN_RESULT_MAX_CHARS=3000)
- `server/execution-agent.ts`: add `maxTurns: parseInt(process.env.BOOP_EXECUTION_MAX_TURNS ?? "8")` to query options
- `server/consolidation.ts`: add `maxTurns: parseInt(process.env.BOOP_CONSOLIDATION_MAX_TURNS ?? "1")` to `runLlm()` query options; fix adversary model ID

**Commit 3: Consolidation batch cap + local LLM hook + tool TTL cache**
- `server/consolidation.ts`: add `batchSize = parseInt(process.env.BOOP_CONSOLIDATION_BATCH ?? "50")`; add `runLlmLocal()` async function (OpenAI-compatible fetch to BOOP_LOCAL_LLM_URL); call `runLlmLocal()` at top of `runLlm()` before SDK call
- `server/tool-cache.ts`: new file with `toolCacheKey()`, `getCached()`, `setCached()`, `isWriteTool()`, periodic eviction

### 3. Install and run
```bash
npm install
npm run setup  # generates .env.local + creates Convex deployment
npm run dev    # server :3456, dashboard :5173
```

### 4. Smoke test (§0.7)

Open `http://localhost:5173`, go to Chat tab. Run all 10 turns from §0.7. After each run:
```bash
# Query usageRecords via Convex dashboard or npx convex run
# Sum: inputTokens + outputTokens for all records in this session
# Compare upstream total vs fork total
```

### 5. Verify ANTHROPIC_API_KEY never appears in Anthropic Console

After the smoke test, check `console.anthropic.com` usage dashboard. It should show $0.00 in new metered usage. If it shows any usage, a key was set somewhere — trace and remove.

### 6. If savings < 10× after smoke test

Primary contingency: enable SDK session resume across dispatcher turns.

In `server/interaction-agent.ts`, after each successful turn:
```typescript
// Store session ID (from result message) to Convex
// On next turn, pass: options: { resume: storedSessionId }
```

This allows Claude Code's session persistence to cache system prompts and tool definitions across turns, amortizing the ~3,500-token per-call overhead. Estimated savings: ~10× reduction in system prompt tokens for sessions with ≥3 turns.

Secondary contingency: activate local LLM (`BOOP_LOCAL_LLM_URL`). Run `ollama pull llama3.1:8b` and set `BOOP_LOCAL_LLM_URL=http://localhost:11434/v1`. All consolidation phases route there, consuming 0 Max-plan quota.

---

*This prompt is self-contained. §0 is the ground truth for upstream facts — do not re-fetch from GitHub unless verifying a new upstream commit (check `pushedAt` vs 2026-04-29).*
