import { Link } from "react-router";
import { WidgetFallback } from "@/app/dashboard/WidgetFallback";
import { useFormat } from "@/app/lib/format";
import { hasWebsite } from "@/shared/site";
import { useContacts, useLeads, useOpenTasks, useStages } from "./api";
import { isDue, LeadStatusBadge } from "./parts";
import { OPEN_TASKS_LIMIT, TaskList } from "./TaskList";

/**
 * Dashboard cards. Keep each one small: a title row, a few lines, a link to the full screen.
 * A list with `truncate` needs `grid-cols-1`: without it a long name makes the list wider than a phone.
 */

export function PipelineWidget() {
  const format = useFormat();
  const stages = useStages();
  if (!stages.data) return <WidgetFallback query={stages} />;
  const open = stages.data.filter((stage) => stage.kind === "open");
  const max = Math.max(1, ...open.map((stage) => stage.valueCents));
  return (
    <div className="grid gap-3">
      {open.map((stage) => (
        <Link key={stage.id} to="/app/crm/pipeline" className="group grid gap-1">
          <div className="flex items-baseline justify-between text-sm">
            <span className="font-medium group-hover:text-primary">
              {stage.label} <span className="text-muted-foreground">{stage.dealCount}</span>
            </span>
            <span className="tabular text-foreground/80">{format.money(stage.valueCents)}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary" style={{ width: `${(stage.valueCents / max) * 100}%` }} />
          </div>
        </Link>
      ))}
    </div>
  );
}

/** Open leads, follow-ups due first. */
export function LeadsWidget() {
  const format = useFormat();
  const leads = useLeads({ status: "open", limit: 20 });
  if (!leads.data) return <WidgetFallback query={leads} />;
  if (leads.data.items.length === 0) return <p className="text-sm text-muted-foreground">No open leads.{hasWebsite ? " Website requests land here." : null}</p>;
  const items = [...leads.data.items].sort((a, b) => Number(isDue(b.followUpOn)) - Number(isDue(a.followUpOn))).slice(0, 8);
  return (
    <ul className="grid grid-cols-1 gap-1">
      {items.map((lead) => (
        <li key={lead.id}>
          <Link to={`/app/crm/leads/${lead.id}`} className="flex items-center justify-between gap-3 rounded-md px-1 py-1.5 hover:bg-background">
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{lead.name}</span>
              <span className={`block truncate text-xs ${isDue(lead.followUpOn) ? "font-medium text-destructive" : "text-muted-foreground"}`}>
                {lead.followUpOn ? `Follow up ${format.date(lead.followUpOn)}` : lead.company || format.relative(lead.createdAt)}
              </span>
            </span>
            <LeadStatusBadge status={lead.status} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** How many tasks the card shows before it links to the Tasks page. */
const TASKS_ON_CARD = 12;

export function OpenTasksWidget() {
  const tasks = useOpenTasks();
  if (!tasks.data) return <WidgetFallback query={tasks} />;
  if (tasks.data.length === 0) return <p className="text-sm text-muted-foreground">No open tasks. Add one from a lead's or contact's timeline.</p>;
  const more = tasks.data.length - TASKS_ON_CARD;
  return (
    <>
      <TaskList tasks={tasks.data.slice(0, TASKS_ON_CARD)} compact />
      {more > 0 ? (
        <Link to="/app/crm/tasks" className="mt-2 inline-block px-2 py-1 text-sm font-medium text-primary underline-offset-4 hover:underline">
          {tasks.data.length >= OPEN_TASKS_LIMIT ? "At least " : ""}
          {more} more open {more === 1 ? "task" : "tasks"}
        </Link>
      ) : null}
    </>
  );
}

export function RecentContactsWidget() {
  const format = useFormat();
  const contacts = useContacts({ limit: 6 });
  if (!contacts.data) return <WidgetFallback query={contacts} />;
  if (contacts.data.items.length === 0) return <p className="text-sm text-muted-foreground">No contacts yet.</p>;
  return (
    <ul className="grid grid-cols-1 gap-1">
      {contacts.data.items.map((contact) => (
        <li key={contact.id}>
          <Link to={`/app/crm/contacts/${contact.id}`} className="flex items-center justify-between gap-3 rounded-md px-1 py-1.5 hover:bg-background">
            <span className="truncate text-sm font-medium">{contact.name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{format.relative(contact.updatedAt)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
