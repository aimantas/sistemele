import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useDroppable, useSensor, useSensors, type DragEndEvent, type DragOverEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { clsx } from "clsx";
import { Plus, Settings2 } from "lucide-react";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { Link, useSearchParams } from "react-router";
import { ScrollRow } from "@/app/components/ScrollRow";
import { errorMessage } from "@/app/lib/api";
import { useFormat } from "@/app/lib/format";
import { Button, ButtonLink, Dialog, ErrorState, Field, PageHeader, Select, Spinner, Textarea, useToast } from "@/app/ui";
import type { Deal, DealMove, Stage } from "../shared/schema";
import { useDeals, useMoveDeal, useStages, useUndoMove } from "./api";
import { dropPosition, dropTarget, placeDeal, undoMove } from "./board";
import { DealDialog, NewDealDialog } from "./DealForm";

/** A drop that is not saved yet. The board already shows it. */
type PendingMove = { deal: Deal; stage: Stage; position: number };
const becomesLost = ({ deal, stage }: PendingMove) => stage.kind === "lost" && deal.stage !== stage.id;

/**
 * Kanban board: drag deals between stages with a mouse, a finger or the
 * keyboard. A message says where it went and offers Undo; dropping on a lost
 * stage asks for the reason first. `?new=1` opens the New deal dialog.
 */
export default function PipelinePage() {
  const format = useFormat();
  const [params, setParams] = useSearchParams();
  const mine = params.get("owner") === "me";
  const setCreating = (open: boolean) => setParams({ ...(mine ? { owner: "me" } : {}), ...(open ? { new: "1" } : {}) }, { replace: true });
  const listKey = mine ? { ownerId: "me" } : {};
  const stages = useStages();
  const deals = useDeals(listKey);
  const { move, moved, moving } = useMoves(listKey);
  const reducedMotion = useReducedMotion();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overStage, setOverStage] = useState<string | null>(null);
  const [editing, setEditing] = useState<Deal | null>(null);
  const [pending, setPending] = useState<PendingMove | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // A finger has to rest first: a swipe that starts on a card scrolls the board.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  if (deals.isLoading || stages.isLoading) return <Spinner />;
  if (deals.error || !deals.data) return <ErrorState error={deals.error} retry={() => deals.refetch()} />;
  if (stages.error || !stages.data) return <ErrorState error={stages.error} retry={() => stages.refetch()} />;
  const stageList = stages.data;
  // In the render that ends the drag, so the card settles where it was dropped instead of flying back first.
  const dealList = deals.data.map((deal) => (deal.id === pending?.deal.id ? placeDeal(deal, pending.stage, pending.position) : deal));
  const byStage = (stageId: string) => dealList.filter((deal) => deal.stage === stageId).sort((a, b) => a.position - b.position);
  const stageOf = (id: string): Stage | undefined => stageList.find((stage) => stage.id === id) ?? stageList.find((stage) => stage.id === dealList.find((deal) => deal.id === id)?.stage);
  const active = dealList.find((deal) => deal.id === activeId);
  const openDeals = dealList.filter((deal) => deal.stageKind === "open");
  const openValue = openDeals.reduce((sum, deal) => sum + deal.valueCents, 0);
  const weighted = openDeals.reduce((sum, deal) => sum + Math.floor((deal.valueCents * deal.probabilityBps) / 10_000), 0);

  const onDragOver = (event: DragOverEvent) => setOverStage(event.over ? (stageOf(String(event.over.id))?.id ?? null) : null);
  const stopDragging = () => {
    setActiveId(null);
    setOverStage(null);
    ignoreNextClick();
  };
  const onDragEnd = (event: DragEndEvent) => {
    stopDragging();
    const deal = dealList.find((item) => item.id === event.active.id);
    if (!deal || !event.over) return;
    const overId = String(event.over.id);
    const stage = stageOf(overId);
    if (!stage) return;
    const position = dropPosition(byStage(stage.id), deal.id, overId);
    if (position === null) return;
    const drop = { deal, stage, position };
    setPending(drop);
    if (!becomesLost(drop)) void save(drop);
  };
  const save = async (drop: PendingMove, lostReason?: string) => {
    const saved = await move(drop.deal, drop.stage, drop.position, lostReason);
    // Why it was lost stays on screen for another try.
    if (saved || !becomesLost(drop)) setPending((current) => (current === drop ? null : current));
  };

  return (
    <div>
      <PageHeader
        title="Pipeline"
        description={
          <span className="tabular">
            {format.money(openValue)} open · {format.money(weighted)} weighted
          </span>
        }
        actions={
          <>
            <Select aria-label="Whose deals" className="w-auto max-sm:h-10" value={mine ? "me" : ""} onChange={(event) => setParams(event.target.value ? { owner: "me" } : {})}>
              <option value="">Everyone's deals</option>
              <option value="me">My deals</option>
            </Select>
            <ButtonLink variant="outline" className="max-sm:h-10" to="/app/crm/stages" icon={<Settings2 />}>
              <span className="max-sm:sr-only">Stages</span>
            </ButtonLink>
            <Button variant="default" className="max-sm:h-10" icon={<Plus />} onClick={() => setCreating(true)}>
              New deal
            </Button>
          </>
        }
      />
      <DndContext
        sensors={sensors}
        collisionDetection={dropTarget(stageList, stageOf)}
        // At the edge of a phone the default passes a column in 0.2 seconds.
        autoScroll={{ acceleration: 4 }}
        // After a keyboard drop dnd-kit focuses the card, which would take the focus from the question why the deal was lost.
        accessibility={{ restoreFocus: !(pending && becomesLost(pending)) }}
        onDragStart={(event) => setActiveId(String(event.active.id))}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={stopDragging}
      >
        {/* Snapping would hold the row in place while a dragged card pushes against its edge. */}
        <ScrollRow className={clsx("-mx-4 flex scroll-px-4 gap-4 px-4 pb-4 sm:mx-0 sm:scroll-px-0 sm:px-0", !active && "snap-x")}>
          {stageList.map((stage) => {
            const column = byStage(stage.id);
            const total = column.reduce((sum, deal) => sum + deal.valueCents, 0);
            return (
              <Column key={stage.id} id={stage.id} label={stage.label} highlighted={overStage === stage.id}>
                <header className="grid gap-0.5 px-1 pb-3">
                  <h2 className="text-sm font-semibold">
                    {stage.label} <span className="font-normal text-muted-foreground">{column.length}</span>
                  </h2>
                  <p className="tabular text-xs text-muted-foreground">
                    {format.money(total)}
                    {stage.kind === "open" ? ` · ${format.vat(stage.probabilityBps)}` : null}
                  </p>
                </header>
                <SortableContext items={column.map((deal) => deal.id)} strategy={verticalListSortingStrategy}>
                  <ul className="grid min-h-24 grid-cols-1 content-start gap-2">
                    {column.map((deal) => (
                      <DealCard key={deal.id} deal={deal} onOpen={() => setEditing(deal)} />
                    ))}
                  </ul>
                </SortableContext>
              </Column>
            );
          })}
        </ScrollRow>
        <DragOverlay dropAnimation={reducedMotion ? null : undefined}>
          {active ? (
            // dnd-kit measures this box. Measured tilted, the card would start left of its column and the right arrow key would stop at the cards under it.
            <div>
              <DealCardBody deal={active} overlay />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
      {params.get("new") === "1" ? <NewDealDialog onClose={() => setCreating(false)} /> : null}
      {editing ? (
        <DealDialog
          key={editing.id}
          deal={dealList.find((deal) => deal.id === editing.id) ?? editing}
          onClose={() => setEditing(null)}
          onMoved={moved}
        />
      ) : null}
      {pending && becomesLost(pending) ? <LostDialog pending={pending} loading={moving} onClose={() => setPending(null)} onConfirm={(lostReason) => void save(pending, lostReason)} /> : null}
    </div>
  );
}

/** Letting go of a card ends in a click. dnd-kit hides it from React, so on a link it would load the whole page. */
function ignoreNextClick() {
  const ignore = (event: Event) => event.preventDefault();
  window.addEventListener("click", ignore, { capture: true });
  setTimeout(() => window.removeEventListener("click", ignore, { capture: true }), 50);
}

/** Moves deals, says where each one went and, where it can, offers to put it back as it was. */
function useMoves(listKey: object) {
  const toast = useToast();
  // mutateAsync: callbacks given to mutate are dropped when the next move starts or the page is left.
  const { mutateAsync, isPending } = useMoveDeal(listKey);
  const { mutateAsync: undoAsync } = useUndoMove(listKey);
  const failed = (deal: Deal, error: unknown) => toast(`${deal.title} was not moved. ${errorMessage(error)}`, "danger");

  const undo = (left: Deal, back: DealMove) =>
    undoAsync({ left, back }).then(
      (deal) => toast(deal ? `${deal.title} is back in ${deal.stageLabel}` : `${left.title} was moved again since, so Undo changed nothing`),
      (error: unknown) => failed(left, error),
    );
  const moved = (before: Deal, left: Deal) => {
    const back = undoMove(before, left.stage);
    toast(
      `${left.title} moved ${left.stage === before.stage ? "within" : "to"} ${left.stageLabel}`,
      back ? { action: { label: "Undo", onClick: () => void undo(left, back), focusAfter: () => document.getElementById(cardId(left.id)) } } : undefined,
    );
  };
  /** True when the deal moved. */
  const move = (deal: Deal, stage: Stage, position: number, lostReason?: string) =>
    mutateAsync({ id: deal.id, stage: stage.id, position, lostReason }).then(
      (left) => (moved(deal, left), true),
      (error: unknown) => (failed(deal, error), false),
    );
  return { move, moved, moving: isPending };
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/** dnd-kit animates the drop from JavaScript, which the reduced-motion rule in styles.css does not reach. */
function useReducedMotion() {
  return useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(REDUCED_MOTION);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    () => window.matchMedia(REDUCED_MOTION).matches,
    () => false,
  );
}

function Column({ id, label, highlighted, children }: { id: string; label: string; highlighted: boolean; children: React.ReactNode }) {
  const { setNodeRef } = useDroppable({ id });
  return (
    <section ref={setNodeRef} aria-label={label} className={clsx("w-72 shrink-0 snap-start rounded-xl border p-3 transition-colors sm:w-auto sm:min-w-48 sm:flex-1", highlighted ? "border-primary bg-primary/5" : "border-border bg-muted/50")}>
      {children}
    </section>
  );
}

const cardId = (dealId: string) => `deal-${dealId}`;

/** The deal whose card had the focus when it left a column. In the next column the card is a new element, which takes the focus over. */
let focusedDeal: string | null = null;

function DealCard({ deal, onOpen }: { deal: Deal; onOpen: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: deal.id });
  useLayoutEffect(() => {
    const card = document.getElementById(cardId(deal.id));
    if (focusedDeal === deal.id) card?.focus();
    focusedDeal = null;
    return () => {
      if (card?.contains(document.activeElement)) focusedDeal = deal.id;
    };
  }, [deal.id]);
  return (
    <li id={cardId(deal.id)} ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={clsx("touch-manipulation select-none [-webkit-touch-callout:none]", isDragging && "opacity-40")} {...attributes} {...listeners}>
      <DealCardBody deal={deal} onOpen={onOpen} />
    </li>
  );
}

/**
 * What a link or button inside a card keeps for itself: Enter and Space use it
 * (on the card itself they pick it up), and Ctrl+click opens the browser's menu
 * on a Mac, which dnd-kit blocks as soon as a press may become a drag.
 */
const ownEvents = {
  onKeyDown: (event: React.KeyboardEvent) => event.stopPropagation(),
  onMouseDown: (event: React.MouseEvent) => (event.ctrlKey ? event.stopPropagation() : undefined),
};

function DealCardBody({ deal, overlay, onOpen }: { deal: Deal; overlay?: boolean; onOpen?: () => void }) {
  const format = useFormat();
  return (
    <div className={clsx("rounded-md border border-border bg-card p-3 wrap-anywhere", overlay ? "rotate-2 cursor-grabbing shadow-xl *:pointer-events-none" : "cursor-grab active:cursor-grabbing")}>
      <button type="button" className="block text-left text-sm font-medium hover:text-primary hover:underline" onClick={onOpen} {...ownEvents}>
        {deal.title}
      </button>
      <Link to={`/app/crm/contacts/${deal.contactId}`} className="text-xs text-muted-foreground hover:text-primary hover:underline" {...ownEvents}>
        {deal.contactName}
      </Link>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 text-xs">
        <span className="tabular font-semibold">{format.money(deal.valueCents)}</span>
        <span className="max-w-full truncate text-muted-foreground">{[deal.expectedCloseDate ? format.date(deal.expectedCloseDate) : null, deal.ownerName].filter(Boolean).join(" · ")}</span>
      </div>
      {deal.stageKind === "lost" && deal.lostReason ? <p className="mt-1 truncate text-xs text-destructive">{deal.lostReason}</p> : null}
    </div>
  );
}

function LostDialog({ pending, loading, onClose, onConfirm }: { pending: PendingMove; loading: boolean; onClose: () => void; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  const dealId = pending.deal.id;
  // A new card stands where the dialog was opened from, so the dialog cannot find its way back. Later, because until it is gone it keeps the focus.
  useEffect(() => () => void setTimeout(() => document.getElementById(cardId(dealId))?.focus()), [dealId]);
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Mark ${pending.deal.title} ${pending.stage.label.toLowerCase()}?`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" loading={loading} onClick={() => onConfirm(reason)}>
            Move to {pending.stage.label}
          </Button>
        </>
      }
    >
      <Field label="Why was it lost?">
        {(props) => <Textarea {...props} autoFocus rows={3} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Price, timing, went with a competitor …" />}
      </Field>
    </Dialog>
  );
}
