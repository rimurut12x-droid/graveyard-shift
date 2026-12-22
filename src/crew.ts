import { agent, createOmega, createProviderFromModel, CrewTaskError, defineCrew } from "@future-agi/omega-core";
import type { Crew } from "./pipeline.js";
import type { SonarIssue } from "./sonar.js";

const TRIAGER = [
  "You are the triager on an overnight crew that fixes SonarQube issues in small TypeScript and JavaScript repositories.",
  "Decide whether one issue is safe to fix with a small change inside one file.",
  "Say no (attempt=false) for generated, vendored, minified or fixture files, for issues that need changes in more than one file,",
  "for issues whose fix would change behavior or a public signature, and for anything you are unsure about.",
  "When you say yes, write a short brief for the fixer: what to change and what must stay the same."
].join(" ");

const VERIFIER = [
  "You are the verifier on an overnight crew that fixes SonarQube issues.",
  "The repository's own checks already passed on this change. Your job is to catch what tests miss.",
  "Approve only if the diff resolves the named issue and does nothing else: no behavior change, no renamed exports,",
  "no deleted logic, no unrelated edits, no comments that merely silence the rule. When in doubt, reject."
].join(" ");

const TRIAGE_SCHEMA = {
  type: "object",
  properties: { attempt: { type: "boolean" }, brief: { type: "string" }, reason: { type: "string" } },
  required: ["attempt", "brief", "reason"],
  additionalProperties: false
};
const VERIFY_SCHEMA = {
  type: "object",
  properties: { approve: { type: "boolean" }, reason: { type: "string" } },
  required: ["approve", "reason"],
  additionalProperties: false
};

type StubProvider = { id: string; supports: string[]; generate: (...args: never[]) => Promise<unknown> };

export function createOmegaCrew(opts: { model: string; provider?: StubProvider }): Crew {
  const provider = opts.provider ?? createProviderFromModel(opts.model);
  const model = opts.provider ? opts.provider.id : opts.model;
  const app = createOmega({
    // biome-ignore lint: the stub provider satisfies the runtime contract used in tests
    providers: [provider as never],
    agents: [
      agent({ id: "triager", name: "Triager", instructions: TRIAGER, model }),
      agent({ id: "verifier", name: "Verifier", instructions: VERIFIER, model })
    ]
  });

  const triageCrew = defineCrew({
    app,
    tasks: [
      {
        id: "triage",
        agent: "triager",
        description: [
          "SonarQube issue {key}: rule {rule} ({severity} {type}).",
          "Message: {message}",
          "File: {file}, around line {line}.",
          "Code around the issue (line numbers on the left):",
          "{snippet}"
        ].join("\n"),
        expectedOutput: "JSON: {\"attempt\": boolean, \"brief\": string, \"reason\": string}",
        outputSchema: TRIAGE_SCHEMA,
        maxRetries: 1
      }
    ]
  });

  const verifyCrew = defineCrew({
    app,
    tasks: [
      {
        id: "verify",
        agent: "verifier",
        description: ["SonarQube issue {key}: rule {rule}. Message: {message}", "File: {file}", "Diff:", "{diff}"].join("\n"),
        expectedOutput: "JSON: {\"approve\": boolean, \"reason\": string}",
        outputSchema: VERIFY_SCHEMA,
        maxRetries: 1
      }
    ]
  });

  const inputs = (issue: SonarIssue) => ({
    key: issue.key,
    rule: issue.rule,
    severity: issue.severity,
    type: issue.type,
    message: issue.message,
    file: issue.file,
    line: issue.line ?? "file level"
  });
  const failure = (err: unknown, tag: string) =>
    err instanceof CrewTaskError && err.code === "validation_failed" ? `${tag}_unparseable` : `${tag}_error: ${String((err as Error)?.message ?? err).slice(0, 200)}`;

  return {
    async triage(issue, snippet) {
      try {
        const res = await triageCrew.kickoff({ ...inputs(issue), snippet });
        const out = res.tasks[0].output as { attempt: boolean; brief: string; reason: string };
        return { attempt: out.attempt, brief: out.brief, reason: out.reason };
      } catch (err) {
        return { attempt: false, brief: "", reason: failure(err, "triage") };
      }
    },
    async verify(issue, diff) {
      try {
        const res = await verifyCrew.kickoff({ ...inputs(issue), diff });
        const out = res.tasks[0].output as { approve: boolean; reason: string };
        return { approve: out.approve, reason: out.reason };
      } catch (err) {
        return { approve: false, reason: failure(err, "verify") };
      }
    }
  };
}
