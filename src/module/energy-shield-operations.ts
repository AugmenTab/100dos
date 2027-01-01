import type { PcDerivation } from "./derivation/prepare-pc.js";

// ── Energy Shield operation boundaries ──────────────────────────────────
//
// Shield state follows Item operations (acquisition, activation, equip,
// containment, grant links, Race and Soldier Type selection, grant edits,
// deletion, Gear exhaustion), however they arrive. An operation is
// bounded explicitly, on the client that initiates it:
//   - It starts when a write to the Actor's Items is issued (every Item
//     writer goes through Dos100Item's static create/update/delete, and
//     inventory batches through commitPlan) and no operation is open for
//     the Actor on this client. The eligible sources then are its "before".
//   - Writes issued while it is open join it: the cascades the Item
//     lifecycle starts (alpha.1 children switched on, exclusive Race and
//     Soldier Type selection, grants created, internal Magazines) are
//     issued from its hooks, and the hooks also hand over their async
//     cascade work (trackShieldCascade).
//   - It ends when its own write and everything that joined it have
//     settled, succeeded or not: a refused write simply settles. Then the
//     eligible sources are compared with "before".
// Each operation's transitions are recorded losslessly, in order, until a
// reconciliation consumes them: a source that left is marked reset (its
// state is discarded even if it is eligible again by then, so it returns
// at baseline), and one that arrived is marked introduced. Every mark
// carries the event number it was recorded at (increasing per Actor), and
// a reconciliation acknowledges exactly the events it planned from: a
// later transition of the same source, recorded while that plan was in
// flight, stays pending for the next one. Writes that
// overlap in time on one client are one operation; awaited writes, however
// quick, are separate. Preparation and rendering never prompt or write.

type ShieldActor = Actor & { derivation?: PcDerivation };

// `inQueue`: the operation is the executor's own write, run inside its
// per-Actor queue (commitPlan); work it ends with must not queue there
// again behind itself.
type Operation = { before: ReadonlySet<string>; pending: Promise<unknown>[]; done: Promise<void>; finish: () => void; inQueue: boolean };

export type OperationEndContext = { inQueue: boolean };

// Per source, the event number of its latest unacknowledged mark.
export type ShieldMarks = { introduced: ReadonlyMap<string, number>; reset: ReadonlyMap<string, number> };

type Tracker = {
  open: Operation | null;
  introduced: Map<string, number>;
  reset: Map<string, number>;
  // The last event number given out (transient: this client's session).
  event: number;
  // This client's shield work for the Actor (reconciliations and manual
  // operations), one at a time, in order.
  lane: Promise<void>;
};

const trackers = new WeakMap<Actor, Tracker>();

type OperationEndHandler = (actor: Actor, context: OperationEndContext) => void | Promise<unknown>;
const operationEndHandlers: OperationEndHandler[] = [];

// The reconcilers' entry point, called after every operation (and, for
// the shield reconciler, Actor creation): the Energy Shield reconciler,
// and the Sense selection's (sense-selection.ts). Registered to keep this
// module free of planning. A handler that returns work makes the
// operation's writer wait for it (after the operation has closed): the
// Sense selection's cleanup, so an awaited Item write has its stale
// selection cleared before the caller's next write. The shield
// reconciler's work runs in its lane and isn't awaited (it may prompt).
export function registerShieldOperationEnd(handler: OperationEndHandler): void {
  operationEndHandlers.push(handler);
}

function onOperationEnd(actor: Actor, context: OperationEndContext): Promise<unknown> {
  const work: Promise<unknown>[] = [];
  for (const handler of operationEndHandlers) {
    const result = handler(actor, context);
    if (result) work.push(result.catch((error: unknown) => console.error("100DOS | Operation end handler failed", error)));
  }
  return Promise.all(work);
}

export function shieldActor(actor: Actor | null | undefined): ShieldActor | null {
  return actor && actor.type === "pc" ? (actor as ShieldActor) : null;
}

export function eligibleShieldIds(actor: Actor): Set<string> {
  return new Set(((actor as ShieldActor).derivation?.collection.energyShields ?? []).map((source) => source.itemId));
}

function tracker(actor: Actor): Tracker {
  let found = trackers.get(actor);
  if (!found) {
    found = { open: null, introduced: new Map(), reset: new Map(), event: 0, lane: Promise.resolve() };
    trackers.set(actor, found);
  }
  return found;
}

// Runs a write to the Actor's Items as (part of) one logical operation.
// The returned promise settles once the operation has closed and the work
// its end handlers return has finished. `inQueue` marks the executor's
// own write inside its per-Actor queue (see Operation).
export function withShieldOperation<T>(owner: Actor | null | undefined, write: () => Promise<T>, options: { inQueue?: boolean } = {}): Promise<T> {
  const actor = shieldActor(owner);
  if (!actor) return write();
  const tracked = tracker(actor);
  if (tracked.open) {
    const joined = write();
    tracked.open.pending.push(joined);
    return joined;
  }
  let finish = () => {};
  const done = new Promise<void>((resolve) => (finish = resolve));
  const operation: Operation = { before: eligibleShieldIds(actor), pending: [], done, finish, inQueue: options.inQueue === true };
  tracked.open = operation;
  let own: Promise<T>;
  try {
    own = write();
  } catch (error) {
    void close(actor, tracked, operation);
    throw error;
  }
  operation.pending.unshift(own);
  return (async () => {
    try {
      // Whatever joins meanwhile is appended; settle it all.
      for (let i = 0; i < operation.pending.length; i++) await operation.pending[i]!.catch(() => undefined);
      return await own;
    } finally {
      await close(actor, tracked, operation);
    }
  })();
}

// Async cascade work started from an Item hook during an operation (it
// may issue its writes later than the hook): the operation waits for it.
export function trackShieldCascade(owner: Actor | null | undefined, work: Promise<unknown>): void {
  const actor = shieldActor(owner);
  const open = actor ? trackers.get(actor)?.open : null;
  if (open) open.pending.push(work);
  void work.catch((error: unknown) => console.error("100DOS | Item cascade failed", error));
}

function close(actor: ShieldActor, tracked: Tracker, operation: Operation): Promise<unknown> {
  if (tracked.open === operation) tracked.open = null;
  const after = eligibleShieldIds(actor);
  for (const id of operation.before) if (!after.has(id)) tracked.reset.set(id, ++tracked.event);
  for (const id of after) if (!operation.before.has(id)) tracked.introduced.set(id, ++tracked.event);
  operation.finish();
  return onOperationEnd(actor, { inQueue: operation.inQueue });
}

// A newly created Actor's sources, as if introduced by one operation.
export function markShieldsIntroduced(actor: Actor, ids: Iterable<string>): void {
  const tracked = tracker(actor);
  for (const id of ids) tracked.introduced.set(id, ++tracked.event);
}

// The transitions recorded so far, not yet acknowledged: a snapshot.
export function shieldMarks(actor: Actor): ShieldMarks {
  const tracked = tracker(actor);
  return { introduced: new Map(tracked.introduced), reset: new Map(tracked.reset) };
}

// Called once a reconciliation planned from these marks has been applied
// (or found nothing to change): a mark is consumed only if it is still the
// event the snapshot saw, so one recorded meanwhile (even for the same
// source) waits for the next reconciliation.
export function consumeShieldMarks(actor: Actor, marks: ShieldMarks): void {
  const tracked = tracker(actor);
  for (const [id, event] of marks.introduced) if (tracked.introduced.get(id) === event) tracked.introduced.delete(id);
  for (const [id, event] of marks.reset) if (tracked.reset.get(id) === event) tracked.reset.delete(id);
}

// Runs shield work in the Actor's lane, after everything queued before it.
export function inShieldLane<T>(actor: Actor, task: () => Promise<T>): Promise<T> {
  const tracked = tracker(actor);
  const next = tracked.lane.then(task);
  tracked.lane = next.then(
    () => undefined,
    (error: unknown) => console.error("100DOS | Energy Shield operation failed", error),
  );
  return next;
}

// Resolves once this client has no operation open on the Actor and its
// lane is idle: every operation it started has been reconciled (including
// any decision asked), and every manual operation queued has finished.
export async function shieldOperationsSettled(actor: Actor): Promise<void> {
  const tracked = trackers.get(actor);
  if (!tracked) return;
  for (;;) {
    if (tracked.open) {
      await tracked.open.done;
      continue;
    }
    const lane = tracked.lane;
    await lane;
    if (tracked.lane === lane && !tracked.open) return;
  }
}

// Waits for the operations open on the Actor (not the lane): a manual
// operation queued after this runs after their reconciliations.
export async function shieldOperationsClosed(actor: Actor): Promise<void> {
  const tracked = trackers.get(actor);
  while (tracked?.open) await tracked.open.done;
}
