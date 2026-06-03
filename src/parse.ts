export function stripFences(value: string): string {
  const trimmed = value.trim();
  const fenced = trimmed.match(/^```(?:json|typescript|ts)?\s*([\s\S]*?)\s*```$/i);
  return (fenced?.[1] ?? trimmed).trim();
}

export function parseJsonObject<T>(value: string): T {
  return JSON.parse(stripFences(value)) as T;
}
