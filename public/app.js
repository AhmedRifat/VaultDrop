const $ = (selector) => document.querySelector(selector);
let office;
let backlogFilter = "all";

const api = async (url, options = {}) => {
  const response = await fetch(url, { headers: { "Content-Type": "application/json" }, ...options });
  if (!response.ok) throw new Error((await response.json()).error || "Request failed");
  return response.json();
};

function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.add("show");
  setTimeout(() => node.classList.remove("show"), 3500);
}

function relativeTime(date) {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(date).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  return `${Math.round(seconds / 3600)}h ago`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function departmentFor(agentOrTask) {
  if (!agentOrTask) return "";
  const agent = office?.agents?.find((candidate) => candidate.agentId === agentOrTask.agentId);
  return agentOrTask.specializedDepartment || agentOrTask.department || agentOrTask.role || agent?.specializedDepartment || agent?.department || agent?.role || "";
}

function agentIdentity(agentOrTask, { className = "agent-identity" } = {}) {
  const agentName = agentOrTask?.name || agentOrTask?.agentId || "Unknown agent";
  const department = departmentFor(agentOrTask);
  return `<span class="${className}"><b>${escapeHtml(agentName)}</b>${department ? ` <span class="agent-department">· ${escapeHtml(department)}</span>` : ""}</span>`;
}

function renderOverview() {
  const ready = office.backlog.filter((item) => ["ready", "backlog"].includes(item.status));
  const done = office.backlog.filter((item) => item.status === "done");
  const active = office.agents.filter((agent) => agent.status === "running");
  const ratio = office.usageRatio || 0;
  $("#metric-ready").textContent = ready.length;
  $("#metric-done").textContent = done.length;
  $("#metric-agents").textContent = active.length;
  $("#metric-usage").textContent = `${Math.round(ratio * 100)}%`;
  $("#usage-fill").style.width = `${Math.min(100, ratio * 100)}%`;
  $("#usage-note").textContent = ratio >= office.config.hardStopThreshold ? "dispatch paused" : ratio >= office.config.warningThreshold ? "approaching hard stop" : "budget protected";
  const next = ready.sort((a, b) => b.score - a.score)[0];
  $("#briefing-title").textContent = next ? `${next.id} is lined up for the office.` : "The office is ready for a new idea.";
  $("#briefing-copy").textContent = next ? `${next.title} is the highest-value ready item. CTO will route it through design, backend, tests, QA, and deployment.` : "Send a product idea to the founder inbox and the CTO will prioritize it automatically.";
  $("#priority-list").innerHTML = ready.slice(0, 4).map((item) => `<div class="priority-row"><span class="ticket">${item.id}</span><div><div class="priority-title">${item.title}</div><div class="priority-meta">Score ${item.score} · ${item.complexity} complexity</div></div><span class="pill ${item.status}">${item.status.replace("_", " ")}</span></div>`).join("") || `<div class="empty">No ready work. Add an idea to wake the CTO.</div>`;
  $("#activity-list").innerHTML = office.activity.slice(0, 6).map((event) => `<div class="activity-row"><div class="activity-mark">${event.kind === "complete" ? "✓" : event.kind === "qa_failure" ? "!" : "⌘"}</div><div><p>${event.message}</p><time>${relativeTime(event.at)}</time></div></div>`).join("");
}

function renderBacklog() {
  const beads = office.coordinationBacklog;
  const items = beads?.issues || [];
  const bucket = (status) => {
    if (["closed", "done"].includes(status)) return "done";
    if (["in_progress", "running"].includes(status)) return "in_progress";
    if (["open", "ready", "backlog"].includes(status)) return "ready";
    return status;
  };
  const filtered = items.filter((item) => backlogFilter === "all" || bucket(item.status) === backlogFilter);
  $("#backlog-list").innerHTML = filtered.length ? filtered.map((item) => { const group = bucket(item.status); return `<div class="backlog-item beads-item"><span class="ticket">${item.id}</span><div><strong>${item.title}</strong><p>${item.work}</p><div class="beads-owner">${item.assignee} · ${item.dependencies} dependencies</div></div><span class="complexity">${item.priority}</span><span class="pill ${group}">${item.status.replace("_", " ")}</span></div>`; }).join("") : `<div class="empty">${beads?.error || `No ${backlogFilter === "all" ? "" : `${backlogFilter.replace("_", " ")} `}backlog issues found.`}</div>`;
  document.querySelectorAll(".filter").forEach((button) => {
    const active = button.dataset.filter === backlogFilter;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll(".model-map strong").forEach((node) => { node.textContent = office.runtime?.models?.medium || "gpt-5.6-luna"; });
  const modelNote = document.querySelector(".side-note p");
  if (modelNote) modelNote.textContent = "Every department is locked to gpt-5.6-luna for the current policy period.";
}

function renderAgents() {
  const unhealthy = office.agents.filter((agent) => agent.status === "stuck").length;
  $("#floor-status").textContent = unhealthy ? `${unhealthy} agent needs attention` : "All systems healthy";
  $("#agent-grid").innerHTML = office.agents.map((agent) => `<article class="agent-card"><div class="agent-top"><div class="agent-avatar">${escapeHtml(agent.icon)}</div><span class="agent-status ${escapeHtml(agent.status)}">${escapeHtml(agent.status.replace("_", " "))}</span></div><h3>${agentIdentity(agent)}</h3><div class="role">${escapeHtml(agent.role)}</div><p>${escapeHtml(agent.description)}</p><div class="agent-foot"><span>${escapeHtml(agent.currentTask)}</span><strong>${escapeHtml(agent.model)}</strong></div><div class="agent-meta">${escapeHtml(agent.agentId || "no stable identity")} · ${escapeHtml(agent.threadBinding?.threadId || "no thread binding")}<br>${(agent.taskHistory || []).length} task${(agent.taskHistory || []).length === 1 ? "" : "s"} · heartbeat ${agent.lastHeartbeat ? relativeTime(agent.lastHeartbeat) : "unknown"}</div></article>`).join("");
}

function renderSessions() {
  $("#session-list").innerHTML = office.sessions.length ? office.sessions.map((session) => { const usage = session.usage || {}; return `<article class="session-card"><div><h3>${escapeHtml(session.title)}</h3><p>${session.status === "completed" ? "Delivered and reported by the CTO." : ["blocked", "paused"].includes(session.status) ? `Needs founder attention: ${escapeHtml(session.error || "control policy pause")}.` : "CTO is coordinating this real agent session."}</p><div class="session-meta">${escapeHtml(session.codexThreadId || "Responses API session")} · ${session.qaAttempts || 0}/${office.config.qaMaxAttempts} QA attempts · ${escapeHtml(session.status)} · ${(session.tasks || []).length} controlled tasks</div><div class="session-usage">Measured ${usage.measuredTokens || 0} · conservative ${usage.estimatedTokens || 0} · reserved ${usage.reservedTokens || 0} tokens</div><div class="task-updates">${(session.tasks || []).map((task) => `<div class="task-update">${agentIdentity(task, { className: "task-agent" })}<span class="task-state ${escapeHtml(task.status)}">${escapeHtml(task.status)}</span><span>${task.measuredTokens || task.reservation || 0} tokens · ${escapeHtml(task.usageSource || "pending")}</span><time>${task.lastHeartbeat ? relativeTime(task.lastHeartbeat) : "no heartbeat"}</time></div>`).join("") || `<span class="empty">Historical session—no task-level control records.</span>`}</div></div><button class="open-tab" data-thread="${escapeHtml(session.codexThreadId || session.id)}">View session ↗</button></article>`; }).join("") : `<div class="panel"><p class="empty">No real agent sessions yet. Add an idea and dispatch the CTO.</p></div>`;
}

function renderPolicy() {
  $("#qa-max").value = office.config.qaMaxAttempts;
  $("#qa-value").textContent = `${office.config.qaMaxAttempts} attempt${office.config.qaMaxAttempts === 1 ? "" : "s"}`;
  $("#token-limit").value = office.config.sessionTokenLimit;
  $("#hard-stop").value = Math.round(office.config.hardStopThreshold * 100);
  const bridgeOn = Boolean(office.runtime?.codexBridgeConfigured || office.config.codexBridgeEnabled);
  $("#bridge-status").textContent = bridgeOn ? "ON" : "OFF";
  $("#bridge-status").classList.toggle("on", bridgeOn);
}

function render() {
  renderOverview(); renderBacklog(); renderAgents(); renderSessions(); renderPolicy();
  const stale = office.agents.some((agent) => agent.status === "stuck");
  $("#heartbeat-label").textContent = office.runtime && !office.runtime.configured ? "CTO needs API key" : stale ? "Heartbeat needs attention" : "Heartbeat healthy";
  if (office.runtime && !office.runtime.configured) $("#briefing-copy").textContent = "This workstation is fail-closed until OPENAI_API_KEY is configured. Once connected, the CTO and role agents will use real model sessions and workspace tools.";
}

async function refresh() { office = await api("/api/state"); render(); }

document.addEventListener("click", async (event) => {
  const nav = event.target.closest("[data-view]");
  if (nav) {
    document.querySelectorAll(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.view === nav.dataset.view));
    document.querySelectorAll(".view").forEach((view) => view.classList.toggle("active-view", view.id === nav.dataset.view));
    $("#page-title").textContent = nav.dataset.view === "overview" ? "Good morning, founder." : nav.textContent.trim();
    $("#page-subtitle").textContent = nav.dataset.view === "overview" ? "Your CTO is keeping the product moving." : "The office control plane, in one place.";
  }
  if (event.target.closest("#run-button") || event.target.closest("#briefing-run")) {
    try {
      await api("/api/orchestrate", { method: "POST" });
      toast("CTO accepted the next task and is starting real model sessions.");
      await refresh();
    } catch (error) {
      toast(`CTO could not start: ${error.message}`);
    }
  }
  const filter = event.target.closest(".filter");
  if (filter) {
    backlogFilter = filter.dataset.filter;
    renderBacklog();
  }
  if (event.target.closest("#idea-button")) $("#idea-dialog").showModal();
  const open = event.target.closest(".open-tab");
  if (open) {
    const bridge = office.runtime?.codexBridgeConfigured || office.config.codexBridgeEnabled;
    toast(bridge ? `Opening agent session ${open.dataset.thread}.` : "Desktop tabs are unavailable: configure CODEX_BRIDGE_URL in Office policy first.");
  }
});

$("#idea-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  try {
    await api("/api/ideas", { method: "POST", body: JSON.stringify(Object.fromEntries(form.entries())) });
    $("#idea-dialog").close();
    toast("Idea sent to the CTO backlog.");
    await refresh();
  } catch (error) {
    toast(`Idea was not saved: ${error.message}`);
  }
});

$("#qa-max").addEventListener("input", (event) => { $("#qa-value").textContent = `${event.target.value} attempt${event.target.value === "1" ? "" : "s"}`; });
$("#save-policy").addEventListener("click", async () => {
  try {
    await api("/api/config", { method: "POST", body: JSON.stringify({ qaMaxAttempts: Number($("#qa-max").value), sessionTokenLimit: Number($("#token-limit").value), hardStopThreshold: Number($("#hard-stop").value) / 100 }) });
    toast("Office policy saved."); await refresh();
  } catch (error) {
    toast(`Policy was not saved: ${error.message}`);
  }
});

const stream = new EventSource("/api/events");
stream.onmessage = (event) => { const payload = JSON.parse(event.data); if (payload.state) { const active = payload.state.sessions.find((session) => ["running", "paused"].includes(session.status)); const usage = active?.usage || {}; office = { ...payload.state, coordinationBacklog: office?.coordinationBacklog, usageRatio: ((usage.measuredTokens || 0) + (usage.estimatedTokens || 0) + (usage.reservedTokens || 0)) / payload.state.config.sessionTokenLimit }; render(); } };
refresh();
