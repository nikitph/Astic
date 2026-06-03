import type { FileManifest, LlmProvider, ProjectContext } from "./types.js";
import { parseJsonObject, stripFences } from "./parse.js";

export const plannerSystemPrompt = `You are a senior software architect. Given a user's project description, decompose it into a file manifest for a TypeScript project.

Return ONLY a JSON object with this exact schema:
{
  "projectName": string,
  "files": [{ "path": string, "purpose": string, "exports": string[], "dependsOn": string[] }],
  "tsconfig": {},
  "dependencies": {},
  "devDependencies": {}
}

Rules:
- Order files by dependency.
- Shared types go in a dedicated types file, generated first.
- Use strict TypeScript.
- Prefer named exports.
- Do not include test files.`;

export const generatorSystemPrompt = `You are a TypeScript code generator. Generate a single TypeScript source file.

Rules:
- Generate ONLY TypeScript source. No markdown, explanation, or backticks.
- Import only from files in the manifest or declared npm dependencies.
- Use explicit return types on all exported functions.
- Use named exports only.
- If revising, fix the reported compiler errors with minimal changes.`;

export class DeepSeekProvider implements LlmProvider {
  public calls = 0;
  public tokensUsed = 0;

  private readonly apiKey = process.env.DEEPSEEK_API_KEY;
  private readonly baseUrl = process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com/chat/completions";
  private readonly model = process.env.DEEPSEEK_MODEL ?? "deepseek-chat";

  public async plan(userPurpose: string): Promise<FileManifest> {
    const response = await this.complete(plannerSystemPrompt, `User purpose:\n${userPurpose}`);
    return parseJsonObject<FileManifest>(response);
  }

  public async generate(context: ProjectContext): Promise<string> {
    const prompt = [
      `File spec:\n${JSON.stringify(context.fileSpec, null, 2)}`,
      `Previously generated files:\n${formatFiles(context.previousFiles)}`,
      `Project .d.ts summary:\n${context.typeDeclarations || "(empty)"}`,
      context.revisionDiagnostics
        ? `Compiler diagnostics:\n${JSON.stringify(context.revisionDiagnostics, null, 2)}`
        : "",
      context.previousSource ? `Previous source:\n${context.previousSource}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    return stripFences(await this.complete(generatorSystemPrompt, prompt));
  }

  public async complete(system: string, user: string): Promise<string> {
    if (!this.apiKey) {
      throw new Error("DEEPSEEK_API_KEY is required when --provider deepseek is used.");
    }

    this.calls += 1;
    const response = await fetch(this.baseUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        temperature: 0.2,
      }),
    });

    if (!response.ok) {
      throw new Error(`DeepSeek API failed (${response.status}): ${await response.text()}`);
    }

    const json = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { total_tokens?: number };
    };
    this.tokensUsed += json.usage?.total_tokens ?? 0;
    const content = json.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error("DeepSeek API returned no message content.");
    }
    return content;
  }
}

function formatFiles(files: Map<string, string>): string {
  if (files.size === 0) {
    return "(none)";
  }
  return [...files.entries()].map(([path, source]) => `// ${path}\n${source}`).join("\n\n");
}
