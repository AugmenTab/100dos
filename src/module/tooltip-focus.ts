// Foundry's tooltip shows on hover only. These controls also show it on
// keyboard focus and on a tap (click), and hide it on blur or Escape, so
// a breakdown is reachable without a pointer. Bound per rendered element,
// once: a marker keeps a rerender or second render hook from binding twice.

const BOUND = "dos100TooltipBound";

function show(element: HTMLElement): void {
  if (element.dataset.tooltipHtml) game.tooltip.activate(element);
}

export function bindFocusTooltips(
  root: ParentNode,
  selector = "[data-test-tooltip]",
): void {
  root.querySelectorAll<HTMLElement>(selector).forEach((element) => {
    if (element.dataset[BOUND]) return;
    element.dataset[BOUND] = "true";
    element.addEventListener("focus", () => show(element));
    // A tap on a touch screen, or a click: show it where hover can't.
    element.addEventListener("click", () => show(element));
    element.addEventListener("blur", () => game.tooltip.deactivate());
    element.addEventListener("keydown", (event: KeyboardEvent) => {
      // The first Escape dismisses a showing tooltip only (a dialog stays
      // open); the next reaches Foundry as usual.
      if (
        event.key !== "Escape" ||
        element.getAttribute("aria-describedby") !== "tooltip"
      )
        return;
      event.stopPropagation();
      game.tooltip.deactivate();
      element.removeAttribute("aria-describedby");
    });
  });
}
