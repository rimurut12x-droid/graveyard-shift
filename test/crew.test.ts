import { describe, expect, it } from "vitest";
import { createOmegaCrew } from "../src/crew.js";
import type { SonarIssue } from "../src/sonar.js";

const issue: SonarIssue = {
  key: "K1",
  rule: "typescript:S1854",
  severity: "MAJOR",
  type: "CODE_SMELL",
  message: "Remove this useless assignment",
  component: "p:src/a.ts",
  file: "src/a.ts",
  line: 2
};

function stub(replies: string[]) {
  const prompts: string[] = [];
  let i = 0;
  const provider = {
    id: "stub",
    supports: ["text"],
    generate: async (req: { messages?: { content?: unknown }[] }) => {
      prompts.push(JSON.stringify(req.messages ?? []));
      return { content: replies[Math.min(i++, replies.length - 1)] };
    }
  };
  return { provider, prompts };
}

describe("crew", () => {
  it("valid triage JSON is returned as-is", async () => {
    const { provider, prompts } = stub(['{"attempt":true,"brief":"Remove the dead store to x.","reason":"local fix"}']);
    const crew = createOmegaCrew({ model: "stub", provider });
    expect(await crew.triage(issue, "    1| let x = 1;")).toEqual({
      attempt: true,
      brief: "Remove the dead store to x.",
      reason: "local fix"
    });
    expect(prompts[0]).toContain("typescript:S1854");
    expect(prompts[0]).toContain("let x = 1;");
  });

  it("unparseable triage reply means do not attempt", async () => {
    const { provider } = stub(["sure, I will fix it"]);
    const out = await createOmegaCrew({ model: "stub", provider }).triage(issue, "x");
    expect(out.attempt).toBe(false);
    expect(out.reason).toBe("triage_unparseable");
  });

  it("valid verify JSON is returned as-is", async () => {
    const { provider } = stub(['{"approve":true,"reason":"only removes the dead store"}']);
    expect(await createOmegaCrew({ model: "stub", provider }).verify(issue, "-x = 2;")).toEqual({
      approve: true,
      reason: "only removes the dead store"
    });
  });

  it("unparseable verify reply means reject", async () => {
    const { provider } = stub(["looks fine to me"]);
    const out = await createOmegaCrew({ model: "stub", provider }).verify(issue, "-x = 2;");
    expect(out).toEqual({ approve: false, reason: "verify_unparseable" });
  });

  it("a provider error means reject, not crash", async () => {
    const provider = { id: "stub", supports: ["text"], generate: async () => { throw new Error("429"); } };
    const out = await createOmegaCrew({ model: "stub", provider }).verify(issue, "d");
    expect(out.approve).toBe(false);
  });
});
