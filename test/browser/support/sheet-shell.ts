import type { Page } from "@playwright/test";

// pc.hbs's own structure around a page renderPage drew (with
// wrapperClass "pc-sheet-body"), at a window's content size, so the
// sheet's fixed-height flex columns and their one vertical scroll are
// real rather than a page growing as tall as its content:
// - a primary page sits in .primary-tab-content, the primary nav outside;
// - a Record page sits in record.hbs's .record-tab-content, inside the
//   Record tab, with the Record nav outside it.
// Only the shell's structure and classes; nothing of Foundry's.
export type ShellSize = { width: number; height: number };

export function inPcShell(html: string, size: ShellSize, nesting: "primary" | "record" = "primary"): string {
  const open = `<div class="pc-sheet-body" style="width: ${size.width}px; height: ${size.height}px"><nav class="tabs primary-tabs"><button type="button" class="tab-control active">Page</button></nav><div class="primary-tab-content">`;
  if (nesting === "primary") {
    // renderPage's wrapper close ends .primary-tab-content; one more ends the body.
    return html.replace('<div class="pc-sheet-body">', open).replace("</body>", "</div></body>");
  }
  const record = `<section class="tab active" data-group="primary" data-tab="record"><nav class="tabs record-tabs"><button type="button" class="tab-control active">Page</button></nav><div class="record-tab-content">`;
  return html.replace('<div class="pc-sheet-body">', open + record).replace("</body>", "</section></div></div></body>");
}

export type StackGeometry = {
  // Each block of the page, in order: its height, and whether flexbox
  // rendered it shorter than its content.
  blocks: { name: string; height: number; crushed: boolean }[];
  // Space between consecutive blocks.
  gaps: number[];
  // Every element that scrolls vertically, by class.
  scrolling: string[];
  // Sideways overflow of the shell, the scroll containers and the page.
  horizontal: number[];
};

// The layout of one page (the `.tab` matching `tab`) inside the shell.
export async function stackGeometry(page: Page, tab: string): Promise<StackGeometry> {
  return page.locator(tab).evaluate((element) => {
    const name = (el: Element) => el.getAttributeNames().find((n: string) => n.startsWith("data-")) ?? (el.className || el.tagName);
    const children = Array.from(element.children).filter((child) => getComputedStyle(child).display !== "none");
    const boxes = children.map((child) => child.getBoundingClientRect());
    const scrollers = Array.from(document.querySelectorAll<HTMLElement>(".pc-sheet-body, .pc-sheet-body *")).filter((el) => {
      const overflow = getComputedStyle(el).overflowY;
      return (overflow === "auto" || overflow === "scroll") && el.scrollHeight > el.clientHeight + 1;
    });
    const horizontal = [".pc-sheet-body", ".primary-tab-content", ".record-tab-content"]
      .map((selector) => document.querySelector<HTMLElement>(selector))
      .filter((el): el is HTMLElement => el !== null)
      .concat(element as HTMLElement)
      .map((el) => el.scrollWidth - el.clientWidth);
    return {
      blocks: children.map((child, index) => ({ name: name(child), height: boxes[index]!.height, crushed: boxes[index]!.height + 1 < (child as HTMLElement).scrollHeight })),
      gaps: boxes.slice(1).map((box, index) => box.top - boxes[index]!.bottom),
      scrolling: scrollers.map((el) => el.className),
      horizontal,
    };
  });
}

// Whether a control is on screen and uncovered, where a click would land.
export async function reachable(page: Page, selector: string): Promise<boolean> {
  return page.locator(selector).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.height > 0 && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
}
