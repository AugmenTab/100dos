import { gameText } from "../derivation/foundry-adapter.js";
import { stored as storedEmbedded } from "../embedded-commit.js";
import type { SupercombineCardRow } from "../embedded-objects.js";
import { supercombineLine } from "../execution/apply-damage-view.js";
import { type RecipientRef, type ResolutionSnapshot, openToAnyone, supercombineProjection } from "../execution/resolution.js";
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
import { type Message, ResponseDialog, chatMessages } from "../sheets/actors/response-dialog.js";
import type { ResponseCardFlag } from "./response-card-view.js";

// ── A recipient's controls on an Attack card (Phases 19.7–19.8) ────────
//
// Added as the card renders, never stored in it: one compact row beneath
// each recipient's target heading (or, for someone only an area caught,
// beneath their first area line), with one button per legal response and
// Apply Damage last. Only the recipient's owners (and the GMs) see it. The
// card's own content, rows and numbers stay exactly as posted. The GMs'
// companion to a public card adds a heading and controls for each
// recipient the public card leaves out. A card from before responses were
// automated says so once, and offers only Apply Damage.

const P = "DOS100.response";

type Flags = { actionCard?: ActionCardFlag };

const owned = (ref: RecipientRef): boolean => !!liveRecipient(ref)?.actor.isOwner;

// Pointing at a recipient's line highlights their token on the canvas, as
// the Combat Tracker does: only a token on the viewed Scene this user can
// see now.
type Hoverable = { isVisible: boolean; _canHover(user: unknown, event: Event): boolean; _onHoverIn(event: Event, options?: { hoverOutOthers?: boolean }): void; _onHoverOut(event: Event): void };

function highlightToken(line: HTMLElement, ref: RecipientRef): void {
  let highlighted: Hoverable | null = null;
  line.dataset.cardToken = ref.tokenUuid;
  line.addEventListener("pointerenter", (event) => {
    const { canvas } = globalThis as unknown as { canvas?: { ready?: boolean } };
    const token = canvas?.ready ? (fromUuidSync(ref.tokenUuid) as { object?: Hoverable | null } | null)?.object : null;
    if (!token?.isVisible || !token._canHover(game.user, event)) return;
    token._onHoverIn(event, { hoverOutOthers: true });
    highlighted = token;
  });
  line.addEventListener("pointerleave", (event) => {
    highlighted?._onHoverOut(event);
    highlighted = null;
  });
}

// Whether the execution rolled any damage: Apply Damage is offered even
// with no hit, so a miss can be corrected.
const dealsDamage = (snapshot: ResolutionSnapshot): boolean => snapshot.tests.some((t) => t.hits.some((h) => h.damage !== null));

export function applyDamageButton(ref: RecipientRef): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.applyDamage = "";
  button.dataset.recipient = ref.tokenUuid;
  button.textContent = game.i18n.localize("DOS100.damage.apply");
  return button;
}

// The responses this Attack allows (none on a card from before they were
// automated), then Apply Damage last.
function controls(snapshot: ResolutionSnapshot, ref: RecipientRef): HTMLElement | null {
  const group = document.createElement("div");
  group.className = "dos100-action-card-controls";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", game.i18n.format(`${P}.controls`, { name: ref.name }));
  group.dataset.cardControls = ref.tokenUuid;
  if (snapshot.opposition) {
    for (const method of legalMethods(snapshot)) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.respond = method.id;
      button.dataset.recipient = ref.tokenUuid;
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
  highlightToken(heading, ref);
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
      highlightToken(row, ref);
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

export function addCardControls(message: ChatMessage, html: HTMLElement): void {
  const flag = ((message as Message).flags?.[game.system.id] as Flags | undefined)?.actionCard;
  if (flag?.version === 2 && flag.resolution.kind === "other") return addOtherControls(message, html, flag);
  if (!flag || flag.version !== 2 || flag.resolution.kind !== "attack") return;
  const card = html.querySelector<HTMLElement>("[data-action-card='attack']");
  if (!card) return;
  const snapshot = flag.resolution;
  const byUuid = new Map(snapshot.recipients.map((r) => [r.tokenUuid, r] as const));
  const done = new Set<string>();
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
    // An area's recipients, in the order the snapshot keeps them, then the
    // target headings: whoever an area caught, targeted or not, has their
    // controls beside what it does to them; a target it missed, under
    // their own heading. Never both.
    for (const areaHeading of Array.from(card.querySelectorAll<HTMLElement>("[data-card-area]"))) {
      const area = snapshot.areas[Number(areaHeading.dataset.cardArea)];
      if (!area) continue;
      const lines: HTMLElement[] = [];
      for (let el = areaHeading.nextElementSibling; el && !el.matches("[data-card-area]"); el = el.nextElementSibling) if (el.matches("[data-card-area-recipient]")) lines.push(el as HTMLElement);
      lines.forEach((line, i) => {
        const ref = byUuid.get(area.recipients[i]?.target ?? "");
        if (!ref || ref.name !== line.querySelector("strong")?.textContent) return;
        highlightToken(line, ref);
        place(ref, line);
      });
    }
    // A target heading's group: its first row's Test names the target.
    for (const heading of Array.from(card.querySelectorAll<HTMLElement>("[data-card-target]"))) {
      const row = heading.nextElementSibling as HTMLElement | null;
      const test = row?.dataset.cardRow ? snapshot.tests.find((t) => t.test === Number(row.dataset.cardRow)) : undefined;
      const ref = test?.target ? byUuid.get(test.target) : undefined;
      if (!ref) continue;
      highlightToken(heading, ref);
      place(ref, heading);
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
    const ref = byUuid.get(button.dataset.recipient ?? "");
    if (!ref) return;
    if (button.dataset.respond) void ResponseDialog.open(message, snapshot, ref, button.dataset.respond);
    else void ApplyDamageDialog.open({ kind: "attack", messageId: (message as Message).id, snapshot, ref });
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
// recipient appears beneath the exact Test (and child) that triggered it,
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
  for (const ref of snapshot.recipients) {
    const actor = liveRecipient(ref)?.actor;
    if (!actor) continue;
    for (const row of supercombineProjection(snapshot, ref.tokenUuid, storedEmbedded(actor).events)) {
      const anchor = card.querySelector(`[data-card-row="${row.testIndex}"]`);
      const child = anchor ? supercombineAnchor(anchor, row.hitIndex) : card.querySelector(`[data-card-hidden="${ref.tokenUuid}"]`);
      child?.after(supercombineElement(row, ref, !anchor));
    }
  }
}

function addResponseSupercombines(flag: ResponseCardFlag, html: HTMLElement): void {
  const actions = html.querySelector("[data-response-card] [data-response-actions]");
  const actor = liveRecipient(flag.defender)?.actor;
  if (!flag.snapshot || !actions || !actor || attackCardShown(flag.snapshot.execution, flag.defender.tokenUuid)) return;
  for (const row of supercombineProjection(flag.snapshot, flag.defender.tokenUuid, storedEmbedded(actor).events)) actions.before(supercombineElement(row, flag.defender, true));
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
