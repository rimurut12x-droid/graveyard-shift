import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SonarIssue } from "../src/sonar.js";
import { fixPrompt, runTirion } from "../src/tirion.js";

const bin = join(import.meta.dirname, "fixtures", "fake-tirion.mjs");
const issue: SonarIssue = {
  key: "K1",
  rule: "typescript:S1854",
  severity: "MAJOR",
  type: "CODE_SMELL",
  message: "Remove this useless assignment to variable \"x\".",
  component: "p:src/a.ts",
  file: "src/a.ts",
  line: 7
};
function dir() {
  const d = mkdtempSync(join(tmpdir(), "gs-tir-"));
  writeFileSync(join(d, "a.ts"), "const x = 1;\n");
  return d;
}
const env = (mode: string) => ({ ...process.env, FAKE_TIRION_MODE: mode });

describe("tirion", () => {
  it("ok run parses final_text and session", async () => {
    const d = dir();
    const r = await runTirion({ dir: d, prompt: "File: a.ts", timeoutS: 20, bin, env: env("edit") });
    expect(r.outcome).toBe("ok");
    expect(r.finalText).toBe("fixed a.ts");
    expect(r.sessionId).toBe("s1");
    expect(readFileSync(join(d, "a.ts"), "utf8")).toContain("// fixed");
  });

  it("exit 75 retries once then ok", async () => {
    const r = await runTirion({ dir: dir(), prompt: "File: a.ts", timeoutS: 20, bin, env: env("lost-once") });
    expect(r.outcome).toBe("ok");
    expect(r.sessionId).toBe("s2");
  });

  it("exit 1 maps to failed", async () => {
    const r = await runTirion({ dir: dir(), prompt: "x", timeoutS: 20, bin, env: env("fail") });
    expect(r.outcome).toBe("failed");
    expect(r.exitCode).toBe(1);
  });

  it("a hung run maps to timeout", async () => {
    const r = await runTirion({ dir: dir(), prompt: "x", timeoutS: 1, bin, env: env("hang") });
    expect(r.outcome).toBe("timeout");
  });

  it("fixPrompt contains rule, file and the change-only-this-file rule", () => {
    const p = fixPrompt(issue, "Drop the dead store.");
    expect(p).toContain("typescript:S1854");
    expect(p).toContain("File: src/a.ts");
    expect(p).toContain("line 7");
    expect(p).toContain("Change only src/a.ts");
    expect(p).toContain("Drop the dead store.");
    expect(p).toMatch(/do not edit tests, package\.json or lockfiles/i);
  });
});
