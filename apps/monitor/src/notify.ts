/**
 * Delivery core moved to @staysgreen/notifications so the API's
 * test-send endpoint reuses the exact same senders. Kept as a re-export
 * shim so existing worker imports (processor, tests) stay untouched.
 */
export * from "@staysgreen/notifications";
