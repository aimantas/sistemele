/**
 * Whether email from this installation can reach people: no key or no sender,
 * Resend's shared test sender, or an address of your own.
 */
export type EmailState = "not_connected" | "test_sender" | "ready";

/** The same words in Settings, the setup checklist, the API, the core tools and `npm run doctor`. */
export const EMAIL_STATES: Record<EmailState, { label: string; text: string }> = {
  not_connected: { label: "Not connected", text: "No email is sent. Add a Resend API key and a sender." },
  test_sender: { label: "Test sender only", text: "Resend's test address delivers only to your own Resend account. Add your domain." },
  ready: { label: "Ready", text: "A Resend API key and your own sender are set." },
};

/** What the API and the core tools say about email. */
export interface EmailSetup {
  state: EmailState;
  /** What the state means, in words. */
  text: string;
  /** The sender (EMAIL_FROM). */
  from: string;
}

/** The answer to POST /api/users: the person is added whatever happens to the email. */
export interface InviteResult {
  id: string;
  email: {
    status: "sent" | "logged" | "failed";
    /** Why it was not sent, in plain words. */
    reason?: string;
  };
}

/** The answer to "Send a test email to me". */
export interface TestEmailResult {
  status: "sent" | "logged" | "failed";
  /** What happened and what to do next, in plain words. */
  message: string;
  /** The provider's own answer when it refused. */
  detail?: string;
}
