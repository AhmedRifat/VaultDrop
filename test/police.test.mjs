import test from "node:test";
import assert from "node:assert/strict";
import { createTask, evaluateQaAttempt, markStaleTasks, reconcileTaskUsage, reserveDispatch, transitionTask } from "../lib/police.mjs";
import { beginDepartmentTask, bindDepartmentThread, completeDepartmentTask, ensureDepartmentRegistry, replaceDepartment } from "../lib/department-registry.mjs";

const config = { sessionTokenLimit: 10_000, warningThreshold: 0.2, hardStopThreshold: 0.3 };
const session = () => ({ id: "product-1", tasks: [], usage: { measuredTokens: 0, estimatedTokens: 0, reservedTokens: 0 } });

test("warns at 20% and blocks a dispatch that reaches the 30% hard ceiling", () => {
  const product = session();
  const first = createTask(product, { id: "t1", agentId: "designer", description: "design", reservation: 2_000 });
  assert.deepEqual(reserveDispatch(product, first, config), { allowed: true, warning: true, projectedTokens: 2_000, projectedRatio: 0.2 });
  transitionTask(first, "running");
  reconcileTaskUsage(product, first, { input_tokens: 1_000, output_tokens: 1_000 });

  const second = createTask(product, { id: "t2", agentId: "backend", description: "build", reservation: 1_000 });
  const decision = reserveDispatch(product, second, config);
  assert.equal(decision.allowed, false);
  assert.equal(decision.projectedRatio, 0.3);
  assert.equal(second.status, "paused");
  assert.equal(second.reason, "product_budget_hard_ceiling");
});

test("records real host task usage and releases the reservation", () => {
  const product = session();
  const task = createTask(product, { id: "t1", agentId: "qa", description: "gate", reservation: 1_400 });
  reserveDispatch(product, task, config);
  const result = reconcileTaskUsage(product, task, { input_tokens: 450, output_tokens: 150 });
  assert.deepEqual(result, { tokens: 600, source: "host_task_usage" });
  assert.deepEqual(product.usage, { measuredTokens: 600, estimatedTokens: 0, reservedTokens: 0 });
});

test("fails closed by charging the full reservation when host usage is unavailable", () => {
  const product = session();
  const task = createTask(product, { id: "t1", agentId: "tester", description: "test", reservation: 1_400 });
  reserveDispatch(product, task, config);
  const result = reconcileTaskUsage(product, task, {});
  assert.deepEqual(result, { tokens: 1_400, source: "conservative_reservation" });
  assert.deepEqual(product.usage, { measuredTokens: 0, estimatedTokens: 1_400, reservedTokens: 0 });
});

test("marks only stale running tasks stuck and records Police heartbeat evidence", () => {
  const product = session();
  const stale = createTask(product, { id: "t1", agentId: "backend", description: "build", reservation: 1 }, new Date("2026-01-01T00:00:00Z"));
  const queued = createTask(product, { id: "t2", agentId: "qa", description: "gate", reservation: 1 }, new Date("2026-01-01T00:00:00Z"));
  transitionTask(stale, "running", { now: new Date("2026-01-01T00:00:01Z") });
  const result = markStaleTasks(product, 5_000, new Date("2026-01-01T00:00:07Z"));
  assert.equal(result.length, 1);
  assert.equal(stale.status, "stuck");
  assert.equal(stale.heartbeatEvidence.at(-1).source, "police");
  assert.equal(queued.status, "queued");
});

test("supports the complete control-state vocabulary and rejects unknown states", () => {
  const product = session();
  const task = createTask(product, { id: "t1", agentId: "deploy", description: "release", reservation: 1 });
  for (const status of ["running", "paused", "completed", "failed", "stuck"]) {
    transitionTask(task, status, { source: "test" });
    assert.equal(task.status, status);
  }
  assert.throws(() => transitionTask(task, "idle"), /invalid_task_state:idle/);
});

test("QA pass requires evidence and returns the exact release decision", () => {
  assert.deepEqual(evaluateQaAttempt({ issueId: "VC-1", responsibleAgent: "backend", attempt: 1, result: { pass: true, evidence: ["npm test"] }, evidence: ["resp-1"] }), {
    issueId: "VC-1", attempt: 1, maxAttempts: 2, status: "passed", pass: true, findings: [], evidence: ["resp-1", "npm test"]
  });
  assert.equal(evaluateQaAttempt({ issueId: "VC-1", responsibleAgent: "backend", attempt: 1, result: { pass: true, evidence: [] } }).status, "retry");
});

test("first QA failure returns structured findings to the responsible worker", () => {
  const decision = evaluateQaAttempt({ issueId: "VC-2", responsibleAgent: "backend", attempt: 1, result: { pass: false, findings: ["missing validation"] } });
  assert.deepEqual(decision, { issueId: "VC-2", attempt: 1, maxAttempts: 2, status: "retry", pass: false, findings: ["missing validation"], evidence: [], responsibleAgent: "backend", handoff: { to: "backend", action: "fix_qa_findings", findings: ["missing validation"] }, escalation: null });
});

test("second QA failure blocks and escalates to the founder with no third attempt", () => {
  const decision = evaluateQaAttempt({ issueId: "VC-3", responsibleAgent: "backend", attempt: 2, result: { pass: false, findings: ["regression"], evidence: ["qa-log"] } });
  assert.equal(decision.status, "blocked");
  assert.deepEqual(decision.escalation, { audience: "founder", via: "cto", reason: "qa_failed_twice", findings: ["regression"], evidence: ["qa-log"] });
  assert.throws(() => evaluateQaAttempt({ issueId: "VC-3", responsibleAgent: "backend", attempt: 3, result: { pass: true, evidence: ["late"] } }), /invalid_qa_attempt/);
});

test("persists department identities and reuses the existing thread for follow-up work", () => {
  const office = { agents: [] };
  ensureDepartmentRegistry(office);
  const first = beginDepartmentTask(office, "backend", { issueId: "VC-1", description: "build" });
  bindDepartmentThread(office, "backend", { threadId: "thread-1", hostId: "host-1" });
  completeDepartmentTask(office, "backend", { responseId: "resp-1" });
  const second = beginDepartmentTask(office, "backend", { issueId: "VC-2", description: "follow up" });
  assert.equal(first.agent.agentId, "department-backend");
  assert.equal(second.followUp, true);
  assert.equal(second.task.threadId, "thread-1");
  assert.equal(second.agent.taskHistory.length, 2);
});

test("replacement is explicit and only allowed for failed or stuck workers", () => {
  const office = { agents: [] };
  ensureDepartmentRegistry(office);
  assert.throws(() => replaceDepartment(office, "qa", { reason: "routine" }), /replacement_requires_failed_or_stuck_worker/);
  office.agents.find((agent) => agent.id === "qa").status = "stuck";
  const replacement = replaceDepartment(office, "qa", { reason: "heartbeat_timeout" });
  assert.notEqual(replacement.agentId, "department-qa");
  assert.equal(replacement.threadBinding.threadId, null);
  assert.equal(replacement.replacementHistory[0].reason, "heartbeat_timeout");
});

test("stale workers cannot receive an implicit follow-up", () => {
  const office = { agents: [] };
  ensureDepartmentRegistry(office);
  office.agents.find((agent) => agent.id === "designer").status = "stuck";
  assert.throws(() => beginDepartmentTask(office, "designer", { issueId: "VC-3", description: "retry" }), /department_requires_explicit_replacement/);
});
