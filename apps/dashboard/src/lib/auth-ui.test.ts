import { describe, expect, it } from "vitest";
import {
  canSubmitPasswordForm,
  classifyResetPasswordFailure,
  classifyVerifyEmailFailure,
  emailDeliveryUnavailableMessage,
  forgotPasswordSuccessMessage,
  resetLinkErrorMessage,
  validateNewPassword,
  validatePasswordConfirmation,
  verifyEmailErrorMessage,
} from "./auth-ui";

describe("password form validation", () => {
  it("requires 8–200 characters", () => {
    expect(validateNewPassword("short")).toBe("Use at least 8 characters.");
    expect(validateNewPassword("12345678")).toBeNull();
    expect(validateNewPassword("x".repeat(200))).toBeNull();
    expect(validateNewPassword("x".repeat(201))).toBe("Password must be at most 200 characters.");
  });

  it("validates confirmation without nagging on an empty field", () => {
    expect(validatePasswordConfirmation("secret123", "")).toBeNull();
    expect(validatePasswordConfirmation("secret123", "secret123")).toBeNull();
    expect(validatePasswordConfirmation("secret123", "secret124")).toBe("Passwords do not match.");
  });

  it("only allows submission when the password is valid and matches", () => {
    expect(canSubmitPasswordForm("secret123", "secret123")).toBe(true);
    expect(canSubmitPasswordForm("short", "short")).toBe(false);
    expect(canSubmitPasswordForm("secret123", "secret1234")).toBe(false);
    expect(canSubmitPasswordForm("secret123", "")).toBe(false);
  });
});

describe("API failure classification", () => {
  it("maps reset-password responses to expired, invalid, invalid_body or generic", () => {
    expect(classifyResetPasswordFailure(410, "token_expired")).toBe("expired");
    expect(classifyResetPasswordFailure(400, "token_expired")).toBe("expired");
    expect(classifyResetPasswordFailure(400, "invalid_token")).toBe("invalid");
    expect(classifyResetPasswordFailure(400, "invalid_body")).toBe("invalid_body");
    expect(classifyResetPasswordFailure(502, "request_failed")).toBe("generic");
    expect(classifyResetPasswordFailure(500, null)).toBe("generic");
  });

  it("maps verify-email responses to expired, invalid or generic", () => {
    expect(classifyVerifyEmailFailure(410, "token_expired")).toBe("expired");
    expect(classifyVerifyEmailFailure(400, "invalid_token")).toBe("invalid");
    expect(classifyVerifyEmailFailure(400, "invalid_body")).toBe("invalid");
    expect(classifyVerifyEmailFailure(502, "request_failed")).toBe("generic");
    expect(classifyVerifyEmailFailure(500, undefined)).toBe("generic");
  });
});

describe("helper copy", () => {
  it("keeps forgot-password confirmation generic and explains disabled SMTP", () => {
    const enabled = forgotPasswordSuccessMessage(true);
    expect(enabled).toContain("If an account exists");
    expect(enabled).toContain("60 minutes");
    const disabled = forgotPasswordSuccessMessage(false);
    expect(disabled).toContain("If an account exists");
    expect(disabled).not.toContain("we've sent");
    expect(disabled).toContain("not configured");
  });

  it("provides distinct expired vs invalid copy for reset links", () => {
    expect(resetLinkErrorMessage("expired").title).toMatch(/expired/i);
    expect(resetLinkErrorMessage("expired").description).toContain("60 minutes");
    expect(resetLinkErrorMessage("invalid").title).toMatch(/invalid/i);
    expect(resetLinkErrorMessage("invalid").description).toMatch(/already used|malformed/i);
  });

  it("provides distinct expired vs invalid copy for verification links", () => {
    expect(verifyEmailErrorMessage("expired").title).toMatch(/expired/i);
    expect(verifyEmailErrorMessage("expired").description).toContain("24 hours");
    expect(verifyEmailErrorMessage("invalid").title).toMatch(/invalid/i);
    expect(emailDeliveryUnavailableMessage()).toContain("SMTP");
  });
});
