import type { DeliveryLine } from "../../chat/action-card-view.js";
import { type Application, type ConfirmedEvent, type DeliverySource, confirmedDeliveries } from "../../execution/deliveries.js";
import type { RecipientRef, ResolutionSnapshot } from "../../execution/resolution.js";
import { type DeliveryIdentity, type TargetRecipient, deliverEffects } from "../../execution/run-action.js";
import { liveRecipient } from "./defender.js";

// ── Effects a later confirmed event delivers (Phases 19.7–19.8) ────────
//
// A response's result, a confirmed hit or actual damage: the snapshot's
// pending deliveries for that event, applied through the use's own
// delivery path (same identity, application marks and reapplication), so
// a retried event never applies twice. The user is the snapshot's Actor
// if it still exists; a target is the defender, re-resolved from its token.

// The snapshot's pending deliveries, as the delivery path takes them.
export function pendingSources(snapshot: ResolutionSnapshot): DeliverySource[] {
  return snapshot.pending.map((p) => ({
    id: p.deliveryId,
    effect: { uuid: p.effect.uuid, name: p.effect.name, img: "" },
    recipient: p.recipient,
    trigger: p.trigger as DeliverySource["trigger"],
    responseId: p.responseId,
    duration: p.duration,
    origin: p.origin,
    source: p.source,
    round: p.round,
  }));
}

function identityOf(snapshot: ResolutionSnapshot): DeliveryIdentity {
  const actor = fromUuidSync(snapshot.source.actorUuid) as Actor | null;
  const name = snapshot.shooter?.name ?? actor?.name ?? "";
  return { itemUuid: snapshot.source.itemUuid, actionId: snapshot.source.actionId, userUuid: snapshot.source.actorUuid, user: actor ? { actor, name } : "gone" };
}

// Each qualifying application once, however many rows confirm it.
export async function deliverConfirmed(snapshot: ResolutionSnapshot, events: readonly ConfirmedEvent[], defender: RecipientRef): Promise<DeliveryLine[]> {
  const sources = pendingSources(snapshot);
  if (sources.length === 0) return [];
  const seen = new Set<string>();
  const applications: Application[] = [];
  for (const event of events) {
    for (const application of confirmedDeliveries(sources, event)) {
      const key = `${application.delivery.id}|${application.recipient}|${application.event}`;
      if (seen.has(key)) continue;
      seen.add(key);
      applications.push(application);
    }
  }
  if (applications.length === 0) return [];
  const target = (recipient: string): TargetRecipient => {
    if (recipient !== defender.tokenUuid) return "gone";
    const live = liveRecipient(defender);
    return live ? { actor: live.actor, name: defender.name } : "gone";
  };
  return deliverEffects(identityOf(snapshot), applications, target, snapshot.execution);
}
