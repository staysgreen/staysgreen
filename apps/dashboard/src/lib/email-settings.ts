/**
 * Pure helpers/types for the Settings → E-mail page (testable with Vitest).
 */

export interface EmailSuppression {
  id: string;
  workspaceId?: string;
  email: string;
  reason: string;
  createdBy: string | null;
  createdByEmail?: string | null;
  createdAt: string;
}

export interface EmailSuppressionsResponse {
  items: EmailSuppression[];
  total: number;
  q?: string | null;
  limit: number;
  offset: number;
}

export const SUPPRESSION_PAGE_SIZE = 100;

export function buildSuppressionsQuery(q?: string): string {
  const params = new URLSearchParams();
  const trimmed = q?.trim();
  if (trimmed) params.set("q", trimmed);
  params.set("limit", String(SUPPRESSION_PAGE_SIZE));
  params.set("offset", "0");
  return params.toString();
}

export function suppressionErrorMessage(code: string | undefined): string {
  switch (code) {
    case "forbidden":
      return "You need owner or admin access to manage the suppression list.";
    case "invalid_body":
      return "Enter a valid e-mail address (and an optional reason up to 100 characters).";
    case "not_found":
      return "That suppression entry no longer exists. Refresh the list.";
    default:
      return "Could not update the suppression list. Please try again.";
  }
}
