import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const API_URL = "https://api.openai.com/v1/responses";
const root = process.cwd();

export const MODEL_MAP = {
  low: "gpt-5.6-luna",
  medium: "gpt-5.6-luna",
  high: "gpt-5.6-luna",
  critical: "gpt-5.6-luna"
};

export const ROLE_INSTRUCTIONS = {
  cto: "You are the CTO of a real product team. Own prioritization, decomposition, delegation, risk, and truthful reporting. Never claim work is complete unless the evidence in the tool outputs or agent handoffs supports it. Return concise, operational decisions.",
  designer: "You are the frontend designer. Turn the acceptance criteria into a usable flow, interaction contract, component plan, and visual states. Inspect the workspace when useful. Do not claim implementation unless you actually changed files.",
  backend: "You are the backend engineer. Own API contracts, data models, validation, error handling, and implementation. Inspect the workspace before editing. Make changes only inside the workspace and report exact files changed.",
  tester: "You are the test engineer. Derive acceptance tests from the task, inspect existing checks, add or run tests when tools allow it, and report concrete evidence. Do not turn an unexecuted test plan into a pass.",
  qa: "You are the quality gate. Inspect the delivered work and evidence, run available checks, and return pass=false with actionable findings when anything is uncertain or broken. A pass requires evidence.",
  deploy: "You are the deployment engineer. Verify the release candidate, check deployment configuration, and report whether the handoff is ready. Do not claim production deployment unless a real deployment tool is connected and returns success.",
  police: "You are the Police control role. Monitor task states, heartbeat evidence, failures, and the per-product budget. Never perform product implementation. Report exact blockers to the CTO, use host task-level usage only when exposed, and otherwise rely on conservative reservations."
};

export const WORKSPACE_TOOLS = [
  {
    type: "function",
    name: "list_workspace_files",
    description: "List files in the product workspace. Use this before editing unfamiliar areas.",
    parameters: { type: "object", properties: { directory: { type: "string", description: "Relative directory, or . for the workspace root." } }, required: ["directory"], additionalProperties: false }
  },
  {
    type: "function",
    name: "read_workspace_file",
    description: "Read a UTF-8 text file inside the product workspace.",
    parameters: { type: "object", properties: { file: { type: "string", description: "Relative file path." } }, required: ["file"], additionalProperties: false }
  },
  {
    type: "function",
    name: "write_workspace_file",
    description: "Write a UTF-8 text file inside the product workspace. Never delete files. Use only for an implementation that belongs to the assigned task.",
    parameters: { type: "object", properties: { file: { type: "string", description: "Relative file path." }, content: { type: "string", description: "Complete new file content." } }, required: ["file", "content"], additionalProperties: false }
  },
  {
    type: "function",
    name: "run_project_check",
    description: "Run a safe syntax check on a JavaScript or module file in the workspace.",
    parameters: { type: "object", properties: { file: { type: "string", description: "Relative .js or .mjs file path." } }, required: ["file"], additionalProperties: false }
  }
];

function safePath(relativePath) {
  const resolved = path.resolve(root, relativePath || ".");
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) throw new Error("workspace_path_outside_root");
  return resolved;
}

function runCheck(file) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--check", safePath(file)], { cwd: root, windowsHide: true });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.on("error", reject);
    child.on("close", (code) => resolve({ ok: code === 0, code, output: output.trim() }));
  });
}

async function executeTool(name, args) {
  if (name === "list_workspace_files") {
    const directory = safePath(args.directory);
    const entries = fs.readdirSync(directory, { withFileTypes: true }).filter((entry) => !["node_modules", ".git"].includes(entry.name)).map((entry) => `${entry.isDirectory() ? "dir" : "file"}: ${path.relative(root, path.join(directory, entry.name)) || "."}`);
    return { ok: true, entries };
  }
  if (name === "read_workspace_file") {
    const file = safePath(args.file);
    return { ok: true, file: args.file, content: fs.readFileSync(file, "utf8").slice(0, 120000) };
  }
  if (name === "write_workspace_file") {
    const file = safePath(args.file);
    if (path.basename(file) === "office.json") throw new Error("agents_cannot_write_runtime_state_directly");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, String(args.content));
    return { ok: true, file: args.file, bytes: Buffer.byteLength(String(args.content)) };
  }
  if (name === "run_project_check") {
    if (!/[.]m?js$/i.test(args.file)) throw new Error("only_javascript_syntax_checks_are_allowed");
    return runCheck(args.file);
  }
  throw new Error(`unknown_tool:${name}`);
}

function outputText(response) {
  if (typeof response.output_text === "string" && response.output_text.trim()) return response.output_text.trim();
  return (response.output || []).filter((item) => item.type === "message").flatMap((item) => item.content || []).filter((item) => item.type === "output_text").map((item) => item.text).join("\n").trim();
}

function parseJson(text) {
  const fenced = text.match(/```json\s*([\s\S]*?)```/i)?.[1] || text;
  const start = fenced.indexOf("{");
  const end = fenced.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("agent_did_not_return_json");
  return JSON.parse(fenced.slice(start, end + 1));
}

async function request(payload) {
  if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is not configured");
  const response = await fetch(API_URL, { method: "POST", headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const json = await response.json();
  if (!response.ok) throw new Error(`openai_${response.status}:${json.error?.message || "request_failed"}`);
  return json;
}

export async function runAgent({ role, complexity = "medium", input, previousResponseId, tools = WORKSPACE_TOOLS }) {
  const payload = { model: MODEL_MAP[complexity] || MODEL_MAP.medium, store: true, instructions: ROLE_INSTRUCTIONS[role] || ROLE_INSTRUCTIONS.cto, input };
  if (previousResponseId) payload.previous_response_id = previousResponseId;
  if (tools?.length) payload.tools = tools;
  let response = await request(payload);
  const aggregateUsage = { input_tokens: 0, output_tokens: 0 };
  const collectUsage = (usage) => {
    if (Number.isFinite(Number(usage?.input_tokens))) aggregateUsage.input_tokens += Number(usage.input_tokens);
    if (Number.isFinite(Number(usage?.output_tokens))) aggregateUsage.output_tokens += Number(usage.output_tokens);
  };
  collectUsage(response.usage);
  const toolTrace = [];
  for (let turn = 0; turn < 12; turn += 1) {
    const calls = (response.output || []).filter((item) => item.type === "function_call");
    if (!calls.length) break;
    const outputs = [];
    for (const call of calls) {
      try {
        const result = await executeTool(call.name, JSON.parse(call.arguments || "{}"));
        toolTrace.push({ name: call.name, ok: true, result });
        outputs.push({ type: "function_call_output", call_id: call.call_id, output: JSON.stringify(result) });
      } catch (error) {
        const result = { ok: false, error: error.message };
        toolTrace.push({ name: call.name, ok: false, result });
        outputs.push({ type: "function_call_output", call_id: call.call_id, output: JSON.stringify(result) });
      }
    }
    response = await request({ ...payload, previous_response_id: response.id, input: outputs });
    collectUsage(response.usage);
  }
  return { id: response.id, text: outputText(response), json: parseJson(outputText(response)), usage: aggregateUsage, toolTrace };
}

export function runtimeStatus() {
  return { provider: "openai-responses", configured: Boolean(process.env.OPENAI_API_KEY), codexBridgeConfigured: Boolean(process.env.CODEX_BRIDGE_URL), models: MODEL_MAP, taskUsageSignal: "aggregated_response_usage", workspaceTools: WORKSPACE_TOOLS.map((tool) => tool.name) };
}
