import { readFileSync } from "node:fs";

let cached: Record<string, unknown> | null = null;

/**
 * Loads the committed OpenAPI 3.1 document from docs/openapi.json (relative to
 * the repository root, which is preserved by the API Docker image). Parsed
 * once per process and served publicly at /openapi.json and /v1/openapi.json.
 */
export function loadOpenApiSpec(): Record<string, unknown> {
  if (cached) return cached;
  const path = new URL("../../../docs/openapi.json", import.meta.url);
  cached = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  return cached;
}
