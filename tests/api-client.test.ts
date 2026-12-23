import { focusManager, MutationObserver, onlineManager, QueryObserver, type QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface ApiModule {
  api: { get(path: string): Promise<unknown>; post(path: string): Promise<unknown> };
  errorMessage(error: unknown): string;
}
// Globs, not imports: the dashboard needs browser types, which the tests' tsconfig leaves out.
const { api, errorMessage } = import.meta.glob<ApiModule>("/src/app/lib/api.ts", { eager: true })["/src/app/lib/api.ts"]!;
const { queryClient } = import.meta.glob<{ queryClient: QueryClient }>("/src/app/lib/query-client.ts", { eager: true })["/src/app/lib/query-client.ts"]!;

const UNREACHABLE = "Could not reach the server. Check your connection and try again.";
const fetchMock = vi.fn<() => Promise<Response>>();
const noConnection = () => Promise.reject(new TypeError("Failed to fetch"));
const list = { queryKey: ["crm", "contacts"], queryFn: () => api.get("/api/crm/contacts") };

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock.mockReset());
  queryClient.mount();
});
afterEach(() => {
  queryClient.unmount();
  queryClient.clear();
  onlineManager.setOnline(true);
  focusManager.setFocused(undefined);
  vi.unstubAllGlobals();
});

describe("without a connection", () => {
  it("says the server could not be reached, not what the browser says", async () => {
    fetchMock.mockImplementation(noConnection);
    const error = await api.get("/api/me").catch((reason: unknown) => reason);
    expect(errorMessage(error)).toBe(UNREACHABLE);
  });

  it("fails a list at once instead of loading without a word", async () => {
    fetchMock.mockImplementation(noConnection);
    onlineManager.setOnline(false);
    const observer = new QueryObserver(queryClient, list);
    const stop = observer.subscribe(() => undefined);
    await vi.waitFor(() => expect(errorMessage(observer.getCurrentResult().error)).toBe(UNREACHABLE));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    stop();
  });

  it("holds a change until the connection is back, because one-click actions have no place for an error", async () => {
    fetchMock.mockImplementation(async () => Response.json({ ok: true }));
    onlineManager.setOnline(false);
    const complete = new MutationObserver(queryClient, { mutationFn: () => api.post("/api/crm/activities/act_1/complete") });
    complete.mutate().catch(() => undefined);
    await vi.waitFor(() => expect(complete.getCurrentResult()).toMatchObject({ status: "pending", isPaused: true }));
    expect(fetchMock).not.toHaveBeenCalled();

    onlineManager.setOnline(true);
    await vi.waitFor(() => expect(complete.getCurrentResult().data).toEqual({ ok: true }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps a loaded list on screen and refreshes it when the connection is back", async () => {
    fetchMock.mockImplementation(async () => Response.json({ items: ["old"] }));
    const observer = new QueryObserver(queryClient, { ...list, staleTime: 0 });
    const stop = observer.subscribe(() => undefined);
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual({ items: ["old"] }));

    onlineManager.setOnline(false);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    expect(observer.getCurrentResult()).toMatchObject({ data: { items: ["old"] }, fetchStatus: "idle", error: null });

    fetchMock.mockImplementation(async () => Response.json({ items: ["new"] }));
    onlineManager.setOnline(true);
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual({ items: ["new"] }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    stop();
  });
});

describe("retries", () => {
  it("tries a failing server again, but not a request the server refused", async () => {
    const attempts = async (status: number) => {
      fetchMock.mockReset().mockImplementation(async () => Response.json({ error: { code: "x", message: "No." } }, { status }));
      await queryClient.fetchQuery({ ...list, retryDelay: 1 }).catch(() => undefined);
      return fetchMock.mock.calls.length;
    };
    expect(await attempts(500)).toBe(3);
    expect(await attempts(422)).toBe(1);
  });
});
