# Dispatch Templates & Role-First Model Tiering

Keep CLI prompts short, structured, and in **English** to reduce token burn and avoid accidental personal context leaks. Publish human-readable bilingual summaries (`--zh` + English `--body`/`--file`) to the local `127.0.0.1` monitor so the user can watch and steer in real time.

## 1. Role-First Model Routing

Model IDs evolve over time—keep concrete strings in `config.example.json` (or a project-local `.cowork-runs/config.json`, passed explicitly with `cowork-init.mjs --config <path>`) and route by **role**:

| Role | Tier | Default Mapping | Cost & Quota Guidance |
|---|---|---|---|
| Coordinator & Sole Integrator | Active host agent | Antigravity (or Codex when rotated) | Single writer to main repo; chooses peer tier per subtask |
| Tiny edits, Scaffolding, Tests, Factual Proof, Large-Context (>10k tok) Reviews | `light` | Claude `sonnet` (or `haiku` for trivial tasks) / DeepSeek `deepseek-chat` / Codex `gpt-6.2-sol` | Default workhorse (~5× cheaper than `opus`); avoids reasoner truncation on big diffs |
| Standard Feature Engineering, Physics, UI & Backend Wiring | `standard` | Claude `sonnet` / DeepSeek `deepseek-chat` / Codex `gpt-6.2-sol` | Use for 80% of implementation work; only escalate if stuck |
| Concise (<5k tok) Architectural Critique, Math/Concurrency Proofs & Blind Review | `blindReview` | Different agent from author: DeepSeek `deepseek-reasoner` (<5k tok) or `deepseek-chat` (>10k tok) / Codex `gpt-6.3-astra` / Claude `sonnet` | One bounded pass per slice; match packet size to model |
| Core 3D Visual Art, Spatial Aesthetics, Editorial Layout, Unresolved Blockers | `flagship` | Claude `opus` (or Codex `gpt-6.3-astra`) | Reserve strictly for high-taste creative/architectural leaps |

### Pre-Dispatch Model Selection Rule (Antigravity Coordinator Checklist)

Before invoking any peer CLI or API, pick the **lowest sufficient tier** and verify the brief:
1. **Role boundary & Technical Pre-Digest check**: Have YOU (Antigravity) already pre-read the relevant files and distilled a compact **Technical Context Packet** (existing DOM IDs, CSS tokens, exported hooks, coordinate bounds, exact line ranges, minimal excerpts) so the peer does NOT burn quota reading whole 50KB–100KB files? And have you stripped out any self-invented color palettes, themes, character concepts, or layout prescriptions? (Pre-digest technical facts; leave aesthetics 100% open.)
2. **Tier check**: Does the task truly require bespoke artistic taste, deep cross-file architecture invention, or resolving a blocker a lighter model failed on? If **no**, do **NOT** use `opus` — dispatch `sonnet` or `deepseek-chat`.
3. **Packet size & cache check**: Is the prompt packet **>10,000 tokens** (e.g., full candidate file + diffs for blind review)? If **yes**, use `deepseek-chat` (or `sonnet`), **NOT** `deepseek-reasoner` (which can exhaust output tokens in `reasoning_content`). Point peers to exact line ranges on large files (>30KB) and avoid unnecessary cold `--no-session-persistence` re-reads on sequential work by the same peer (keep cold sessions strictly for independent blind review).
4. Always state `(model: <id>, reason: <short cost/fit rationale>)` in the monitor dispatch summary.

### Quota Exhaustion & Handoff Protocol

1. **Detect & Hard-Stop**: If a CLI reports a rate/window cap, stop dispatching to that agent immediately—no retry loops.
2. **Checkpoint**: Record in `.cowork-runs/<run-id>/handoff.md`:
   - Current `HEAD` SHA and last green test run
   - Which artifacts in `copies/<agent>/` are complete vs. partial
   - Reported quota reset time (with timezone)
3. **Choose Pause vs. Handoff**:
   - **Takeover allowed** only when a concrete frozen checkpoint exists (e.g., a finished module ready for wiring/review) and the user or plan permits peer continuation.
   - **Pause** when the remaining work depends on the capped agent's bounded mandate (e.g., aesthetic direction) or when peer quota should be conserved.

### Overnight / Bounded Mandate Delegation

When the user delegates decisions while away (e.g., visual taste or polish):
- Write explicit **scope boundaries** in `brief.md` (allowed files, forbidden schema/layout changes, max rounds).
- Defer any scope expansion, destructive migration, or irreversible external action until the user returns.

---

## 2. CLI Invocation Patterns

Run these commands from the **repository root** (`REPO_ROOT="$PWD"`). Set `CLAUDE_BIN` and `CODEX_BIN` from the JSON output of `cowork-init.mjs` (or your environment). Always run `privacy-scan.mjs` on the prompt file before invoking a CLI. Use `set -o pipefail` when piping into `chat-bus.mjs pipe`.

### Claude Code (Read-Only Design or Blind Review)

Use `--tools "Read"` together with `--permission-mode dontAsk --allowedTools "Read"` so Write/Edit/Bash are genuinely unavailable:

```sh
mkdir -p ".cowork-runs/$RUN_ID/agents/claude"
"$CLAUDE_BIN" -p --model sonnet \
  --tools "Read" \
  --permission-mode dontAsk \
  --allowedTools "Read" \
  --output-format text \
  < ".cowork-runs/$RUN_ID/agents/claude/prompt.txt" \
  > ".cowork-runs/$RUN_ID/agents/claude/reply.md" \
  2> ".cowork-runs/$RUN_ID/agents/claude/stderr.log"
```

### Claude Code (Isolated Working Copy Build)

> **Security note**: Passing `Bash` with `--permission-mode bypassPermissions` grants full shell access, not an OS sandbox. Scope instructions strictly to `.cowork-runs/$RUN_ID/copies/claude/` and always verify `git status` in the main checkout afterwards.

```sh
mkdir -p ".cowork-runs/$RUN_ID/agents/claude" ".cowork-runs/$RUN_ID/copies/claude"
"$CLAUDE_BIN" -p --model sonnet \
  --permission-mode bypassPermissions \
  --tools "Read,Write,Edit,Bash" \
  --allowedTools "Read,Write,Edit,Bash" \
  --output-format text \
  < ".cowork-runs/$RUN_ID/agents/claude/impl-prompt.txt" \
  > ".cowork-runs/$RUN_ID/agents/claude/impl-reply.md" \
  2> ".cowork-runs/$RUN_ID/agents/claude/impl.err"
```

### Codex CLI (Read-Only Design or Blind Review)

```sh
mkdir -p ".cowork-runs/$RUN_ID/review"
"$CODEX_BIN" exec -m gpt-6.3-astra -s read-only \
  -C "$REPO_ROOT" \
  -o ".cowork-runs/$RUN_ID/review/codex-blind.md" - \
  < ".cowork-runs/$RUN_ID/review/codex-blind-prompt.txt" \
  > ".cowork-runs/$RUN_ID/review/codex-blind.stdout" \
  2> ".cowork-runs/$RUN_ID/review/codex-blind.err"
```

### Codex CLI (Isolated Working Copy Build)

Copy `contracts.md` (and any minimal required input files) into `copies/codex/` first so Codex's `workspace-write` sandbox stays strictly confined to `copies/codex/` without granting write access to the parent run directory:

```sh
mkdir -p ".cowork-runs/$RUN_ID/agents/codex" ".cowork-runs/$RUN_ID/copies/codex"
cp ".cowork-runs/$RUN_ID/contracts.md" ".cowork-runs/$RUN_ID/copies/codex/contracts.md"
"$CODEX_BIN" exec -m gpt-6.2-sol -s workspace-write \
  -C "$REPO_ROOT/.cowork-runs/$RUN_ID/copies/codex" \
  -o ".cowork-runs/$RUN_ID/agents/codex/impl-reply.md" - \
  < ".cowork-runs/$RUN_ID/agents/codex/impl-prompt.txt" \
  > ".cowork-runs/$RUN_ID/agents/codex/impl.stdout" \
  2> ".cowork-runs/$RUN_ID/agents/codex/impl.err"
```

### DeepSeek API (Text-Only Design, Blind Review, or Isolated `@@FILE` Build)

When Codex CLI is quota-capped, use [deepseek-exec.mjs](../scripts/deepseek-exec.mjs) as a text-only third peer. Store `DEEPSEEK_API_KEY` strictly outside the repository (environment variable or `~/.config/cowork/secrets.env` with `chmod 600`). The script enforces `privacy-scan.mjs` before every API request and jails optional `--extract-dir` outputs strictly inside `copies/deepseek/`:

```sh
mkdir -p ".cowork-runs/$RUN_ID/review"
node <skill-dir>/scripts/deepseek-exec.mjs \
  --model deepseek-reasoner \
  --prompt ".cowork-runs/$RUN_ID/review/deepseek-blind-prompt.txt" \
  --out ".cowork-runs/$RUN_ID/review/deepseek-blind.md"
```

### Streaming Live Activity to the Monitor

Raw stream files (`--raw`) may contain unredacted tool output and are opt-in; keep them strictly inside git-ignored `.cowork-runs/` and never commit them:

```sh
set -o pipefail
mkdir -p ".cowork-runs/$RUN_ID/agents/codex"
"$CODEX_BIN" exec --json -m gpt-6.2-sol -s read-only -C "$REPO_ROOT" - \
  < ".cowork-runs/$RUN_ID/agents/codex/prompt.txt" \
  | node <skill-dir>/scripts/chat-bus.mjs pipe --run "$RUN_ID" \
      --agent codex --phase "review" \
      --raw ".cowork-runs/$RUN_ID/agents/codex/raw.jsonl"
```

---

## 3. Compact Prompt Skeletons

### Round-1 Design Prompt

```text
Base revision: <SHA>. Read-only — do NOT edit files.
Goal: <1-2 sentences>.
Review only: <minimal file list>.
Reply in <350 words:
1. Structure / ownership adjustments.
2. Edge cases and failure modes the contract must catch.
3. Suggested implementation vs. blind-review split.
```

### Isolated Implementation Prompt

```text
Work ONLY inside <repo>/.cowork-runs/<run-id>/copies/<agent>/.
Read ONLY: contracts.md (+ listed reference files).
Deliverables: <exact relative paths>.
Constraints: <runtime, zero-deps, zero hardcoded paths, syntax/test check>.
Reply concisely with created files, contract points met, and caveats.
```

### Cross-Agent Blind Review Prompt

```text
Fresh read-only blind review. Do NOT edit files.
Author rationale is intentionally withheld.
Read ONLY:
1. contracts.md
2. Candidate files: <exact paths>
Check against contracts, edge cases, security/privacy, and test gaps.
Classify findings as Blocker / Major / Minor with exact file:line citations.
```
