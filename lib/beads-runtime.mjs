import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const projectRoot = process.cwd();
let cache = { issues: [], updatedAt: null, error: null, source: null };
let refreshedAt = 0;
let refreshPromise;

function present(issue) {
  return {
    id: issue.id,
    title: issue.title,
    description: issue.description || "",
    acceptanceCriteria: issue.acceptance_criteria || "",
    priority: `P${issue.priority}`,
    status: issue.status,
    assignee: issue.assignee || issue.owner || "unassigned",
    work: issue.notes || issue.design || issue.acceptance_criteria || issue.description || "No work notes recorded.",
    updatedAt: issue.updated_at || issue.created_at,
    dependencies: issue.dependency_count || 0
  };
}

async function refresh() {
  try {
    const { stdout } = await execFileAsync("bd", ["list", "--json"], {
      cwd: projectRoot,
      env: { ...process.env, DOLT_ROOT_PATH: path.resolve(projectRoot) },
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024
    });
    const parsed = JSON.parse(stdout || "[]");
    cache = { issues: parsed.map(present), updatedAt: new Date().toISOString(), error: null, source: "bd_live" };
  } catch (error) {
    const exportPath = path.join(projectRoot, ".beads", "issues.jsonl");
    try {
      const parsed = fs.readFileSync(exportPath, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
      cache = { issues: parsed.map(present), updatedAt: new Date().toISOString(), error: null, source: "jsonl_export", liveReadError: `beads_live_read_failed:${error.message}` };
    } catch (fallbackError) {
      cache = { ...cache, updatedAt: new Date().toISOString(), error: `beads_read_failed:${error.message}; export_fallback_failed:${fallbackError.message}`, source: null };
    }
  } finally {
    refreshedAt = Date.now();
    refreshPromise = null;
  }
  return cache;
}

export async function beadsBacklog({ maxAgeMs = 5_000 } = {}) {
  if (Date.now() - refreshedAt <= maxAgeMs && cache.updatedAt) return cache;
  refreshPromise ||= refresh();
  return refreshPromise;
}

export async function blockBeadsIssue(issueId, qaDecision) {
  if (!issueId) return { ok: false, reason: "missing_issue_id" };
  try {
    const { stdout } = await execFileAsync("bd", ["update", issueId, "--status", "blocked", "--append-notes", JSON.stringify({ type: "qa_escalation", ...qaDecision })], {
      cwd: projectRoot,
      env: { ...process.env, DOLT_ROOT_PATH: path.resolve(projectRoot) },
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024
    });
    return { ok: true, issueId, output: stdout.trim() };
  } catch (error) {
    return { ok: false, issueId, reason: `beads_block_failed:${error.message}` };
  }
}
