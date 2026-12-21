---
name: tri-agent-cowork
description: >-
  Orchestrate multi-agent collaboration across Antigravity, Claude Code, and Codex CLI
  with isolated working copies, cross-agent read-only blind review, quota-aware model
  tiering, a loopback-only bilingual SSE monitor, and strict privacy scanning. Use when
  the user asks for multi-agent cowork, cross-agent review, or a non-trivial feature
  benefiting from independent implementation and verification. Skip for tiny one-file edits.
---

# Tri-Agent Cowork

Coordinate **Antigravity**, **Claude Code**, and **Codex CLI** as a disciplined engineering team. Keep main-repository writes under one sole integrator, build candidates in isolated copies, blind-review across different agents, and stop cleanly at quota boundaries.

## Core Rules (Non-Negotiable)

1. **Sole Integrator Lock**: Coordination may rotate between sessions, but **at most one agent** edits the main checkout and runs `git commit`. Peers write only inside `.cowork-runs/<run-id>/copies/<agent>/`.
2. **Author != Reviewer (Blind & Read-Only)**: Every major deliverable is reviewed in a **fresh, read-only session** by a different agent before seeing the author's rationale. Record findings, close or explicitly justify every item, and re-verify. Direct fixes by the integrator must be labeled honestly as unreviewed or post-reviewed.
3. **Quota Hard-Stop & Clean Handoff**: Never silently retry after a usage cap. Stop the capped agent immediately, record the last green commit, checkpoint artifacts, and reset time in `handoff.md`, then either pause or hand off to an uncapped peer against the frozen contract.
4. **Minimal Disclosure & Loopback Only**: Never send real user saves, private photos, credentials, emails, personal home paths, or private LAN/Tailscale IPs to CLIs, logs, or commits. Monitor servers bind literal `127.0.0.1` only.
5. **Honest Evidence**: Attach every check result to a specific revision and explicitly list what remains untested (especially real physical devices vs. headless browsers).
6. **User-Ready Delivery & Plain-Language Operation Guide**: Never leave user-facing deliverables buried inside hidden dot-directories (e.g., `.build/`) without surfacing or installing them to a standard visible location (e.g., `/Applications/<App>.app` on macOS). Every shipped milestone must end with a concise, plain-language **"How You Operate It"** checklist (how to launch, configure, use core features, update, and troubleshoot — written for the user, not just file paths and commit hashes). When external paid services, domain registration, or server accounts are needed, navigate to official pages and explain forms clearly while always letting the user complete login, payment, and secrets entry themselves.
7. **Ops & Server Configuration Runbook (Top Priority in Work Logs & PDF Reports)**: Whenever a project involves servers, domains, reverse proxies, TURN/relay services, or desktop packaging, maintain an up-to-date **Ops & Deployment Runbook** recording exact install paths (e.g. `/opt/house`), systemd services, firewall ports, one-line incremental update/restart/health-check commands, and rollback/troubleshooting steps. Store real personal IPs/domains strictly in a git-ignored local runbook (e.g. `.cowork-runs/server-ops-runbook.md`), keep placeholder-only templates in tracked repo docs (e.g. `deploy/*/README.md`), and ALWAYS include a prominent **Server & Deployment Reference** section in every milestone work log and generated PDF summary!
8. **Smart Cost-Aware Model Routing & Cache Discipline (Mandatory Before Every Dispatch)**: Never default blindly to the most expensive model (`opus` / `deepseek-reasoner` / `gpt-6.3-astra`). Before EVERY peer call, classify the subtask and pick the **cheapest model tier that reliably nails it**:
   - **Tiny/mechanical edits, boilerplate tests, factual checks, large-context (>10k tok) blind reviews**: `light` (`sonnet` / `haiku`, `deepseek-chat`, `gpt-6.2-sol`) — NEVER send >10k-token code review packets to `deepseek-reasoner` (risks reasoning-token truncation and wastes quota).
   - **Standard feature engineering, UI wiring, physics/interaction, API/backend endpoints**: `standard` (`sonnet`, `deepseek-chat`, `gpt-6.2-sol`) — saves ~5× quota vs. `opus` with equal or faster engineering turnaround.
   - **Concise (<5k tok) architectural critiques, subtle concurrency/math proofs**: `reasoning` (`deepseek-reasoner`, `sonnet`, `gpt-6.3-astra`).
   - **High-leverage 3D visual art direction, complex multi-room spatial design, editorial PDF typography, or unresolved blockers**: `flagship` (`opus`, `gpt-6.3-astra`) ONLY for the creative/design core, then drop back down to `sonnet`/`deepseek-chat` for wiring, tests, and fixes.
   - **Coordinator Technical Pre-Digest (Mandatory — Never Make Peers Blind-Read Whole Big Files)**: Antigravity holds the repo context and cheap cached reads. Before dispatching ANY peer (especially `opus` / `gpt-6.3-astra`), Antigravity MUST pre-read the relevant files itself and assemble a compact **Technical Context Packet** in the prompt (file map, exact line ranges to touch, existing DOM IDs / CSS variables / API signatures / coordinate bounds, and only the small targeted excerpts actually needed). **Never hand a flagship peer a bare list of 50KB–100KB files and make it burn its 5-hour quota scanning whole files from scratch.**
   - **Zero wasted `flagship` passes & cache reuse**: Verify that the brief is open, accurate, and carries the pre-digested technical context BEFORE invoking a `flagship` model — never cancel and re-dispatch an `opus` pass because of a bad brief. Avoid forcing cold `--no-session-persistence` re-reads on sequential work by the same peer within a run (reserve fresh cold sessions strictly for **independent blind review**, where author-bias isolation is required).
   - When orchestrating with Antigravity, log the chosen model + 1-line reason in `chat-bus.mjs` so quota/cost trade-offs stay transparent to the user.
9. **Coordinator != Aesthetic / Frontend Designer (Strict Role Boundary — Non-Negotiable)**:
   - Antigravity's identity is **Coordinator, Technical Context Pre-Digester, Contract Enforcer, and Sole Integrator** — **NOT** frontend visual designer or art director.
   - Whenever delegating UI, web design, game visuals, character art, color palettes, typography, micro-interactions, or 3D spatial layouts to a creative peer (Claude / Codex / Qoder):
     - **PASS ONLY**: (a) the user's verbatim goals/pain points, (b) a compact **pre-digested technical context packet** (existing DOM IDs, CSS variables, exported functions, geometry/coordinate bounds, exact line ranges, and minimal excerpts so the peer does NOT need to read whole files), and (c) hard technical invariants (zero external deps, existing tests/APIs, doorway/collision clearances, privacy/security rules).
     - **NEVER pre-prescribe** visual themes, color palettes, character designs, naming/lore, layout geometry, or bespoke aesthetic details unless the user explicitly specified them. Pre-defining aesthetics throttles stronger frontend designers, degrades visual quality, and causes expensive rework.
   - If the user asks a peer (e.g. Claude or Codex) to review another peer's (e.g. Qoder's) frontend execution and polish anything subpar, let the reviewing designer edit directly in the isolated copy according to their own aesthetic judgment rather than overriding their taste.

## Standard 5-Step Workflow

### Step 1 — Initialize Run & Check Tools

Run [cowork-init.mjs](./scripts/cowork-init.mjs) from the repository root:

```sh
node <skill-dir>/scripts/cowork-init.mjs <run-id>
```

- Verifies `.cowork-runs/` is git-ignored (warns if not or if tracked files exist), captures the full base `HEAD` SHA, detects local `claude` and `codex` binaries (never installs anything), scaffolds `.cowork-runs/<run-id>/`, and atomically updates `.cowork-runs/current`.
- Never overwrites an existing run directory.

### Step 2 — Optional Loopback Bilingual Monitor

Start [monitor-server.mjs](./scripts/monitor-server.mjs) (strictly `127.0.0.1`, Host-header guarded):

```sh
node <skill-dir>/scripts/monitor-server.mjs --run <run-id> --port 8788
```

Publish bilingual updates (`--zh` summary + English technical `--body` or `--file`) via [chat-bus.mjs](./scripts/chat-bus.mjs):

```sh
node <skill-dir>/scripts/chat-bus.mjs post --run <run-id> \
  --from antigravity --to all --phase "<phase>" --kind decision \
  --title "<title>" --zh "<中文导读>" --body "<concise English note>"
```

Update per-agent status atomically with `status` or stream live CLI JSON output through `pipe` (use `set -o pipefail`). `pipe` automatically redacts sensitive patterns before persisting stream logs and status details; raw capture (`--raw`) is opt-in and must remain strictly inside git-ignored `.cowork-runs/`.

### Step 3 — Freeze Contracts Before Coding

- For architectural or multi-module work, run one short read-only Round 1 design prompt with peers using lightweight models, then write `.cowork-runs/<run-id>/contracts.md` (interfaces, CLI flags, exit codes, invariants, and file ownership).
- See [references/dispatch-and-models.md](./references/dispatch-and-models.md) for concise English CLI dispatch templates, role-first model tiering, and editable [config.example.json](./config.example.json) defaults.
- Run [privacy-scan.mjs](./scripts/privacy-scan.mjs) on every outgoing prompt/packet before invoking any external CLI.

### Step 4 — Isolated Build & Cross-Agent Blind Review

1. Prepare `.cowork-runs/<run-id>/copies/<agent>/` containing only the frozen `contracts.md` and minimal required source excerpts.
2. Dispatch each implementer in a fresh session scoped to its copy. Capture stdout/stderr/replies under `.cowork-runs/<run-id>/agents/<agent>/`.
3. Freeze the candidate diff/files and launch a **different agent** in a **fresh read-only session** with only `contracts.md` + candidate files (withhold author rationale).
4. Record review findings under `.cowork-runs/<run-id>/review/`, close all blockers, and integrate into the main checkout as sole integrator.

### Step 5 — Layered Verification, Privacy Gate & Handoff

Follow [references/verification-gates.md](./references/verification-gates.md):

1. Run syntax/unit/offline tests, native/build checks (if applicable), and serialized browser/visual checks.
2. Run the mandatory pre-commit privacy scan on staged changes:
   ```sh
   node <skill-dir>/scripts/privacy-scan.mjs --staged
   ```
3. Update `.cowork-runs/<run-id>/handoff.md` with base/head revisions, verification counts, deviations from plan, and explicitly untested paths (e.g., physical phone/desktop hardware).
4. Ensure user-facing deliverables (desktop apps, web URLs, deployment scripts) are placed in a visible location, update the local Ops Runbook (`.cowork-runs/server-ops-runbook.md`) and tracked deploy docs whenever server paths/services/commands change, and close the reply (and any PDF summary) with a concrete **Server & Deployment Reference** plus **User Operations Checklist**.
5. Commit only when authorized by the user.

## Skill Self-Test

Verify all bundled scripts on synthetic fixtures (no real agent CLI invocations or external network access; spins up an ephemeral `127.0.0.1` loopback server) and recursively scan the skill directory:

```sh
node <skill-dir>/scripts/self-test.mjs
node <skill-dir>/scripts/privacy-scan.mjs <skill-dir>
```
