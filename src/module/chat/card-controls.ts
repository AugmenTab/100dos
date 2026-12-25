import { gameText } from "../derivation/foundry-adapter.js";
import { stored as storedEmbedded } from "../embedded-commit.js";
import type { SupercombineCardRow } from "../embedded-objects.js";
import { supercombineLine } from "../execution/apply-damage-view.js";
import { type RecipientRef, type ResolutionSnapshot, openTests, openToAnyone, supercombineProjection } from "../execution/resolution.js";
import { legalMethods } from "../execution/responses.js";
import type { ActionCardFlag } from "../execution/run-action.js";
import { rolledHealing } from "../execution/apply-healing.js";
import { type NamedResponseFlag, namedMethods } from "../execution/named-response.js";
import { rolledDamage } from "../execution/payload-damage.js";
import { recipientKey } from "../execution/recipients.js";
import { ApplyDamageDialog, attackCardShown } from "../sheets/actors/apply-damage-dialog.js";
import { ApplyHealingDialog } from "../sheets/actors/apply-healing-dialog.js";
import { ApplyPayloadDamageDialog } from "../sheets/actors/apply-payload-damage-dialog.js";
import { selfRecipient } from "../sheets/actors/chat-recipients.js";
import { liveRecipient, methodLabel } from "../sheets/actors/defender.js";
import { NamedResponseDialog } from "../sheets/actors/named-response-dialog.js";
import { openRecipients } from "../sheets/actors/open-recipients.js";
import { type Message, ResponseDialog, chatMessages } from "../sheets/actors/response-dialog.js";
import type { ResponseCardFlag } from "./response-card-view.js";

// ── A recipient's controls on an Attack card (Phases 19.7–19.8) ────────
//
// Added as the card renders, never stored in it: one compact row beneath
// each recipient's target heading (beneath "No Token Targeted", one row
// anyone may use, whose click resolves who it is for; or, for someone only an area caught,
// beneath their first area line: where an area decided what they take, that
// is where they answer it, targeted or not), with one button per legal response and
// Apply Damage last. Only the recipient's owners (and the GMs) see it. The
// card's own content, rows and numbers stay exactly as posted. The GMs'
// companion to a public card adds a heading and controls for each
// recipient the public card leaves out. A card from before responses were
// automated says so once, and offers only Apply Damage.

const P = "DOS100.response";

type Flags = { actionCard?: ActionCardFlag };

const owned = (ref: RecipientRef): boolean => !!liveRecipient(ref)?.actor.isOwner;

// Whether the execution rolled any damage: Apply Damage is offered even
// with no hit, so a miss can be corrected.
const dealsDamage = (snapshot: ResolutionSnapshot): boolean => snapshot.tests.some((t) => t.hits.some((h) => h.damage !== null));

// Pointing at a recipient on a card highlights its token on the board, as
// pointing at a Combat Tracker entry does; only one this user can see.
type HoverToken = { isVisible: boolean; _onHoverIn(event: Event, options?: { hoverOutOthers?: boolean }): void; _onHoverOut(event: Event): void };

export function highlightOnHover(element: HTMLElement, ref: RecipientRef): void {
  const canvas = (globalThis as { canvas?: { ready?: boolean } }).canvas;
  const token = () => (canvas?.ready ? ((fromUuidSync(ref.tokenUuid) as { object?: HoverToken | null } | null)?.object ?? null) : null);
  element.dataset.cardToken = ref.tokenUuid;
  let shown: HoverToken | null = null;
  element.addEventListener("pointerenter", (event) => {
    shown = token();
    if (shown?.isVisible) shown._onHoverIn(event, { hoverOutOthers: true });
    else shown = null;
  });
  element.addEventListener("pointerleave", (event) => {
    if (shown && shown === token()) shown._onHoverOut(event);
    shown = null;
  });
}

export function applyDamageButton(ref: RecipientRef | null): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.applyDamage = "";
  button.dataset.recipient = ref?.tokenUuid ?? "";
  button.textContent = game.i18n.localize("DOS100.damage.apply");
  return button;
}

// The responses this Attack allows (none on a card from before they were
// automated), then Apply Damage last. Null: whoever the click resolves to.
function controls(snapshot: ResolutionSnapshot, ref: RecipientRef | null): HTMLElement | null {
  const group = document.createElement("div");
  group.className = "dos100-action-card-controls";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", ref ? game.i18n.format(`${P}.controls`, { name: ref.name }) : game.i18n.localize("DOS100.namedResponse.controls"));
  group.dataset.cardControls = ref?.tokenUuid ?? "";
  if (snapshot.opposition) {
    for (const method of legalMethods(snapshot)) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.respond = method.id;
      button.dataset.recipient = ref?.tokenUuid ?? "";
      button.textContent = methodLabel(method);
      group.append(button);
    }
  }
  if (dealsDamage(snapshot)) group.append(applyDamageButton(ref));
  return group.childElementCount ? group : null;
}

function olderNote(): HTMLElement {
  const note = document.createElement("p");
  note.className = "dos100-action-card-round";
  note.dataset.cardControlsOlder = "";
  note.textContent = game.i18n.localize(`${P}.older`);
  return note;
}

// The public card's recipients, for its GMs' companion.
function publicRecipients(execution: string): Set<string> | null {
  const sys = game.system.id;
  const sibling = (chatMessages()?.contents ?? []).find((m) => {
    const flag = (m.flags[sys] as Flags | undefined)?.actionCard;
    return flag?.execution === execution && !flag.withheld;
  });
  const flag = sibling ? ((sibling.flags[sys] as Flags).actionCard ?? null) : null;
  return flag ? new Set(flag.resolution.recipients.map((r) => r.tokenUuid)) : null;
}

// A heading on the GMs' companion for a recipient the public card leaves
// out, above the Details.
function withheldHeading(card: HTMLElement, ref: RecipientRef): HTMLElement {
  const heading = document.createElement("div");
  heading.className = "dos100-action-card-target";
  heading.dataset.cardHidden = ref.tokenUuid;
  const name = document.createElement("strong");
  name.textContent = ref.name;
  heading.append(name);
  const anchor = card.querySelector(".dos100-action-card-details");
  if (anchor) anchor.before(heading);
  else card.querySelector(":scope > div")?.append(heading);
  return heading;
}

// ── A Healing or Other card's controls (Phase 19.9) ─────────────────────
//
// Under each recipient the card shows, for its owners: one button per named
// response in authored order, then Apply Damage when damage was rolled.
// With nobody targeted, one row whose click resolves who it is for
// (chat-recipients.ts); with only hidden tokens targeted, no row here, so
// nobody else answers for them. Explicit Self is the acting Actor, offered only to
// its owners. The GMs' companion holds the recipients left off the public
// card. Apply Healing is one button above the Details: the listed
// recipients only inform, so its click always resolves its own.
function addOtherControls(message: ChatMessage, html: HTMLElement, flag: ActionCardFlag): void {
  const card = html.querySelector<HTMLElement>("[data-action-card]");
  const details = card?.querySelector(":scope > div > .dos100-action-card-details");
  if (!card || !details) return;
  const snapshot = flag.resolution;
  const self = snapshot.self ? selfRecipient(snapshot) : null;
  if (self && !owned(self)) return;
  if (flag.withheld) {
    const shown = publicRecipients(flag.execution);
    if (self || !namedControls(message, snapshot, null)) return;
    for (const ref of snapshot.recipients) if (!shown?.has(ref.tokenUuid) && owned(ref)) withheldHeading(card, ref).after(namedControls(message, snapshot, ref)!);
    return;
  }
  const rows = Array.from(card.querySelectorAll<HTMLElement>("[data-card-recipient]"));
  if (self || openToAnyone(snapshot)) {
    const group = namedControls(message, snapshot, self);
    const last = self ? null : rows.at(-1);
    if (group && last) last.after(group);
    else if (group) details.before(group);
  } else {
    // The card's rows, in the order the snapshot keeps its recipients.
    snapshot.recipients.forEach((ref, i) => {
      const row = rows[i];
      if (!row || row.querySelector("strong")?.textContent !== ref.name) return;
      highlightOnHover(row, ref);
      if (!owned(ref)) return;
      const group = namedControls(message, snapshot, ref);
      if (group) row.after(group);
    });
  }
  if (rolledHealing(snapshot)) addHealingControl(message, snapshot, details);
}

// One recipient's row (null: whoever the click resolves to), or null when
// the use allows no response and rolled no damage.
function namedControls(message: ChatMessage, snapshot: ResolutionSnapshot, ref: RecipientRef | null): HTMLElement | null {
  const group = document.createElement("div");
  group.className = "dos100-action-card-controls";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", ref ? game.i18n.format(`${P}.controls`, { name: ref.name }) : game.i18n.localize("DOS100.namedResponse.controls"));
  group.dataset.cardControls = ref ? recipientKey(ref) : "";
  const add = (label: string, open: () => Promise<boolean>) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", (event) => {
      event.preventDefault();
      void open();
    });
    group.append(button);
    return button;
  };
  for (const response of namedMethods(snapshot)) add(response.name, () => NamedResponseDialog.open(message, snapshot, ref, response.id)).dataset.respond = response.id;
  if (rolledDamage(snapshot)) add(game.i18n.localize("DOS100.damage.apply"), () => ApplyPayloadDamageDialog.open({ messageId: (message as Message).id, snapshot, bound: ref, attempt: null })).dataset.applyDamage = "";
  return group.childElementCount ? group : null;
}

function addHealingControl(message: ChatMessage, snapshot: ResolutionSnapshot, details: Element): void {
  const group = document.createElement("div");
  group.className = "dos100-action-card-controls";
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.applyHealing = "";
  button.textContent = game.i18n.localize("DOS100.healing.apply");
  group.append(button);
  details.before(group);
  button.addEventListener("click", (event) => {
    event.preventDefault();
    // Shift applies the roll at once; a double click's second never does.
    if (event.shiftKey && event.detail > 1) return;
    void ApplyHealingDialog.open((message as Message).id, snapshot, event.shiftKey);
  });
}

// The numbers of the Tests listed beneath a target heading.
function groupTests(heading: Element): number[] {
  const out: number[] = [];
  for (let el = heading.nextElementSibling; el && !el.matches("[data-card-target], [data-card-areas]"); el = el.nextElementSibling) if (el.matches("[data-card-row]")) out.push(Number((el as HTMLElement).dataset.cardRow));
  return out;
}

export function addCardControls(message: ChatMessage, html: HTMLElement): void {
  const flag = ((message as Message).flags?.[game.system.id] as Flags | undefined)?.actionCard;
  if (flag?.version === 2 && flag.resolution.kind === "other") return addOtherControls(message, html, flag);
  if (!flag || flag.version !== 2 || flag.resolution.kind !== "attack") return;
  const card = html.querySelector<HTMLElement>("[data-action-card='attack']");
  if (!card) return;
  const snapshot = flag.resolution;
  const byUuid = new Map(snapshot.recipients.map((r) => [r.tokenUuid, r] as const));
  const done = new Set<string>();
  const open = new Set(openTests(snapshot).map((t) => t.test));
  let opened = false;
  let noted = false;
  const place = (ref: RecipientRef | undefined, after: Element) => {
    if (!ref || done.has(ref.tokenUuid)) return;
    done.add(ref.tokenUuid);
    if (!owned(ref)) return;
    const group = controls(snapshot, ref);
    if (group) after.after(group);
    if (!snapshot.opposition && !noted) {
      (group ?? after).after(olderNote());
      noted = true;
    }
  };

  if (!flag.withheld) {
    // An area's recipients, in the order the snapshot keeps them.
    for (const areaHeading of Array.from(card.querySelectorAll<HTMLElement>("[data-card-area]"))) {
      const area = snapshot.areas[Number(areaHeading.dataset.cardArea)];
      if (!area) continue;
      let el = areaHeading.nextElementSibling;
      let i = 0;
      while (el && !el.matches("[data-card-area]")) {
        if (el.matches("[data-card-area-recipient]")) {
          const ref = byUuid.get(area.recipients[i]?.target ?? "");
          const name = el.querySelector("strong")?.textContent ?? "";
          if (ref && ref.name === name) {
            highlightOnHover(el as HTMLElement, ref);
            place(ref, el);
          }
          i++;
        }
        el = el.nextElementSibling;
      }
    }
    // A target heading's group: its first row's Test names the target.
    for (const heading of Array.from(card.querySelectorAll<HTMLElement>("[data-card-target]"))) {
      const row = heading.nextElementSibling as HTMLElement | null;
      const test = row?.dataset.cardRow ? snapshot.tests.find((t) => t.test === Number(row.dataset.cardRow)) : undefined;
      const ref = test?.target ? byUuid.get(test.target) : undefined;
      if (ref) highlightOnHover(heading, ref);
      place(ref, heading);
      if (!opened && groupTests(heading).some((n) => open.has(n))) {
        opened = true;
        const group = controls(snapshot, null);
        if (group) heading.after(group);
      }
    }
  } else {
    // The GMs' companion: everyone the public card leaves out.
    const shown = publicRecipients(flag.execution);
    for (const ref of snapshot.recipients) {
      if (shown?.has(ref.tokenUuid) || done.has(ref.tokenUuid) || !owned(ref)) continue;
      place(ref, withheldHeading(card, ref));
    }
  }

  card.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-respond], button[data-apply-damage]");
    if (!button) return;
    event.preventDefault();
    const uuid = button.dataset.recipient;
    const ref = uuid ? byUuid.get(uuid) : null;
    if (ref === undefined) return;
    if (button.dataset.respond) void ResponseDialog.open(message, snapshot, ref, button.dataset.respond);
    else if (ref) void ApplyDamageDialog.open({ kind: "attack", messageId: (message as Message).id, snapshot, ref });
    else void ApplyDamageDialog.openTo((message as Message).id, snapshot);
  });
}

// A response card's own Apply Damage, for the defender's owners: that
// response's corrected facts, against the frozen facts the card keeps (a
// card from before it kept them reads its source Attack's, while there).
export function addResponseControls(message: ChatMessage, html: HTMLElement): void {
  const sys = game.system.id;
  const flag = ((message as Message).flags?.[sys] as { responseCard?: ResponseCardFlag } | undefined)?.responseCard;
  const actions = html.querySelector<HTMLElement>("[data-response-card] [data-response-actions]");
  if (!flag || flag.version !== 1 || !actions || !owned(flag.defender)) return;
  const source = flag.snapshot ? null : chatMessages()?.get(flag.source.messageId);
  const snapshot = flag.snapshot ?? (source ? ((source.flags[sys] as Flags | undefined)?.actionCard?.resolution ?? null) : null);
  if (!snapshot || !flag.rows.some((r) => r.facts.events.length)) return;
  const button = applyDamageButton(flag.defender);
  actions.append(button);
  button.addEventListener("click", (event) => {
    event.preventDefault();
    void ApplyDamageDialog.open({ kind: "response", messageId: (message as Message).id, sourceId: flag.source.messageId, snapshot, ref: flag.defender, flag });
  });
}

// A named response's own Apply Damage (19.9), for its responder's owners:
// after that response, from what its message keeps, whatever became of the
// card it answered.
export function addNamedResponseControls(message: ChatMessage, html: HTMLElement): void {
  const flag = ((message as Message).flags?.[game.system.id] as { namedResponse?: NamedResponseFlag } | undefined)?.namedResponse;
  const actions = html.querySelector<HTMLElement>("[data-named-response] [data-response-actions]");
  if (!flag || flag.version !== 1 || !actions || !owned(flag.responder) || !rolledDamage(flag.snapshot)) return;
  const button = applyDamageButton(flag.responder);
  actions.append(button);
  button.addEventListener("click", (event) => {
    event.preventDefault();
    void ApplyPayloadDamageDialog.open({ messageId: (message as Message).id, snapshot: flag.snapshot, bound: flag.responder, attempt: flag.attempt });
  });
}

// ── A Supercombine at its triggering child (Phase 19.8) ─────────────────
//
// The card's existing consequence presentation (supercombineProjection):
// for each recipient this card shows, a detonation recorded on that
// recipient (and on anyone who took a Test fired at nobody:
// open-recipients.ts) appears beneath the exact Test (and child) that triggered it,
// beside that hit's own damage and never merged into it: the weapon, X D10
// and, once applied, the dice as rolled. Read live from the recipient, so
// it follows this card's own audience (a withheld recipient only on the
// GMs' companion, beneath its heading there). Once no Attack card this
// user can see remains, a surviving response card shows its defender's.
export function addSupercombines(message: ChatMessage, html: HTMLElement): void {
  const flags = (message as Message).flags?.[game.system.id] as (Flags & { responseCard?: ResponseCardFlag }) | undefined;
  if (flags?.responseCard) return addResponseSupercombines(flags.responseCard, html);
  const flag = flags?.actionCard;
  if (!flag || flag.version !== 2 || flag.resolution.kind !== "attack") return;
  const card = html.querySelector<HTMLElement>("[data-action-card='attack']");
  if (!card) return;
  const snapshot = flag.resolution;
  // The GMs' companion leaves those fired at nobody to the public card.
  for (const ref of flag.withheld ? snapshot.recipients : [...snapshot.recipients, ...openRecipients(snapshot)]) {
    const actor = liveRecipient(ref)?.actor;
    if (!actor) continue;
    for (const row of supercombineProjection(snapshot, recipientKey(ref), storedEmbedded(actor).events)) {
      const anchor = card.querySelector(`[data-card-row="${row.testIndex}"]`);
      const child = anchor ? supercombineAnchor(anchor, row.hitIndex) : card.querySelector(`[data-card-hidden="${ref.tokenUuid}"]`);
      child?.after(supercombineElement(row, ref, !anchor));
    }
  }
}

function addResponseSupercombines(flag: ResponseCardFlag, html: HTMLElement): void {
  const actions = html.querySelector("[data-response-card] [data-response-actions]");
  const actor = liveRecipient(flag.defender)?.actor;
  if (!flag.snapshot || !actions || !actor || attackCardShown(flag.snapshot.execution, flag.defender)) return;
  for (const row of supercombineProjection(flag.snapshot, recipientKey(flag.defender), storedEmbedded(actor).events)) actions.before(supercombineElement(row, flag.defender, true));
}

// `keyed`: it isn't beneath its triggering child, so it names it.
function supercombineElement(row: SupercombineCardRow, ref: RecipientRef, keyed: boolean): HTMLElement {
  const line = document.createElement("p");
  line.className = "dos100-action-card-round";
  line.dataset.cardSupercombine = row.eventId;
  line.textContent = `${keyed ? `#${row.testIndex}.${row.hitIndex} · ` : ""}${supercombineLine(row, ref.name, gameText(), visibleToken)}`;
  return line;
}

// A Blast recipient's result shows to a GM, or for a token not hidden now
// (one hidden when it was caught is never recorded at all).
function visibleToken(tokenUuid: string | null): boolean {
  if (game.user?.isGM || tokenUuid === null) return true;
  const token = fromUuidSync(tokenUuid) as { hidden?: boolean } | null;
  return !!token && !token.hidden;
}

// After the Test's row, or its child's row (and any note under it).
function supercombineAnchor(row: Element, hit: number): Element {
  let el: Element = row;
  for (let next = row.nextElementSibling; next && !next.matches("[data-card-row], [data-card-target]"); next = next.nextElementSibling) {
    if (next.matches(`[data-card-child="${hit}"]`)) {
      el = next;
      const note = next.nextElementSibling;
      if (note?.matches("p.dos100-action-card-round:not([data-card-supercombine])")) el = note;
      return el;
    }
  }
  return el;
}

// Re-renders the Attack and response cards a recipient's recorded
// Supercombines belong to when that recipient's events change.
export function refreshSupercombines(actor: Actor, changes: Record<string, unknown>): void {
  const events = foundry.utils.getProperty(changes, "system.embedded.events") ?? foundry.utils.getProperty(changes, "system.embedded");
  if (events === undefined) return;
  const stored = storedEmbedded(actor).events;
  const executions = new Set(Object.values(stored).map((e) => e.trigger.executionId));
  if (!executions.size) return;
  refreshCards((flags) => executions.has(flags.actionCard?.execution ?? flags.responseCard?.source.execution ?? ""));
}

// An Attack card deleted: its responses' cards take over its lines.
export function refreshOrphanedResponses(deleted: ChatMessage): void {
  const execution = (deleted.flags?.[game.system.id] as Flags | undefined)?.actionCard?.execution;
  if (execution) refreshCards((flags) => flags.responseCard?.source.execution === execution);
}

function refreshCards(matches: (flags: Flags & { responseCard?: ResponseCardFlag }) => boolean): void {
  const chat = (ui as unknown as { chat?: { updateMessage(m: unknown): Promise<unknown> } }).chat;
  for (const message of chatMessages()?.contents ?? []) {
    const flags = message.flags[game.system.id] as (Flags & { responseCard?: ResponseCardFlag }) | undefined;
    if (flags && matches(flags)) void chat?.updateMessage(message);
  }
}
