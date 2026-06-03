import type { DiagnosticBundle, EnrichedDiagnostic } from "./types.js";

export function diagnosticsByFile(bundle: DiagnosticBundle): Map<string, EnrichedDiagnostic[]> {
  const grouped = new Map<string, EnrichedDiagnostic[]>();
  for (const diagnostic of bundle.diagnostics.filter((item) => item.category === "error")) {
    const current = grouped.get(diagnostic.filePath) ?? [];
    current.push(diagnostic);
    grouped.set(diagnostic.filePath, current);
  }
  return grouped;
}

export function toRelativeVirtualPath(filePath: string): string {
  return filePath.replace(/^\/+/, "");
}
