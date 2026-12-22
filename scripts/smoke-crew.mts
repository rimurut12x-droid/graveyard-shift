// One real triage call through Omega + OpenRouter, to check the crew end to end.
import { loadConfig } from "../src/config.ts";
import { createOmegaCrew } from "../src/crew.ts";
const cfg = loadConfig(process.cwd());
process.env.OPENROUTER_API_KEY ??= cfg.env.OPENROUTER_API_KEY;
const crew = createOmegaCrew({ model: cfg.model });
const issue = { key: "SMOKE-1", rule: "typescript:S1854", severity: "MAJOR", type: "CODE_SMELL", message: 'Remove this useless assignment to variable "x".', component: "p:a.ts", file: "a.ts", line: 1 };
console.log(JSON.stringify(await crew.triage(issue, "    1| let x = 1;\n    2| x = 2;\n    3| export const y = 3;")));
console.log(JSON.stringify(await crew.verify(issue, "-let x = 1;\n-x = 2;\n export const y = 3;")));
