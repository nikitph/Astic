import { execFileSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import path from "node:path";
import type { DeepSeekProvider } from "./llm.js";
import { parseJsonObject } from "./parse.js";
import { renderProject } from "./renderer.js";
import type { DiagnosticBundle, FileManifest, GenerationStats } from "./types.js";
import { VirtualProject } from "./virtual-project.js";

interface ProjectFile {
  path: string;
  content: string;
}

interface WholeProjectResponse {
  projectName: string;
  tsconfig: Record<string, unknown>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  files: ProjectFile[];
}

interface PatchResponse {
  files: ProjectFile[];
}

export interface ReactiveAgentResult {
  manifest: FileManifest;
  outputPath: string;
  files: Map<string, string>;
  stats: GenerationStats;
  externalErrorsPerCycle: number[];
}

const generateSystemPrompt = `You are an autonomous coding agent.

Generate a complete TypeScript project for the user's request in one response.
Return ONLY raw JSON with this exact schema:
{
  "projectName": string,
  "tsconfig": {},
  "dependencies": {},
  "devDependencies": {},
  "files": [{ "path": string, "content": string }]
}

Rules:
- Produce 4-6 .ts files under src/.
- All files must be fully typed and strict TypeScript compatible.
- Use Express and jsonwebtoken when the request asks for REST/JWT.
- Use named exports.
- Do not include markdown or comments outside the JSON object.`;

const repairSystemPrompt = `You are an autonomous coding agent repairing a TypeScript project after a failed terminal command.

You will receive:
1. The current full project files.
2. Raw terminal output from tsc --noEmit.

Return ONLY raw JSON with this exact schema:
{
  "files": [{ "path": string, "content": string }]
}

Rules:
- Return only files that must change.
- Preserve file paths.
- Fix the terminal errors.
- Do not include markdown or comments outside the JSON object.`;

export async function runReactiveAgent(
  provider: DeepSeekProvider,
  prompt: string,
  outputRoot: string,
  maxRepairCycles = 3,
): Promise<ReactiveAgentResult> {
  const started = performance.now();
  const raw = await provider.complete(generateSystemPrompt, `User request:\n${prompt}`);
  const generated = parseJsonObject<WholeProjectResponse>(raw);
  const manifest = toManifest(generated);
  const project = new VirtualProject(manifest.tsconfig);

  for (const file of generated.files) {
    project.addFile(file.path, file.content);
  }

  const externalErrorsPerCycle: number[] = [];
  const filesRevised: string[] = [];
  let repairCycles = 0;
  let outputPath = await renderProject(outputRoot, manifest, project.getAllFiles());
  let external = runExternalTsc(outputPath);
  externalErrorsPerCycle.push(external.errorCount);

  while (!external.clean && repairCycles < maxRepairCycles) {
    repairCycles += 1;
    const patchRaw = await provider.complete(repairSystemPrompt, buildRepairPrompt(project, external.output));
    const patch = parseJsonObject<PatchResponse>(patchRaw);
    for (const file of patch.files) {
      project.updateFile(file.path, file.content);
      filesRevised.push(file.path);
    }
    outputPath = await renderProject(outputRoot, manifest, project.getAllFiles());
    external = runExternalTsc(outputPath);
    externalErrorsPerCycle.push(external.errorCount);
  }

  if (!external.clean) {
    throw new Error(`Reactive agent failed after ${repairCycles} repair cycle(s):\n${external.output}`);
  }

  const finalDiagnostics = cleanDiagnosticBundle();
  return {
    manifest,
    outputPath,
    files: project.getAllFiles(),
    stats: {
      totalFiles: project.getAllFiles().size,
      revisionCycles: repairCycles,
      totalLLMCalls: provider.calls,
      totalTokensUsed: provider.tokensUsed,
      wallClockMs: Math.round(performance.now() - started),
      finalDiagnostics,
      errorsPerCycle: externalErrorsPerCycle,
      filesRevised: [...new Set(filesRevised)],
    },
    externalErrorsPerCycle,
  };
}

function buildRepairPrompt(project: VirtualProject, terminalOutput: string): string {
  const files = [...project.getAllFiles().entries()]
    .map(([filePath, content]) => `// ${filePath}\n${content}`)
    .join("\n\n");

  return [`Terminal output:\n${terminalOutput}`, `Current files:\n${files}`].join("\n\n");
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
    return { clean: false, errorCount: (output.match(/error TS\d+:/g) ?? []).length || 1, output };
  }
}

function cleanDiagnosticBundle(): DiagnosticBundle {
  return {
    isClean: true,
    errorCount: 0,
    warningCount: 0,
    diagnostics: [],
  };
}

function toManifest(project: WholeProjectResponse): FileManifest {
  return {
    projectName: project.projectName || "reactive-agent-project",
    files: project.files.map((file) => ({
      path: file.path,
      purpose: "Generated by reactive agent.",
      exports: [],
      dependsOn: [],
    })),
    tsconfig: {
      strict: true,
      module: "commonjs",
      target: "ES2020",
      moduleResolution: "node",
      esModuleInterop: true,
      outDir: "dist",
      rootDir: "src",
      skipLibCheck: true,
      ...project.tsconfig,
    },
    dependencies: project.dependencies ?? {},
    devDependencies: {
      "@types/node": "^20.19.25",
      typescript: "^5.9.3",
      ...(project.devDependencies ?? {}),
    },
  };
}
