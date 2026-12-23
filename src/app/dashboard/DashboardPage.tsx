import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { clsx } from "clsx";
import { GripVertical, LayoutTemplate, Maximize2, Minimize2, Plus, RotateCcw, Settings2, Trash2 } from "lucide-react";
import { Component, Suspense, useMemo, useState, type ReactNode } from "react";
import type { DashboardLayout, DashboardWidgetInstance, WidgetSize } from "@/shared/api";
import { roleAtLeast } from "@/shared/auth";
import type { WidgetDefinition } from "@/modules/types.client";
import { api } from "../lib/api";
import { useCan, useUser } from "../lib/session";
import { setupFinished, useSetup } from "../lib/setup";
import { Button, ConfirmDialog, Dialog, IconButton, PageHeader, Spinner, Textarea, useToast } from "../ui";
import { useMetrics } from "./core-widgets";
import { findWidget, moduleIds, widgetRegistry, widgetTypes } from "./registry";
import { dashboardTemplates, layoutFromTemplate, type AvailableCards } from "./templates";
import { withCode, WidgetError, WidgetFallback } from "./WidgetFallback";

// Static class maps so Tailwind can see every class.
const COL_SPAN: Record<WidgetSize["w"], string> = { 1: "", 2: "sm:col-span-2", 3: "sm:col-span-2 xl:col-span-3", 4: "sm:col-span-2 xl:col-span-4" };
const ROW_SPAN: Record<WidgetSize["h"], string> = { 1: "", 2: "row-span-2" };

/** Never waits for the metrics: until they load (or if they fail), the modules that are on decide which KPI cards to offer. */
function useAvailableCards(): AvailableCards {
  const metrics = useMetrics().data?.available;
  return useMemo(() => ({ types: widgetTypes, modules: moduleIds, metrics: metrics && new Set(metrics.map((metric) => metric.key)) }), [metrics]);
}

/** The saved layout. The default template stands in when there is none or it could not be loaded. */
function useLayout(available: AvailableCards) {
  const saved = useQuery({ queryKey: ["dashboard-layout"], queryFn: () => api.get<{ layout: DashboardLayout | null }>("/api/dashboard/layout") });
  const fallback = useMemo(() => layoutFromTemplate(dashboardTemplates[0], available), [available]);
  return { saved, layout: saved.data?.layout ?? fallback };
}

/** Which widgets this person can have now. A setup card needs an unfinished setup; when that cannot be checked, the card says so. The other cards never wait for the answer. */
function useOfferedWidgets(): (widget: WidgetDefinition) => boolean {
  const user = useUser();
  const setup = useSetup(useCan("admin"));
  const unfinished = setup.data ? !setupFinished(setup.data) : setup.isFetched;
  return (widget) => roleAtLeast(user.role, widget.minRole ?? "member") && (!widget.setup || unfinished);
}

export default function DashboardPage() {
  const user = useUser();
  const toast = useToast();
  const queryClient = useQueryClient();
  const available = useAvailableCards();
  const { saved, layout } = useLayout(available);
  const offered = useOfferedWidgets();
  const [draft, setDraft] = useState<DashboardLayout | null>(null);
  const [adding, setAdding] = useState(false);
  const [choosingTemplate, setChoosingTemplate] = useState(false);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [editingNote, setEditingNote] = useState<DashboardWidgetInstance | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const editing = draft !== null;
  const current = draft ?? layout;

  const save = useMutation({
    mutationFn: ({ next }: { next: DashboardLayout; message: string }) => api.put<{ layout: DashboardLayout }>("/api/dashboard/layout", next),
    onSuccess: (data, { message }) => {
      queryClient.setQueryData(["dashboard-layout"], data);
      setDraft(null);
      toast(message);
    },
    onError: (error) => toast(withCode("Could not save the dashboard. Try again.", error), "danger"),
  });
  const reset = useMutation({
    mutationFn: () => api.delete("/api/dashboard/layout"),
    onSuccess: () => {
      queryClient.setQueryData(["dashboard-layout"], { layout: null });
      setDraft(null);
      setConfirmingReset(false);
      toast("Dashboard reset to the default");
    },
    onError: (error) => toast(withCode("Could not reset the dashboard. Try again.", error), "danger"),
  });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const visible = current.widgets.filter((widget) => {
    const definition = findWidget(widget.type);
    return definition && offered(definition);
  });
  const update = (next: DashboardWidgetInstance[]) => setDraft({ version: 1, widgets: next });
  const without = (id: string) => current.widgets.filter((item) => item.id !== id);

  const onDragStart = (event: DragStartEvent) => setActiveId(String(event.active.id));
  const onDragEnd = (event: DragEndEvent) => {
    setActiveId(null);
    if (!draft || !event.over || event.active.id === event.over.id) return;
    const from = draft.widgets.findIndex((widget) => widget.id === event.active.id);
    const to = draft.widgets.findIndex((widget) => widget.id === event.over?.id);
    if (from >= 0 && to >= 0) update(arrayMove(draft.widgets, from, to));
  };
  const active = activeId ? current.widgets.find((widget) => widget.id === activeId) : undefined;
  const templates = dashboardTemplates.map((template) => ({ ...template, layout: layoutFromTemplate(template, available) })).filter((template) => template.layout.widgets.length > 0);

  return (
    <div>
      <PageHeader
        title={`Hello${user.name ? `, ${user.name.split(" ")[0]}` : ""}`}
        description={editing ? "Drag cards to reorder. Use the arrows to resize. Save when you are done." : undefined}
        actions={
          editing ? (
            <>
              <Button variant="outline" icon={<Plus />} onClick={() => setAdding(true)}>
                Add card
              </Button>
              <Button variant="outline" icon={<LayoutTemplate />} onClick={() => setChoosingTemplate(true)}>
                Templates
              </Button>
              {saved.data?.layout ? (
                <Button variant="ghost" icon={<RotateCcw />} onClick={() => setConfirmingReset(true)}>
                  Reset
                </Button>
              ) : null}
              <Button variant="ghost" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button variant="default" onClick={() => save.mutate({ next: draft, message: "Dashboard saved" })} loading={save.isPending}>
                Save layout
              </Button>
            </>
          ) : (
            // Off until the saved layout is here: saving a draft of the default cards would replace it.
            <Button variant="outline" icon={<Settings2 />} disabled={!saved.data} onClick={() => setDraft(structuredClone(layout))}>
              Customize
            </Button>
          )
        }
      />

      {saved.isFetched && !saved.data ? (
        <div className="mb-4 rounded-xl border bg-card px-4 py-3">
          <WidgetError message={withCode("Could not load your saved layout. These are the default cards, and Customize is off until it loads.", saved.error)} retry={() => saved.refetch()} retrying={saved.isFetching} />
        </div>
      ) : null}
      {!saved.isFetched ? (
        <Spinner />
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setActiveId(null)}>
          <SortableContext items={visible.map((widget) => widget.id)} strategy={rectSortingStrategy} disabled={!editing}>
            {/* Clipped during a drag: a wide card in a narrow card's place reaches past the grid, and the page would scroll sideways. */}
            <div className={clsx("grid grid-flow-row-dense auto-rows-[minmax(168px,auto)] grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4", active && "overflow-x-clip")}>
              {visible.map((widget) => (
                <SortableWidget
                  key={widget.id}
                  widget={widget}
                  editing={editing}
                  onResize={(size) => update(current.widgets.map((item) => (item.id === widget.id ? { ...item, size } : item)))}
                  onRemove={() => update(without(widget.id))}
                  // Like Customize: not before the saved layout is here.
                  onHide={saved.data ? () => save.mutate({ next: { version: 1, widgets: without(widget.id) }, message: "Card hidden. Customize → Add card brings it back." }) : undefined}
                  onEdit={widget.type === "core.note" ? () => setEditingNote(widget) : undefined}
                />
              ))}
              {editing ? (
                <button
                  type="button"
                  onClick={() => setAdding(true)}
                  className="flex min-h-[168px] flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-input text-muted-foreground hover:border-primary hover:text-primary"
                >
                  <Plus className="size-5" />
                  <span className="text-sm font-medium">Add card</span>
                </button>
              ) : null}
            </div>
          </SortableContext>
          <DragOverlay>{active ? <WidgetCard widget={active} editing overlay /> : null}</DragOverlay>
        </DndContext>
      )}

      <AddWidgetDialog
        open={adding}
        offered={offered}
        onClose={() => setAdding(false)}
        onAdd={(widget) => {
          update([...(draft ?? layout).widgets, widget]);
          setAdding(false);
        }}
      />
      <Dialog open={choosingTemplate} onClose={() => setChoosingTemplate(false)} title="Start from a template">
        <ul className="grid gap-2">
          {templates.map((template) => (
            <li key={template.id}>
              <button
                type="button"
                className="w-full rounded-md border border-border px-4 py-3 text-left hover:border-primary hover:bg-primary/5"
                onClick={() => {
                  setDraft(template.layout);
                  setChoosingTemplate(false);
                }}
              >
                <span className="block font-medium">{template.name}</span>
                <span className="block text-sm text-muted-foreground">{template.description}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-sm text-muted-foreground">A template replaces the cards in your draft. Nothing is saved until you press Save layout.</p>
      </Dialog>
      <ConfirmDialog
        open={confirmingReset}
        title="Reset your dashboard?"
        message="Your saved layout and the text of its note cards are deleted, and the default cards come back. Your records are not touched. This cannot be undone."
        confirmLabel="Reset dashboard"
        loading={reset.isPending}
        onConfirm={() => reset.mutate()}
        onClose={() => setConfirmingReset(false)}
      />
      <NoteEditor
        widget={editingNote}
        onClose={() => setEditingNote(null)}
        onSave={(text) => {
          if (!editingNote) return;
          update(current.widgets.map((item) => (item.id === editingNote.id ? { ...item, config: { ...item.config, text } } : item)));
          setEditingNote(null);
        }}
      />
    </div>
  );
}

function SortableWidget(props: { widget: DashboardWidgetInstance; editing: boolean; onResize: (size: WidgetSize) => void; onRemove: () => void; onHide?: () => void; onEdit?: () => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: props.widget.id, disabled: !props.editing });
  return (
    <div
      ref={setNodeRef}
      // Translate, not Transform: cards differ in size, and Transform would stretch each one to fill its neighbour's place.
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={clsx(COL_SPAN[props.widget.size.w], ROW_SPAN[props.widget.size.h], isDragging && "opacity-40")}
    >
      <WidgetCard {...props} handle={{ ref: setActivatorNodeRef, ...attributes, ...listeners }} />
    </div>
  );
}

function WidgetCard({
  widget,
  editing,
  overlay,
  handle,
  onResize,
  onRemove,
  onHide,
  onEdit,
}: {
  widget: DashboardWidgetInstance;
  editing: boolean;
  overlay?: boolean;
  handle?: Record<string, unknown> & { ref?: (element: HTMLElement | null) => void };
  onResize?: (size: WidgetSize) => void;
  onRemove?: () => void;
  onHide?: () => void;
  onEdit?: () => void;
}) {
  const definition = findWidget(widget.type);
  if (!definition) return null;
  const Widget = definition.component;
  const { w, h } = widget.size;
  return (
    <section className={clsx("flex h-full flex-col rounded-xl border bg-card", editing ? "border-input" : "border-border", overlay && "rotate-1 shadow-2xl")} aria-label={definition.title}>
      <header className={clsx("flex min-h-11 items-center gap-1 border-b border-border px-3", definition.bare && !editing && "hidden")}>
        {editing ? (
          <button type="button" className="-ml-1 inline-grid size-8 cursor-grab touch-none place-items-center rounded-md text-muted-foreground hover:bg-muted active:cursor-grabbing" aria-label={`Move ${definition.title}`} {...handle}>
            <GripVertical className="size-4" />
          </button>
        ) : null}
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground/80">{definition.title}</h2>
        {editing && onResize ? (
          <div className="flex items-center">
            <IconButton label="Narrower" disabled={w === 1} onClick={() => onResize({ w: (w - 1) as WidgetSize["w"], h })}>
              <Minimize2 />
            </IconButton>
            <IconButton label="Wider" disabled={w === 4} onClick={() => onResize({ w: (w + 1) as WidgetSize["w"], h })}>
              <Maximize2 />
            </IconButton>
            <button type="button" className="h-8 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted" onClick={() => onResize({ w, h: h === 1 ? 2 : 1 })}>
              {h === 1 ? "Taller" : "Shorter"}
            </button>
            {onEdit ? (
              <button type="button" className="h-8 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted" onClick={onEdit}>
                Edit
              </button>
            ) : null}
            <IconButton label={`Remove ${definition.title}`} onClick={onRemove}>
              <Trash2 />
            </IconButton>
          </div>
        ) : null}
        {definition.setup && onHide && !editing ? (
          <Button variant="ghost" size="sm" className="-mr-2 text-muted-foreground" aria-label={`Hide ${definition.title}`} onClick={onHide}>
            Hide
          </Button>
        ) : null}
      </header>
      <div className={clsx("min-h-0 flex-1 overflow-auto p-4", editing && "pointer-events-none select-none")}>
        <WidgetBoundary retry={editing ? undefined : () => window.location.reload()}>
          <Suspense fallback={<Spinner />}>
            <Widget config={widget.config ?? {}} size={widget.size} />
          </Suspense>
        </WidgetBoundary>
      </div>
    </section>
  );
}

/**
 * One failing widget never breaks the whole dashboard. Try again reloads the
 * page, because React.lazy never asks twice for code that did not download. It
 * is not offered while customizing: a reload would lose the draft.
 */
class WidgetBoundary extends Component<{ retry?: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <WidgetError retry={this.props.retry} /> : this.props.children;
  }
}

function AddWidgetDialog({ open, offered, onClose, onAdd }: { open: boolean; offered: (widget: WidgetDefinition) => boolean; onClose: () => void; onAdd: (widget: DashboardWidgetInstance) => void }) {
  const metrics = useMetrics();
  const add = (type: string, size: WidgetSize, config?: Record<string, unknown>) => onAdd({ id: crypto.randomUUID().slice(0, 8), type, size, config });
  const widgets = widgetRegistry.filter((widget) => widget.type !== "core.metric" && offered(widget));
  return (
    <Dialog open={open} onClose={onClose} title="Add a card" size="lg">
      <h3 className="mb-2 text-sm font-semibold text-muted-foreground uppercase">Numbers</h3>
      <div className="mb-6">
        {metrics.data ? (
          <ul className="grid gap-2 sm:grid-cols-2">
            {metrics.data.available.map((metric) => (
              <li key={metric.key}>
                <button type="button" className="h-full w-full rounded-md border border-border px-3 py-2 text-left hover:border-primary hover:bg-primary/5" onClick={() => add("core.metric", { w: 1, h: 1 }, { metric: metric.key })}>
                  <span className="block text-sm font-medium">{metric.label}</span>
                  <span className="block text-xs text-muted-foreground">{metric.description}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <WidgetFallback query={metrics} message="Could not load the numbers." />
        )}
      </div>
      <h3 className="mb-2 text-sm font-semibold text-muted-foreground uppercase">Cards</h3>
      <ul className="grid gap-2 sm:grid-cols-2">
        {widgets.map((widget) => (
          <li key={widget.type}>
            <button type="button" className="h-full w-full rounded-md border border-border px-3 py-2 text-left hover:border-primary hover:bg-primary/5" onClick={() => add(widget.type, widget.defaultSize)}>
              <span className="block text-sm font-medium">{widget.title}</span>
              <span className="block text-xs text-muted-foreground">{widget.description}</span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

function NoteEditor({ widget, onClose, onSave }: { widget: DashboardWidgetInstance | null; onClose: () => void; onSave: (text: string) => void }) {
  const [text, setText] = useState("");
  // Every opening starts from the card's own text, so what was typed before Cancel is gone.
  const [openId, setOpenId] = useState<string | null>(null);
  const widgetId = widget?.id ?? null;
  if (widgetId !== openId) {
    setOpenId(widgetId);
    if (widget) setText(String(widget.config?.text ?? ""));
  }
  return (
    <Dialog
      open={Boolean(widget)}
      onClose={onClose}
      title="Edit note"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="default" onClick={() => onSave(text.slice(0, 1000))}>
            Update note
          </Button>
        </>
      }
    >
      <Textarea aria-label="Note text" value={text} maxLength={1000} rows={5} onChange={(event) => setText(event.target.value)} />
    </Dialog>
  );
}
