import { performance } from "node:perf_hooks";
import type { FileManifest, GenerationResult, LlmProvider } from "./types.js";
import { diagnosticsByFile, toRelativeVirtualPath } from "./feedback.js";
import { renderProject } from "./renderer.js";
import { VirtualProject } from "./virtual-project.js";

interface OrchestratorOptions {
  outputDir: string;
  maxRevisionCycles: number;
  verbose?: boolean;
}

export class Orchestrator {
  public constructor(
    private readonly provider: LlmProvider,
    private readonly options: OrchestratorOptions,
  ) {}

  public async plan(userPurpose: string): Promise<FileManifest> {
    return this.provider.plan(userPurpose);
  }

  public async run(userPurpose: string): Promise<GenerationResult> {
    const started = performance.now();
    this.log("Planning project structure...");
    const manifest = await this.provider.plan(userPurpose);
    this.log(`Planned ${manifest.files.length} files: ${manifest.files.map((file) => file.path).join(", ")}`);

    const project = new VirtualProject(manifest.tsconfig);
    for (const fileSpec of manifest.files) {
      this.log(`Generating ${fileSpec.path}...`);
      const source = await this.provider.generate({
        fileSpec,
        previousFiles: project.getAllFiles(),
        typeDeclarations: project.getTypeDeclarations(),
      });
      project.addFile(fileSpec.path, source);
    }

    const errorsPerCycle: number[] = [];
    const filesRevised: string[] = [];
    let revisionCycles = 0;
    let diagnostics = project.validate();
    errorsPerCycle.push(diagnostics.errorCount);

    while (!diagnostics.isClean && revisionCycles < this.options.maxRevisionCycles) {
      revisionCycles += 1;
      this.log(`Validation found ${diagnostics.errorCount} error(s). Revision cycle ${revisionCycles}/${this.options.maxRevisionCycles}...`);
      const grouped = diagnosticsByFile(diagnostics);

      for (const [virtualPath, fileDiagnostics] of grouped) {
        const relativePath = toRelativeVirtualPath(virtualPath);
        const fileSpec = manifest.files.find((file) => file.path === relativePath);
        if (!fileSpec) {
          continue;
        }

        const previousSource = project.getFile(fileSpec.path);
        project.removeFile(fileSpec.path);
        this.log(`Revising ${fileSpec.path}...`);
        const revised = await this.provider.generate({
          fileSpec,
          previousFiles: project.getAllFiles(),
          typeDeclarations: project.getTypeDeclarations(),
          revisionDiagnostics: fileDiagnostics,
          previousSource,
        });
        project.updateFile(fileSpec.path, revised);
        filesRevised.push(fileSpec.path);
      }

      diagnostics = project.validate();
      errorsPerCycle.push(diagnostics.errorCount);
    }

    if (!diagnostics.isClean) {
      throw new Error(
        `Compiler validation failed after ${revisionCycles} revision cycle(s):\n${diagnostics.diagnostics
          .map((diagnostic) => `${diagnostic.filePath}:${diagnostic.line}:${diagnostic.column} TS${diagnostic.code} ${diagnostic.message}`)
          .join("\n")}`,
      );
    }

    const files = project.getAllFiles();
    const outputPath = await renderProject(this.options.outputDir, manifest, files);
    const wallClockMs = Math.round(performance.now() - started);
    this.log(`Validated cleanly and wrote ${outputPath}`);

    return {
      manifest,
      outputPath,
      files,
      stats: {
        totalFiles: files.size,
        revisionCycles,
        totalLLMCalls: this.provider.calls,
        totalTokensUsed: this.provider.tokensUsed,
        wallClockMs,
        finalDiagnostics: diagnostics,
        errorsPerCycle,
        filesRevised: [...new Set(filesRevised)],
      },
    };
  }

  private log(message: string): void {
    if (this.options.verbose) {
      console.log(message);
    }
  }
}
