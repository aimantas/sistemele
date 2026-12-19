import { AlertCircle } from "lucide-react";
import { Button, Spinner } from "../ui";

/** The part of a query result WidgetFallback reads. */
interface PendingQuery {
  isFetched: boolean;
  isFetching: boolean;
  refetch: () => unknown;
}

/**
 * What a card shows while its data is missing: a spinner, then a short error
 * with Try again. Every widget that loads data starts with
 * `if (!leads.data) return <WidgetFallback query={leads} />;`
 */
export function WidgetFallback({ query, message }: { query: PendingQuery; message?: string }) {
  // Fetched and still no data means the request failed. The note stays while Try again runs.
  return query.isFetched ? <WidgetError message={message} retry={() => query.refetch()} retrying={query.isFetching} /> : <Spinner />;
}

/** A short "could not load" note with Try again, for one card or a section of the dashboard. */
export function WidgetError({ message = "Could not load this card.", retry, retrying }: { message?: string; retry?: () => void; retrying?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <p role="status" className="flex items-start gap-2 text-sm text-foreground/80">
        <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
        {message}
      </p>
      {retry ? (
        // Cards ignore the pointer while the dashboard is customized; this button still works.
        <Button variant="outline" size="sm" className="pointer-events-auto" loading={retrying} onClick={retry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}
