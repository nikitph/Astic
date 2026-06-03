import { describe, expect, it } from "vitest";
import { VirtualProject } from "../src/virtual-project.js";

describe("VirtualProject", () => {
  it("validates clean cross-file imports", () => {
    const project = new VirtualProject();
    project.addFile("src/types.ts", "export interface User { id: number; email: string }\n");
    project.addFile(
      "src/store.ts",
      'import type { User } from "./types";\nexport function getUser(): User { return { id: 1, email: "a@example.com" }; }\n',
    );

    expect(project.validate().isClean).toBe(true);
  });

  it("reports broken imports", () => {
    const project = new VirtualProject();
    project.addFile("src/types.ts", "export interface User { id: number; email: string }\n");
    project.addFile("src/store.ts", 'import type { Missing } from "./types";\nexport const value: Missing = {};\n');

    const diagnostics = project.validate();
    expect(diagnostics.isClean).toBe(false);
    expect(diagnostics.diagnostics.some((diagnostic) => diagnostic.code === 2305)).toBe(true);
  });

  it("reports type mismatches with expected and actual type info", () => {
    const project = new VirtualProject();
    project.addFile("src/index.ts", "const count: number = 'not a number';\nexport { count };\n");

    const mismatch = project.validate().diagnostics.find((diagnostic) => diagnostic.code === 2322);
    expect(mismatch?.actualType).toBe("string");
    expect(mismatch?.expectedType).toBe("number");
  });

  it("extracts declaration summaries", () => {
    const project = new VirtualProject();
    project.addFile(
      "src/index.ts",
      "export interface User { id: number }\nexport function getUser(): User { return { id: 1 }; }\n",
    );

    const declarations = project.getTypeDeclarations();
    expect(declarations).toContain("interface User");
    expect(declarations).toContain("getUser(): User");
  });
});
