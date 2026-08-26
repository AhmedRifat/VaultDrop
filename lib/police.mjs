export const TASK_STATES = Object.freeze(["queued", "running", "paused", "completed", "failed", "stuck"]);

export const DEFAULT_BUDGET_POLICY = Object.freeze({
  warningThreshold: 0.2,
  hardStopThreshold: 0.3
});

export const QA_MAX_ATTEMPTS = 2;

function findingsOf(result) {
  return Array.isArray(result?.findings) ? result.findings : [];
}

/** Make the QA decision explicit so orchestration cannot accidentally add a third pass. */
export function evaluateQaAttempt({ issueId, responsibleAgent, attempt, result, evidence = [] }) {
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > QA_MAX_ATTEMPTS) throw new Error("invalid_qa_attempt");
  const pass = result?.pass === true && Array.isArray(result?.evidence) && result.evidence.length > 0;
  const findings = findingsOf(result);
  const qaEvidence = [...evidence, ...(Array.isArray(result?.evidence) ? result.evidence : [])];
  if (pass) return { issueId, attempt, maxAttempts: QA_MAX_ATTEMPTS, status: "passed", pass: true, findings, evidence: qaEvidence };
  const status = attempt === QA_MAX_ATTEMPTS ? "blocked" : "retry";
  return {
    issueId, attempt, maxAttempts: QA_MAX_ATTEMPTS, status, pass: false, findings, evidence: qaEvidence,
    responsibleAgent,
    handoff: status === "retry" ? { to: responsibleAgent, action: "fix_qa_findings", findings } : null,
    escalation: status === "blocked" ? { audience: "founder", via: "cto", reason: "qa_failed_twice", findings, evidence: qaEvidence } : null
  };
}

function nowIso(now) {
  return (now instanceof Date ? now : new Date(now || Date.now())).toISOString();
}

export function ensureSessionControl(session) {
  session.tasks ||= [];
  session.usage ||= { measuredTokens: 0, estimatedTokens: 0, reservedTokens: 0 };
  return session;
}

export function controlledTokens(session) {
  ensureSessionControl(session);
  return session.usage.measuredTokens + session.usage.estimatedTokens + session.usage.reservedTokens;
}

export function createTask(session, { id, agentId, description, reservation }, now = new Date()) {
  ensureSessionControl(session);
  const at = nowIso(now);
  const task = {
    id,
    agentId,
    description,
    status: "queued",
    reservation,
    usageSource: "pending",
    measuredTokens: 0,
    createdAt: at,
    updatedAt: at,
    lastHeartbeat: at,
    heartbeatEvidence: [{ at, source: "dispatch_queue", status: "queued" }]
  };
  session.tasks.push(task);
  return task;
}

export function transitionTask(task, status, { source = "orchestrator", reason, now = new Date() } = {}) {
  if (!TASK_STATES.includes(status)) throw new Error(`invalid_task_state:${status}`);
  const at = nowIso(now);
  task.status = status;
  task.updatedAt = at;
  task.lastHeartbeat = at;
  if (reason) task.reason = reason;
  task.heartbeatEvidence ||= [];
  task.heartbeatEvidence.push({ at, source, status, ...(reason ? { reason } : {}) });
  task.heartbeatEvidence = task.heartbeatEvidence.slice(-20);
  return task;
}

export function reserveDispatch(session, task, config) {
  ensureSessionControl(session);
  const limit = Number(config.sessionTokenLimit);
  if (!Number.isFinite(limit) || limit <= 0) throw new Error("invalid_session_token_limit");
  const projectedTokens = controlledTokens(session) + task.reservation;
  const projectedRatio = projectedTokens / limit;
  if (projectedRatio >= config.hardStopThreshold) {
    transitionTask(task, "paused", { source: "police", reason: "product_budget_hard_ceiling" });
    return { allowed: false, warning: true, projectedTokens, projectedRatio, reason: "product_budget_hard_ceiling" };
  }
  session.usage.reservedTokens += task.reservation;
  return { allowed: true, warning: projectedRatio >= config.warningThreshold, projectedTokens, projectedRatio };
}

export function reconcileTaskUsage(session, task, usage) {
  ensureSessionControl(session);
  session.usage.reservedTokens = Math.max(0, session.usage.reservedTokens - task.reservation);
  const input = Number(usage?.input_tokens);
  const output = Number(usage?.output_tokens);
  if (Number.isFinite(input) && input >= 0 && Number.isFinite(output) && output >= 0 && input + output > 0) {
    const actual = input + output;
    task.measuredTokens = actual;
    task.usageSource = "host_task_usage";
    session.usage.measuredTokens += actual;
    return { tokens: actual, source: task.usageSource };
  }
  task.measuredTokens = task.reservation;
  task.usageSource = "conservative_reservation";
  session.usage.estimatedTokens += task.reservation;
  return { tokens: task.reservation, source: task.usageSource };
}

export function markStaleTasks(session, staleAfterMs, now = new Date()) {
  ensureSessionControl(session);
  const timestamp = new Date(now).getTime();
  const stale = [];
  for (const task of session.tasks) {
    if (task.status !== "running") continue;
    const ageMs = timestamp - new Date(task.lastHeartbeat).getTime();
    if (ageMs > staleAfterMs) {
      transitionTask(task, "stuck", { source: "police", reason: "heartbeat_timeout", now });
      stale.push({ task, ageMs });
    }
  }
  return stale;
}
