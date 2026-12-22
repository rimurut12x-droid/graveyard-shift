import { mkdtempSync, appendFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createLog } from "../src/log.js";

const tmp = () => mkdtempSync(join(tmpdir(), "gs-log-"));

describe("log", () => {
  it("log appends one JSON line per event with a UTC ts", () => {
    const path = join(tmp(), "a", "log.jsonl");
    const log = createLog(path, []);
    log.append({ type: "one" });
    log.append({ type: "two", n: 2 });
    const lines = readFileSync(path, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]);
    expect(first.type).toBe("one");
    expect(first.ts).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  });

  it("log redacts secrets anywhere in the event", () => {
    const path = join(tmp(), "log.jsonl");
    createLog(path, ["sk-or-123"]).append({ type: "x", out: "key=sk-or-123 ok", nested: { a: ["sk-or-123"] } });
    const text = readFileSync(path, "utf8");
    expect(text).not.toContain("sk-or-123");
    expect(text).toContain("[redacted]");
  });

  it("ignores empty secrets", () => {
    const path = join(tmp(), "log.jsonl");
    createLog(path, ["", "   "]).append({ type: "x", out: "hello" });
    expect(JSON.parse(readFileSync(path, "utf8")).out).toBe("hello");
  });

  it("read skips a torn last line", () => {
    const path = join(tmp(), "log.jsonl");
    const log = createLog(path, []);
    log.append({ type: "ok" });
    appendFileSync(path, '{"type":"tor');
    expect(log.read().map((e) => e.type)).toEqual(["ok"]);
  });
});
