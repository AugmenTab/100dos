// What was typed into a sheet and not saved yet, kept when the sheet is
// redrawn for some other reason. Foundry restores a redrawn part's focus and
// scroll, but not its text.
//
// A field is unsaved from the first key until its `change` event, which is
// what submits it. A redrawn field that is given its text back stays unsaved.
// The browser sends no `change` for text a script put there, so leaving the
// field, or Enter in it, sends it. A field whose `change` was already sent
// isn't carried: its save redraws the sheet itself, or a refused value is
// being put back.
//
// Foundry ignores a `change` sent while the sheet is being rendered. That one
// is held, and sent from the redrawn field instead.

type TextField = HTMLInputElement | HTMLTextAreaElement;

// Foundry's rich text element: `value` is what it shows, `_value` what it
// last saved. Its `save` compares the two.
type RichText = HTMLElement & { name: string; value: string; _value: string; isDirty(): boolean };

// A caret or selection as child indexes from the editor's root, since the
// redrawn editor has new nodes. `text` is that of the node it is in.
type Point = { path: number[]; offset: number; text: string };

// An editor's unsaved text (null for none), and its caret while it has the
// focus: clicked into, it is about to be typed in.
type Editing = { text: string | null; caret: [Point, Point] | null };

const isTextField = (target: unknown): target is TextField => target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

function pointIn(root: Element, node: Node | null, offset: number): Point | null {
  if (!node || !root.contains(node)) return null;
  const path: number[] = [];
  for (let at = node; at !== root; at = at.parentNode!) path.unshift(Array.from(at.parentNode!.childNodes).indexOf(at as ChildNode));
  return { path, offset, text: node.nodeType === Node.TEXT_NODE ? (node.nodeValue ?? "") : "" };
}

function nodeAt(root: Element, point: Point): [Node, number] | null {
  let node: Node | undefined = root;
  for (const index of point.path) node = node?.childNodes[index];
  if (!node) return null;
  return [node, Math.min(point.offset, node.nodeType === Node.TEXT_NODE ? (node.nodeValue ?? "").length : node.childNodes.length)];
}

// The spaces typed just before the caret that the redrawn text ends without:
// HTML drops those at the end of a paragraph.
function droppedSpaces(point: Point, node: Node): string {
  const now = node.nodeType === Node.TEXT_NODE ? (node.nodeValue ?? "") : "";
  const dropped = point.text.slice(now.length, point.offset);
  return point.text.startsWith(now) && dropped.trim() === "" ? dropped : "";
}

export class UnsavedTyping {
  #unsaved = new WeakSet<Element>();
  // Fields whose `change` was held.
  #held = new Set<HTMLElement>();
  // Redrawn editors that haven't opened yet, with what they are to be given.
  #opening = new WeakMap<Element, Editing>();

  // Follows a part's fields. Captured, so that it runs before a field's own
  // handlers and whether or not they stop the event.
  watch(part: HTMLElement, rendering: () => boolean): void {
    part.addEventListener("input", (event) => {
      if (isTextField(event.target)) this.#unsaved.add(event.target);
    }, true);
    part.addEventListener("change", (event) => {
      const field = event.target as HTMLElement;
      if (rendering() && (isTextField(field) || field.matches("prose-mirror"))) {
        event.stopImmediatePropagation();
        this.#unsaved.add(field);
        this.#held.add(field);
      } else this.#unsaved.delete(field);
    }, true);
  }

  // Once the redrawn sheet is ready: sends what was held.
  sendHeld(): void {
    const held = [...this.#held];
    this.#held.clear();
    for (const field of held) field.dispatchEvent(new Event("change", { bubbles: true, cancelable: true }));
  }

  // Before the new part replaces the prior one: gives the new fields the
  // unsaved text. Returns what is left to do once they are in the document
  // and Foundry has restored the focus.
  carry(prior: HTMLElement, next: HTMLElement): () => void {
    const after: (() => void)[] = [];
    for (const from of Array.from(prior.querySelectorAll<TextField>("input, textarea"))) {
      const unsaved = this.#unsaved.delete(from), held = this.#held.delete(from), focused = from.matches(":focus");
      if (!(unsaved || focused) || from.closest("prose-mirror")) continue;
      const to = next.querySelector<TextField>(from.id ? `#${CSS.escape(from.id)}` : `${from.tagName}[name="${CSS.escape(from.name)}"]`);
      if (!to || to.disabled) continue;
      if (focused) after.push(this.#carrySelection(from, to));
      if (!unsaved || to.value === from.value) continue;
      to.value = from.value;
      if (held) this.#held.add(to);
      this.#unsaved.add(to);
      const save = () => {
        if (this.#unsaved.has(to)) to.dispatchEvent(new Event("change", { bubbles: true }));
      };
      to.addEventListener("blur", save);
      // By keyup the browser has sent its own, if it had one to send.
      to.addEventListener("keyup", (event) => {
        if ((event as KeyboardEvent).key === "Enter" && to instanceof HTMLInputElement) save();
      });
    }
    for (const from of Array.from(prior.querySelectorAll<RichText>("prose-mirror"))) {
      // One redrawn again before it opened passes on what it was given.
      const editing = this.#opening.get(from) ?? this.#editing(from);
      this.#unsaved.delete(from);
      const held = this.#held.delete(from);
      if (editing.text === null && !editing.caret) continue;
      const to = next.querySelector<RichText>(`prose-mirror[name="${CSS.escape(from.name)}"]`);
      if (!to) continue;
      if (held) this.#held.add(to);
      after.push(this.#carryRichText(editing, to));
    }
    return () => after.forEach((step) => step());
  }

  // A number field has no selection to read or set (null), but can be
  // selected whole, as it is when tabbed into: typing then replaces it.
  #carrySelection(from: TextField, to: TextField): () => void {
    const { selectionStart, selectionEnd } = from;
    const whole = from.value !== "" && document.getSelection()?.toString() === from.value;
    return () => {
      if (!to.matches(":focus")) return;
      if (selectionStart !== null) to.setSelectionRange(selectionStart, selectionEnd);
      else if (whole) to.select();
    };
  }

  #editing(editor: RichText): Editing {
    const unsaved = this.#held.has(editor) || editor.value !== editor._value && (editor.isDirty() || this.#unsaved.has(editor));
    return { text: unsaved ? editor.value : null, caret: this.#caret(editor) };
  }

  // Where the caret is in an editor that is being typed in; null elsewhere.
  #caret(editor: RichText): [Point, Point] | null {
    const root = editor.querySelector(".ProseMirror");
    const selection = document.getSelection();
    if (!root?.matches(":focus") || !selection) return null;
    const anchor = pointIn(root, selection.anchorNode, selection.anchorOffset);
    const focus = pointIn(root, selection.focusNode, selection.focusOffset);
    return anchor && focus && [anchor, focus];
  }

  // The editor opens with the text a moment after it is in the document.
  // Then its saved value is put back, so that saving it still finds a change.
  #carryRichText(editing: Editing, to: RichText): () => void {
    return () => {
      const { text, caret } = editing;
      const saved = to._value;
      if (text !== null && text !== saved) {
        to._value = text;
        this.#unsaved.add(to);
      }
      this.#opening.set(to, editing);
      to.addEventListener("open", () => {
        this.#opening.delete(to);
        to._value = saved;
        const root = to.querySelector<HTMLElement>(".ProseMirror");
        if (!caret || !root) return;
        root.focus();
        const anchor = nodeAt(root, caret[0]), focus = nodeAt(root, caret[1]);
        if (!anchor || !focus) return;
        document.getSelection()?.setBaseAndExtent(...anchor, ...focus);
        // The browser's own event comes later: a key pressed before it would
        // act where the editor thinks the caret is, at the start.
        document.dispatchEvent(new Event("selectionchange"));
        // Only at a caret: over a selection they would replace it.
        const spaces = document.getSelection()?.isCollapsed ? droppedSpaces(caret[1], focus[0]) : "";
        if (spaces) document.execCommand("insertText", false, spaces);
      }, { once: true });
    };
  }
}
