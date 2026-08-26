import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { MODEL_MAP, runAgent as runModelAgent, runtimeStatus } from "./lib/agent-runtime.mjs";
import { beadsBacklog, blockBeadsIssue } from "./lib/beads-runtime.mjs";
import { DEFAULT_BUDGET_POLICY, QA_MAX_ATTEMPTS, createTask, controlledTokens, ensureSessionControl, evaluateQaAttempt, markStaleTasks, reconcileTaskUsage, reserveDispatch, transitionTask } from "./lib/police.mjs";
import { DEPARTMENT_MODEL, ensureDepartmentRegistry, beginDepartmentTask, bindDepartmentThread, completeDepartmentTask } from "./lib/department-registry.mjs";

function loadEnvFile() {
  const envPath = path.join(path.dirname(fileURLToPath(import.meta.url)), ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
  }
}

loadEnvFile();

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(root, "public");
const dataDir = path.join(root, "data");
const statePath = path.join(dataDir, "office.json");
const port = Number(process.env.PORT || 4173);
const clients = new Set();
let workflowRunning = false;

fs.mkdirSync(dataDir, { recursive: true });

function readState() {
  const loaded = JSON.parse(fs.readFileSync(statePath, "utf8"));
  loaded.config.warningThreshold ??= DEFAULT_BUDGET_POLICY.warningThreshold;
  loaded.config.hardStopThreshold ??= DEFAULT_BUDGET_POLICY.hardStopThreshold;
  for (const session of loaded.sessions || []) ensureSessionControl(session);
  if (!(loaded.agents || []).some((agent) => agent.id === "police")) {
    loaded.agents.push({ id: "police", name: "Police", role: "Control and Safety", icon: "⚑", status: "completed", model: "policy", description: "Monitors department states, heartbeat evidence, and per-product dispatch budgets.", lastHeartbeat: new Date().toISOString(), currentTask: "Monitoring controls" });
  }
  ensureDepartmentRegistry(loaded);
  for (const agent of loaded.agents || []) {
    if (agent.status === "working") agent.status = "running";
    if (agent.status === "idle") agent.status = "completed";
    agent.model = DEPARTMENT_MODEL;
  }
  fs.writeFileSync(statePath, JSON.stringify(loaded, null, 2));
  return loaded;
}

let state = readState();

function save() {
  state.updatedAt = new Date().toISOString();
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
}

function id(prefix = "id") {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

function activity(kind, message, details = {}) {
  state.activity.unshift({ id: id("evt"), at: new Date().toISOString(), kind, message, details });
  state.activity = state.activity.slice(0, 80);
  save();
  const packet = `data: ${JSON.stringify({ type: "activity", activity: state.activity[0], state: { ...state, runtime: runtimeStatus() } })}\n\n`;
  for (const client of clients) client.write(packet);
}

async function dashboardState() {
  const coordinationBacklog = await beadsBacklog();
  return { ...state, workflowRunning, usageRatio: usageRatio(), coordinationBacklog, runtime: runtimeStatus() };
}

function estimateTokens(complexity = "medium") {
  return { low: 1400, medium: 2200, high: 3400, critical: 4800 }[complexity] || 2200;
}

function usageRatio() {
  const active = state.sessions.find((session) => ["running", "paused"].includes(session.status));
  return active ? controlledTokens(active) / state.config.sessionTokenLimit : 0;
}

function setAgent(agentId, patch) {
  const agent = state.agents.find((candidate) => candidate.id === agentId);
  if (!agent) return;
  Object.assign(agent, patch, { lastHeartbeat: new Date().toISOString() });
  save();
}

function makeSession(item) {
  const session = {
    id: id("session"),
    backlogId: item.id,
    title: item.title,
    status: "running",
    tabState: "api_session",
    codexThreadId: null,
    tabs: [],
    startedAt: new Date().toISOString(),
    qaAttempts: 0,
    messages: [],
    tasks: [],
    usage: { measuredTokens: 0, estimatedTokens: 0, reservedTokens: 0 }
  };
  state.sessions.unshift(session);
  save();
  return session;
}

async function bridgeThread(session, agentId, task, existingThreadId = null) {
  if (!process.env.CODEX_BRIDGE_URL) return null;
  const base = process.env.CODEX_BRIDGE_URL.replace(/\/$/, "");
  const endpoint = existingThreadId ? `${base}/threads/${encodeURIComponent(existingThreadId)}/messages` : `${base}/threads`;
  const payload = existingThreadId ? { prompt: task, sessionId: session.id } : { title: `${agentId} · ${session.title}`, role: agentId, prompt: task, sessionId: session.id };
  const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const result = await response.json();
  if (!response.ok) throw new Error(`codex_bridge_${response.status}:${result.error || "thread_creation_failed"}`);
  return result.threadId || existingThreadId;
}

async function runRealStep(session, agentId, task, complexity, input, previousResponseId) {
  const reservation = estimateTokens(complexity);
  const agent = state.agents.find((candidate) => candidate.id === agentId);
  const departmentTask = beginDepartmentTask(state, agentId, { issueId: session.backlogId, description: task });
  const controlTask = createTask(session, { id: id("task"), agentId, description: task, reservation });
  const tab = { id: id("tab"), agentId, threadId: null, responseId: null, status: "starting", openedAt: new Date().toISOString(), task };
  session.tabs.push(tab);
  session.messages.push({ at: new Date().toISOString(), from: "cto", agentId, kind: "dispatch", text: task, model: MODEL_MAP[complexity] || MODEL_MAP.medium });
  setAgent(agentId, { status: "queued", currentTask: task, model: MODEL_MAP[complexity] || MODEL_MAP.medium });
  const decision = reserveDispatch(session, controlTask, state.config);
  if (!decision.allowed) {
    state.officeStatus = "paused_by_police";
    session.status = "paused";
    setAgent(agentId, { status: "paused", currentTask: `Budget blocked: ${task}` });
    setAgent("police", { status: "running", currentTask: `Blocked ${agentId} dispatch at the product budget ceiling` });
    activity("police", `Police blocked ${agentId} dispatch and notified the CTO: projected product usage is ${Math.round(decision.projectedRatio * 100)}%, at or above the ${Math.round(state.config.hardStopThreshold * 100)}% hard ceiling.`, { agentId, taskId: controlTask.id, sessionId: session.id, reason: decision.reason, projectedRatio: decision.projectedRatio, projectedTokens: decision.projectedTokens });
    throw new Error("usage_police_product_budget_hard_ceiling");
  }
  if (decision.warning) activity("warning", `Police warning to CTO: ${agentId} dispatch reaches ${Math.round(decision.projectedRatio * 100)}% of this product session budget.`, { agentId, taskId: controlTask.id, sessionId: session.id, projectedRatio: decision.projectedRatio });
  transitionTask(controlTask, "running", { source: "model_request_started" });
  setAgent(agentId, { status: "running", currentTask: task, model: MODEL_MAP[complexity] || MODEL_MAP.medium });
  activity("dispatch", `CTO delegated to ${agent?.name || agentId}; starting a real model session.`, { agentId, responseMode: "responses_api", parentSessionId: session.id });
  let reconciled = false;
  try {
    tab.threadId = await bridgeThread(session, agentId, task, departmentTask.agent.threadBinding?.threadId);
    if (tab.threadId) bindDepartmentThread(state, agentId, { threadId: tab.threadId });
    const result = await runModelAgent({ role: agentId, complexity, input, previousResponseId: previousResponseId || departmentTask.agent.threadBinding?.responseId });
    tab.responseId = result.id;
    tab.status = tab.threadId ? "codex_thread_open" : "api_session";
    session.messages.push({ at: new Date().toISOString(), from: agentId, agentId, kind: "result", responseId: result.id, text: result.text, toolTrace: result.toolTrace });
    session.memory ||= {};
    session.memory[agentId] = result.id;
    const usage = reconcileTaskUsage(session, controlTask, result.usage);
    reconciled = true;
    transitionTask(controlTask, "completed", { source: "model_response_received" });
    activity("progress", `${agent?.name || agentId} returned a real model handoff.`, { agentId, taskId: controlTask.id, responseId: result.id, toolCalls: result.toolTrace.length, usage });
    completeDepartmentTask(state, agentId, { responseId: result.id });
    return result;
  } catch (error) {
    if (!reconciled) reconcileTaskUsage(session, controlTask);
    transitionTask(controlTask, "failed", { source: "model_request_failed", reason: error.message });
    setAgent(agentId, { status: "failed", currentTask: `Failed: ${error.message}` });
    completeDepartmentTask(state, agentId, { status: "failed" });
    activity("police", `Police notified the CTO that ${agent?.name || agentId} failed: ${error.message}.`, { agentId, taskId: controlTask.id, sessionId: session.id, reason: error.message });
    throw error;
  } finally {
    if (controlTask.status === "completed") setAgent(agentId, { status: "completed", currentTask: "Available" });
    save();
  }
}

function backlogForCto() {
  return state.backlog.filter((item) => ["ready", "backlog"].includes(item.status)).map(({ id, title, description, priority, score, complexity, status }) => ({ id, title, description, priority, score, complexity, status }));
}

async function runWorkflow() {
  if (workflowRunning) return;
  if (!runtimeStatus().configured) {
    activity("blocked", "CTO is offline: configure OPENAI_API_KEY before dispatching real work.");
    state.officeStatus = "waiting_for_credentials";
    save();
    return;
  }
  const candidates = backlogForCto();
  if (!candidates.length) {
    activity("system", "The ready queue is empty. CTO is waiting for the next product idea.");
    return;
  }
  workflowRunning = true;
  state.officeStatus = "running";
  let session;
  let item;
  try {
    const selected = [...candidates].sort((a, b) => Number(b.score || 0) - Number(a.score || 0))[0];
    item = state.backlog.find((candidate) => candidate.id === selected.id);
    item.status = "in_progress";
    item.updatedAt = new Date().toISOString();
    session = makeSession(item);
    const ctoPlan = await runRealStep(session, "cto", `Plan and delegate ${item.id}: ${item.title}.`, "high", `Plan this selected product task. Return JSON only with this shape: {"backlogId":"${item.id}","complexity":"low|medium|high|critical","objective":"...","acceptanceCriteria":["..."],"delegation":{"designer":"...","backend":"...","tester":"...","qa":"...","deploy":"..."}}.\n\nPRODUCT TASK:\n${JSON.stringify(selected, null, 2)}`);
    const plan = ctoPlan.json;
    if (plan.backlogId !== item.id) throw new Error("cto_selected_invalid_backlog_item");
    session.complexity = plan.complexity;
    session.plan = plan;
    session.memory = { cto: ctoPlan.id };
    activity("cto", `CTO prioritized ${item.id}: ${item.title} (${plan.complexity} complexity).`, { backlogId: item.id, model: MODEL_MAP[plan.complexity] || MODEL_MAP.medium, responseId: ctoPlan.id });
    session.messages.push({ at: new Date().toISOString(), from: "cto", kind: "plan", responseId: ctoPlan.id, text: ctoPlan.text, toolTrace: ctoPlan.toolTrace });
    const context = () => `PRODUCT TASK: ${item.title}\nDESCRIPTION: ${item.description}\nCTO PLAN:\n${JSON.stringify(plan, null, 2)}\nPRIOR HANDOFFS:\n${JSON.stringify(session.messages.slice(-6), null, 2)}`;
    await runRealStep(session, "designer", plan.delegation?.designer || "Design the product flow and interface contract.", plan.complexity, `${context()}\nReturn JSON only: {"status":"ready|blocked","summary":"...","deliverables":["..."],"risks":["..."]}`);
    await runRealStep(session, "backend", plan.delegation?.backend || "Implement the API and data contract.", plan.complexity, `${context()}\nReturn JSON only: {"status":"ready|blocked","summary":"...","filesChanged":["..."],"evidence":["..."],"risks":["..."]}`);
    await runRealStep(session, "tester", plan.delegation?.tester || "Create and run the automated test plan.", plan.complexity, `${context()}\nReturn JSON only: {"status":"ready|blocked","summary":"...","tests":["..."],"evidence":["..."],"failures":["..."]}`);
    let qaPassed = false;
    const qaMaxAttempts = QA_MAX_ATTEMPTS;
    for (let attempt = 1; attempt <= qaMaxAttempts; attempt += 1) {
      session.qaAttempts = attempt;
      const qa = await runRealStep(session, "qa", `${plan.delegation?.qa || "Run the release gate."} Attempt ${attempt}/${qaMaxAttempts}.`, plan.complexity, `${context()}\nReturn JSON only: {"pass":true|false,"summary":"...","findings":["..."],"evidence":["..."]}`, session.memory.qa);
      const decision = evaluateQaAttempt({ issueId: item.id, responsibleAgent: "backend", attempt, result: qa.json, evidence: [qa.id] });
      session.qaDecisions ||= [];
      session.qaDecisions.push(decision);
      qaPassed = decision.status === "passed";
      if (qaPassed) {
        activity("qa", `${item.id} passed the real QA gate on attempt ${attempt}/${qaMaxAttempts}.`, { backlogId: item.id, attempt, responseId: qa.id, evidence: decision.evidence });
        break;
      }
      activity("qa_failure", decision.status === "retry" ? `${item.id} failed QA attempt 1; CTO returned structured findings to Backend.` : `CTO escalation: ${item.id} failed QA twice and is blocked; founder notification required.`, { backlogId: item.id, attempt, findings: decision.findings, qaDecision: decision });
      if (decision.status === "retry") await runRealStep(session, "backend", `Fix these QA findings before the next gate: ${JSON.stringify(decision.findings)}`, plan.complexity, `${context()}\nQA FINDINGS:\n${JSON.stringify(decision)}\nReturn JSON only: {"status":"ready|blocked","summary":"...","filesChanged":["..."],"evidence":["..."],"risks":["..."]}`, session.memory.backend);
      if (decision.status === "blocked") {
        const beadsReport = await blockBeadsIssue(item.id, decision);
        activity("cto_escalation", `Founder escalation: ${item.id} is blocked after the second QA failure.`, { backlogId: item.id, qaDecision: decision, beadsReport });
      }
    }
    if (!qaPassed) throw new Error("qa_failed_after_two_attempts");
    const deploy = await runRealStep(session, "deploy", plan.delegation?.deploy || "Verify the release handoff.", plan.complexity, `${context()}\nReturn JSON only: {"status":"ready|blocked","deployed":true|false,"summary":"...","evidence":["..."],"risks":["..."]}`);
    if (deploy.json.deployed !== true) throw new Error("deploy_not_confirmed");
    item.status = "done";
    item.updatedAt = new Date().toISOString();
    session.status = "completed";
    session.completedAt = new Date().toISOString();
    activity("complete", `CTO reports: ${item.id} is complete with real agent evidence.`, { backlogId: item.id, sessionId: session.id });
  } catch (error) {
    const policyPause = error.message.startsWith("usage_police_");
    if (item) item.status = policyPause ? "ready" : "blocked";
    if (session) { session.status = policyPause ? "paused" : "blocked"; session.error = error.message; }
    activity("blocked", item ? `CTO reports ${item.id} is blocked: ${error.message}.` : `CTO could not start a real run: ${error.message}.`, { backlogId: item?.id, sessionId: session?.id, error: error.message });
  } finally {
    for (const agent of state.agents) {
      if (["queued", "running"].includes(agent.status)) setAgent(agent.id, { status: "completed", currentTask: agent.id === "police" ? "Monitoring controls" : "Available" });
    }
    if (!state.agents.find((agent) => agent.id === "cto")?.status.match(/failed|paused|stuck/)) setAgent("cto", { status: "completed", currentTask: "Reviewing the product roadmap" });
    workflowRunning = false;
    save();
  }
}

function heartbeat() {
  const now = Date.now();
  const staleAfter = Math.max(15000, state.config.heartbeatMs * 4);
  for (const session of state.sessions.filter((candidate) => candidate.status === "running")) {
    for (const { task, ageMs } of markStaleTasks(session, staleAfter, new Date(now))) {
      const agent = state.agents.find((candidate) => candidate.id === task.agentId);
      if (agent) {
        agent.status = "stuck";
        agent.currentTask = "Heartbeat timeout — needs CTO attention";
        agent.lastHeartbeat = new Date(now).toISOString();
      }
      setAgent("police", { status: "running", currentTask: `Reporting stuck task ${task.id} to CTO` });
      activity("heartbeat", `Police notified the CTO that ${agent?.name || task.agentId} is stuck after missing task heartbeat evidence.`, { agentId: task.agentId, taskId: task.id, sessionId: session.id, ageMs, reason: "heartbeat_timeout" });
    }
  }
  for (const agent of state.agents) {
    const age = now - new Date(agent.lastHeartbeat).getTime();
    if (agent.status === "running" && agent.id !== "police" && age > staleAfter) {
      agent.status = "stuck";
      agent.currentTask = "Heartbeat timeout — needs CTO attention";
      activity("heartbeat", `Police notified the CTO that ${agent.name} missed an agent heartbeat and is marked stuck.`, { agentId: agent.id, age, reason: "heartbeat_timeout" });
    }
  }
  save();
}

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

async function body(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

function serveFile(req, res) {
  const pathname = new URL(req.url, `http://${req.headers.host}`).pathname;
  const requested = pathname === "/" ? "index.html" : pathname.replace(/^\//, "");
  const file = path.resolve(publicDir, requested);
  if (!file.startsWith(path.resolve(publicDir))) return json(res, 403, { error: "forbidden" });
  if (!fs.existsSync(file)) return json(res, 404, { error: "not_found" });
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
  res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (!url.pathname.startsWith("/api/")) return serveFile(req, res);
  if (req.method === "GET" && url.pathname === "/api/state") return json(res, 200, await dashboardState());
  if (req.method === "GET" && url.pathname === "/api/beads") return json(res, 200, await beadsBacklog({ maxAgeMs: 0 }));
  if (req.method === "GET" && url.pathname === "/api/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    res.write(`data: ${JSON.stringify({ type: "snapshot", state: { ...state, runtime: runtimeStatus() } })}\n\n`);
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }
  try {
    if (req.method === "POST" && url.pathname === "/api/ideas") {
      const input = await body(req);
      const title = String(input.title || "Untitled product idea").trim();
      const item = { id: `BL-${String(state.backlog.length + 1).padStart(3, "0")}`, title, description: input.description || "Captured from the founder inbox.", priority: "P1", score: 70, complexity: input.complexity || "medium", status: "ready", qaPassesBeforeSuccess: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      state.backlog.push(item);
      activity("idea", `Founder added ${item.id}: ${item.title}. CTO will prioritize it next.`, { backlogId: item.id });
      return json(res, 201, item);
    }
    if (req.method === "POST" && url.pathname === "/api/orchestrate") {
      runWorkflow();
      return json(res, 202, { accepted: true });
    }
    if (req.method === "POST" && url.pathname === "/api/heartbeat") {
      heartbeat();
      return json(res, 200, { ...state, workflowRunning, usageRatio: usageRatio(), runtime: runtimeStatus() });
    }
    if (req.method === "POST" && url.pathname === "/api/config") {
      const input = await body(req);
      for (const key of ["heartbeatMs", "sessionTokenLimit", "autoDispatch", "codexBridgeEnabled"]) {
        if (input[key] !== undefined) state.config[key] = input[key];
      }
      if (input.qaMaxAttempts !== undefined) state.config.qaMaxAttempts = Math.max(1, Math.min(2, Number(input.qaMaxAttempts) || 1));
      if (input.warningThreshold !== undefined) state.config.warningThreshold = Math.max(0.01, Math.min(DEFAULT_BUDGET_POLICY.warningThreshold, Number(input.warningThreshold) || DEFAULT_BUDGET_POLICY.warningThreshold));
      if (input.hardStopThreshold !== undefined) state.config.hardStopThreshold = Math.max(state.config.warningThreshold, Math.min(DEFAULT_BUDGET_POLICY.hardStopThreshold, Number(input.hardStopThreshold) || DEFAULT_BUDGET_POLICY.hardStopThreshold));
      activity("config", "Office policy updated by the founder.");
      return json(res, 200, state.config);
    }
    const statusMatch = url.pathname.match(/^\/api\/backlog\/([^/]+)\/status$/);
    if (req.method === "POST" && statusMatch) {
      const input = await body(req);
      const item = state.backlog.find((candidate) => candidate.id === statusMatch[1]);
      if (!item) return json(res, 404, { error: "backlog_not_found" });
      item.status = input.status || item.status;
      item.updatedAt = new Date().toISOString();
      activity("backlog", `${item.id} moved to ${item.status}.`, { backlogId: item.id });
      return json(res, 200, item);
    }
    return json(res, 404, { error: "not_found" });
  } catch (error) {
    return json(res, 400, { error: error.message });
  }
});

setInterval(heartbeat, 5000);
server.listen(port, () => console.log(`Virtual Office running at http://localhost:${port}`));
