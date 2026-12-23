import { closestCorners, type CollisionDetection } from "@dnd-kit/core";
import type { Deal, DealMove, Stage } from "../shared/schema";

/**
 * What a dragged card is over, a card or a column. With a mouse or a finger it
 * is in the stage under the pointer: the nearest card of all can stand in the
 * next column when this one is short. Keys go from card to card. `stageOf`
 * tells the stage of a column or a card.
 */
export function dropTarget(stages: Pick<Stage, "id">[], stageOf: (id: string) => Pick<Stage, "id"> | undefined): CollisionDetection {
  return (args) => {
    const x = args.pointerCoordinates?.x ?? NaN;
    const stage = stages.find(({ id }) => {
      const column = args.droppableRects.get(id);
      return column && column.left <= x && x <= column.right;
    });
    return closestCorners(stage ? { ...args, droppableContainers: args.droppableContainers.filter(({ id }) => stageOf(String(id))?.id === stage.id) } : args);
  };
}

/**
 * The position of a deal dropped on `overId`, a card or the column itself, or
 * null when it stays where it is. `column` is the stage it lands in, in order.
 * The deal takes the place of the card under it, as the board shows while
 * dragging. Positions are fractional, so a move writes one row.
 */
export function dropPosition(column: Pick<Deal, "id" | "position">[], dealId: string, overId: string): number | null {
  const from = column.findIndex((deal) => deal.id === dealId);
  const over = column.findIndex((deal) => deal.id === overId);
  const others = column.filter((deal) => deal.id !== dealId);
  const to = over === -1 ? others.length : over;
  if (to === from) return null;
  const before = others[to - 1]?.position;
  const after = others[to]?.position;
  if (before === undefined) return after === undefined ? 1 : after - 1;
  return after === undefined ? before + 1 : (before + after) / 2;
}

/** The deal as the board shows it in a new place before the server has answered. */
export function placeDeal(deal: Deal, stage: Stage, position: number): Deal {
  return { ...deal, stage: stage.id, stageLabel: stage.label, stageKind: stage.kind, probabilityBps: stage.probabilityBps, position };
}

/**
 * The move that puts a deal back as it was before it went to `movedTo`. Null
 * when a deal left Won or Lost: the server would close it again with today's
 * date, not the date it was closed on.
 */
export function undoMove(before: Deal, movedTo: string): DealMove | null {
  if (before.stageKind !== "open" && before.stage !== movedTo) return null;
  return { stage: before.stage, position: before.position };
}

/** True when the deal is no longer where a move `left` it, so an undo would overwrite a newer move. */
export function movedSince(left: Deal, now: Deal): boolean {
  return now.stage !== left.stage || now.position !== left.position;
}
