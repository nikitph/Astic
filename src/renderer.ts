import fs from "node:fs/promises";
import path from "node:path";
import { unwrapCompilerOptions } from "./compiler-bridge.js";
import type { FileManifest } from "./types.js";

export async function renderProject(
  outputRoot: string,
  manifest: FileManifest,
  files: Map<string, string>,
): Promise<string> {
  const projectDir = path.resolve(outputRoot, manifest.projectName);
  await fs.rm(projectDir, { recursive: true, force: true });
  await fs.mkdir(projectDir, { recursive: true });

  for (const [virtualPath, content] of files) {
    const relative = virtualPath.replace(/^\/+/, "");
    const targetPath = path.join(projectDir, relative);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, content, "utf8");
  }

  await fs.writeFile(
    path.join(projectDir, "tsconfig.json"),
    `${JSON.stringify({ compilerOptions: unwrapCompilerOptions(manifest.tsconfig), include: ["src/**/*.ts"] }, null, 2)}\n`,
    "utf8",
  );
  await fs.writeFile(
    path.join(projectDir, "package.json"),
    `${JSON.stringify(
      {
        name: manifest.projectName,
        version: "0.1.0",
        type: "commonjs",
        scripts: {
          build: "tsc -p tsconfig.json",
          start: "node dist/index.js",
          check: "tsc --noEmit",
        },
        dependencies: manifest.dependencies,
        devDependencies: manifest.devDependencies,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  return projectDir;
}
