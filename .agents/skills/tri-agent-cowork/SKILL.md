---
name: tri-agent-cowork
description: >-
  Orchestrate multi-agent collaboration across Antigravity, Claude Code, Codex CLI,
  and Qoder with isolated working copies, targeted cross-agent blind review, strict
  prompt-cache & MCP quota discipline, and privacy scanning. Use when the user asks
  for multi-agent cowork, cross-agent review, or non-trivial multi-file work. Skip
  for tiny one-file edits.
---

# Tri-Agent Cowork

Coordinate **Antigravity**, **Claude Code**, **Codex CLI**, and optional free-quota builders (e.g., **Qoder**) as a disciplined engineering team. Cowork is **not** automatically cheaper than single-agent work — it only saves paid quota when bulk execution is offloaded to cheaper/free tiers while flagship brains stay ultra-lean and cache-warm.

## Ironclad Survival Rules (Read First — Non-Negotiable)

1. **Paid-CLI MCP Isolation (`--safe-mode` Mandatory on Headless `claude -p`)**:
   - User-installed plugins/MCP servers (e.g. ElevenLabs, cloud Docs) can silently inject **200+ tool schemas (~400k tokens)** into `claude -p`, burning a 5-hour quota to 100% in minutes.
   - **ALWAYS invoke headless Claude Code with `--safe-mode`** (preserves OAuth login & built-in file tools while disabling third-party MCP/plugins/skills). Never touch the user's global `~/.claude/settings.json` without explicit permission.
   - Pass complex CLI prompts via single-quoted heredoc (`cat << 'EOF' > prompt.txt` + `"$(cat prompt.txt)"`) — NEVER put backticks inside shell double quotes.
2. **Single Warm Session Per Paid Model (`--resume`) + Turn-1 Token Circuit-Breaker**:
   - Prompt cache read costs **~0.1×** while cold cache creation costs **~1.25×**. **NEVER fan out parallel cold `claude -p` or paid `codex exec` windows!**
   - Keep **at most 1 warm session per paid model tier** (`opus`, `sonnet`, `codex`): capture `session_id` on turn 1 (`--output-format json`) and reuse sequentially via `--resume <session_id>` within the 5-minute TTL. Reserve fresh cold sessions strictly for **targeted blind review** of high-risk files.
   - **Turn-1 Circuit-Breaker**: After the very first paid CLI call in a run, inspect its `usage` (`cache_creation_input_tokens`). If a single cold call writes **`> 30,000` cache tokens**, STOP immediately, diagnose what leaked (MCP/plugin/file), and fix it before sending turn 2.
3. **Quality-First, Zero Shortcuts & Unleash Flagship Creative Freedom**:
   - **绝对质量为先、追求低返工率（Quality Over Speed）**: Never rush a half-baked deliverable or cut corners just to tick off a task. Target flagship-grade game feel, visual atmosphere, performance optimization, and zero-defect stability on the first delivery so rework stays near zero.
   - **Pre-Digested Technical Context Packet (Mandatory)**: Antigravity pre-reads big files and hands peers ONLY a compact map (exact line ranges, APIs, coordinate bounds, test contracts, screenshots) so peers use targeted `Read(offset, limit)` instead of blind-reading 100KB files.
   - **Role Division**: Offload repetitive plumbing/tests to `sonnet`/free builders or Antigravity; let **Opus** lead high-leverage aesthetics, visual architecture, 3D atmosphere, UI craft, shaders, and signature interactive moments without artificial throttling.
4. **Coordinator != Aesthetic / Frontend Designer (Never Throttle Opus's Creativity)**:
   - Antigravity is **Coordinator, Pre-Digester, Contract Enforcer & Sole Integrator** — NEVER pre-prescribe visual themes, palettes, rigid box dimensions, minimalist draw-call shackles, or lore unless the user explicitly specified them.
   - Pass **only** verbatim user goals, hard technical invariants (stability/budget ceilings/API contracts), and pre-digested context — give **Opus** full artistic freedom to design and craft genuinely breathtaking, emotionally resonant flagship visuals and UI.
5. **Sole Integrator Lock & Targeted Blind Review**:
   - At most one agent edits the main checkout and commits. Peers write only inside `.cowork-runs/<run-id>/copies/<agent>/`.
   - Blind-review (different agent, fresh read-only session) **high-risk critical modules** (physics, 3D walkable elevation, auth/security, core engine hooks); skip redundant blind reviews on low-risk decor/copy edits to save quota and time.
6. **Quota Hard-Stop, Privacy & Honest Evidence**:
   - Never silently retry after a usage cap; checkpoint `handoff.md` cleanly.
   - Never leak user saves, private photos, credentials, emails, personal home paths, or private LAN/Tailscale IPs to CLIs, logs, or commits. Monitor binds literal `127.0.0.1` only.
   - Attach every verification result to a real check and state explicitly what remains untested on physical devices.

## Compact 5-Step Workflow

1. **Init**: `node <skill-dir>/scripts/cowork-init.mjs <run-id>` (verifies gitignore, records base `HEAD`, scaffolds `.cowork-runs/<run-id>/`). Optional loopback monitor: `monitor-server.mjs --run <run-id> --port 8788` + `chat-bus.mjs`.
2. **Pre-Digest & Freeze Contracts**: Antigravity builds a concise technical map / `contracts.md` and runs `privacy-scan.mjs` before any external CLI call. See [references/dispatch-and-models.md](./references/dispatch-and-models.md).
3. **Isolated Build**: Stage minimal copies under `.cowork-runs/<run-id>/copies/<agent>/`. Dispatch free builders in parallel or **1 warm `--resume` `--safe-mode` paid session** sequentially; verify turn-1 `usage` before continuing.
4. **Targeted Review & Integrate**: Blind-audit high-risk deliverables in a fresh read-only session, close blockers, and integrate into main checkout as sole integrator.
5. **Verify, Deliver & Handoff**: Follow [references/verification-gates.md](./references/verification-gates.md) and [references/delivery-and-ops.md](./references/delivery-and-ops.md). Run `privacy-scan.mjs --staged` before any user-authorized commit.

## Skill Self-Test

```sh
node <skill-dir>/scripts/self-test.mjs
node <skill-dir>/scripts/privacy-scan.mjs <skill-dir>
```
