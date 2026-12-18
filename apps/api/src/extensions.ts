/**
 * Optional deployment extension loader.
 *
 * Public/self-host builds have no `ee/` directory: the dynamic import fails
 * with ERR_MODULE_NOT_FOUND for the entry and loading silently resolves to an
 * empty extension set. A private edition (e.g. cloud billing) drops its
 * extension factory at `apps/api/src/ee/index.ts` and exports a default
 * function `(ctx: ExtensionInitContext) => AppExtensions | Promise<AppExtensions>`.
 * No shared public files need to be edited, so upstream merges stay clean.
 */
import type { ExtensionInitContext, StaysGreenExtensionModule, AppExtensions } from "./mcp/extension";

const DEFAULT_ENTRY = new URL("./ee/index.ts", import.meta.url);

function isMissingEntry(error: unknown, entryUrl: URL): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { code?: unknown; message?: unknown };
  if (err.code !== "ERR_MODULE_NOT_FOUND") return false;
  const message = typeof err.message === "string" ? err.message : "";
  // Ignore only a missing entry file itself; a missing dependency inside an
  // existing extension must propagate rather than silently disable it.
  return message.includes(entryUrl.pathname) || message.includes(decodeURIComponent(entryUrl.pathname));
}

export async function loadAppExtensions(
  ctx: ExtensionInitContext,
  entryUrl: URL = DEFAULT_ENTRY,
): Promise<AppExtensions> {
  let mod: unknown;
  try {
    mod = await import(/* @vite-ignore */ entryUrl.href);
  } catch (err) {
    if (isMissingEntry(err, entryUrl)) return {};
    throw err;
  }
  const factory = (mod as Partial<StaysGreenExtensionModule>).default;
  if (typeof factory !== "function") {
    throw new Error(`Extension entry ${entryUrl.pathname} must export a default factory function`);
  }
  const extensions = await factory(ctx);
  if (!extensions || typeof extensions !== "object") {
    throw new Error(`Extension entry ${entryUrl.pathname} returned an invalid extension set`);
  }
  return extensions;
}
