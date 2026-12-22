import type { TokenScope } from "./auth";

/** The limits of a token in words, e.g. ["read only", "CRM and Quotes"]. Empty when it has none. */
export function describeScope(scope: Pick<TokenScope, "access" | "modules" | "canManage">, modules: ReadonlyArray<{ id: string; name: string }>): string[] {
  const limits: string[] = [];
  if (scope.access === "read") limits.push("read only");
  if (scope.modules) {
    // A module that is switched off has no name here.
    const names = scope.modules.map((id) => modules.find((module) => module.id === id)?.name ?? id);
    limits.push(names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "no modules"));
  }
  if (scope.canManage) limits.push("manages people and settings");
  return limits;
}
