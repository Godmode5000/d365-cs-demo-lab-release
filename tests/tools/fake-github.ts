// Fake GitHub API for gate and provenance tests. Artifacts are plain JSON bytes; the fake extractor returns them.
import { createHash } from "node:crypto";
import type { GitHubApi, RunInfo, EnvironmentInfo } from "../../factory/src/github/api.ts";

export const MAIN_SHA = "1111111111111111111111111111111111111111";
export interface FakeRun { info: RunInfo; artifacts: { id: number; name: string; zip: Buffer; digest?: string; expired?: boolean }[]; deployedTo: string[] }

export function fakeGitHub(o: { private?: boolean; mainSha?: string; mainProtected?: boolean; environments?: Record<string, EnvironmentInfo>; branchPolicies?: Record<string, { name: string; type?: string }[]> } = {}) {
  const runs = new Map<string, FakeRun>();
  const api: GitHubApi & { runs: Map<string, FakeRun>; calls: string[] } = {
    runs, calls: [],
    async repo() { api.calls.push("repo"); return { private: o.private ?? true, visibility: (o.private ?? true) ? "private" : "public" }; },
    async environment(n) { api.calls.push(`env:${n}`); return o.environments?.[n] ?? null; },
    async environmentBranchPolicies(n) { return o.branchPolicies?.[n] ?? []; },
    async branch() { return { commit: { sha: o.mainSha ?? MAIN_SHA }, protected: o.mainProtected ?? false }; },
    async run(id) { const r = runs.get(id); if (!r) throw new Error("run not found"); return r.info; },
    async runArtifacts(id) { return (runs.get(id)?.artifacts ?? []).map(a => ({ id: a.id, name: a.name, expired: !!a.expired, digest: a.digest ?? `sha256:${createHash("sha256").update(a.zip).digest("hex")}` })); },
    async successfulMainRuns(file) {
      api.calls.push(`runs:${file}`);
      return [...runs.values()].map(r => r.info).filter(r => r.path === `.github/workflows/${file}` && r.head_branch === "main" && r.event === "workflow_dispatch" && r.conclusion === "success")
        .sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at));
    },
    async runDeployedToEnvironment(id, env, sha) { const r = runs.get(id); return !!r && r.deployedTo.includes(env) && r.info.head_sha === sha; },
    async downloadArtifact(aid) { for (const r of runs.values()) for (const a of r.artifacts) if (a.id === aid) return a.zip; throw new Error("artifact not found"); },
  };
  return api;
}

let nextArtifact = 100;
/** Registers a successful producing run with one JSON artifact. Overrides allow invalid provenance cases. */
export function addRun(gh: ReturnType<typeof fakeGitHub>, id: string, workflow: { path: string; name: string }, artifactName: string, doc: unknown,
  over: Partial<RunInfo> = {}, art: { name?: string; digest?: string; expired?: boolean; extra?: boolean; zip?: Buffer } = {}, deployedTo = ["development"]) {
  const zip = art.zip ?? Buffer.from(JSON.stringify(doc));
  const artifacts = [{ id: nextArtifact++, name: art.name ?? artifactName, zip, digest: art.digest, expired: art.expired }];
  if (art.extra) artifacts.push({ id: nextArtifact++, name: art.name ?? artifactName, zip, digest: undefined, expired: false });
  gh.runs.set(id, { info: { id: Number(id), path: workflow.path, name: workflow.name, event: "workflow_dispatch", status: "completed", conclusion: "success",
    head_branch: "main", head_sha: MAIN_SHA, created_at: new Date().toISOString(), ...over }, artifacts, deployedTo });
}
export const jsonExtract = async (zip: Buffer) => zip.toString("utf8");
