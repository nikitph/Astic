import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MockProvider } from "../src/mock-provider.js";
import { Orchestrator } from "../src/orchestrator.js";

const prompt =
  "Generate a REST API with Express. It should have a User model with id, email, and role fields. Include CRUD routes, JWT authentication middleware, and a simple in-memory data store. All files must be fully typed.";

describe("CITL e2e", () => {
  it("generates, revises, renders, and externally validates a TypeScript REST API", async () => {
    const outputDir = fs.mkdtempSync(path.join(process.cwd(), "output-test-"));
    const orchestrator = new Orchestrator(new MockProvider(), {
      outputDir,
      maxRevisionCycles: 3,
      verbose: false,
    });

    const result = await orchestrator.run(prompt);

    expect(result.files.size).toBeGreaterThanOrEqual(4);
    expect(result.files.size).toBeLessThanOrEqual(6);
    expect(result.stats.finalDiagnostics.isClean).toBe(true);
    expect(result.stats.revisionCycles).toBeLessThanOrEqual(3);
    expect(result.stats.errorsPerCycle[0]).toBeGreaterThan(0);
    expect(result.stats.errorsPerCycle.at(-1)).toBe(0);

    execFileSync(process.execPath, [path.resolve("node_modules/typescript/bin/tsc"), "--noEmit", "-p", result.outputPath], {
      cwd: result.outputPath,
      stdio: "pipe",
      env: { ...process.env, npm_config_yes: "true" },
    });
  }, 30_000);
});
