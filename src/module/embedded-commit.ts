import { serialized } from "./inventory/commit.js";
import { requestExecution } from "./inventory/executor.js";
import { type PlanResult, planErr, planOk } from "./inventory/plan.js";
import {
  type ConsequenceOutcome,
  type EmbeddedConsequence,
  type EmbeddedPlan,
  type EmbeddedState,
  type SupercombineResult,
  EMBEDDED_OBJECT_KINDS,
  embeddedLanded,
  embeddedUpdate,
  emptyEmbedded,
  planEmbedded,
} from "./embedded-objects.js";

// ── Embedded objects: the executor's side ───────────────────────────────
//
// The same authority as ledger plans (ledger-commit.ts): a request reaches
// the active GM through a User query, the requester's ownership of the
// target Actor is checked, and the write runs in the Actor's shared queue.
// The plan is applied to the state as stored at its turn, so a manual edit
// shown before another client's change is refused as stale, and an
// ingestion retried after it landed is a no-op. One Actor update writes
// every record, event and ingested key together; it is read back.

export const EMBEDDED_QUERY = "dos100.commitEmbeddedObjects";

export type EmbeddedCommit = { outcomes: ConsequenceOutcome[]; changed: boolean };

// The stored state; an Actor that never held a record stores none.
export function stored(actor: Actor): EmbeddedState {
  const system = actor.toObject().system as { embedded?: EmbeddedState };
  return system.embedded ?? emptyEmbedded();
}

export function commitEmbeddedPlan(actor: Actor, plan: EmbeddedPlan): Promise<PlanResult<EmbeddedCommit>> {
  if (!actor.isOwner) return Promise.resolve(planErr("permission"));
  return serialized(actor.id, async () => {
    const before = stored(actor);
    const absent = (actor.toObject().system as { embedded?: unknown }).embedded === undefined;
    const result = planEmbedded(before, plan);
    if (!result.ok) return planErr(result.reason === "notFound" ? "notFound" : result.reason === "stale" ? "stale" : "invalidAmount", (result.problems ?? []).join(","));
    const update = embeddedUpdate(before, result.change, () => new foundry.data.operators.ForcedDeletion(), absent);
    if (update === null) return planOk({ outcomes: result.change.outcomes, changed: false });
    let detail = "Foundry refused the change (see the notification)";
    try {
      await actor.update(update);
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error);
    }
    return embeddedLanded(stored(actor), result.change) ? planOk({ outcomes: result.change.outcomes, changed: true }) : planErr("rejected", detail);
  });
}

// A plan's shape, before anything reads it. Drafts and consequences are
// checked again by the pure planner.
export function isEmbeddedPlan(value: unknown): value is EmbeddedPlan {
  if (value === null || typeof value !== "object") return false;
  const plan = value as Record<string, unknown>;
  const draft = (d: unknown) => d !== null && typeof d === "object" && (EMBEDDED_OBJECT_KINDS as readonly unknown[]).includes((d as { kind?: unknown }).kind);
  switch (plan.kind) {
    case "add":
      return typeof plan.id === "string" && /^[A-Za-z0-9]{1,32}$/.test(plan.id) && draft(plan.draft);
    case "edit":
      return typeof plan.id === "string" && draft(plan.draft) && typeof plan.expected === "object" && plan.expected !== null;
    case "remove":
      return typeof plan.id === "string" && typeof plan.expected === "object" && plan.expected !== null;
    case "clearGroup":
      return typeof plan.group === "string" && Array.isArray(plan.expectedIds) && plan.expectedIds.every((id) => typeof id === "string");
    case "ingest":
      return Array.isArray(plan.consequences) && plan.consequences.every(isConsequence);
    case "detonate":
      return typeof plan.eventId === "string" && Array.isArray(plan.dice) && plan.dice.every((d) => Number.isSafeInteger(d)) && (plan.struck === null || typeof plan.struck === "string");
    case "results":
      return (
        typeof plan.eventId === "string" &&
        Array.isArray(plan.results) &&
        plan.results.every((r) => r !== null && typeof r === "object" && typeof r.name === "string" && Number.isSafeInteger(r.severity) && (r.key === null || typeof r.key === "string") && (r.location === null || typeof r.location === "string") && (r.tokenUuid === null || typeof r.tokenUuid === "string"))
      );
    default:
      return false;
  }
}

function isConsequence(value: unknown): value is EmbeddedConsequence {
  if (value === null || typeof value !== "object") return false;
  const c = value as Record<string, unknown>;
  const provenance = c.provenance as Record<string, unknown> | null;
  return (
    provenance !== null &&
    typeof provenance === "object" &&
    typeof provenance.executionId === "string" &&
    Number.isSafeInteger(provenance.testIndex) &&
    Number.isSafeInteger(provenance.hitIndex) &&
    (provenance.partIndex === undefined || provenance.partIndex === null || (Number.isSafeInteger(provenance.partIndex) && (provenance.partIndex as number) >= 1)) &&
    (c.status === "confirmed" || c.status === "provisional") &&
    typeof c.hit === "boolean" &&
    typeof c.rules === "object" &&
    c.rules !== null &&
    typeof c.source === "object" &&
    c.source !== null &&
    typeof (c.source as { instance?: unknown }).instance === "string"
  );
}

export type EmbeddedRequest = { actorUuid: string; plan: EmbeddedPlan };

export async function handleEmbeddedQuery(data: unknown, context: { user: User }): Promise<PlanResult<EmbeddedCommit>> {
  if (data === null || typeof data !== "object") return planErr("invalidRequest");
  const { actorUuid, plan } = data as Partial<EmbeddedRequest>;
  if (typeof actorUuid !== "string" || !isEmbeddedPlan(plan)) return planErr("invalidRequest");
  const actor = fromUuidSync<unknown>(actorUuid);
  if (!(actor instanceof Actor)) return planErr("notFound", actorUuid);
  if (!actor.testUserPermission(context.user, "OWNER")) return planErr("permission");
  return commitEmbeddedPlan(actor, plan);
}

// The requester's side: by UUID, so an unlinked token's own Actor is the
// one written, never its base Actor.
export function submitEmbeddedPlan(actor: Actor, plan: EmbeddedPlan): Promise<PlanResult<EmbeddedCommit>> {
  if (!isEmbeddedPlan(plan)) return Promise.resolve(planErr("invalidRequest"));
  if (!actor.isOwner) return Promise.resolve(planErr("permission"));
  return requestExecution(EMBEDDED_QUERY, { actorUuid: actor.uuid, plan }, () => commitEmbeddedPlan(actor, plan));
}

// The shared ingestion operation for confirmed consequences (fixtures now,
// the Attack execution's identities later). Each consequence lodges once.
export function ingestEmbeddedConsequences(actor: Actor, consequences: EmbeddedConsequence[]): Promise<PlanResult<EmbeddedCommit>> {
  return submitEmbeddedPlan(actor, { kind: "ingest", consequences });
}

// A Supercombine's dice and the token it struck, kept on its event once (a
// retry keeps the first).
export function recordDetonation(actor: Actor, eventId: string, dice: number[], struck: string | null): Promise<PlanResult<EmbeddedCommit>> {
  return submitEmbeddedPlan(actor, { kind: "detonate", eventId, dice, struck });
}

// The Special Damage a Supercombine caused, kept on its event once.
export function recordSupercombineResults(actor: Actor, eventId: string, results: SupercombineResult[]): Promise<PlanResult<EmbeddedCommit>> {
  return submitEmbeddedPlan(actor, { kind: "results", eventId, results });
}
