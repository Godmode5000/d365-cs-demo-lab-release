// Read-only GitHub REST access used by the approval gate and plan provenance checks. GET only (method guard), injected
// so tests can use a fake. Uses the workflow's GITHUB_TOKEN; never writes to GitHub.

export interface RepoInfo { private: boolean; visibility: string }
export interface EnvironmentInfo {
  protection_rules: { type: string; prevent_self_review?: boolean; reviewers?: { type: string; reviewer: { login?: string; slug?: string } }[] }[];
  deployment_branch_policy: { protected_branches: boolean; custom_branch_policies: boolean } | null;
}
export interface BranchInfo { commit: { sha: string }; protected: boolean }
export interface RunInfo { id: number; path: string; name: string; event: string; status: string; conclusion: string | null; head_branch: string; head_sha: string; created_at: string }
export interface ArtifactInfo { id: number; name: string; digest?: string; expired: boolean }

export interface GitHubApi {
  repo(): Promise<RepoInfo>;
  environment(name: string): Promise<EnvironmentInfo | null>;
  environmentBranchPolicies(name: string): Promise<{ name: string; type?: string }[]>;
  branch(name: string): Promise<BranchInfo>;
  run(id: string): Promise<RunInfo>;
  runArtifacts(id: string): Promise<ArtifactInfo[]>;
  /** Successful workflow_dispatch runs of one workflow file on main, newest first (at most 100). */
  successfulMainRuns(workflowFile: string): Promise<RunInfo[]>;
  /** True if a deployment to `environment` at `sha` has a status that links to `runId`. */
  runDeployedToEnvironment(runId: string, environment: string, sha: string): Promise<boolean>;
  downloadArtifact(id: number): Promise<Buffer>;
}

export class GitHubReadOnlyViolation extends Error {}

export function githubApi(repo: string, token: string, fetchFn: typeof fetch = fetch): GitHubApi {
  const base = `https://api.github.com/repos/${repo}`;
  const get = async (path: string, accept = "application/vnd.github+json") => {
    const r = await fetchFn(`${base}${path}`, { method: "GET", headers: { Authorization: `Bearer ${token}`, Accept: accept, "X-GitHub-Api-Version": "2022-11-28" } });
    return r;
  };
  const json = async (path: string, allow404 = false) => {
    const r = await get(path);
    if (allow404 && r.status === 404) return null;
    if (!r.ok) throw new Error(`GitHub API ${path.split("?")[0]} returned ${r.status}`);
    return r.json();
  };
  return {
    repo: async () => { const j: any = await json(""); return { private: j.private, visibility: j.visibility }; },
    environment: async name => (await json(`/environments/${encodeURIComponent(name)}`, true)) as EnvironmentInfo | null,
    environmentBranchPolicies: async name => ((await json(`/environments/${encodeURIComponent(name)}/deployment-branch-policies`, true)) as any)?.branch_policies ?? [],
    branch: async name => (await json(`/branches/${encodeURIComponent(name)}`)) as BranchInfo,
    run: async id => (await json(`/actions/runs/${encodeURIComponent(id)}`)) as RunInfo,
    runArtifacts: async id => (((await json(`/actions/runs/${encodeURIComponent(id)}/artifacts?per_page=100`)) as any).artifacts ?? []) as ArtifactInfo[],
    successfulMainRuns: async file => ((((await json(`/actions/workflows/${encodeURIComponent(file)}/runs?branch=main&event=workflow_dispatch&status=success&per_page=100`)) as any).workflow_runs ?? []) as RunInfo[])
      .sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at)),
    runDeployedToEnvironment: async (runId, environment, sha) => {
      const deps = (await json(`/deployments?environment=${encodeURIComponent(environment)}&sha=${encodeURIComponent(sha)}&per_page=100`)) as any[];
      for (const d of deps) {
        const statuses = (await json(`/deployments/${d.id}/statuses?per_page=100`)) as any[];
        if (statuses.some(s => [s.log_url, s.target_url].some((u: string | undefined) => u?.includes(`/actions/runs/${runId}`)))) return true;
      }
      return false;
    },
    downloadArtifact: async id => {
      const r = await get(`/actions/artifacts/${id}/zip`);
      if (!r.ok) throw new Error(`Artifact download returned ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    },
  };
}
