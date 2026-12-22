import { useQuery } from "@tanstack/react-query";
import { clientModules } from "@/modules/client";
import type { ClientModule, SetupStep } from "@/modules/types.client";
import type { EmailSetup } from "@/shared/email";
import type { SetupInfo } from "@/shared/setup";
import { api } from "./api";

/** Admins only. Always asked again on return to a page: a step is often finished elsewhere, such as a key set in a terminal. */
export function useSetup(enabled = true) {
  return useQuery({ queryKey: ["setup"], queryFn: () => api.get<SetupInfo>("/api/setup"), enabled, staleTime: 0 });
}

const coreSteps = (email: EmailSetup): SetupStep[] => [
  { id: "core.company", title: "Fill in your company details", text: "Customers see the name and reply to the email address.", href: "/app/settings" },
  { id: "core.email", title: "Send email from your own domain", text: email.text, href: "/app/settings/email" },
  { id: "core.agent", title: "Let an AI agent make its first call", text: "Create a token and add it to Claude, Codex or another MCP client.", href: "/app/settings/api" },
];

/** The setup checklist in the server's order: it says what is done, the core and the modules say what to do and where. */
export function setupChecklist(info: SetupInfo, modules: readonly ClientModule[] = clientModules): Array<SetupStep & { done: boolean }> {
  const steps = new Map([...coreSteps(info.email), ...modules.flatMap((module) => module.setupSteps ?? [])].map((step) => [step.id, step]));
  return info.steps.flatMap(({ id, done }) => {
    const step = steps.get(id);
    return step ? [{ ...step, done }] : [];
  });
}

/** Nothing is left to do. A module that could not be checked may have something left. */
export function setupFinished(info: SetupInfo): boolean {
  return !info.failed.length && setupChecklist(info).every((step) => step.done);
}
