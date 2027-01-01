// Keyboard focus on a control when a sheet's content is replaced. Foundry
// finds the focused element again by its id or its name, which a button
// hasn't got, and a radio shares with the rest of its group. Such a control
// is known by what it does instead: its data attributes, which say what it
// acts on, and its place among any others that say the same.

export type ControlAddress = { selector: string; signature: string; index: number };

// Attributes that describe the control's state now, not which one it is.
const STATE = new Set(["tooltip", "tooltipHtml", "shown", "installedId"]);

const isRadio = (element: Element): element is HTMLInputElement => element.matches("input[type=radio]");

function signature(element: HTMLElement): string {
  const data = Object.entries(element.dataset).filter(([key]) => !STATE.has(key));
  return JSON.stringify([data.sort(([a], [b]) => (a < b ? -1 : 1)), isRadio(element) ? [element.name, element.value] : null]);
}

const selectorOf = (element: HTMLElement) => (isRadio(element) ? "input[type=radio]" : element.tagName.toLowerCase());

const alike = (root: HTMLElement, selector: string, wanted: string) =>
  Array.from(root.querySelectorAll<HTMLElement>(selector)).filter((element) => signature(element) === wanted);

// The focused control within `root`, if it is one Foundry can't find again.
export function controlAddress(root: HTMLElement): ControlAddress | null {
  const focused = root.querySelector<HTMLElement>(":focus");
  if (!focused || focused.id || (!isRadio(focused) && (focused.closest("[name]") || Object.keys(focused.dataset).length === 0))) return null;
  const selector = selectorOf(focused);
  const own = signature(focused);
  return { selector, signature: own, index: alike(root, selector, own).indexOf(focused) };
}

// The same control in the new content. When it can no longer be used (the
// last advancement was just bought), an enabled one beside it.
export function findControl(root: HTMLElement, address: ControlAddress): HTMLElement | null {
  const matches = alike(root, address.selector, address.signature);
  const found = matches[address.index] ?? matches[0] ?? null;
  if (!found?.matches(":disabled")) return found;
  return found.parentElement?.querySelector<HTMLElement>("button:enabled, input:enabled, select:enabled") ?? null;
}
