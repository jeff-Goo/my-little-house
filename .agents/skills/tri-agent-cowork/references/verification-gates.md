# Five-Layer Verification Gates & Honest Reporting

Every milestone must climb the verification pyramid in order. Attach each result to the exact tested Git revision (or candidate directory) and explicitly declare untested paths.

## The Verification Pyramid

| Layer | What It Proves | Typical Command / Artifact |
|---|---|---|
| **L1 · Syntax & Contracts** | Valid syntax, frozen signatures, zero unwanted diffs outside allowed scope | `node --check`, contract regex/export checks, `git status` |
| **L2 · Offline Unit & Synthetic Tests** | Pure logic, edge cases, failure paths without live network or external CLIs | `node scripts/self-test.mjs`, project unit suites |
| **L3 · Native / Compiler Build** | Zero-warning native compilation or typecheck (when applicable) | e.g., `swiftc -warnings-as-errors`, `tsc --noEmit`, `cargo check` |
| **L4 · Headless Browser & Visual Inspection** | Real DOM/WebGL/layout behavior and rendered screenshots inspected by eye | Isolated Chrome profiles; run audio-sensitive suites serially |
| **L5 · Real Physical Device Gate** | Real touch latency, speakers/audio codecs, fullscreen/window compositing, Safari/iOS quirks | Manual checklist signed off by user on actual hardware |

## Mandatory Release Checks

1. **Blind Review Closure**:
   - Every `Blocker` and `Major` finding must be fixed (with a regression test where practical) or explicitly declined with documented reasoning.
   - If post-review edits touch security, parsing, or contracts, re-run the affected tests and note whether the final patch was re-reviewed.
2. **Privacy Scan Gate (Fail-Closed)**:
   - Before CLI dispatch (note: `--staged` does not cover untracked prompt or packet files): `node <skill-dir>/scripts/privacy-scan.mjs <prompt-and-packet-files>`
   - Before Git commit: `node <skill-dir>/scripts/privacy-scan.mjs --staged`
   - Never bypass a finding by weakening rules; replace real paths/IPs/emails with placeholders (`<project>`, `127.0.0.1`, `user@example.com`).
3. **Honest Reporting & Flake Hygiene**:
   - Never claim "all changes blind-reviewed" if small integrator fixes were applied directly; state review coverage accurately.
   - If a test flakes (e.g., headless WebAudio timing), record **both** the initial failure and the isolated rerun rather than erasing history.
   - Headless browser PASS never equals physical device PASS—list untested hardware/OS targets explicitly in `handoff.md`.

## `handoff.md` Minimum Checklist

- Base SHA → Integrated/HEAD SHA
- Summary of deliverables & file list
- Blind-review summary (reviewer agent, findings closed, any unreviewed direct edits)
- Verification matrix (exact commands, pass counts, revisions)
- Privacy scan result (`--staged` exit 0)
- Deviations from plan & quota checkpoints (if any)
- Explicitly untested paths / next-session starting point
