/** Sentinel returned by the API for saved notification-channel secrets. */
export const REDACTED_CHANNEL_SECRET = "[redacted]";

/** True when a channel field holds a saved secret hidden by the API. */
export function isRedactedSecret(value: string | null | undefined): boolean {
  return value === REDACTED_CHANNEL_SECRET;
}
