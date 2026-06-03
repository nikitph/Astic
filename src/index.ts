#!/usr/bin/env node
import path from "node:path";
import { DeepSeekProvider } from "./llm.js";
import { MockProvider } from "./mock-provider.js";
import { Orchestrator } from "./orchestrator.js";
import type { CliOptions, LlmProvider } from "./types.js";

const defaultPrompt =
  "Generate a REST API with Express. It should have a User model with id, email, and role fields. Include CRUD routes, JWT authentication middleware, and a simple in-memory data store. All files must be fully typed.";

async function main(): Promise<void> {
  const { options, prompt } = parseArgs(process.argv.slice(2));
  const provider = createProvider(options.provider);
  const orchestrator = new Orchestrator(provider, {
    outputDir: options.outputDir,
    maxRevisionCycles: options.maxRevisionCycles,
    verbose: options.verbose,
  });

  if (options.planOnly) {
    const plan = await orchestrator.plan(prompt);
    console.log(JSON.stringify(plan, null, 2));
    return;
  }

  const result = await orchestrator.run(prompt);
  console.log(`Output written to ${result.outputPath}`);
  console.log(
    `${result.stats.totalFiles} files, ${result.stats.finalDiagnostics.errorCount} type errors, ${result.stats.revisionCycles} revision cycle(s), ${result.stats.totalLLMCalls} LLM call(s), ${result.stats.wallClockMs}ms`,
  );
  console.log(`Errors per validation pass: ${result.stats.errorsPerCycle.join(" -> ")}`);
  if (result.stats.filesRevised.length > 0) {
    console.log(`Files revised: ${result.stats.filesRevised.join(", ")}`);
  }
  console.log(`Validate externally with: cd ${result.outputPath} && npx tsc --noEmit`);
}

function parseArgs(args: string[]): { options: CliOptions; prompt: string } {
  const options: CliOptions = {
    outputDir: path.resolve("output"),
    provider: "mock",
    verbose: false,
    planOnly: false,
    maxRevisionCycles: 3,
  };
  const promptParts: string[] = [];

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--output" || arg === "-o") {
      options.outputDir = path.resolve(requireValue(args[++index], arg));
    } else if (arg === "--provider") {
      const provider = requireValue(args[++index], arg);
      if (provider !== "mock" && provider !== "deepseek") {
        throw new Error("--provider must be either mock or deepseek");
      }
      options.provider = provider;
    } else if (arg === "--verbose" || arg === "-v") {
      options.verbose = true;
    } else if (arg === "--plan-only") {
      options.planOnly = true;
    } else if (arg === "--max-revisions") {
      options.maxRevisionCycles = Number(requireValue(args[++index], arg));
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      promptParts.push(arg);
    }
  }

  return { options, prompt: promptParts.join(" ").trim() || defaultPrompt };
}

function createProvider(provider: CliOptions["provider"]): LlmProvider {
  return provider === "deepseek" ? new DeepSeekProvider() : new MockProvider();
}

function requireValue(value: string | undefined, flag: string): string {
  if (!value) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
}

function printHelp(): void {
  console.log(`Usage:
  citl [options] "Generate a REST API..."

Options:
  --provider mock|deepseek   LLM provider to use (default: mock)
  --output, -o <dir>         Output directory (default: ./output)
  --max-revisions <n>        Max compiler feedback loops (default: 3)
  --plan-only                Print the generated manifest only
  --verbose, -v              Show generation and validation progress
`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
