import { type Locator, type Page, expect } from "@playwright/test";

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

// Every pill in a list is the one shared pill (shared/pill.hbs,
// components/pill.less), after the Action editor's Special Rules: the
// shared structure (li.dos100-pill with a variant, its label in a span) and
// the computed shape: fully rounded, 11px, centred text, wrapping, its
// outline in its own colour, and a one-line pill exactly a line tall plus
// padding and border.
export async function expectCanonicalPills(list: Locator): Promise<void> {
  await expect(list).toHaveClass(/(^|\s)dos100-pills(\s|$)/);
  const pills = await list.evaluate((ul) => {
    // The 11px token as this page resolves it (Foundry's own value live;
    // the system's 0.7rem fallback without Foundry's styles).
    const probe = document.createElement("span");
    probe.style.fontSize = "var(--font-size-11, 0.7rem)";
    ul.append(probe);
    const token = getComputedStyle(probe).fontSize;
    probe.remove();
    return Array.from(ul.children).map((li) => {
    const s = getComputedStyle(li);
    const label = li.querySelector(":scope > span");
    const lines = label ? Math.round(label.getBoundingClientRect().height / parseFloat(getComputedStyle(label).lineHeight)) : 0;
    return {
      text: li.textContent!.trim(),
      pill: li.classList.contains("dos100-pill"),
      variant: li.getAttribute("data-pill"),
      label: label !== null,
      radius: parseFloat(s.borderTopLeftRadius),
      fontSize: s.fontSize,
      token,
      lineHeight: parseFloat(s.lineHeight),
      fontPx: parseFloat(s.fontSize),
      textAlign: s.textAlign,
      whiteSpace: s.whiteSpace,
      borderStyle: s.borderTopStyle,
      borderWidth: parseFloat(s.borderTopWidth),
      borderMatchesText: s.borderTopColor === s.color,
      padding: parseFloat(s.paddingTop) + parseFloat(s.paddingBottom),
      height: li.getBoundingClientRect().height,
      lines,
    };
    });
  });
  expect(pills.length).toBeGreaterThan(0);
  for (const pill of pills) {
    expect.soft(pill.pill, `${pill.text}: li.dos100-pill`).toBe(true);
    expect.soft(["neutral", "destructive"], `${pill.text}: a variant`).toContain(pill.variant);
    expect.soft(pill.label, `${pill.text}: label in a span`).toBe(true);
    expect.soft(pill.radius, `${pill.text}: fully rounded`).toBeGreaterThanOrEqual(999);
    expect.soft(pill.fontSize, `${pill.text}: the 11px token`).toBe(pill.token);
    expect.soft(pill.lineHeight, `${pill.text}: line-height 1.2`).toBeCloseTo(pill.fontPx * 1.2, 1);
    expect.soft(pill.textAlign, `${pill.text}: centred`).toBe("center");
    expect.soft(pill.whiteSpace, `${pill.text}: wraps`).toBe("normal");
    expect.soft(pill.borderStyle, `${pill.text}: outlined`).toBe("solid");
    expect.soft(pill.borderWidth, `${pill.text}: 1px outline`).toBe(1);
    expect.soft(pill.borderMatchesText, `${pill.text}: outline in its own colour`).toBe(true);
    expect.soft(pill.height, `${pill.text}: ${pill.lines} line(s) tall`).toBeCloseTo(pill.lines * pill.lineHeight + pill.padding + 2 * pill.borderWidth, 0);
  }
}

// Removable pills (shared/pill.hbs with a Remove control) in one list: each pill's
// label and Remove control centred on the pill, the control inside it and
// no taller than the label's line, so a one-line pill is a line tall (plus
// its padding and border) like a pill without a control; a long label wraps inside its
// pill, the control still centred. The list wraps without overflowing.
// Returns the pills' row tops, for a caller to check the wrapping.
export async function expectCentredPills(list: Locator): Promise<number[]> {
  const pills = await list.evaluate((ul) => Array.from(ul.children).map((li) => {
    const mid = (r: DOMRect) => r.top + r.height / 2;
    const box = li.getBoundingClientRect();
    const label = li.querySelector(":scope > span")!;
    const control = li.querySelector(":scope > button")!.getBoundingClientRect();
    const text = label.getBoundingClientRect();
    // The label's line: its computed line-height, or, where that is
    // "normal" (no Foundry base styles), its text's own line box.
    const range = document.createRange();
    range.selectNodeContents(label);
    const computed = parseFloat(getComputedStyle(label).lineHeight);
    const line = Number.isNaN(computed) ? range.getClientRects()[0]!.height : computed;
    const s = getComputedStyle(li);
    const frame = parseFloat(s.borderTopWidth) + parseFloat(s.borderBottomWidth) + parseFloat(s.paddingTop) + parseFloat(s.paddingBottom);
    return {
      label: label.textContent!.trim(),
      lines: Math.round(text.height / line),
      height: box.height - frame,
      line,
      labelOffset: mid(text) - mid(box),
      controlOffset: mid(control) - mid(box),
      controlHeight: control.height,
      inside: control.left >= box.left && control.right <= box.right && control.top >= box.top && control.bottom <= box.bottom,
      top: Math.round(box.top),
      overflow: ul.scrollWidth - ul.clientWidth,
    };
  }));
  expect(pills.length).toBeGreaterThan(0);
  for (const pill of pills) {
    expect.soft(Math.abs(pill.labelOffset), `${pill.label}: label centred`).toBeLessThanOrEqual(0.5);
    expect.soft(Math.abs(pill.controlOffset), `${pill.label}: control centred`).toBeLessThanOrEqual(0.5);
    expect.soft(pill.inside, `${pill.label}: control inside the pill`).toBe(true);
    expect.soft(pill.controlHeight, `${pill.label}: control within the label's line`).toBeLessThanOrEqual(pill.line + 0.5);
    expect.soft(pill.height, `${pill.label}: ${pill.lines} line(s) tall`).toBeCloseTo(pill.lines * pill.line, 0);
    expect.soft(pill.overflow, "the list doesn't overflow").toBeLessThanOrEqual(0);
  }
  return pills.map((pill) => pill.top);
}

// Whether a control is on screen and uncovered, where a click would land.
export async function reachable(page: Page, selector: string): Promise<boolean> {
  return page.locator(selector).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.height > 0 && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
}
