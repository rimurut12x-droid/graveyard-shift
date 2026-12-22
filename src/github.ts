export type PullRequest = { number: number; url: string };
export type PrOpener = (opts: { repo: string; branch: string; title: string; body: string }) => Promise<PullRequest>;

/** Opens (or finds) the shift's pull request, so SonarQube Cloud Automatic Analysis analyses the shift's changes. */
export function createPrOpener(opts: { token: string; owner: string; fetch?: typeof fetch }): PrOpener {
  const doFetch = opts.fetch ?? fetch;
  const api = "https://api.github.com";
  const headers = {
    Authorization: `Bearer ${opts.token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "graveyard-shift"
  };
  async function call<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
    const res = await doFetch(`${api}${path}`, {
      method,
      headers: body ? { ...headers, "Content-Type": "application/json" } : headers,
      body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, data: (await res.json()) as T };
  }
  return async ({ repo, branch, title, body }) => {
    const base = `/repos/${opts.owner}/${repo}`;
    const info = await call<{ default_branch?: string }>("GET", base);
    if (info.status !== 200 || !info.data.default_branch) throw new Error(`GitHub answered ${info.status} for ${repo}`);
    const made = await call<{ number: number; html_url: string }>("POST", `${base}/pulls`, { title, body, head: branch, base: info.data.default_branch });
    if (made.status === 201) return { number: made.data.number, url: made.data.html_url };
    if (made.status === 422) {
      const q = new URLSearchParams({ head: `${opts.owner}:${branch}`, state: "open" });
      const open = await call<{ number: number; html_url: string }[]>("GET", `${base}/pulls?${q}`);
      const pr = Array.isArray(open.data) ? open.data[0] : undefined;
      if (pr) return { number: pr.number, url: pr.html_url };
    }
    throw new Error(`GitHub answered ${made.status} when opening the pull request for ${repo}`);
  };
}
