import path from "node:path";
import ts from "typescript";
import type { DiagnosticBundle, EnrichedDiagnostic } from "./types.js";

export function normalizeVirtualPath(filePath: string): string {
  const normalized = filePath.replaceAll("\\", "/");
  return normalized.startsWith("/") ? normalized : `/${normalized}`;
}

export function createCompilerOptions(
  tsconfig: Record<string, unknown> = {},
): ts.CompilerOptions {
  const compilerOptions = unwrapCompilerOptions(tsconfig);
  const parsed = ts.convertCompilerOptionsFromJson(
    {
      target: "ES2020",
      module: "commonjs",
      moduleResolution: "node",
      strict: true,
      esModuleInterop: true,
      skipLibCheck: true,
      noEmit: true,
      noEmitOnError: false,
      declaration: false,
      emitDeclarationOnly: false,
      rootDir: "/src",
      outDir: "/dist",
      typeRoots: [path.resolve(process.cwd(), "node_modules/@types")],
      types: ["node"],
      ...compilerOptions,
    },
    "/",
  );

  if (parsed.errors.length > 0) {
    const messages = parsed.errors
      .map((error) => ts.flattenDiagnosticMessageText(error.messageText, "\n"))
      .join("\n");
    throw new Error(`Invalid tsconfig options:\n${messages}`);
  }

  return parsed.options;
}

export function unwrapCompilerOptions(tsconfig: Record<string, unknown> = {}): Record<string, unknown> {
  const nested = tsconfig.compilerOptions;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    return nested as Record<string, unknown>;
  }
  return tsconfig;
}

export function createVirtualCompilerHost(
  files: Map<string, string>,
  options: ts.CompilerOptions,
  outputs: Map<string, string> = new Map(),
): ts.CompilerHost {
  const defaultHost = ts.createCompilerHost(options);
  const currentDirectory = "/";

  const readVirtual = (fileName: string): string | undefined => {
    const virtualName = normalizeVirtualPath(fileName);
    return files.get(virtualName) ?? files.get(fileName.replaceAll("\\", "/"));
  };

  return {
    ...defaultHost,
    getSourceFile(fileName, languageVersion) {
      const content = readVirtual(fileName);
      if (content !== undefined) {
        return ts.createSourceFile(normalizeVirtualPath(fileName), content, languageVersion, true);
      }
      return defaultHost.getSourceFile(fileName, languageVersion);
    },
    fileExists(fileName) {
      return readVirtual(fileName) !== undefined || defaultHost.fileExists(fileName);
    },
    readFile(fileName) {
      return readVirtual(fileName) ?? defaultHost.readFile(fileName);
    },
    writeFile(fileName, text) {
      outputs.set(normalizeVirtualPath(fileName), text);
    },
    getCurrentDirectory() {
      return currentDirectory;
    },
    getCanonicalFileName(fileName) {
      return normalizeVirtualPath(fileName);
    },
    useCaseSensitiveFileNames() {
      return true;
    },
    getNewLine() {
      return "\n";
    },
    directoryExists(directoryName) {
      const normalized = normalizeVirtualPath(directoryName);
      for (const fileName of files.keys()) {
        if (path.posix.dirname(fileName).startsWith(normalized)) {
          return true;
        }
      }
      return defaultHost.directoryExists?.(directoryName) ?? false;
    },
    getDirectories(directoryName) {
      const normalized = normalizeVirtualPath(directoryName);
      const dirs = new Set<string>();
      for (const fileName of files.keys()) {
        const dir = path.posix.dirname(fileName);
        if (path.posix.dirname(dir) === normalized) {
          dirs.add(path.posix.basename(dir));
        }
      }
      return [...dirs, ...(defaultHost.getDirectories?.(directoryName) ?? [])];
    },
  };
}

export class CompilerBridge {
  public constructor(
    private readonly files: Map<string, string>,
    private readonly options: ts.CompilerOptions,
  ) {}

  public createProgram(outputs: Map<string, string> = new Map()): ts.Program {
    const rootNames = [...this.files.keys()];
    const host = createVirtualCompilerHost(this.files, this.options, outputs);
    return ts.createProgram(rootNames, this.options, host);
  }

  public validate(): DiagnosticBundle {
    const program = this.createProgram();
    const diagnostics = ts
      .getPreEmitDiagnostics(program)
      .filter((diagnostic) => diagnostic.category !== ts.DiagnosticCategory.Suggestion)
      .map((diagnostic) => this.enrichDiagnostic(diagnostic, program));
    const errorCount = diagnostics.filter((diagnostic) => diagnostic.category === "error").length;
    const warningCount = diagnostics.filter((diagnostic) => diagnostic.category === "warning").length;

    return {
      isClean: errorCount === 0,
      errorCount,
      warningCount,
      diagnostics,
    };
  }

  public getTypeDeclarations(): string {
    const outputs = new Map<string, string>();
    const program = new CompilerBridge(this.files, {
      ...this.options,
      noEmit: false,
      declaration: true,
      emitDeclarationOnly: true,
    }).createProgram(outputs);
    program.emit(undefined, undefined, undefined, true);
    return [...outputs.entries()]
      .filter(([fileName]) => fileName.endsWith(".d.ts"))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([fileName, content]) => `// ${fileName}\n${content.trim()}`)
      .join("\n\n");
  }

  private enrichDiagnostic(diagnostic: ts.Diagnostic, program: ts.Program): EnrichedDiagnostic {
    const sourceFile = diagnostic.file;
    const position =
      sourceFile && diagnostic.start !== undefined
        ? ts.getLineAndCharacterOfPosition(sourceFile, diagnostic.start)
        : { line: 0, character: 0 };
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");

    const sourceSnippet = sourceFile
      ? extractLines(sourceFile.text, Math.max(0, position.line - 1), position.line + 1)
      : "";
    const typeInfo = extractTypeInfo(message);

    return {
      filePath: sourceFile?.fileName ?? "unknown",
      line: position.line + 1,
      column: position.character + 1,
      code: diagnostic.code,
      message,
      category: diagnostic.category === ts.DiagnosticCategory.Error ? "error" : "warning",
      sourceSnippet,
      ...typeInfo,
      unresolvedSymbol: extractUnresolvedSymbol(message),
      suggestedFix: suggestFix(diagnostic.code, message, program),
    };
  }
}

function extractLines(text: string, startLine: number, endLine: number): string {
  const lines = text.split(/\r?\n/);
  return lines
    .slice(startLine, endLine + 1)
    .map((line, index) => `${startLine + index + 1}: ${line}`)
    .join("\n");
}

function extractTypeInfo(message: string): Pick<EnrichedDiagnostic, "expectedType" | "actualType"> {
  const assignable = message.match(/Type '([^']+)' is not assignable to type '([^']+)'/);
  if (assignable) {
    return { actualType: assignable[1], expectedType: assignable[2] };
  }

  const argument = message.match(/Argument of type '([^']+)' is not assignable to parameter of type '([^']+)'/);
  if (argument) {
    return { actualType: argument[1], expectedType: argument[2] };
  }

  return {};
}

function extractUnresolvedSymbol(message: string): string | undefined {
  return (
    message.match(/Cannot find name '([^']+)'/)?.[1] ??
    message.match(/Module '.+' has no exported member '([^']+)'/)?.[1] ??
    undefined
  );
}

function suggestFix(code: number, message: string, program: ts.Program): string | undefined {
  switch (code) {
    case 2304:
      return "Import the missing symbol from the file that exports it, or declare it locally.";
    case 2305:
      return `Check the imported module's named exports. ${availableExports(program)}`;
    case 2322:
      return "Make the assigned value match the declared type, or update the declared type if it is the source of truth.";
    case 2345:
      return "Pass an argument matching the function parameter type, or convert it before calling.";
    case 2339:
      return "Use a property that exists on the typed value, or update the shared interface if the property is intended.";
    default:
      if (message.includes("Cannot find module")) {
        return "Check the module path and ensure generated files import each other with relative paths.";
      }
      return undefined;
  }
}

function availableExports(program: ts.Program): string {
  const checker = program.getTypeChecker();
  const exports: string[] = [];
  for (const sourceFile of program.getSourceFiles()) {
    if (sourceFile.isDeclarationFile || sourceFile.fileName.includes("node_modules")) {
      continue;
    }
    const symbol = checker.getSymbolAtLocation(sourceFile);
    const names = symbol ? checker.getExportsOfModule(symbol).map((item) => item.name) : [];
    if (names.length > 0) {
      exports.push(`${sourceFile.fileName}: ${names.join(", ")}`);
    }
  }
  return exports.length > 0 ? `Available exports: ${exports.join("; ")}` : "No generated exports found.";
}
