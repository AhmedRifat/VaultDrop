export const DEPARTMENTS = Object.freeze(["cto", "designer", "backend", "tester", "qa", "deploy", "police"]);
export const DEPARTMENT_MODEL = "gpt-5.6-luna";

export function ensureDepartmentRegistry(state, now = new Date()) {
  const at = now.toISOString();
  state.agents ||= [];
  for (const id of DEPARTMENTS) {
    let agent = state.agents.find((candidate) => candidate.id === id);
    if (!agent) {
      agent = { id, name: id.toUpperCase(), role: id, icon: "•", status: "completed", model: DEPARTMENT_MODEL, description: `${id} department worker`, lastHeartbeat: at, currentTask: "Available" };
      state.agents.push(agent);
    }
    agent.model = DEPARTMENT_MODEL;
    agent.agentId ||= `department-${id}`;
    agent.lifecycle ||= "active";
    agent.threadBinding ||= { threadId: null, hostId: null, responseId: null };
    agent.taskHistory ||= [];
    agent.lastHeartbeat ||= at;
    agent.currentTask ||= "Available";
  }
  return state.agents;
}

export function resolveDepartment(state, department) {
  ensureDepartmentRegistry(state);
  const agent = state.agents.find((candidate) => candidate.id === department);
  if (!agent) throw new Error(`unknown_department:${department}`);
  return agent;
}

export function beginDepartmentTask(state, department, { issueId, description, now = new Date() }) {
  const agent = resolveDepartment(state, department);
  if (["failed", "stuck"].includes(agent.status)) throw new Error(`department_requires_explicit_replacement:${department}`);
  const followUp = Boolean(agent.threadBinding?.threadId);
  const task = { issueId, description, at: now.toISOString(), mode: followUp ? "follow_up" : "initial", threadId: agent.threadBinding?.threadId || null, status: "running" };
  agent.taskHistory.unshift(task);
  agent.taskHistory = agent.taskHistory.slice(0, 50);
  agent.currentTask = description;
  agent.status = "running";
  agent.lastHeartbeat = task.at;
  return { agent, task, followUp };
}

export function bindDepartmentThread(state, department, { threadId, hostId = null, responseId = null, now = new Date() }) {
  const agent = resolveDepartment(state, department);
  agent.threadBinding = { threadId, hostId, responseId };
  agent.lastHeartbeat = now.toISOString();
  const task = agent.taskHistory?.[0];
  if (task) task.threadId = threadId;
  return agent;
}

export function completeDepartmentTask(state, department, { responseId = null, status = "completed", now = new Date() } = {}) {
  const agent = resolveDepartment(state, department);
  agent.status = status;
  agent.currentTask = status === "completed" ? "Available" : agent.currentTask;
  agent.lastHeartbeat = now.toISOString();
  if (responseId) agent.threadBinding.responseId = responseId;
  if (agent.taskHistory?.[0]) Object.assign(agent.taskHistory[0], { status, responseId, completedAt: agent.lastHeartbeat });
  return agent;
}

export function replaceDepartment(state, department, { reason, now = new Date() }) {
  const agent = resolveDepartment(state, department);
  if (!(agent.status === "failed" || agent.status === "stuck")) throw new Error("replacement_requires_failed_or_stuck_worker");
  agent.replacementHistory ||= [];
  agent.replacementHistory.unshift({ oldAgentId: agent.agentId, oldThreadId: agent.threadBinding?.threadId || null, reason, at: now.toISOString() });
  agent.agentId = `department-${department}-${now.getTime()}`;
  agent.threadBinding = { threadId: null, hostId: null };
  agent.status = "completed";
  agent.lifecycle = "active";
  agent.currentTask = "Available";
  agent.lastHeartbeat = now.toISOString();
  return agent;
}
