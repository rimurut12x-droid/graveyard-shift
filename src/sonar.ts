import { runProc } from "./proc.js";

export type SonarIssue = {
  key: string;
  rule: string;
  severity: string;
  type: string;
  message: string;
  component: string;
  file: string;
  line?: number;
};
export type SonarCounts = { bugs: number; vulnerabilities: number; code_smells: number; security_hotspots: number };
export type SonarGate = { status: string; conditions: unknown[] };
/** `branch` may be a branch name or "pr:N" for pull request N. */
export type Sonar = {
  issues(projectKey: string, branch?: string): Promise<SonarIssue[]>;
  gate(projectKey: string, branch?: string): Promise<SonarGate>;
  counts(projectKey: string, branch?: string): Promise<SonarCounts>;
  lastAnalysis(projectKey: string, branch?: string): Promise<string | undefined>;
};

const PAGE = 500;
/** issues/search refuses to page past 10,000 results. */
export const SEARCH_CAP = 10_000;
const METRICS = ["bugs", "vulnerabilities", "code_smells", "security_hotspots"] as const;

export function createSonar(opts: { token: string; fetch?: typeof fetch; base?: string }): Sonar {
  const doFetch = opts.fetch ?? fetch;
  const base = opts.base ?? "https://sonarcloud.io";

  async function get<T>(path: string, params: Record<string, string | undefined>): Promise<T> {
    const url = new URL(path, base);
    // A "pr:N" ref means the pull request N, not a branch.
    const pr = params.branch?.startsWith("pr:") ? params.branch.slice(3) : undefined;
    if (pr) params = { ...params, branch: undefined, pullRequest: pr };
    for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v);
    const headers: Record<string, string> = opts.token ? { Authorization: `Bearer ${opts.token}` } : {};
    const res = await doFetch(url.toString(), { headers });
    if (!res.ok) throw new Error(`SonarQube ${path} answered ${res.status}`);
    return (await res.json()) as T;
  }

  return {
    async issues(projectKey, branch) {
      const out: SonarIssue[] = [];
      for (let p = 1; ; p++) {
        const page = await get<{ total: number; issues: Omit<SonarIssue, "file">[] }>("/api/issues/search", {
          componentKeys: projectKey,
          resolved: "false",
          ps: String(PAGE),
          p: String(p),
          branch
        });
        for (const i of page.issues) {
          const prefix = `${projectKey}:`;
          const file = i.component.startsWith(prefix) ? i.component.slice(prefix.length) : i.component;
          out.push({ ...i, file });
        }
        if (page.issues.length === 0 || out.length >= page.total || p * PAGE >= SEARCH_CAP) return out;
      }
    },
    async gate(projectKey, branch) {
      const res = await get<{ projectStatus: SonarGate }>("/api/qualitygates/project_status", { projectKey, branch });
      return { status: res.projectStatus.status, conditions: res.projectStatus.conditions ?? [] };
    },
    async counts(projectKey, branch) {
      const res = await get<{ component: { measures: { metric: string; value: string }[] } }>(
        "/api/measures/component",
        { component: projectKey, metricKeys: METRICS.join(","), branch }
      );
      const counts: SonarCounts = { bugs: 0, vulnerabilities: 0, code_smells: 0, security_hotspots: 0 };
      for (const m of res.component.measures) {
        if ((METRICS as readonly string[]).includes(m.metric)) counts[m.metric as keyof SonarCounts] = Number(m.value);
      }
      return counts;
    },
    async lastAnalysis(projectKey, branch) {
      if (branch?.startsWith("pr:")) {
        // project_analyses/search ignores pullRequest; the PR list carries each PR's last analysis.
        const res = await get<{ pullRequests: { key: string; analysisDate?: string }[] }>("/api/project_pull_requests/list", { project: projectKey });
        return res.pullRequests.find((p) => p.key === branch.slice(3))?.analysisDate;
      }
      const res = await get<{ analyses: { date: string }[] }>("/api/project_analyses/search", { project: projectKey, branch, ps: "1" });
      return res.analyses[0]?.date;
    }
  };
}

/** SonarQube Cloud Automatic Analysis runs on push; wait until it has analysed the branch after `since`. */
export async function waitForAnalysis(
  sonar: Pick<Sonar, "lastAnalysis">,
  opts: { projectKey: string; branch: string; since: number; pollMs?: number; timeoutMs?: number }
): Promise<{ ok: boolean; output: string }> {
  const end = Date.now() + (opts.timeoutMs ?? 20 * 60_000);
  for (;;) {
    try {
      const date = await sonar.lastAnalysis(opts.projectKey, opts.branch);
      if (date && Date.parse(date) >= opts.since) return { ok: true, output: `analysed at ${date}` };
    } catch {
      // branch not known yet: keep waiting
    }
    if (Date.now() >= end) return { ok: false, output: "no SonarQube analysis of the branch before the timeout" };
    await new Promise((r) => setTimeout(r, opts.pollMs ?? 30_000));
  }
}

export async function runScan(opts: {
  dir: string;
  projectKey: string;
  org: string;
  branch?: string;
  token: string;
  timeoutMs?: number;
}): Promise<{ ok: boolean; output: string }> {
  const args = [
    "-y",
    "@sonar/scan",
    `-Dsonar.projectKey=${opts.projectKey}`,
    `-Dsonar.organization=${opts.org}`,
    "-Dsonar.host.url=https://sonarcloud.io",
    "-Dsonar.qualitygate.wait=true",
    "-Dsonar.exclusions=**/node_modules/**,**/dist/**,**/coverage/**"
  ];
  if (opts.branch) args.push(`-Dsonar.branch.name=${opts.branch}`);
  // Own process group: a timeout kills npx and the Java scanner under it.
  const r = await runProc("npx", args, {
    cwd: opts.dir,
    env: { ...process.env, SONAR_TOKEN: opts.token },
    timeoutMs: opts.timeoutMs ?? 900_000,
    keep: 8000
  });
  const output = `${r.stdout}\n${r.stderr}`.slice(-8000);
  // A red quality gate makes the scanner exit non-zero, but the analysis itself succeeded.
  const analysed = r.code === 0 || /QUALITY GATE STATUS: (FAILED|ERROR)/i.test(output);
  return { ok: analysed && !r.timedOut, output };
}
