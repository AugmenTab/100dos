// The Item description card's own rendering (templates/chat/item-card.hbs
// with components/chat-card.less): structure, the native disclosure, and
// narrow sidebar widths. Posting, persistence, visibility and Foundry's
// per-viewer enrichment are the live tier's (test/e2e/item-chat.spec.ts).
import { type Page, expect, test } from "@playwright/test";
import { renderPage } from "./support/render.js";

type CardContext = { name: string; typeLabel: string; img: string; description: string };

const FAST_FOOT: CardContext = {
  name: "Fast Foot",
  typeLabel: "Ability",
  img: "icons/svg/item-bag.svg",
  description:
    "<p>The character uses incredible Agility or quick thinking to get an advantage on the battlefield. The character rolls twice when figuring the Initiative Test and takes the highest roll.</p>",
};

// Rich content at its widest: a long unbroken name, a long link, a wide
// table and a large image.
const RICH: CardContext = {
  name: "Mjolnir Powered Assault Armor Mark VI Gen 3 (Reinforced, Differentiated)",
  typeLabel: "Armor",
  img: "icons/svg/item-bag.svg",
  description:
    '<p>See <a href="https://example.com/a/very/long/path/that/does/not/break/naturally/anywhere/at/all">https://example.com/a/very/long/path/that/does/not/break/naturally/anywhere/at/all</a>.</p>' +
    '<p><a class="content-link" draggable="true" data-uuid="Item.abc" data-link><i class="fa-solid fa-suitcase"></i>Fast Foot</a></p>' +
    "<ol><li>One</li><li>Two</li></ol>" +
    "<table><tbody><tr><td>Head</td><td>Torso</td><td>Left Arm</td><td>Right Arm</td><td>Left Leg</td><td>Right Leg</td><td>Hardpoints</td></tr></tbody></table>" +
    '<p><img src="data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%22900%22 height=%22300%22/>" width="900" height="300"></p>',
};

async function renderCard(page: Page, context: CardContext, width = 340): Promise<void> {
  // The body's 1rem padding on each side leaves the card `width` wide.
  await page.setViewportSize({ width: width + 32, height: 1200 });
  await page.setContent(renderPage("chat/item-card.hbs", context));
}

test("the card is an open disclosure: a header with image, type and name over the description", async ({ page }) => {
  await renderCard(page, FAST_FOOT);
  const card = page.locator("details.dos100-chat-card");
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAttribute("open", "");

  const header = card.locator("> summary");
  await expect(header.locator("> img")).toHaveAttribute("src", "icons/svg/item-bag.svg");
  await expect(header.locator(".eyebrow-label")).toHaveText("Ability");
  await expect(header.locator("strong")).toHaveText("Fast Foot");
  await expect(header.locator("> i.fa-chevron-down")).toHaveCount(1);
  // Nothing else in the header: no footer, buttons or mechanics.
  await expect(card.locator("button, footer")).toHaveCount(0);
  await expect(card.locator("> div")).toHaveText(/rolls twice when figuring the Initiative Test/);

  // Reference presentation: a 32px image, a bold ~15px name, a ~14px
  // description, the type a small uppercase label.
  const metrics = await card.evaluate((el) => {
    const style = (selector: string) => getComputedStyle(el.querySelector(selector)!);
    const img = el.querySelector("summary > img")!.getBoundingClientRect();
    return {
      img: [img.width, img.height],
      name: [style("strong").fontWeight, style("strong").fontSize],
      type: [style(".eyebrow-label").textTransform, parseFloat(style(".eyebrow-label").fontSize)],
      description: style(":scope > div").fontSize,
      headerPadding: style("summary").paddingTop,
      bodyPadding: style(":scope > div").paddingTop,
    };
  });
  expect(metrics.img).toEqual([32, 32]);
  expect(metrics.name).toEqual(["700", "15px"]);
  expect(metrics.type[0]).toBe("uppercase");
  expect(metrics.type[1]).toBeLessThan(12);
  expect(metrics.description).toBe("14px");
  expect(metrics.headerPadding).toBe("8px");
  expect(metrics.bodyPadding).toBe("10px");
});

test("clicking the header collapses and restores everything beneath it; a link in the body leaves it open", async ({ page }) => {
  await renderCard(page, RICH);
  const card = page.locator("details.dos100-chat-card");
  const body = card.locator("> div");
  const chevron = card.locator("summary > i");

  await card.locator("summary strong").click();
  await expect(card).not.toHaveAttribute("open");
  await expect(body).toBeHidden();
  expect(await chevron.evaluate((el) => getComputedStyle(el).transform)).not.toBe("none");

  // Anywhere on the header, the image included.
  await card.locator("summary > img").click();
  await expect(card).toHaveAttribute("open", "");
  await expect(body).toBeVisible();

  await body.locator("a.content-link").click();
  await expect(card).toHaveAttribute("open", "");

  // From the keyboard too.
  await card.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(card).not.toHaveAttribute("open");
});

test("long names, links, tables and images stay inside the card at 280, 340 and 420 pixels", async ({ page }) => {
  for (const width of [280, 340, 420]) {
    await renderCard(page, RICH, width);
    const card = page.locator("details.dos100-chat-card");
    const box = (await card.boundingBox())!;
    expect(box.width, `card at ${width}`).toBeLessThanOrEqual(width + 0.5);
    const overflow = await card.evaluate((el) => {
      const right = el.getBoundingClientRect().right + 0.5;
      const summary = el.querySelector("summary")!;
      return {
        card: el.scrollWidth - el.clientWidth,
        header: Array.from(summary.children).filter((child) => child.getBoundingClientRect().right > right).length,
        image: el.querySelector("div img")!.getBoundingClientRect().right > right,
        // A wide table scrolls within itself.
        table: el.querySelector("table")!.getBoundingClientRect().right > right,
      };
    });
    expect(overflow, `overflow at ${width}`).toEqual({ card: 0, header: 0, image: false, table: false });
    // The chevron keeps its place at the header's end, beside a wrapped name.
    const nameLines = await card.locator("summary strong").evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
    expect(nameLines).toBeGreaterThan(1);
  }
});

test("names and types are escaped; only the prepared description is markup", async ({ page }) => {
  await renderCard(page, { ...FAST_FOOT, name: "<b>Bold</b> & Co", typeLabel: "<i>Trait</i>", description: "<p><strong>Rule</strong></p>" });
  const card = page.locator("details.dos100-chat-card");
  await expect(card.locator("summary strong")).toHaveText("<b>Bold</b> & Co");
  await expect(card.locator("summary b, summary .eyebrow-label i")).toHaveCount(0);
  await expect(card.locator("> div strong")).toHaveText("Rule");
});
