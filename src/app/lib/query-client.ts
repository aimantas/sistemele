import { onlineManager, QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api";

const isOnline = () => onlineManager.isOnline();

/**
 * Offline, loading fails at once and the screen says why; by default it would
 * wait without a word. What is already loaded stays on screen and refreshes
 * when the connection is back. Changes do wait for the connection: one-click
 * actions, such as completing a task, have no place to show an error.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      networkMode: "always",
      refetchOnMount: isOnline,
      refetchOnWindowFocus: isOnline,
      refetchOnReconnect: true,
      // Do not retry client errors (validation, auth, not found).
      retry: (count, error) => isOnline() && !(error instanceof ApiError && error.status < 500) && count < 2,
    },
  },
});
