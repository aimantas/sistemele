import type { EmailSetup, EmailState } from "./email";

/** What nobody can sign in without: a variable, or the tables of the database. */
export type MissingPiece = "ADMIN_EMAILS" | "RESEND_API_KEY" | "EMAIL_FROM" | "MIGRATIONS";

/** `setup` in GET /api/auth/session, only until the first person has signed in. It never says anything about an address. */
export interface FirstRun {
  missing: MissingPiece[];
  email: EmailState;
}

/** Whether one step of the setup checklist is done. Its title and link are the client step with the same id. */
export interface SetupStatus {
  /** "<module>.<name>", e.g. "crm.first-lead". */
  id: string;
  done: boolean;
}

/** GET /api/setup and the core_setup_status tool. */
export interface SetupInfo {
  email: EmailSetup;
  steps: SetupStatus[];
  /** Modules whose steps could not be checked: `steps` misses them. */
  failed: Array<{ module: string; name: string }>;
}
