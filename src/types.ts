export interface FileSpec {
  path: string;
  purpose: string;
  exports: string[];
  dependsOn: string[];
}

export interface FileManifest {
  projectName: string;
  files: FileSpec[];
  tsconfig: Record<string, unknown>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
}

export interface EnrichedDiagnostic {
  filePath: string;
  line: number;
  column: number;
  code: number;
  message: string;
  category: "error" | "warning";
  sourceSnippet: string;
  expectedType?: string;
  actualType?: string;
  unresolvedSymbol?: string;
  suggestedFix?: string;
}

export interface DiagnosticBundle {
  isClean: boolean;
  errorCount: number;
  warningCount: number;
  diagnostics: EnrichedDiagnostic[];
}

export interface ProjectContext {
  fileSpec: FileSpec;
  previousFiles: Map<string, string>;
  typeDeclarations: string;
  revisionDiagnostics?: EnrichedDiagnostic[];
  previousSource?: string;
}

export interface GenerationStats {
  totalFiles: number;
  revisionCycles: number;
  totalLLMCalls: number;
  totalTokensUsed: number;
  wallClockMs: number;
  finalDiagnostics: DiagnosticBundle;
  errorsPerCycle: number[];
  filesRevised: string[];
}

export interface GenerationResult {
  manifest: FileManifest;
  outputPath: string;
  files: Map<string, string>;
  stats: GenerationStats;
}

export interface LlmProvider {
  plan(userPurpose: string): Promise<FileManifest>;
  generate(context: ProjectContext): Promise<string>;
  readonly calls: number;
  readonly tokensUsed: number;
}

export interface CliOptions {
  outputDir: string;
  provider: "mock" | "deepseek";
  verbose: boolean;
  planOnly: boolean;
  maxRevisionCycles: number;
}
