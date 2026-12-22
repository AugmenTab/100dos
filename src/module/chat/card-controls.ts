import type { RecipientRef, ResolutionSnapshot } from "../execution/resolution.js";
import { legalMethods } from "../execution/responses.js";
import type { ActionCardFlag } from "../execution/run-action.js";
import { ApplyDamageDialog } from "../sheets/actors/apply-damage-dialog.js";
import { liveRecipient, methodLabel } from "../sheets/actors/defender.js";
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

export function addCardControls(message: ChatMessage, html: HTMLElement): void {
  const flag = ((message as Message).flags?.[game.system.id] as Flags | undefined)?.actionCard;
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
    // A target heading's group: its first row's Test names the target.
    for (const heading of Array.from(card.querySelectorAll<HTMLElement>("[data-card-target]"))) {
      const row = heading.nextElementSibling as HTMLElement | null;
      const test = row?.dataset.cardRow ? snapshot.tests.find((t) => t.test === Number(row.dataset.cardRow)) : undefined;
      if (test?.target) place(byUuid.get(test.target), heading);
    }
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
          if (ref && ref.name === name) place(ref, el);
          i++;
        }
        el = el.nextElementSibling;
      }
    }
  } else {
    // The GMs' companion: everyone the public card leaves out.
    const shown = publicRecipients(flag.execution);
    const body = card.querySelector(":scope > div");
    const anchor = card.querySelector(".dos100-action-card-details");
    for (const ref of snapshot.recipients) {
      if (shown?.has(ref.tokenUuid) || done.has(ref.tokenUuid) || !owned(ref)) continue;
      const heading = document.createElement("div");
      heading.className = "dos100-action-card-target";
      heading.dataset.cardHidden = ref.tokenUuid;
      const name = document.createElement("strong");
      name.textContent = ref.name;
      heading.append(name);
      if (anchor) anchor.before(heading);
      else body?.append(heading);
      place(ref, heading);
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
// response's corrected facts, against the source Attack's snapshot.
export function addResponseControls(message: ChatMessage, html: HTMLElement): void {
  const sys = game.system.id;
  const flag = ((message as Message).flags?.[sys] as { responseCard?: ResponseCardFlag } | undefined)?.responseCard;
  const actions = html.querySelector<HTMLElement>("[data-response-card] [data-response-actions]");
  if (!flag || flag.version !== 1 || !actions || !owned(flag.defender)) return;
  const source = chatMessages()?.get(flag.source.messageId);
  const snapshot = source ? ((source.flags[sys] as Flags | undefined)?.actionCard?.resolution ?? null) : null;
  if (!snapshot || !flag.rows.some((r) => r.facts.events.length)) return;
  const button = applyDamageButton(flag.defender);
  actions.append(button);
  button.addEventListener("click", (event) => {
    event.preventDefault();
    void ApplyDamageDialog.open({ kind: "response", messageId: flag.source.messageId, snapshot, ref: flag.defender, flag });
  });
}
