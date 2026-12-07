/**
 * File storage abstraction backed by Cloudflare R2 (S3-compatible API).
 *
 * Null (disabled) when R2 env vars are missing — self-host friendly, same
 * pattern as the mailer. When a public base URL is configured, uploaded
 * objects are referenced directly; otherwise the API serves them through
 * GET /v1/public/files/* so the bucket can stay fully private.
 */
import { PutObjectCommand, GetObjectCommand, DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /** Public base URL of the bucket (optional). When unset, files are proxied via the API. */
  publicBaseUrl: string | null;
}

export function loadR2Config(source: Record<string, string | undefined>): R2Config | null {
  const accountId = source.R2_ACCOUNT_ID;
  const accessKeyId = source.R2_ACCESS_KEY_ID;
  const secretAccessKey = source.R2_SECRET_ACCESS_KEY;
  const bucket = source.R2_BUCKET;
  // all-or-nothing: a half-configured R2 would fail at upload time anyway
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;
  const publicBaseUrl = source.R2_PUBLIC_BASE_URL?.replace(/\/+$/, "") || null;
  return { accountId, accessKeyId, secretAccessKey, bucket, publicBaseUrl };
}

export interface StoredObject {
  body: ReadableStream | Uint8Array;
  contentType: string | null;
}

export interface FileStorage {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<StoredObject | null>;
  delete(key: string): Promise<void>;
}

/** Public URL for a stored object (null → proxy through the API). */
export function publicUrlFor(config: R2Config | null, key: string): string {
  if (config?.publicBaseUrl) return `${config.publicBaseUrl}/${key}`;
  return `/v1/public/files/${key}`;
}

/** Extracts the object key back out of a stored logo URL (best effort). */
export function keyFromUrl(config: R2Config | null, url: string): string | null {
  if (config?.publicBaseUrl && url.startsWith(`${config.publicBaseUrl}/`)) {
    return url.slice(config.publicBaseUrl.length + 1);
  }
  if (url.startsWith("/v1/public/files/")) return url.slice("/v1/public/files/".length);
  return null;
}

const ALLOWED_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "svg"] as const;

function extensionFor(contentType: string): string | null {
  const normalized = contentType.split(";")[0]!.trim().toLowerCase();
  const map: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/svg+xml": "svg",
  };
  const ext = map[normalized];
  return ext && (ALLOWED_EXTENSIONS as readonly string[]).includes(ext) ? ext : null;
}

/** Status page logo key: `status-pages/<pageId>/logo-<random>.<ext>` */
export function logoKey(pageId: string, contentType: string): string | null {
  const ext = extensionFor(contentType);
  if (!ext) return null;
  const rand = crypto.randomUUID().slice(0, 12);
  return `status-pages/${pageId}/logo-${rand}.${ext}`;
}

export function createR2Storage(config: R2Config): FileStorage {
  const client = new S3Client({
    region: "auto",
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
  const bucket = config.bucket;

  return {
    async put(key, body, contentType) {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }));
    },

    async get(key) {
      try {
        const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        return { body: res.Body as ReadableStream, contentType: res.ContentType ?? null };
      } catch (err) {
        if ((err as { name?: string }).name === "NoSuchKey") return null;
        throw err;
      }
    },

    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
  };
}
