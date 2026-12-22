# Delivery, User Operations & Server Ops Reference

Use this checklist during Step 5 (Verify, Deliver & Handoff) whenever a project ships user-facing desktop/web artifacts or involves remote servers.

## 1. User-Ready Delivery & Plain-Language Operation Guide
- Never leave user-facing deliverables buried inside hidden dot-directories (e.g., `.build/`) without installing or surfacing them in a standard visible location (e.g., `/Applications/<App>.app` on macOS, verified with `codesign --verify --deep --strict`).
- Close every shipped milestone with a concise, plain-language **"How You Operate It"** checklist (launch, configure, core interactions, update, troubleshoot) rather than only file paths and commit hashes.
- Whenever external paid services, domain registration, or server accounts are needed, guide the user clearly while always letting the user complete login, payment, and secret entry themselves.

## 2. Ops & Server Configuration Runbook
- Whenever a project involves servers, domains, reverse proxies, TURN/relay services, or desktop packaging, maintain an up-to-date local runbook recording exact install paths (e.g., `/opt/house`), systemd services, firewall ports, one-line incremental update/restart/health-check commands, and rollback steps.
- Store real personal IPs/domains strictly in a git-ignored local file (e.g., `.cowork-runs/server-ops-runbook.md`), keep placeholder-only templates in tracked repo docs (e.g., `deploy/*/README.md`), and include a **Server & Deployment Reference** section in milestone work logs and generated PDF summaries.
