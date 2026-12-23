import { ListTodo } from "lucide-react";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "@/app/ui";
import { useOpenTasks } from "./api";
import { OPEN_TASKS_LIMIT, TaskList } from "./TaskList";

export default function TasksPage() {
  const tasks = useOpenTasks();
  const count = tasks.data?.length ?? 0;
  return (
    <div className="max-w-3xl">
      <PageHeader title="Tasks" description={count >= OPEN_TASKS_LIMIT ? `These are the ${count} most urgent open tasks. Any others appear as you complete these.` : undefined} />
      <div className="grid grid-cols-1 gap-4">
        {tasks.isPending ? <Spinner /> : null}
        {tasks.error ? <ErrorState error={tasks.error} retry={() => tasks.refetch()} /> : null}
        {tasks.data?.length === 0 ? <EmptyState icon={<ListTodo />} title="Nothing to do" description="Tasks you add on a lead's or contact's timeline appear here." /> : null}
        {tasks.data?.length ? (
          <Card className="p-3">
            <TaskList tasks={tasks.data} />
          </Card>
        ) : null}
      </div>
    </div>
  );
}
