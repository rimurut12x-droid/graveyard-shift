import { spawn } from "node:child_process";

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
export type Sonar = {
  issues(projectKey: string, branch?: string): Promise<SonarIssue[]>;
  gate(projectKey: string, branch?: string): Promise<SonarGate>;
  counts(projectKey: string, branch?: string): Promise<SonarCounts>;
};

const PAGE = 500;
const METRICS = ["bugs", "vulnerabilities", "code_smells", "security_hotspots"] as const;

export function createSonar(opts: { token: string; fetch?: typeof fetch; base?: string }): Sonar {
  const doFetch = opts.fetch ?? fetch;
  const base = opts.base ?? "https://sonarcloud.io";

  async function get<T>(path: string, params: Record<string, string | undefined>): Promise<T> {
    const url = new URL(path, base);
    for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v);
    const res = await doFetch(url.toString(), { headers: { Authorization: `Bearer ${opts.token}` } });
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
        if (page.issues.length === 0 || out.length >= page.total) return out;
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
    }
  };
}

export function runScan(opts: {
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
  return new Promise((resolve) => {
    const child = spawn("npx", args, {
      cwd: opts.dir,
      env: { ...process.env, SONAR_TOKEN: opts.token },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    const keep = (b: Buffer) => {
      output = (output + b.toString()).slice(-8000);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const timer = setTimeout(() => child.kill("SIGTERM"), opts.timeoutMs ?? 900_000);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, output });
    });
  });
}
