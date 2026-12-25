// ── Embedded objects: Needles, Spikes, Arrows and Impaled Objects ───────
//
// Objects lodged in a character's body are Actor records
// (`system.embedded`), not Items: one record per underlying contribution,
// each with a stable id, its kind, an optional real Body Location (with the
// label it had, so a changed anatomy still reads), the source weapon and
// shooter as known when it lodged (labels kept, so a deleted token or an
// unequipped weapon still reads), its provenance (execution, Test, hit)
// when it came from an Attack, and notes.
//
// Needles count together per *group*: one target (this Actor) and one
// originating weapon instance, across every location. Two identical
// weapons are two groups; an unknown manual source is always a fresh group,
// never merged with another unknown. Spikes, Arrows and Impaled Objects
// are individual records.
//
// Nothing here rolls, advances time, moves anything or changes Wounds. A
// manual correction never rolls. Ingesting a *confirmed* consequence from
// an Attack (`ingestConsequences`) is the one operation that can cross a
// Needle threshold; it records the explosion as evidence (a Supercombine
// event) attributed to the exact triggering hit, once, however often it is
// retried. Pure: the executor (embedded-commit.ts) applies its result.

import { stableStringify } from "./inventory/plan.js";

export type EmbeddedObjectKind = "needle" | "spike" | "arrow" | "impaled";

export const EMBEDDED_OBJECT_KINDS: readonly EmbeddedObjectKind[] = ["needle", "spike", "arrow", "impaled"];

export function isEmbeddedObjectKind(value: unknown): value is EmbeddedObjectKind {
  return typeof value === "string" && (EMBEDDED_OBJECT_KINDS as readonly string[]).includes(value);
}

// A real Body Location by both stable keys, with the label it read as when
// recorded.
export type EmbeddedLocation = { sourceItemId: string; locationId: string; label: string };

// The originating weapon or object. `instance` identifies one firing
// instance (an owned Item's UUID, which includes its token for a synthetic
// Actor), or a manual group's own id; `label` is what it was called.
export type EmbeddedSource = { instance: string; itemUuid: string | null; label: string };

export type EmbeddedShooter = { actorUuid: string | null; tokenUuid: string | null; label: string };

// Where an Attack's contribution came from: the execution, its initiating
// Test and the hit (child) within it, the area part when an area's
// coverage delivered it (each part is its own contribution), and the
// actual round when known.
export type EmbeddedProvenance = { executionId: string; testIndex: number; hitIndex: number; partIndex?: number | null; roundId: string | null; messageId: string | null };

export type EmbeddedObject = {
  kind: EmbeddedObjectKind;
  // The Needle group (target × weapon instance); for other kinds, the
  // record's own id.
  group: string;
  // Creation order across the Actor, so consumption and display are stable.
  order: number;
  // Needles: a positive count and the group's threshold X. Others: 1, null.
  quantity: number;
  threshold: number | null;
  // Spike and Arrow: Base Damage (a whole number); Impaled Object: the full
  // damage formula as written. Needles: "".
  damage: string;
  location: EmbeddedLocation | null;
  source: EmbeddedSource;
  shooter: EmbeddedShooter | null;
  provenance: EmbeddedProvenance | null;
  notes: string;
};

// The evidence of one Supercombine: the group, the exact triggering hit,
// the threshold it crossed, its dice (X D10, ignoring Armor, Blast 1 m),
// and the contributions it consumed. Kept until removed by hand.
export type SupercombineEvent = {
  group: string;
  order: number;
  weapon: string;
  shooter: string;
  threshold: number;
  dice: number;
  blast: number;
  ignoresArmor: true;
  trigger: EmbeddedProvenance;
  consumed: { objectId: string; quantity: number; location: string; provenance: EmbeddedProvenance | null }[];
  // The X D10 as rolled when the detonation was applied (19.8): rolled
  // once, kept here, shown on the Attack card at the triggering child.
  roll?: { dice: number[]; total: number };
  // The token struck, kept with those dice; null when applied to an Actor
  // without one. Absent on an event recorded before this was kept.
  struck?: string | null;
  // The Special Damage it actually caused once applied (19.8), which the
  // reviewed form couldn't know: on the recipient (the detonation, or a
  // later hit of the same run from the state it left) and on whoever its
  // Blast caught. Recorded once.
  results?: SupercombineResult[];
};

// `key` is the row (`1.2`) or the detonation itself (null); `tokenUuid`
// lets a card withhold a hidden token's entry from players.
export type SupercombineResult = { name: string; tokenUuid: string | null; key: string | null; location: string | null; severity: number };

export type EmbeddedState = {
  objects: Record<string, EmbeddedObject>;
  events: Record<string, SupercombineEvent>;
  // Consequence keys already ingested: a retry is a no-op.
  ingested: string[];
  // The next creation order.
  sequence: number;
};

export function emptyEmbedded(): EmbeddedState {
  return { objects: {}, events: {}, ingested: [], sequence: 1 };
}

// ── Keys ─────────────────────────────────────────────────────────────────

// FNV-1a, for record keys derived from provenance: deterministic, so a
// retried ingestion addresses the same record, and free of the dots and
// colons a document update path can't carry.
function fnv(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36).padStart(7, "0");
}

export function recordKey(prefix: string, text: string): string {
  return `${prefix}${fnv(text)}${fnv(`${text}\u0001`)}`;
}

// The group every Needle from one weapon instance joins on this Actor.
export function needleGroupKey(instance: string): string {
  return recordKey("g", instance);
}

// A direct hit's key is unchanged from 19.3; an area part's adds its part.
export function consequenceKey(provenance: EmbeddedProvenance): string {
  const part = provenance.partIndex ?? null;
  return `${provenance.executionId}/${provenance.testIndex}/${provenance.hitIndex}${part !== null ? `/${part}` : ""}`;
}

// ── Reading ──────────────────────────────────────────────────────────────

export type NeedleGroup = {
  group: string;
  weapon: string;
  shooters: string[];
  threshold: number;
  count: number;
  ready: boolean;
  // Contributions, oldest first.
  records: { id: string; object: EmbeddedObject }[];
};

const byOrder = (a: { id: string; object: EmbeddedObject }, b: { id: string; object: EmbeddedObject }) => a.object.order - b.object.order || a.id.localeCompare(b.id);

export function sortedRecords(state: EmbeddedState): { id: string; object: EmbeddedObject }[] {
  return Object.entries(state.objects)
    .map(([id, object]) => ({ id, object }))
    .sort(byOrder);
}

// Needle groups in order of their first contribution. The group's weapon
// label and threshold are its latest contribution's (an edit applies them
// to the whole group).
export function needleGroups(state: EmbeddedState): NeedleGroup[] {
  const groups = new Map<string, NeedleGroup>();
  for (const record of sortedRecords(state)) {
    if (record.object.kind !== "needle") continue;
    let group = groups.get(record.object.group);
    if (!group) {
      group = { group: record.object.group, weapon: "", shooters: [], threshold: 0, count: 0, ready: false, records: [] };
      groups.set(record.object.group, group);
    }
    group.records.push(record);
    group.count += record.object.quantity;
    group.weapon = record.object.source.label;
    group.threshold = record.object.threshold ?? group.threshold;
    const shooter = record.object.shooter?.label ?? "";
    if (!group.shooters.includes(shooter)) group.shooters.push(shooter);
  }
  for (const group of groups.values()) group.ready = group.threshold > 0 && group.count >= group.threshold;
  return [...groups.values()];
}

// ── Manual operations ────────────────────────────────────────────────────

// What the Add/Edit dialog returns. `group` joins an existing Needle group
// (by its key) or is null for a fresh one.
export type EmbeddedDraft = {
  kind: EmbeddedObjectKind;
  group: string | null;
  weapon: string;
  shooter: string;
  location: EmbeddedLocation | null;
  quantity: string;
  threshold: string;
  damage: string;
  notes: string;
};

export type DraftProblem = "weapon" | "quantity" | "threshold" | "damage" | "group";

const positiveInteger = (text: string): number | null => {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
};

const wholeNumber = (text: string): number | null => {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : null;
};

// A damage formula as written: dice, numbers, @references, arithmetic and
// parentheses. The sheet also asks Foundry's Roll to validate it; this is
// the shape check the pure tier can make.
export function isDamageFormula(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === "" || trimmed.length > 120) return false;
  if (!/^[\d\sdD+\-*/().@a-zA-Z_]+$/.test(trimmed)) return false;
  let depth = 0;
  for (const char of trimmed) {
    if (char === "(") depth++;
    if (char === ")" && --depth < 0) return false;
  }
  return depth === 0 && /\d/.test(trimmed);
}

export function draftProblems(state: EmbeddedState, draft: EmbeddedDraft): DraftProblem[] {
  const problems: DraftProblem[] = [];
  if (draft.weapon.trim() === "") problems.push("weapon");
  if (draft.kind === "needle") {
    if (positiveInteger(draft.quantity) === null) problems.push("quantity");
    if (positiveInteger(draft.threshold) === null) problems.push("threshold");
    if (draft.group !== null && !needleGroups(state).some((group) => group.group === draft.group)) problems.push("group");
  } else if (draft.kind === "impaled") {
    if (!isDamageFormula(draft.damage)) problems.push("damage");
  } else if (wholeNumber(draft.damage) === null) problems.push("damage");
  return problems;
}

function objectFromDraft(draft: EmbeddedDraft, base: { group: string; order: number; source: EmbeddedSource; provenance: EmbeddedProvenance | null }): EmbeddedObject {
  const needle = draft.kind === "needle";
  const shooter = draft.shooter.trim();
  return {
    kind: draft.kind,
    group: base.group,
    order: base.order,
    quantity: needle ? positiveInteger(draft.quantity)! : 1,
    threshold: needle ? positiveInteger(draft.threshold)! : null,
    damage: needle ? "" : draft.damage.trim(),
    location: draft.location,
    source: { ...base.source, label: draft.weapon.trim() },
    shooter: shooter === "" ? null : { actorUuid: null, tokenUuid: null, label: shooter },
    provenance: base.provenance,
    notes: draft.notes.trim(),
  };
}

// A plan the executor applies to the stored state: every record it writes
// whole, every record it deletes, and the expectations it was made from.
export type EmbeddedPlan =
  | { kind: "add"; id: string; draft: EmbeddedDraft }
  | { kind: "edit"; id: string; expected: EmbeddedObject; draft: EmbeddedDraft }
  | { kind: "remove"; id: string; expected: EmbeddedObject }
  | { kind: "clearGroup"; group: string; expectedIds: string[] }
  | { kind: "ingest"; consequences: EmbeddedConsequence[] }
  // A Supercombine's X D10 as rolled and the token struck, kept on its
  // event: once. A retry finds the dice already there and changes nothing.
  | { kind: "detonate"; eventId: string; dice: number[]; struck: string | null }
  // The Special Damage it caused, kept on its event: once.
  | { kind: "results"; eventId: string; results: SupercombineResult[] };

export type EmbeddedChange = {
  set: Record<string, EmbeddedObject>;
  remove: string[];
  events: Record<string, SupercombineEvent>;
  ingested: string[];
  sequence: number;
  outcomes: ConsequenceOutcome[];
};

export type EmbeddedRefusal = "invalid" | "stale" | "notFound";

export type EmbeddedResult = { ok: true; change: EmbeddedChange } | { ok: false; reason: EmbeddedRefusal; problems?: DraftProblem[] };

// Stored values compare by content, whatever their key order.
const same = (a: unknown, b: unknown) => stableStringify(a) === stableStringify(b);

function noChange(state: EmbeddedState): EmbeddedChange {
  return { set: {}, remove: [], events: {}, ingested: [], sequence: state.sequence, outcomes: [] };
}

// Applies a manual plan, or an ingestion, to the state as stored now.
export function planEmbedded(state: EmbeddedState, plan: EmbeddedPlan): EmbeddedResult {
  switch (plan.kind) {
    case "add": {
      const problems = draftProblems(state, plan.draft);
      if (problems.length) return { ok: false, reason: "invalid", problems };
      if (state.objects[plan.id]) return { ok: false, reason: "stale" };
      // A joined group keeps its weapon instance; anything else is a fresh,
      // unmergeable group of its own.
      const joined = plan.draft.kind === "needle" && plan.draft.group !== null ? needleGroups(state).find((group) => group.group === plan.draft.group) : undefined;
      const group = plan.draft.kind === "needle" ? (joined?.group ?? recordKey("m", plan.id)) : plan.id;
      const source: EmbeddedSource = joined ? { ...joined.records[0]!.object.source } : { instance: group, itemUuid: null, label: plan.draft.weapon };
      const object = objectFromDraft(plan.draft, { group, order: state.sequence, source, provenance: null });
      const change = noChange(state);
      change.set[plan.id] = object;
      change.sequence = state.sequence + 1;
      // Joining applies the group's weapon label and threshold to it whole.
      if (joined) applyGroupEdit(change, joined, object);
      return { ok: true, change };
    }
    case "edit": {
      const stored = state.objects[plan.id];
      if (!stored) return { ok: false, reason: "notFound" };
      if (!same(stored, plan.expected)) return { ok: false, reason: "stale" };
      if (plan.draft.kind !== stored.kind) return { ok: false, reason: "invalid", problems: [] };
      const problems = draftProblems(state, { ...plan.draft, group: null });
      if (problems.length) return { ok: false, reason: "invalid", problems };
      const object = objectFromDraft(plan.draft, { group: stored.group, order: stored.order, source: stored.source, provenance: stored.provenance });
      // An edit never rewrites who shot it beyond the label shown.
      object.shooter = object.shooter && stored.shooter ? { ...stored.shooter, label: object.shooter.label } : object.shooter;
      const change = noChange(state);
      change.set[plan.id] = object;
      if (stored.kind === "needle") {
        const group = needleGroups(state).find((g) => g.group === stored.group);
        if (group) applyGroupEdit(change, group, object);
      }
      return { ok: true, change };
    }
    case "remove": {
      const stored = state.objects[plan.id];
      if (!stored) return { ok: false, reason: "notFound" };
      if (!same(stored, plan.expected)) return { ok: false, reason: "stale" };
      const change = noChange(state);
      change.remove.push(plan.id);
      return { ok: true, change };
    }
    case "clearGroup": {
      const group = needleGroups(state).find((g) => g.group === plan.group);
      if (!group) return { ok: false, reason: "notFound" };
      const ids = group.records.map((record) => record.id).sort();
      if (!same(ids, [...plan.expectedIds].sort())) return { ok: false, reason: "stale" };
      const change = noChange(state);
      change.remove.push(...ids);
      return { ok: true, change };
    }
    case "ingest":
      return { ok: true, change: ingestConsequences(state, plan.consequences) };
    case "detonate": {
      const event = state.events[plan.eventId];
      if (!event) return { ok: false, reason: "notFound" };
      const change = noChange(state);
      if (event.roll) return { ok: true, change };
      if (plan.dice.length !== event.dice || !plan.dice.every((d) => Number.isSafeInteger(d) && d >= 1 && d <= 10)) return { ok: false, reason: "invalid", problems: [] };
      change.events[plan.eventId] = { ...event, roll: { dice: [...plan.dice], total: plan.dice.reduce((a, b) => a + b, 0) }, struck: plan.struck };
      return { ok: true, change };
    }
    case "results": {
      const event = state.events[plan.eventId];
      if (!event) return { ok: false, reason: "notFound" };
      const change = noChange(state);
      if (event.results) return { ok: true, change };
      if (!plan.results.every((r) => typeof r.name === "string" && Number.isSafeInteger(r.severity) && r.severity >= 0)) return { ok: false, reason: "invalid", problems: [] };
      change.events[plan.eventId] = { ...event, results: plan.results.map((r) => ({ ...r })) };
      return { ok: true, change };
    }
  }
}

// A group-wide edit: the weapon label and threshold belong to the group.
function applyGroupEdit(change: EmbeddedChange, group: NeedleGroup, edited: EmbeddedObject): void {
  for (const { id, object } of group.records) {
    if (change.set[id]) continue;
    if (object.source.label === edited.source.label && object.threshold === edited.threshold) continue;
    change.set[id] = { ...object, source: { ...object.source, label: edited.source.label }, threshold: edited.threshold };
  }
}

// ── Ingestion of confirmed consequences ─────────────────────────────────

// The Special Rules of the hit, as they decide which kind lodges. Spike
// replaces generic impalement; Arrow is its own rule.
export type EmbeddingRules = { needle: number | null; spike: boolean; arrow: boolean; impaled: boolean };

export function embeddedKindFor(rules: EmbeddingRules): EmbeddedObjectKind | null {
  if (rules.needle !== null) return "needle";
  if (rules.spike) return "spike";
  if (rules.arrow) return "arrow";
  if (rules.impaled) return "impaled";
  return null;
}

// One hit's consequence for this Actor. `status` is "confirmed" only when
// later resolution has established the facts below; a provisional hit
// (just rolled) can't prove shielding, Evasion or Wound damage.
export type EmbeddedConsequence = {
  provenance: EmbeddedProvenance;
  // The attack's own order (execution order), then Test and hit indices.
  order: number;
  status: "confirmed" | "provisional";
  hit: boolean;
  rules: EmbeddingRules;
  // Needles per hit (normally 1).
  quantity: number;
  // Whether Energy Shields intercepted it (null: not yet known).
  shieldIntercepted: boolean | null;
  // Damage that actually reached Wounds (null: not yet known).
  woundDamage: number | null;
  damage: string;
  location: EmbeddedLocation | null;
  source: EmbeddedSource;
  shooter: EmbeddedShooter | null;
};

export type ConsequenceOutcome = {
  key: string;
  outcome: "lodged" | "notLodged" | "pending" | "duplicate" | "none";
  reason: "miss" | "intercepted" | "insufficientDamage" | "unconfirmed" | "noRule" | "invalidThreshold" | null;
  kind: EmbeddedObjectKind | null;
  objectId: string | null;
  // Supercombine events this hit triggered (more than one when a batch
  // crosses the threshold more than once).
  events: string[];
};

const compareConsequences = (a: EmbeddedConsequence, b: EmbeddedConsequence) =>
  a.order - b.order || a.provenance.testIndex - b.provenance.testIndex || a.provenance.hitIndex - b.provenance.hitIndex || (a.provenance.partIndex ?? 0) - (b.provenance.partIndex ?? 0);

// Spike and Arrow need at least this much damage to Wounds.
export const MINIMUM_LODGING_DAMAGE = 4;

// Ingests confirmed consequences in original attack and hit order. Each
// lodges at most once (by key). A Needle that brings its group to its
// threshold X triggers a Supercombine attributed to that exact hit: X
// Needles are consumed oldest first, the excess carries forward, and a
// batch crossing more than once records each crossing. Never stops: later
// hits still lodge.
export function ingestConsequences(state: EmbeddedState, consequences: readonly EmbeddedConsequence[]): EmbeddedChange {
  const change = noChange(state);
  const ingested = new Set(state.ingested);
  // A working copy of the objects, so later consequences see earlier ones.
  const working: Record<string, EmbeddedObject> = { ...state.objects };
  const removed = new Set<string>();
  let sequence = state.sequence;

  for (const consequence of [...consequences].sort(compareConsequences)) {
    const key = consequenceKey(consequence.provenance);
    const outcome: ConsequenceOutcome = { key, outcome: "none", reason: null, kind: null, objectId: null, events: [] };
    change.outcomes.push(outcome);
    if (ingested.has(key)) {
      outcome.outcome = "duplicate";
      continue;
    }
    const kind = embeddedKindFor(consequence.rules);
    outcome.kind = kind;
    if (kind === null) {
      outcome.reason = "noRule";
      continue;
    }
    // Nothing provisional is final: a provisional miss may still be
    // confirmed as a hit (a defense later fails), so its key stays free.
    if (consequence.status !== "confirmed") {
      outcome.outcome = "pending";
      outcome.reason = "unconfirmed";
      continue;
    }
    if (!consequence.hit) {
      // A confirmed miss lodges nothing, and is final: it's recorded so a
      // retry of the same hit can't lodge it later.
      outcome.outcome = "notLodged";
      outcome.reason = "miss";
      ingested.add(key);
      change.ingested.push(key);
      continue;
    }
    if (kind === "needle") {
      if (consequence.shieldIntercepted === null) {
        outcome.outcome = "pending";
        outcome.reason = "unconfirmed";
        continue;
      }
      if (consequence.shieldIntercepted) {
        outcome.outcome = "notLodged";
        outcome.reason = "intercepted";
        ingested.add(key);
        change.ingested.push(key);
        continue;
      }
      const threshold = consequence.rules.needle;
      if (threshold === null || !Number.isSafeInteger(threshold) || threshold < 1) {
        outcome.outcome = "notLodged";
        outcome.reason = "invalidThreshold";
        continue;
      }
    } else {
      if (consequence.woundDamage === null) {
        outcome.outcome = "pending";
        outcome.reason = "unconfirmed";
        continue;
      }
      const minimum = kind === "impaled" ? 1 : MINIMUM_LODGING_DAMAGE;
      if (consequence.woundDamage < minimum) {
        outcome.outcome = "notLodged";
        outcome.reason = "insufficientDamage";
        ingested.add(key);
        change.ingested.push(key);
        continue;
      }
    }

    const id = recordKey("o", key);
    const group = kind === "needle" ? needleGroupKey(consequence.source.instance) : id;
    const object: EmbeddedObject = {
      kind,
      group,
      order: sequence++,
      quantity: kind === "needle" ? Math.max(1, Math.trunc(consequence.quantity)) : 1,
      threshold: kind === "needle" ? consequence.rules.needle : null,
      damage: kind === "needle" ? "" : consequence.damage,
      location: consequence.location,
      source: consequence.source,
      shooter: consequence.shooter,
      // As the schema stores it: a direct hit's part is null.
      provenance: { ...consequence.provenance, partIndex: consequence.provenance.partIndex ?? null },
      notes: "",
    };
    working[id] = object;
    change.set[id] = object;
    outcome.outcome = "lodged";
    outcome.objectId = id;
    ingested.add(key);
    change.ingested.push(key);

    if (kind === "needle") {
      const threshold = consequence.rules.needle!;
      let crossing = 0;
      for (;;) {
        const members = Object.entries(working)
          .filter(([memberId, member]) => !removed.has(memberId) && member.kind === "needle" && member.group === group)
          .map(([memberId, member]) => ({ id: memberId, object: member }))
          .sort(byOrder);
        const count = members.reduce((sum, member) => sum + member.object.quantity, 0);
        if (count < threshold) break;
        // Consume X, oldest first; the triggering contribution's excess
        // carries forward.
        let needed = threshold;
        const consumed: SupercombineEvent["consumed"] = [];
        for (const member of members) {
          if (needed === 0) break;
          const take = Math.min(needed, member.object.quantity);
          needed -= take;
          consumed.push({ objectId: member.id, quantity: take, location: member.object.location?.label ?? "", provenance: member.object.provenance });
          const left = member.object.quantity - take;
          if (left === 0) {
            removed.add(member.id);
            delete change.set[member.id];
            if (state.objects[member.id]) change.remove.push(member.id);
          } else {
            const reduced = { ...member.object, quantity: left };
            working[member.id] = reduced;
            change.set[member.id] = reduced;
          }
        }
        const eventId = recordKey("x", `${key}#${crossing++}`);
        change.events[eventId] = {
          group,
          order: object.order,
          weapon: consequence.source.label,
          shooter: consequence.shooter?.label ?? "",
          threshold,
          dice: threshold,
          blast: 1,
          ignoresArmor: true,
          trigger: consequence.provenance,
          consumed,
        };
        outcome.events.push(eventId);
      }
      if (removed.has(id)) outcome.objectId = null;
    }
  }
  change.sequence = sequence;
  return change;
}

// ── The update an applied change makes ─────────────────────────────────

// The state a change leaves.
export function appliedEmbedded(state: EmbeddedState, change: EmbeddedChange): EmbeddedState {
  const objects = { ...state.objects, ...change.set };
  for (const id of change.remove) delete objects[id];
  return {
    objects,
    events: { ...state.events, ...change.events },
    ingested: [...state.ingested, ...change.ingested],
    sequence: change.sequence,
  };
}

// Paths under `system.embedded`; a removal is the caller's ForcedDeletion.
// An Actor that has never held a record stores no `embedded` at all (so
// its export is what it was before 19.3), and its first change writes the
// whole state.
export function embeddedUpdate(state: EmbeddedState, change: EmbeddedChange, deletion: () => unknown, absent = false): Record<string, unknown> | null {
  const changed = Object.keys(change.set).length > 0 || change.remove.length > 0 || Object.keys(change.events).length > 0 || change.ingested.length > 0 || change.sequence !== state.sequence;
  if (absent) return changed ? { "system.embedded": appliedEmbedded(state, change) } : null;
  const update: Record<string, unknown> = {};
  for (const [id, object] of Object.entries(change.set)) update[`system.embedded.objects.${id}`] = object;
  for (const id of change.remove) update[`system.embedded.objects.${id}`] = deletion();
  for (const [id, event] of Object.entries(change.events)) update[`system.embedded.events.${id}`] = event;
  if (change.ingested.length) update["system.embedded.ingested"] = [...state.ingested, ...change.ingested];
  if (change.sequence !== state.sequence) update["system.embedded.sequence"] = change.sequence;
  return Object.keys(update).length ? update : null;
}

// Whether a change is visible in the state read back.
export function embeddedLanded(state: EmbeddedState, change: EmbeddedChange): boolean {
  return (
    Object.entries(change.set).every(([id, object]) => same(state.objects[id], object)) &&
    change.remove.every((id) => !(id in state.objects)) &&
    Object.entries(change.events).every(([id, event]) => same(state.events[id], event)) &&
    change.ingested.every((key) => state.ingested.includes(key))
  );
}

// ── For the Attack card ─────────────────────────────────────────────────

// A confirmed explosion, ready to show beside its source hit: the dice
// (X D10), Blast (1), Armor bypass, and the Test and hit it belongs to.
export type SupercombineCardRow = {
  eventId: string;
  executionId: string;
  testIndex: number;
  hitIndex: number;
  partIndex: number | null;
  weapon: string;
  formula: string;
  blast: number;
  ignoresArmor: true;
  consumed: number;
  // The dice as rolled, once applied; null until then.
  roll: { dice: number[]; total: number } | null;
  results: SupercombineResult[];
};

export function supercombineCardRows(events: Record<string, SupercombineEvent>, executionId: string): SupercombineCardRow[] {
  return Object.entries(events)
    .filter(([, event]) => event.trigger.executionId === executionId)
    .map(([eventId, event]) => ({
      eventId,
      executionId,
      testIndex: event.trigger.testIndex,
      hitIndex: event.trigger.hitIndex,
      partIndex: event.trigger.partIndex ?? null,
      weapon: event.weapon,
      formula: `${event.dice}d10`,
      blast: event.blast,
      ignoresArmor: true as const,
      consumed: event.consumed.reduce((sum, entry) => sum + entry.quantity, 0),
      roll: event.roll ? { dice: [...event.roll.dice], total: event.roll.total } : null,
      results: (event.results ?? []).map((r) => ({ ...r })),
    }))
    .sort((a, b) => a.testIndex - b.testIndex || a.hitIndex - b.hitIndex || (a.partIndex ?? 0) - (b.partIndex ?? 0) || a.eventId.localeCompare(b.eventId));
}

// ── Schema ───────────────────────────────────────────────────────────────

export function embeddedField(): foundry.data.fields.SchemaField {
  const { ArrayField, NumberField, ObjectField, SchemaField, StringField, TypedObjectField } = foundry.data.fields;
  const location = () =>
    new SchemaField(
      {
        sourceItemId: new StringField({ required: true, blank: false }),
        locationId: new StringField({ required: true, blank: false }),
        label: new StringField({ required: true, initial: "" }),
      },
      { required: true, nullable: true, initial: null },
    );
  const provenance = () =>
    new SchemaField(
      {
        executionId: new StringField({ required: true, blank: false }),
        testIndex: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 }),
        hitIndex: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 }),
        partIndex: new NumberField({ required: false, nullable: true, integer: true, min: 1, initial: null }),
        roundId: new StringField({ required: true, nullable: true, initial: null }),
        messageId: new StringField({ required: true, nullable: true, initial: null }),
      },
      { required: true, nullable: true, initial: null },
    );
  return new SchemaField({
    objects: new TypedObjectField(
      new SchemaField({
        kind: new StringField({ required: true, initial: "needle", choices: [...EMBEDDED_OBJECT_KINDS] }),
        group: new StringField({ required: true, blank: false, initial: "group" }),
        order: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 }),
        quantity: new NumberField({ required: true, nullable: false, integer: true, min: 1, initial: 1 }),
        threshold: new NumberField({ required: true, nullable: true, integer: true, min: 1, initial: null }),
        damage: new StringField({ required: true, initial: "" }),
        location: location(),
        source: new SchemaField({
          instance: new StringField({ required: true, blank: false, initial: "manual" }),
          itemUuid: new StringField({ required: true, nullable: true, initial: null }),
          label: new StringField({ required: true, initial: "" }),
        }),
        shooter: new SchemaField(
          {
            actorUuid: new StringField({ required: true, nullable: true, initial: null }),
            tokenUuid: new StringField({ required: true, nullable: true, initial: null }),
            label: new StringField({ required: true, initial: "" }),
          },
          { required: true, nullable: true, initial: null },
        ),
        provenance: provenance(),
        notes: new StringField({ required: true, initial: "" }),
      }),
      { required: true, initial: {} },
    ),
    // Evidence only: kept whole as recorded.
    events: new TypedObjectField(new ObjectField({ required: true }), { required: true, initial: {} }),
    ingested: new ArrayField(new StringField({ required: true, blank: false }), { required: true, initial: [] }),
    sequence: new NumberField({ required: true, nullable: false, integer: true, min: 1, initial: 1 }),
  }, { required: false });
}
