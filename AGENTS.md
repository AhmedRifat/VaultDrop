# Agent operating rules

This project uses Beads (`bd`) as the canonical backlog and coordination memory.

## Beads workflow

On Windows, run Beads with the project-local Dolt root first:

```powershell
$env:DOLT_ROOT_PATH = (Resolve-Path .).Path
bd prime
```

Before starting work:

```powershell
bd ready --json
bd show <issue-id> --json
bd update <issue-id> --claim
```

Every agent must work from a Beads issue ID. Update the issue with meaningful progress, evidence, blockers, and files changed. Do not use markdown TODO lists as a second backlog.

## CTO operating boundary

The founder communicates with the CTO only. The CTO must plan the workload, prioritize Beads, assign each implementation or verification task to the dedicated expert role, collect evidence, coordinate retries, and deliver the final report. The CTO should not directly implement Designer, Backend, Tester, QA, or Deploy work unless the founder explicitly requests direct implementation or the dedicated worker is unavailable and the exception is reported. Every delegated task must identify its Beads issue ID, owner, objective, acceptance criteria, dependencies, complexity, budget reservation, and expected evidence.

Before declaring work complete:

```powershell
bd show <issue-id> --json
bd close <issue-id> --reason="Implemented and verified: <evidence>"
```

The CTO owns priority, dependencies, delegation, QA retries, and final reporting. Designer, Backend, Tester, QA, Deploy, and Police agents must return evidence to the CTO. QA may run at most two attempts; a second failure blocks the issue and is reported to the founder.

## Persistent specialist registry

Reuse these workers for future product sessions instead of creating replacements:

- Backend / orchestration: Mendel (`01a03cd2-ccae-7c41-9d45-130c21514d29`)
- Frontend / design: Bernoulli (`01a03cd6-d31c-7070-831a-9df98d2001b8`)
- Tester / QA: Parfit (`01a03cf7-7870-7841-a19b-f15c44db2979`)
- Deploy: Kuhn (`01a03d0a-832c-7ed3-892d-a52e8a5bddd4`)

All persistent department workers use `gpt-5.6-luna` for this product unless the founder explicitly changes the policy. Keep persistent workers open after completing an issue so the CTO can send the next scoped Beads assignment to the same specialist.

## Police policy

Police is a control role, not an implementation department. It monitors every task as `queued`, `running`, `paused`, `completed`, `failed`, or `stuck`, records the last heartbeat, and reports the exact blocker to the CTO.

Each product session has a token budget. The default hard ceiling is 30% of the available session budget. Police must:

- reserve budget before dispatching a new task;
- record task-level usage when the host exposes it;
- use conservative reservations when usage is unavailable;
- warn at 20%, pause new dispatches at 30%, and never silently exceed the ceiling;
- notify the CTO when an agent is stuck, failed, paused, or blocked by policy.
