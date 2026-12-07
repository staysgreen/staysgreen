import { beforeEach, describe, expect, it, vi } from "vitest";
import { createR2Storage, keyFromUrl, logoKey, loadR2Config, publicUrlFor } from "./storage";

const send = vi.fn().mockResolvedValue({});

vi.mock("@aws-sdk/client-s3", () => {
  class S3Client {
    send = send;
  }
  class PutObjectCommand {
    constructor(public input: unknown) {}
  }
  class GetObjectCommand {
    constructor(public input: unknown) {}
  }
  class DeleteObjectCommand {
    constructor(public input: unknown) {}
  }
  return { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand };
});

const config = {
  accountId: "acc",
  accessKeyId: "key",
  secretAccessKey: "secret",
  bucket: "assets",
  publicBaseUrl: null as string | null,
};

describe("loadR2Config", () => {
  it("returns null when any required var is missing", () => {
    expect(loadR2Config({})).toBeNull();
    expect(loadR2Config({ R2_ACCOUNT_ID: "a", R2_BUCKET: "b" })).toBeNull();
  });

  it("trims the trailing slash from the public base URL", () => {
    const cfg = loadR2Config({
      R2_ACCOUNT_ID: "a",
      R2_ACCESS_KEY_ID: "k",
      R2_SECRET_ACCESS_KEY: "s",
      R2_BUCKET: "b",
      R2_PUBLIC_BASE_URL: "https://cdn.example.com//",
    });
    expect(cfg?.publicBaseUrl).toBe("https://cdn.example.com");
  });
});

describe("logoKey", () => {
  it("builds a namespaced key per page with a safe extension", () => {
    expect(logoKey("p1", "image/png")).toMatch(/^status-pages\/p1\/logo-[0-9a-f-]+\.png$/);
    expect(logoKey("p1", "image/svg+xml")).toMatch(/\.svg$/);
    expect(logoKey("p1", "image/jpeg")).toMatch(/\.jpg$/);
  });

  it("returns null for unsupported content types", () => {
    expect(logoKey("p1", "text/html")).toBeNull();
    expect(logoKey("p1", "application/octet-stream")).toBeNull();
  });
});

describe("publicUrlFor / keyFromUrl", () => {
  it("round-trips a proxied URL without a public base", () => {
    const key = "status-pages/p1/logo-abc.png";
    const url = publicUrlFor(null, key);
    expect(url).toBe(`/v1/public/files/${key}`);
    expect(keyFromUrl(null, url)).toBe(key);
  });

  it("round-trips a public base URL", () => {
    const cfg = { ...config, publicBaseUrl: "https://cdn.example.com" };
    const key = "status-pages/p1/logo-abc.png";
    const url = publicUrlFor(cfg, key);
    expect(url).toBe(`https://cdn.example.com/${key}`);
    expect(keyFromUrl(cfg, url)).toBe(key);
  });

  it("returns null for foreign URLs", () => {
    expect(keyFromUrl(null, "https://elsewhere.example.com/x.png")).toBeNull();
  });
});

describe("createR2Storage", () => {
  beforeEach(() => {
    send.mockClear();
  });

  it("puts objects into the configured bucket", async () => {
    const storage = createR2Storage(config);
    await storage.put("k", new Uint8Array([1]), "image/png");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].input).toMatchObject({
      Bucket: "assets",
      Key: "k",
      ContentType: "image/png",
    });
  });

  it("gets objects with content type", async () => {
    send.mockResolvedValueOnce({ Body: "stream", ContentType: "image/png" });
    const storage = createR2Storage(config);
    const object = await storage.get("k");
    expect(object).toEqual({ body: "stream", contentType: "image/png" });
  });

  it("returns null when the key does not exist", async () => {
    send.mockRejectedValueOnce({ name: "NoSuchKey" });
    const storage = createR2Storage(config);
    expect(await storage.get("missing")).toBeNull();
  });

  it("propagates other storage errors", async () => {
    send.mockRejectedValueOnce(new Error("network down"));
    const storage = createR2Storage(config);
    await expect(storage.get("k")).rejects.toThrow("network down");
  });

  it("deletes objects", async () => {
    const storage = createR2Storage(config);
    await storage.delete("k");
    expect(send.mock.calls[0]![0].input).toMatchObject({ Bucket: "assets", Key: "k" });
  });
});
