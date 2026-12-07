export const ROLES = ["owner", "admin", "member", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export function canManage(role: string): boolean {
  return role === "owner" || role === "admin";
}

export function canWrite(role: string): boolean {
  return role !== "viewer";
}
