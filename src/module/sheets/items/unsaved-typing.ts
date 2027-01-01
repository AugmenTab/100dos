// What is being typed into a sheet, kept when the sheet is redrawn for some
// other reason. Foundry replaces a redrawn part whole. Its focus and scroll
// are restored, but not its text, and a number field's caret can't even be
// read. So the fields in use stay in the document, untouched, and the redraw
// replaces everything around them.
//
// In use are the focused text field or editor, and any with text not saved
// yet: from the first key until the `change` event that submits it.
//
// Foundry ignores a `change` sent while the sheet is being rendered. That one
// is held, and sent again once the sheet is ready.

type TextField = HTMLInputElement | HTMLTextAreaElement;

// Foundry's rich text element: `value` is what it shows, `_value` what it
// last saved. Its `save` compares the two.
type RichText = HTMLElement & { name: string; value: string; _value: string; isDirty(): boolean };

type Field = TextField | RichText;

const isRichText = (element: Element): element is RichText => element.matches("prose-mirror");
const isTextField = (element: Element): element is TextField => element.matches("input:not([type=checkbox], [type=radio]), textarea");

// The field an element is, or is inside: an editor has inner ones.
function fieldOf(element: Element | null): Field | null {
  const editor = element?.closest("prose-mirror");
  if (editor && isRichText(editor)) return editor;
  return element && isTextField(element) ? element : null;
}

function syncAttributes(from: Element, to: Element): void {
  for (const name of from.getAttributeNames()) {
    if (!to.hasAttribute(name) && !(name === "open" && from.matches("details"))) from.removeAttribute(name);
  }
  for (const name of to.getAttributeNames()) {
    if (from.getAttribute(name) !== to.getAttribute(name)) from.setAttribute(name, to.getAttribute(name)!);
  }
}

export class UnsavedTyping {
  #unsaved = new WeakSet<Element>();
  #held = new Set<Field>();

  // Follows the fields of a sheet's own element, which outlives its redraws.
  // Captured, so that it runs before a field's own handlers and whether or
  // not they stop the event.
  watch(sheet: HTMLElement, rendering: () => boolean): void {
    sheet.addEventListener("input", (event) => {
      const field = event.target as Element;
      if (isTextField(field)) this.#unsaved.add(field);
    }, true);
    sheet.addEventListener("change", (event) => {
      const target = event.target as Element;
      if (!isTextField(target) && !isRichText(target)) return;
      if (rendering()) {
        event.stopImmediatePropagation();
        this.#held.add(target);
      } else this.#unsaved.delete(target);
    }, true);
  }

  // Once the redrawn sheet is ready: sends what was held.
  sendHeld(): void {
    const held = [...this.#held];
    this.#held.clear();
    for (const field of held) if (field.isConnected) field.dispatchEvent(new Event("change", { bubbles: true, cancelable: true }));
  }

  // A sheet's _replaceHTML, for one whose content is the single part "body",
  // its view kept as Foundry's own replacement keeps it. False, with nothing
  // changed, when no field is in use: Foundry's own should run.
  replaceBody(sheet: foundry.applications.api.ApplicationV2, result: Record<string, HTMLElement>, content: HTMLElement): boolean {
    const prior = content.querySelector<HTMLElement>("[data-application-part='body']");
    const next = result.body;
    if (!prior || !next) return false;
    const active = prior.ownerDocument.activeElement;
    const state: Record<string, unknown> = {};
    sheet._preSyncPartState("body", next, prior, state);
    if (!this.redrawAround(prior, next)) return false;
    // Focusing an editor again would move its caret.
    if (active?.isConnected) state.focus = state.control = undefined;
    sheet._syncPartState("body", prior, prior, state);
    return true;
  }

  // Turns the prior content into the next around the fields in use, which
  // never leave the document. False, with nothing changed, when none is.
  redrawAround(prior: HTMLElement, next: HTMLElement): boolean {
    const kept = new Map<Element, Element>();
    const focused = fieldOf(prior.ownerDocument.activeElement);
    for (const field of Array.from(prior.querySelectorAll<Field>("input, textarea, prose-mirror"))) {
      if (fieldOf(field) !== field) continue;
      const counterpart = next.querySelector<Field>(field.id ? `#${CSS.escape(field.id)}` : `${field.tagName}[name="${CSS.escape(field.name)}"]`);
      if (counterpart && this.#inUse(field, counterpart, field === focused)) kept.set(field, counterpart);
    }
    if (kept.size === 0 || !this.#sameShape(prior, next, kept)) return false;
    this.#merge(prior, next, kept);
    return true;
  }

  #unsavedIn(field: Field): boolean {
    return this.#held.has(field) || (isRichText(field) ? field.value !== field._value && field.isDirty() : this.#unsaved.has(field));
  }

  // An editor can't be given another text, so a focused one with nothing
  // unsaved is only kept while the stored text is still what it shows.
  #inUse(field: Field, counterpart: Field, focused: boolean): boolean {
    if (this.#unsavedIn(field)) return true;
    return focused && (!isRichText(field) || (counterpart.getAttribute("value") ?? "") === field._value);
  }

  // The children on the way to a kept field, each with its counterpart.
  #paths(prior: Element, next: Element, kept: Map<Element, Element>): [Element, Element | undefined][] {
    return Array.from(prior.children).flatMap((child) => {
      const field = Array.from(kept.keys()).find((f) => child.contains(f));
      return field ? [[child, Array.from(next.children).find((n) => n.contains(kept.get(field)!))] as [Element, Element | undefined]] : [];
    });
  }

  // Whether every kept field is reached the same way in both.
  #sameShape(prior: Element, next: Element, kept: Map<Element, Element>): boolean {
    if (kept.has(prior)) return kept.get(prior) === next;
    if (prior.tagName !== next.tagName) return false;
    const order = Array.from(next.children);
    let last = -1;
    return this.#paths(prior, next, kept).every(([child, counterpart]) => {
      const at = counterpart ? order.indexOf(counterpart) : -1;
      if (at <= last) return false;
      last = at;
      return this.#sameShape(child, counterpart!, kept);
    });
  }

  #merge(prior: Element, next: Element, kept: Map<Element, Element>): void {
    if (kept.has(prior)) return this.#refresh(prior as Field, next as Field);
    const paths = this.#paths(prior, next, kept);
    syncAttributes(prior, next);
    const staying = new Set<Node>(paths.map(([child]) => child));
    for (const node of Array.from(prior.childNodes)) if (!staying.has(node)) node.remove();
    const nodes = Array.from(next.childNodes);
    for (const [child, counterpart] of paths) {
      while (nodes[0] !== counterpart) child.before(nodes.shift()!);
      nodes.shift();
      this.#merge(child, counterpart!, kept);
    }
    prior.append(...nodes);
  }

  // A kept field takes what is stored, unless it holds something unsaved: a
  // refused value is so put back.
  #refresh(field: Field, next: Field): void {
    if (isRichText(field)) {
      // Another field's save submits the editor's text along with its own.
      if (next.getAttribute("value") === field.value) field._value = field.value;
      return;
    }
    syncAttributes(field, next);
    if (!this.#unsavedIn(field) && field.value !== next.value) field.value = next.value;
  }
}
