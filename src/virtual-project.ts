import { CompilerBridge, createCompilerOptions, normalizeVirtualPath } from "./compiler-bridge.js";
import type { DiagnosticBundle } from "./types.js";

export class VirtualProject {
  private readonly files = new Map<string, string>();

  public constructor(private readonly tsconfig: Record<string, unknown> = {}) {}

  public addFile(filePath: string, content: string): void {
    this.files.set(normalizeVirtualPath(filePath), content);
  }

  public updateFile(filePath: string, content: string): void {
    this.addFile(filePath, content);
  }

  public removeFile(filePath: string): void {
    this.files.delete(normalizeVirtualPath(filePath));
  }

  public getFile(filePath: string): string | undefined {
    return this.files.get(normalizeVirtualPath(filePath));
  }

  public getAllFiles(): Map<string, string> {
    return new Map(this.files);
  }

  public validate(): DiagnosticBundle {
    return this.bridge().validate();
  }

  public getTypeDeclarations(): string {
    return this.bridge().getTypeDeclarations();
  }

  private bridge(): CompilerBridge {
    return new CompilerBridge(this.files, createCompilerOptions(this.tsconfig));
  }
}
