import type { Mutation, QueryClient } from "@tanstack/react-query";

/** Changes that could not be saved, without those that had failed `before`. */
export function failedSaves(client: QueryClient, before: Mutation[] = []): Mutation[] {
  return client.getMutationCache().findAll({ status: "error", predicate: (save) => !before.includes(save) });
}

/**
 * A deploy removes the files of the version before it, so a tab that was open
 * asks for the code of a screen that is gone. Reloads the page when the server
 * has another version than this tab, and says whether it does.
 *
 * The screen that was left may still be saving, and a reload would cut that
 * off. So it waits for the answer, and does not reload when the save fails:
 * nobody would hear of it.
 *
 * It never loops: a tab reloads once from each version, and not at all when the
 * browser cannot remember that it did.
 */
export async function reloadForNewVersion(client: QueryClient, failedBefore: Mutation[], signal: AbortSignal): Promise<boolean> {
  try {
    // The start file in index.html. Its name follows from the code of every screen.
    const running = document.querySelector('script[type="module"][src]')?.getAttribute("src");
    const key = `sistemele.reloaded:${running}`;
    if (!running || sessionStorage.getItem(key)) return false;
    const page = await fetch("/app", { cache: "no-store", signal });
    if (!page.ok || (await page.text()).includes(running)) return false;
    while (client.isMutating() > 0 && !signal.aborted) await new Promise((done) => setTimeout(done, 50));
    // Too late, or the person has gone to another screen meanwhile and may be typing there.
    signal.throwIfAborted();
    if (failedSaves(client, failedBefore).length > 0) return false;
    sessionStorage.setItem(key, "1");
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}
