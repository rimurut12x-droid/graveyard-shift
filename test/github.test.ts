import { describe, expect, it } from "vitest";
import { createPrOpener } from "../src/github.js";

type Call = { method: string; url: string; headers: Record<string, string>; body?: unknown };

function fakeFetch(handler: (c: Call) => { status: number; body: unknown }) {
  const calls: Call[] = [];
  const fn = (async (input: string | URL, init?: RequestInit) => {
    const c: Call = {
      method: init?.method ?? "GET",
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body ? JSON.parse(String(init.body)) : undefined
    };
    calls.push(c);
    const r = handler(c);
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fn, calls };
}

describe("github", () => {
  it("opens a pull request from the shift branch into the default branch", async () => {
    const { fn, calls } = fakeFetch((c) =>
      c.method === "GET" ? { status: 200, body: { default_branch: "main" } } : { status: 201, body: { number: 5, html_url: "https://github.com/o/r/pull/5" } }
    );
    const pr = await createPrOpener({ token: "tok", owner: "o", fetch: fn })({ repo: "r", branch: "graveyard-shift/S1", title: "t", body: "b" });
    expect(pr).toEqual({ number: 5, url: "https://github.com/o/r/pull/5" });
    const post = calls.find((c) => c.method === "POST");
    expect(post?.url).toBe("https://api.github.com/repos/o/r/pulls");
    expect(post?.body).toEqual({ title: "t", body: "b", head: "graveyard-shift/S1", base: "main" });
    expect(post?.headers.Authorization).toBe("Bearer tok");
    expect(calls.every((c) => !c.url.includes("tok"))).toBe(true);
  });

  it("reuses the open pull request when one already exists for the branch", async () => {
    const { fn } = fakeFetch((c) => {
      if (c.method === "POST") return { status: 422, body: { message: "Validation Failed", errors: [{ message: "A pull request already exists for o:graveyard-shift/S1." }] } };
      if (c.url.includes("/pulls?")) return { status: 200, body: [{ number: 3, html_url: "https://github.com/o/r/pull/3" }] };
      return { status: 200, body: { default_branch: "main" } };
    });
    const pr = await createPrOpener({ token: "tok", owner: "o", fetch: fn })({ repo: "r", branch: "graveyard-shift/S1", title: "t", body: "b" });
    expect(pr.number).toBe(3);
  });

  it("throws with the status when GitHub refuses", async () => {
    const { fn } = fakeFetch((c) => (c.method === "GET" ? { status: 200, body: { default_branch: "main" } } : { status: 403, body: { message: "Resource not accessible" } }));
    await expect(createPrOpener({ token: "tok", owner: "o", fetch: fn })({ repo: "r", branch: "b", title: "t", body: "b" })).rejects.toThrow(/403/);
  });
});
