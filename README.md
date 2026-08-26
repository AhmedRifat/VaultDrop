# Virtual Office · Codex

This is a real model-backed product workstation. It gives the founder one control surface and makes the CTO the single orchestrator for a small delivery team:

- CTO: prioritizes the backlog, decomposes work, delegates, and reports completion or blockage.
- Designer: owns the frontend flow and interface contract.
- Backend: owns APIs, data models, and integration work.
- Tester: creates and runs the automated test plan.
- QA: runs the release gate with a configurable maximum of two attempts.
- Deploy: performs the deployment and smoke-check handoff.
- Police: monitors department health, heartbeats, failures, and the per-product token budget.

## Backlog: Beads

The canonical backlog is Beads (`bd`), not the old demo JSON queue. Beads stores issues, priorities, dependencies, and agent progress in `.beads/`. The current backlog is visible with:

```powershell
$env:DOLT_ROOT_PATH = (Resolve-Path .).Path
bd ready --json
bd list --status=open --json
```

The CTO claims a Beads issue before delegating it, passes the issue ID into every agent prompt, updates it with evidence, and closes it only after QA and deployment evidence are complete. On Windows, `DOLT_ROOT_PATH` keeps Dolt’s local configuration inside this workspace.

## Configure real agents

Copy `.env.example` to `.env` and add an OpenAI API key. The server will not simulate work when the key is missing; it will report that the CTO is offline and leave the backlog unchanged.

```text
OPENAI_API_KEY=your_key_here
```

The server uses the Responses API directly. Every model-backed department is locked to `gpt-5.6-luna` for the current policy period. Each CTO or role-agent response ID is persisted in the session, so follow-up work can continue from the previous model response. Agents also receive workspace tools for listing files, reading files, writing implementation files, and running safe JavaScript syntax checks.

The OpenAI quickstart documents the Responses API for model calls, tools, streaming, and agent workflows: https://platform.openai.com/docs/quickstart/make-your-first-api-request

## Run it

Requires Node.js 18 or newer.

```text
npm run dev
```

Then open http://localhost:4173.

## What is automated

The local control plane persists its state in `data/office.json` and exposes a small API for ideas, orchestration, health checks, policy, and backlog state. The real orchestration loop will:

1. Select the highest-scoring ready item.
2. Ask the real CTO model to select the item, estimate complexity, define acceptance criteria, and delegate.
3. Start a persisted Responses API session for each role.
4. Let Designer → Backend → Tester inspect and modify the workspace through bounded tools.
5. Let QA inspect the evidence and return an explicit pass/fail result.
6. On a QA failure, send the findings back to Backend and retry QA, up to the configured limit.
7. Require Deploy to return deployment evidence before marking the item complete.
8. Mark the backlog item complete only when the evidence supports it, and write a CTO activity report.

The heartbeat checks running task records on a short interval and marks both the task and department stuck when heartbeat evidence ages beyond the expected window. The Police role is a first-class control role (not an implementation department) and records `queued`, `running`, `paused`, `completed`, `failed`, and `stuck` states with timestamped heartbeat evidence. It reports stuck, failed, paused, and policy-blocked work to the CTO.

Each product session has an independent budget ledger. Police reserves estimated tokens before every CTO or department dispatch, warns when projected usage reaches 20%, and blocks the dispatch when it reaches the 30% hard ceiling. Responses API `input_tokens` and `output_tokens` are aggregated across all tool-call turns for real task-level usage. If the host omits those fields or a request fails without returning usage, the full reservation is retained as `conservative_reservation`; this intentionally fails closed and does not claim to measure account-wide Codex usage. The legacy top-level usage fields in existing sample state are not used for dispatch decisions.

The dashboard reads Beads through a read-only `bd list --json` adapter using the workspace-local Dolt root. The backlog view shows issue priority, status, assignee/owner, work notes, and dependency count. The sessions view shows each per-product budget ledger plus task state, task-level usage source, token charge, and last heartbeat. Beads auto-exports `.beads/issues.jsonl`; hosts that prohibit the server from starting a Beads subprocess use that local export as a read-only fallback. The response identifies its source as `bd_live` or `jsonl_export`, and never invents missing backlog data.

Focused policy checks run with:

```text
npm test
```

## Codex desktop tabs

The model-backed workstation works without desktop tabs by using real Responses API sessions. To open actual Codex desktop threads, configure `CODEX_BRIDGE_URL`. The bridge must expose `POST /threads` and return `{ "threadId": "..." }`. A normal local browser server cannot directly invoke Codex desktop’s private thread tools, so this bridge belongs in the Codex app layer.

## Remaining integration work

1. Add a Beads adapter for durable backlog dependencies.
2. Add real repository sandboxing and deploy connectors.
3. Implement the Codex app-side bridge for desktop thread creation and message syncing.
4. Add approval policies for production writes and deployments.
