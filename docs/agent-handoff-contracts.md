# Agent Handoff Contracts

This contract is the delivery gate for every delegated product task. The CTO owns priority, dependencies, delegation, acceptance decisions, retries, and final reporting. A handoff is incomplete until its required evidence is attached to the owning Beads issue.

## Common handoff envelope

Every role must update its assigned Beads issue with:

- **Issue and owner:** issue ID, role, scope, status, and files owned or changed.
- **Objective and acceptance mapping:** each acceptance criterion mapped to a concrete implementation or verification result.
- **Inputs used:** brief, decisions, dependencies, constraints, and assumptions; identify anything missing.
- **Result:** what was delivered, what remains, and any risks or blockers.
- **Evidence:** exact file paths and line/section references where useful; commands or checks run, their outcome, and relevant output; screenshots, URLs, logs, or test reports when applicable.
- **Next handoff:** receiving role, requested action, and explicit dependency.

The CTO rejects a handoff when the issue ID, ownership, acceptance mapping, changed-file list, or reproducible evidence is missing. “Works” or “tested” without proof is not evidence. Agents must not modify files outside their assigned ownership without CTO approval.

## Role contracts

### CTO

**Inputs:** founder brief, product decisions, acceptance criteria, dependency graph, current Beads state, and role reports.

**Outputs:** prioritized and dependency-aware Beads assignments; each assignment names issue ID, owner, objective, acceptance criteria, dependencies, complexity, budget reservation, and expected evidence; reviewed/rejected handoffs; coordinated retries; and the final delivery report.

**Evidence required:** Beads issue history, linked artifacts, acceptance-criteria traceability, verification results, unresolved-risk decisions, and final checklist completion.

### Designer

**Inputs:** product brief, users and journeys, constraints, acceptance criteria, and relevant technical/security decisions.

**Outputs:** approved UX/UI flow, states (including loading, empty, error, and recovery), responsive/accessibility behavior, content/interaction notes, and exact design artifact paths or links. Flag implementation dependencies and unresolved decisions.

**Evidence required:** artifact/link, annotated states or screen references, and a criterion-by-criterion design traceability table.

### Backend

**Inputs:** approved design/contract, acceptance criteria, data and security constraints, API/deployment assumptions, and dependency decisions.

**Outputs:** implementation, migrations/configuration if authorized, API/schema contract, security and failure behavior, and operator notes. List changed files and compatibility concerns.

**Evidence required:** tests/check commands and results, API examples or contract references, migration/configuration validation, security-relevant checks, and acceptance traceability. Secrets must never be included.

### Tester

**Inputs:** current build, approved requirements/design, acceptance criteria, test data/environment, and known risks.

**Outputs:** reproducible test plan or focused test matrix, executed results, defects with severity/reproduction steps, and a clear pass/conditional-pass/fail recommendation. Do not silently repair application code outside the assigned scope.

**Evidence required:** exact commands/environment, result output or report path, covered criteria, defect references, and retest results for fixes.

### QA

**Inputs:** implementation handoff, Tester evidence, acceptance criteria, risk list, and deployment candidate.

**Outputs:** independent acceptance decision, traceability review, regression/risk assessment, and release recommendation with explicit exceptions. QA has a maximum of **two attempts** per issue. If attempt two fails, QA marks the issue blocked and escalates the exact failure and missing evidence to the founder through the CTO; no third attempt is authorized without founder direction.

**Evidence required:** timestamped attempt 1/2 results, criteria matrix, environment/build identity, defects or exceptions, and final sign-off or escalation record.

### Deploy

**Inputs:** CTO-approved QA sign-off, release candidate identity, deployment plan, environment/configuration requirements, rollback plan, and owner contacts.

**Outputs:** deployed version/environment, migration and smoke-check result, monitoring/rollback status, and post-deploy notes. Report any divergence immediately; do not declare success on a partial deployment.

**Evidence required:** deployment identifier, commands or platform record, smoke-check results, logs/health evidence, rollback readiness, and exact artifacts/configuration changed.

### Police

**Inputs:** every active Beads assignment, owner, budget reservation, status, and heartbeat schedule.

**Outputs:** task monitor with status `queued`, `running`, `paused`, `completed`, `failed`, or `stuck`; last-heartbeat record; budget usage/reservation report; and immediate blocker/escalation notice to the CTO.

**Evidence required:** issue ID, owner, timestamps, last heartbeat, current status, reservation and observed usage (or conservative estimate), blocker text, and escalation time. Police is a control role and does not implement product work.

## Traceability and evidence gate

The CTO maintains a criterion matrix: `criterion → owner → artifact/change → verification evidence → status`. Every criterion must be implemented and independently verified, or be explicitly accepted as an exception by the founder. Evidence must be reproducible from the recorded path, command, build/version, and environment. A missing or stale dependency, unowned file, unexplained failure, or unsupported claim returns the handoff to its owner as incomplete.

## Budget, heartbeat, and stop rules

Before dispatch, Police reserves the task budget and the CTO records it on the Beads issue. The default hard ceiling is 30% of the available product-session budget. At 20%, Police warns the CTO; at 30%, Police pauses new dispatches and never silently exceeds the ceiling. If usage is unavailable, reserve conservatively. Agents stop when their objective/evidence is complete, the reservation is exhausted, or a blocker requires a decision; they report partial work and do not continue past the stop rule.

Each active task reports a heartbeat with status, last completed action, next action, and blocker (if any). Police marks a task `stuck` when the expected heartbeat is missed or progress cannot continue, records the exact condition and timestamp, and alerts the CTO. The CTO coordinates retry, reassignment, pause, or founder escalation.

## CTO final-delivery checklist

- [ ] All work is tied to the correct Beads issue, owner, and dependency state.
- [ ] Every acceptance criterion has an owner, artifact/change, verification evidence, and status.
- [ ] All role handoffs include the common envelope and exact evidence paths.
- [ ] Tester results and QA decision are present; QA attempts are no more than two.
- [ ] Any second QA failure is blocked and escalated to the founder with the exact evidence.
- [ ] Police confirms heartbeats, blockers, reservations, and stop-rule compliance.
- [ ] Deploy evidence includes version/environment, smoke checks, monitoring, and rollback readiness.
- [ ] Open risks, exceptions, and founder decisions are recorded; no unsupported claims remain.
- [ ] The CTO records the final summary and only then closes the Beads issue with an evidence-based reason.
