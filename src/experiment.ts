#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { DeepSeekProvider } from "./llm.js";
import { Orchestrator } from "./orchestrator.js";
import { runOneShotBaseline } from "./baseline.js";
import { runBatchCitl } from "./batch-citl.js";
import { runReactiveAgent } from "./reactive-agent.js";

interface ExperimentRow {
  promptName: string;
  strategy: "baseline-one-shot" | "reactive-agent" | "citl-batch" | "citl-filewise";
  internalClean: boolean;
  externalClean: boolean;
  internalErrors: number;
  externalErrors: number;
  revisionCycles: number;
  compilerPasses: number;
  leakedErrors: number;
  estimatedAgentTurnsToClean: number;
  calls: number;
  tokensUsed: number;
  wallClockMs: number;
  outputPath: string;
  errorsPerCycle?: number[];
  filesRevised?: string[];
  externalOutput?: string;
  failure?: string;
}

const prompts = [
  {
    name: "express-user-api",
    text:
      "Generate a REST API with Express. It should have a User model with id, email, and role fields. Include CRUD routes, JWT authentication middleware, and a simple in-memory data store. All files must be fully typed.",
  },
  {
    name: "express-task-api",
    text:
      "Generate a REST API with Express for tasks. A Task has id, title, completed, ownerEmail, and priority fields. Include CRUD routes, bearer-token auth middleware, filtering by completed status, and an in-memory store. All files must be fully typed.",
  },
  {
    name: "typed-event-bus",
    text:
      "Generate a small fully typed TypeScript event bus library. Include event type declarations, subscription management, publish/unsubscribe functions, middleware hooks, and a usage example file. Use 4-6 files and no runtime dependencies.",
  },
];

async function main(): Promise<void> {
  const selected = parseSelectedPrompt(process.argv.slice(2));
  const root = path.resolve("experiments", timestamp());
  await fs.mkdir(root, { recursive: true });

  const rows: ExperimentRow[] = [];
  for (const prompt of selected) {
    console.log(`\n=== ${prompt.name} ===`);
    rows.push(await runBaseline(prompt.name, prompt.text, path.join(root, prompt.name, "baseline")));
    rows.push(await runReactive(prompt.name, prompt.text, path.join(root, prompt.name, "reactive-agent")));
    rows.push(await runBatch(prompt.name, prompt.text, path.join(root, prompt.name, "citl-batch")));
    rows.push(await runCitl(prompt.name, prompt.text, path.join(root, prompt.name, "citl-filewise")));
  }

  const resultPath = path.join(root, "results.json");
  await fs.writeFile(resultPath, `${JSON.stringify(rows, null, 2)}\n`, "utf8");
  printSummary(rows, resultPath);
}

async function runReactive(promptName: string, prompt: string, outputRoot: string): Promise<ExperimentRow> {
  const provider = new DeepSeekProvider();
  try {
    console.log("reactive-agent: generating, running tsc, repairing from terminal output...");
    const result = await runReactiveAgent(provider, prompt, outputRoot, 3);
    const external = runExternalTsc(result.outputPath);
    return {
      promptName,
      strategy: "reactive-agent",
      internalClean: true,
      externalClean: external.clean,
      internalErrors: 0,
      externalErrors: external.errorCount,
      revisionCycles: result.stats.revisionCycles,
      compilerPasses: result.externalErrorsPerCycle.length,
      leakedErrors: result.externalErrorsPerCycle[0] ?? external.errorCount,
      estimatedAgentTurnsToClean: result.stats.totalLLMCalls,
      calls: result.stats.totalLLMCalls,
      tokensUsed: result.stats.totalTokensUsed,
      wallClockMs: result.stats.wallClockMs,
      outputPath: result.outputPath,
      errorsPerCycle: result.externalErrorsPerCycle,
      filesRevised: result.stats.filesRevised,
      externalOutput: external.output,
    };
  } catch (error) {
    return failedRow(promptName, "reactive-agent", provider, outputRoot, error);
  }
}

async function runBaseline(promptName: string, prompt: string, outputRoot: string): Promise<ExperimentRow> {
  const provider = new DeepSeekProvider();
  try {
    console.log("baseline-one-shot: generating...");
    const result = await runOneShotBaseline(provider, prompt, outputRoot);
    const external = runExternalTsc(result.outputPath);
    return {
      promptName,
      strategy: "baseline-one-shot",
      internalClean: result.diagnostics.isClean,
      externalClean: external.clean,
      internalErrors: result.diagnostics.errorCount,
      externalErrors: external.errorCount,
      revisionCycles: 0,
      compilerPasses: 1,
      leakedErrors: external.errorCount,
      estimatedAgentTurnsToClean: 1 + Math.ceil(external.errorCount / 3),
      calls: result.calls,
      tokensUsed: result.tokensUsed,
      wallClockMs: result.wallClockMs,
      outputPath: result.outputPath,
      externalOutput: external.output,
    };
  } catch (error) {
    return failedRow(promptName, "baseline-one-shot", provider, outputRoot, error);
  }
}

async function runBatch(promptName: string, prompt: string, outputRoot: string): Promise<ExperimentRow> {
  const provider = new DeepSeekProvider();
  try {
    console.log("citl-batch: generating and revising whole project...");
    const result = await runBatchCitl(provider, prompt, outputRoot, 3);
    const external = runExternalTsc(result.outputPath);
    return {
      promptName,
      strategy: "citl-batch",
      internalClean: result.stats.finalDiagnostics.isClean,
      externalClean: external.clean,
      internalErrors: result.stats.finalDiagnostics.errorCount,
      externalErrors: external.errorCount,
      revisionCycles: result.stats.revisionCycles,
      compilerPasses: result.stats.errorsPerCycle.length,
      leakedErrors: external.errorCount,
      estimatedAgentTurnsToClean: result.stats.totalLLMCalls,
      calls: result.stats.totalLLMCalls,
      tokensUsed: result.stats.totalTokensUsed,
      wallClockMs: result.stats.wallClockMs,
      outputPath: result.outputPath,
      errorsPerCycle: result.stats.errorsPerCycle,
      filesRevised: result.stats.filesRevised,
      externalOutput: external.output,
    };
  } catch (error) {
    return failedRow(promptName, "citl-batch", provider, outputRoot, error);
  }
}

async function runCitl(promptName: string, prompt: string, outputRoot: string): Promise<ExperimentRow> {
  const provider = new DeepSeekProvider();
  try {
    console.log("citl-filewise: generating with compiler feedback...");
    const orchestrator = new Orchestrator(provider, {
      outputDir: outputRoot,
      maxRevisionCycles: 3,
      verbose: true,
    });
    const result = await orchestrator.run(prompt);
    const external = runExternalTsc(result.outputPath);
    return {
      promptName,
      strategy: "citl-filewise",
      internalClean: result.stats.finalDiagnostics.isClean,
      externalClean: external.clean,
      internalErrors: result.stats.finalDiagnostics.errorCount,
      externalErrors: external.errorCount,
      revisionCycles: result.stats.revisionCycles,
      compilerPasses: result.stats.errorsPerCycle.length,
      leakedErrors: external.errorCount,
      estimatedAgentTurnsToClean: result.stats.totalLLMCalls,
      calls: result.stats.totalLLMCalls,
      tokensUsed: result.stats.totalTokensUsed,
      wallClockMs: result.stats.wallClockMs,
      outputPath: result.outputPath,
      errorsPerCycle: result.stats.errorsPerCycle,
      filesRevised: result.stats.filesRevised,
      externalOutput: external.output,
    };
  } catch (error) {
    return failedRow(promptName, "citl-filewise", provider, outputRoot, error);
  }
}

function runExternalTsc(projectPath: string): { clean: boolean; errorCount: number; output: string } {
  try {
    execFileSync(process.execPath, [path.resolve("node_modules/typescript/bin/tsc"), "--noEmit", "-p", projectPath], {
      cwd: process.cwd(),
      stdio: "pipe",
      encoding: "utf8",
    });
    return { clean: true, errorCount: 0, output: "" };
  } catch (error) {
    const output =
      error && typeof error === "object" && "stdout" in error && "stderr" in error
        ? `${String(error.stdout)}${String(error.stderr)}`
        : String(error);
    const errorCount = (output.match(/error TS\d+:/g) ?? []).length || 1;
    return { clean: false, errorCount, output };
  }
}

function failedRow(
  promptName: string,
  strategy: ExperimentRow["strategy"],
  provider: DeepSeekProvider,
  outputPath: string,
  error: unknown,
): ExperimentRow {
  return {
    promptName,
    strategy,
    internalClean: false,
    externalClean: false,
    internalErrors: 1,
    externalErrors: 1,
    revisionCycles: strategy === "baseline-one-shot" ? 0 : 3,
    compilerPasses: 1,
    leakedErrors: 1,
    estimatedAgentTurnsToClean: provider.calls,
    calls: provider.calls,
    tokensUsed: provider.tokensUsed,
    wallClockMs: 0,
    outputPath,
    failure: error instanceof Error ? error.message : String(error),
  };
}

function parseSelectedPrompt(args: string[]): typeof prompts {
  const index = args.indexOf("--prompt");
  if (index === -1) {
    return prompts;
  }
  const name = args[index + 1];
  if (!name) {
    throw new Error("--prompt requires a prompt name");
  }
  const prompt = prompts.find((item) => item.name === name);
  if (!prompt) {
    throw new Error(`Unknown prompt "${name}". Available: ${prompts.map((item) => item.name).join(", ")}`);
  }
  return [prompt];
}

function printSummary(rows: ExperimentRow[], resultPath: string): void {
  console.log("\nSummary");
  for (const row of rows) {
    const clean = row.externalClean ? "clean" : `${row.externalErrors} external error(s)`;
    const cycles = row.strategy.startsWith("citl") ? `, cycles=${row.revisionCycles}, errors=${row.errorsPerCycle?.join("->")}` : "";
    console.log(
      `${row.promptName} / ${row.strategy}: ${clean}, leaked=${row.leakedErrors}, calls=${row.calls}, passes=${row.compilerPasses}, estTurns=${row.estimatedAgentTurnsToClean}, tokens=${row.tokensUsed}, ms=${row.wallClockMs}${cycles}`,
    );
    if (row.failure) {
      console.log(`  failure: ${row.failure.split("\n")[0]}`);
    }
  }
  console.log(`\nWrote detailed JSON to ${resultPath}`);
}

function timestamp(): string {
  return new Date().toISOString().replaceAll(":", "-").replace(/\.\d+Z$/, "Z");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
