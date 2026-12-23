import { CheckCircle2, Loader2 } from "lucide-react";
import { Link } from "react-router";
import { cn } from "@/lib/utils";
import { errorMessage } from "@/app/lib/api";
import { useFormat } from "@/app/lib/format";
import { IconButton } from "@/app/ui";
import type { Activity } from "../shared/schema";
import { useCompleteTask } from "./api";

/** The most open tasks the API returns at once (`listActivities` in server/service.ts), most urgent first. It gives no total. */
export const OPEN_TASKS_LIMIT = 100;

/** Open tasks, each with a Done button. `compact` cuts long text to one line, for a dashboard card. */
export function TaskList({ tasks, compact = false }: { tasks: Activity[]; compact?: boolean }) {
  return (
    // grid-cols-1 lets the column shrink: without it, a long text cut to one line makes the list wider than a phone.
    <ul className="grid grid-cols-1 gap-1">
      {tasks.map((task) => (
        <TaskRow key={task.id} task={task} compact={compact} />
      ))}
    </ul>
  );
}

function TaskRow({ task, compact }: { task: Activity; compact: boolean }) {
  const format = useFormat();
  // One mutation per row: a failure stays next to its task while others are ticked.
  const complete = useCompleteTask();
  // Done, but the list could not refresh.
  if (complete.isSuccess) return null;
  const overdue = task.dueAt !== null && task.dueAt.slice(0, 10) < new Date().toISOString().slice(0, 10);
  const wrap = compact ? "truncate" : "wrap-anywhere";
  return (
    <li className="flex items-start gap-1 rounded-md px-1 hover:bg-background">
      {/* Not disabled while it runs, so the keyboard focus stays on the row. */}
      <IconButton label={`Mark "${task.body}" done`} title="Mark done" className="hover:text-success" aria-busy={complete.isPending || undefined} onClick={() => (complete.isPending ? undefined : complete.mutate(task.id))}>
        {complete.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <CheckCircle2 aria-hidden />}
      </IconButton>
      <div className="min-w-0 flex-1 py-1.5">
        <p className={cn("text-sm", wrap, !compact && "whitespace-pre-line")}>{task.body}</p>
        <p className={cn("text-xs text-muted-foreground", wrap)}>
          {task.contactId ? (
            <Link to={`/app/crm/contacts/${task.contactId}`} className="hover:underline">
              {task.contactName}
            </Link>
          ) : task.leadId ? (
            <Link to={`/app/crm/leads/${task.leadId}`} className="hover:underline">
              {task.leadName} (lead)
            </Link>
          ) : null}
          {task.dueAt ? <span className={overdue ? "font-medium text-destructive" : ""}> · due {format.date(task.dueAt)}</span> : null}
        </p>
        {complete.isError ? (
          <p role="alert" className="mt-1 text-xs font-medium wrap-anywhere text-destructive">
            Could not mark this done. {errorMessage(complete.error)}
          </p>
        ) : null}
      </div>
    </li>
  );
}
