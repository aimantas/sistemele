import { CheckCircle2 } from "lucide-react";
import { Link } from "react-router";
import { WidgetFallback } from "@/app/dashboard/WidgetFallback";
import { useFormat } from "@/app/lib/format";
import { useCompleteTask, useContacts, useLeads, useOpenTasks, useStages } from "./api";
import { isDue, LeadStatusBadge } from "./parts";

/** Dashboard cards. Keep each one small: a title row, a few lines, a link to the full screen. */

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
  if (leads.data.items.length === 0) return <p className="text-sm text-muted-foreground">No open leads. Website requests land here.</p>;
  const items = [...leads.data.items].sort((a, b) => Number(isDue(b.followUpOn)) - Number(isDue(a.followUpOn))).slice(0, 8);
  return (
    <ul className="grid gap-1">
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

export function OpenTasksWidget() {
  const format = useFormat();
  const tasks = useOpenTasks();
  const complete = useCompleteTask();
  if (!tasks.data) return <WidgetFallback query={tasks} />;
  if (tasks.data.length === 0) return <p className="text-sm text-muted-foreground">No open tasks. Add one from a lead's or contact's timeline.</p>;
  const today = new Date().toISOString().slice(0, 10);
  return (
    <ul className="grid gap-1">
      {tasks.data.slice(0, 12).map((task) => (
        <li key={task.id} className="flex items-start gap-2 rounded-md px-1 py-1.5 hover:bg-background">
          <button type="button" aria-label={`Mark "${task.body}" done`} className="mt-0.5 text-muted-foreground hover:text-success" onClick={() => complete.mutate(task.id)}>
            <CheckCircle2 className="size-4" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm">{task.body}</p>
            <p className="truncate text-xs text-muted-foreground">
              {task.contactId ? (
                <Link to={`/app/crm/contacts/${task.contactId}`} className="hover:underline">
                  {task.contactName}
                </Link>
              ) : task.leadId ? (
                <Link to={`/app/crm/leads/${task.leadId}`} className="hover:underline">
                  {task.leadName} (lead)
                </Link>
              ) : null}
              {task.dueAt ? <span className={task.dueAt.slice(0, 10) < today ? "font-medium text-destructive" : ""}> · due {format.date(task.dueAt)}</span> : null}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function RecentContactsWidget() {
  const format = useFormat();
  const contacts = useContacts({ limit: 6 });
  if (!contacts.data) return <WidgetFallback query={contacts} />;
  if (contacts.data.items.length === 0) return <p className="text-sm text-muted-foreground">No contacts yet.</p>;
  return (
    <ul className="grid gap-1">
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
