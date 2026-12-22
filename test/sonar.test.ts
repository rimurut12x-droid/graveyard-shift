import { describe, expect, it } from "vitest";
import { createSonar, waitForAnalysis } from "../src/sonar.js";

type Call = { url: string; headers: Record<string, string> };

function fakeFetch(handler: (url: URL) => unknown) {
  const calls: Call[] = [];
  const fn = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url: String(input), headers: (init?.headers ?? {}) as Record<string, string> });
    return new Response(JSON.stringify(handler(url)), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fn, calls };
}

const issue = (i: number) => ({
  key: `K${i}`,
  rule: "typescript:S1854",
  severity: "MAJOR",
  type: "CODE_SMELL",
  message: "Remove this useless assignment",
  component: "kintsugi:convex/tools.ts",
  line: i
});

describe("sonar", () => {
  it("issues pages until total", async () => {
    const { fn, calls } = fakeFetch((url) => {
      const p = Number(url.searchParams.get("p"));
      const n = p === 1 ? 500 : 112;
      return { total: 612, issues: Array.from({ length: n }, (_, i) => issue(i + (p - 1) * 500)) };
    });
    const list = await createSonar({ token: "t", fetch: fn }).issues("kintsugi");
    expect(list).toHaveLength(612);
    expect(calls.map((c) => new URL(c.url).searchParams.get("p"))).toEqual(["1", "2"]);
  });

  it("issues stops at the 10,000 result cap of the search API", async () => {
    const { fn, calls } = fakeFetch((url) => {
      const p = Number(url.searchParams.get("p"));
      return { total: 25_000, issues: Array.from({ length: 500 }, (_, i) => issue(i + (p - 1) * 500)) };
    });
    const list = await createSonar({ token: "t", fetch: fn }).issues("kintsugi");
    expect(list).toHaveLength(10_000);
    expect(calls).toHaveLength(20);
  });

  it("issues strips project prefix into file", async () => {
    const { fn } = fakeFetch(() => ({ total: 1, issues: [issue(3)] }));
    const [one] = await createSonar({ token: "t", fetch: fn }).issues("kintsugi");
    expect(one.file).toBe("convex/tools.ts");
    expect(one.line).toBe(3);
  });

  it("gate passes branch param only when given", async () => {
    const { fn, calls } = fakeFetch(() => ({ projectStatus: { status: "OK", conditions: [] } }));
    const sonar = createSonar({ token: "t", fetch: fn });
    expect((await sonar.gate("kintsugi")).status).toBe("OK");
    await sonar.gate("kintsugi", "graveyard-shift/2026-12-22");
    expect(new URL(calls[0].url).searchParams.has("branch")).toBe(false);
    expect(new URL(calls[1].url).searchParams.get("branch")).toBe("graveyard-shift/2026-12-22");
  });

  it("counts reads measures into numbers", async () => {
    const { fn } = fakeFetch(() => ({
      component: {
        measures: [
          { metric: "bugs", value: "2" },
          { metric: "vulnerabilities", value: "0" },
          { metric: "code_smells", value: "41" },
          { metric: "security_hotspots", value: "3" }
        ]
      }
    }));
    expect(await createSonar({ token: "t", fetch: fn }).counts("kintsugi")).toEqual({
      bugs: 2,
      vulnerabilities: 0,
      code_smells: 41,
      security_hotspots: 3
    });
  });

  it("sends bearer token and never puts it in the URL", async () => {
    const { fn, calls } = fakeFetch(() => ({ total: 0, issues: [] }));
    await createSonar({ token: "sqp_secret", fetch: fn }).issues("kintsugi");
    expect(calls[0].headers.Authorization).toBe("Bearer sqp_secret");
    expect(calls[0].url).not.toContain("sqp_secret");
  });

  it("sends no Authorization header without a token (public projects)", async () => {
    const { fn, calls } = fakeFetch(() => ({ total: 0, issues: [] }));
    await createSonar({ token: "", fetch: fn }).issues("kintsugi");
    expect(calls[0].headers.Authorization).toBeUndefined();
  });

  it("throws on a non-200 answer", async () => {
    const fn = (async () => new Response("nope", { status: 401 })) as typeof fetch;
    await expect(createSonar({ token: "t", fetch: fn }).issues("kintsugi")).rejects.toThrow(/401/);
  });

  it("lastAnalysis reads the newest analysis date for a branch", async () => {
    const { fn, calls } = fakeFetch(() => ({ analyses: [{ key: "A1", date: "2026-12-22T20:00:00+0000" }] }));
    expect(await createSonar({ token: "t", fetch: fn }).lastAnalysis("k", "gs/x")).toBe("2026-12-22T20:00:00+0000");
    expect(new URL(calls[0].url).searchParams.get("branch")).toBe("gs/x");
  });

  it("waitForAnalysis resolves once an analysis newer than the push appears", async () => {
    let n = 0;
    const sonar = { lastAnalysis: async () => (++n < 3 ? "2026-12-22T19:00:00+0000" : "2026-12-22T20:05:00+0000") };
    const r = await waitForAnalysis(sonar, { projectKey: "k", branch: "b", since: Date.parse("2026-12-22T20:00:00Z"), pollMs: 1, timeoutMs: 1000 });
    expect(r.ok).toBe(true);
    expect(n).toBe(3);
  });

  it("waitForAnalysis gives up at the timeout", async () => {
    const sonar = { lastAnalysis: async () => undefined };
    const r = await waitForAnalysis(sonar, { projectKey: "k", branch: "b", since: 0, pollMs: 5, timeoutMs: 30 });
    expect(r.ok).toBe(false);
  });

  it("a pr:N ref asks SonarQube for that pull request instead of a branch", async () => {
    const { fn, calls } = fakeFetch(() => ({ projectStatus: { status: "OK", conditions: [] } }));
    await createSonar({ token: "", fetch: fn }).gate("p", "pr:7");
    const u = new URL(calls[0].url);
    expect(u.searchParams.get("pullRequest")).toBe("7");
    expect(u.searchParams.has("branch")).toBe(false);
  });

  it("lastAnalysis of a pull request reads the pull request list", async () => {
    const { fn, calls } = fakeFetch(() => ({ pullRequests: [{ key: "6", analysisDate: "2026-12-22T09:00:00+0000" }, { key: "7", analysisDate: "2026-12-22T10:00:00+0000" }] }));
    const date = await createSonar({ token: "", fetch: fn }).lastAnalysis("p", "pr:7");
    expect(date).toBe("2026-12-22T10:00:00+0000");
    expect(new URL(calls[0].url).pathname).toBe("/api/project_pull_requests/list");
  });
});
