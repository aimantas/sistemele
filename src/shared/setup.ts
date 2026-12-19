import type { EmailSetup, EmailState } from "./email";

/** Variables without which nobody can sign in for the first time. */
export type MissingVariable = "ADMIN_EMAILS" | "RESEND_API_KEY" | "EMAIL_FROM";

/** `setup` in GET /api/auth/session, only until the first person has signed in. It never says anything about an address. */
export interface FirstRun {
  missing: MissingVariable[];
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
