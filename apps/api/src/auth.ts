/**
 * Password hashing (scrypt, zero-dependency) and JWT session tokens.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { sign, verify } from "hono/jwt";

const scrypt = promisify(scryptCb) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

const KEYLEN = 64;

/** Format: scrypt$<saltHex>$<hashHex> */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, KEYLEN);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltHex, hashHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length);
  return timingSafeEqual(expected, actual);
}

export interface SessionPayload {
  sub: string;
  exp: number;
  /** Session row id; tokens without one predate revocable sessions. */
  sid?: string;
}

export interface VerifiedSession {
  userId: string;
  sessionId: string | null;
}

export async function signSession(
  userId: string,
  secret: string,
  ttlSeconds = 7 * 24 * 3600,
  sessionId?: string,
): Promise<string> {
  const payload: SessionPayload = {
    sub: userId,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    ...(sessionId ? { sid: sessionId } : {}),
  };
  return sign({ ...payload }, secret);
}

/**
 * Full token verification: returns the user id and the (optional) session row
 * id. Kept separate from verifySession so existing callers/tests that only need
 * the user id stay simple.
 */
export async function verifySessionDetails(token: string, secret: string): Promise<VerifiedSession | null> {
  try {
    const payload = (await verify(token, secret, "HS256")) as {
      sub?: unknown;
      exp?: unknown;
      sid?: unknown;
    };
    if (typeof payload.sub !== "string") return null;
    return {
      userId: payload.sub,
      sessionId: typeof payload.sid === "string" ? payload.sid : null,
    };
  } catch {
    return null;
  }
}

/** Returns the user id, or null for invalid/expired tokens. */
export async function verifySession(token: string, secret: string): Promise<string | null> {
  const details = await verifySessionDetails(token, secret);
  return details?.userId ?? null;
}
