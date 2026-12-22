export const ROLES = ["owner", "admin", "member"] as const;
export type Role = (typeof ROLES)[number];

const RANK: Record<Role, number> = { member: 1, admin: 2, owner: 3 };

/** True when `role` is at least `minimum` (owner > admin > member). */
export function roleAtLeast(role: Role, minimum: Role): boolean {
  return RANK[role] >= RANK[minimum];
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** "session" for the browser, "token" for API tokens used by agents and scripts. */
  via: "session" | "token";
  /** What the token may do. Set only for requests that carry one. */
  token?: TokenScope;
}

export const TOKEN_ACCESS = ["read", "write"] as const;
export type TokenAccess = (typeof TOKEN_ACCESS)[number];

/** The limits of an API token, on top of its role. */
export interface TokenScope {
  id: string;
  name: string;
  /** "read" never changes data. */
  access: TokenAccess;
  /** Module ids it works in; null means every module. */
  modules: string[] | null;
  /** May manage people, company settings and the owner's tokens. Only an owner can allow it. */
  canManage: boolean;
  /** ISO time; null when it does not expire. */
  expiresAt: string | null;
}

/** GET /api/api-tokens. */
export interface ApiToken extends TokenScope {
  /** The first characters, to recognise it by. */
  prefix: string;
  role: Role;
  createdAt: string;
  lastUsedAt: string | null;
}
