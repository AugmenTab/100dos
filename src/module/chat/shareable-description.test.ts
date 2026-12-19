// @vitest-environment jsdom
// The description is parsed as HTML, so these run against jsdom's
// spec-compliant parser: what counts as secret, visible or adjacent is
// decided as a viewer's browser decides it.
import { describe, expect, it } from "vitest";
import {
  hasMeaningfulContent,
  inertInlineRolls,
  shareableDescription,
} from "./shareable-description.js";

// Sable-127's Broken Trait, as stored: two absolute document links.
const BROKEN =
  "<p>The Spartan begins with the @UUID[Item.t4PXcKcPmrgZ5lOW]{Emotionally Broken} Ability and the @UUID[Item.3xDgxm1E09mdWtvD]{Fast Foot} Ability at Character Creation.</p>";

describe("shareableDescription: secrets", () => {
  it("removes a secret section and keeps what surrounds it", () => {
    expect(
      shareableDescription(
        '<p>Open.</p><section class="secret" id="secret-abc"><p>GM only.</p></section><p>Also open.</p>',
      ),
    ).toBe("<p>Open.</p><p>Also open.</p>");
  });

  it("removes revealed secrets too, whatever the class order, quoting or case of the markup", () => {
    expect(
      shareableDescription(
        '<section class="secret revealed"><p>A</p></section><p>x</p>',
      ),
    ).toBe("<p>x</p>");
    expect(
      shareableDescription(
        "<section class='note secret'><p>B</p></section><p>y</p>",
      ),
    ).toBe("<p>y</p>");
    expect(
      shareableDescription("<SECTION CLASS=secret><p>C</p></SECTION><p>z</p>"),
    ).toBe("<p>z</p>");
  });

  it("reads the class attribute itself, never an attribute ending in class", () => {
    // Review P1: a preceding data-class was read as the class.
    expect(
      shareableDescription(
        '<section data-class="note" class="secret"><p>Private.</p></section>',
      ),
    ).toBeNull();
    expect(
      shareableDescription(
        '<section class="secret" data-class="note"><p>Private.</p></section><p>Open.</p>',
      ),
    ).toBe("<p>Open.</p>");
    expect(
      shareableDescription(
        '<section data-class="secret"><p>Kept.</p></section>',
      ),
    ).toBe('<section data-class="secret"><p>Kept.</p></section>');
  });

  it("isn't misled by a greater-than sign inside a quoted attribute", () => {
    // Review P1: the tag matcher stopped inside the quoted title.
    const shared = shareableDescription(
      '<p>Open.</p><section title="a > b" class="secret"><p>Private.</p></section>',
    );
    expect(shared).toBe("<p>Open.</p>");
    expect(shared).not.toContain("Private");
  });

  it("removes nested sections with their secret, and leaves ordinary sections", () => {
    expect(
      shareableDescription(
        '<section class="secret"><section><p>inner</p></section><p>tail</p></section><p>after</p>',
      ),
    ).toBe("<p>after</p>");
    expect(
      shareableDescription(
        '<section class="sidebar"><p>kept</p></section><section class="secretive"><p>kept too</p></section>',
      ),
    ).toBe(
      '<section class="sidebar"><p>kept</p></section><section class="secretive"><p>kept too</p></section>',
    );
    expect(
      shareableDescription(
        '<section><section class="secret"><p>x</p></section><p>kept</p></section>',
      ),
    ).toBe("<section><p>kept</p></section>");
  });

  it("removes everything after an unclosed secret, as the parser nests it", () => {
    expect(
      shareableDescription('<p>a</p><section class="secret"><p>b</p><p>c</p>'),
    ).toBe("<p>a</p>");
  });

  it("removes comments, closed or not", () => {
    expect(shareableDescription("<p>a<!-- hidden --></p><!-- tail")).toBe(
      "<p>a</p>",
    );
  });
});

describe("hasMeaningfulContent", () => {
  it("is false for an empty editor's markup and anything that renders blank", () => {
    for (const html of [
      "",
      "   ",
      "<p></p>",
      "<p> </p>",
      "<p>&nbsp;</p>",
      "<p>&#160;&#xA0;</p>",
      '<p><br class="ProseMirror-trailingBreak"></p>',
      "<p><br></p><p></p>",
      "<p>\u200b</p>",
      // Review P2: a named zero-width reference decodes to a blank.
      "<p>&ZeroWidthSpace;</p>",
      "<p>&#8203;&zwnj;&zwj;&NoBreak;&shy;&#xFEFF;</p>",
      "<p>\u3164</p>",
      "<!-- note -->",
      "<hr>",
    ]) {
      expect(hasMeaningfulContent(html), JSON.stringify(html)).toBe(false);
    }
  });

  it("is true for text, an entity that shows, a document link or media", () => {
    for (const html of [
      "<p>a</p>",
      "<p>&amp;</p>",
      "<p>@UUID[Item.abc]{Fast Foot}</p>",
      '<p><img src="a.webp"></p>',
      '<video src="a.mp4"></video>',
      '<document-embed uuid="Item.abc"></document-embed>',
    ]) {
      expect(hasMeaningfulContent(html), html).toBe(true);
    }
  });
});

describe("inertInlineRolls", () => {
  it("splits each inline roll's brackets with a zero-width space", () => {
    expect(inertInlineRolls("<p>Deal [[/r 1d10]] and [[2d6]].</p>")).toBe(
      "<p>Deal [\u200b[/r 1d10]] and [\u200b[2d6]].</p>",
    );
    expect(inertInlineRolls("<p>[[[1d6]]]</p>")).toBe(
      "<p>[\u200b[\u200b[1d6]]]</p>",
    );
  });

  it("catches brackets written as character references, which parse back into brackets", () => {
    // Review P2: decimal references with leading zeros.
    const html = inertInlineRolls("<p>&#091;&#091;1d10&#093;&#093;</p>");
    expect(html).toBe("<p>[\u200b[1d10]]</p>");
    expect(
      inertInlineRolls("<p>&#91;&#x5B;1d6]] &lbrack;&lsqb;2d6]]</p>"),
    ).toBe("<p>[\u200b[1d6]] [\u200b[2d6]]</p>");
  });

  it("splits brackets in attribute values too", () => {
    expect(inertInlineRolls('<span title="[[1d6]]">x</span>')).toBe(
      '<span title="[\u200b[1d6]]">x</span>',
    );
  });

  it("leaves single brackets and document links alone, and is idempotent", () => {
    const html = "<p>@UUID[Item.abc]{A [note]}</p>";
    expect(inertInlineRolls(html)).toBe(html);
    const once = inertInlineRolls("<p>[[1d6]]</p>");
    expect(inertInlineRolls(once)).toBe(once);
  });
});

describe("shareableDescription", () => {
  it("keeps both of Broken's document links as written, for Foundry to enrich per viewer", () => {
    expect(shareableDescription(BROKEN)).toBe(BROKEN);
  });

  it("keeps formatting, lists, tables, images and hyperlinks", () => {
    const html =
      '<p><strong>Bold</strong> <em>italic</em><br>line</p><ol><li>one</li></ol><ul><li>two</li></ul><table><tbody><tr><td>cell</td></tr></tbody></table><p><img src="x.webp"> <a href="https://example.com">link</a></p>';
    expect(shareableDescription(html)).toBe(html);
  });

  it("is null for nothing, an empty editor, or nothing but secrets", () => {
    expect(shareableDescription(undefined)).toBeNull();
    expect(shareableDescription(null)).toBeNull();
    expect(
      shareableDescription(
        '<p></p><p><br class="ProseMirror-trailingBreak"></p>',
      ),
    ).toBeNull();
    expect(
      shareableDescription(
        '<section class="secret"><p>The twist.</p></section><p>&nbsp;</p><p>&ZeroWidthSpace;</p>',
      ),
    ).toBeNull();
  });

  it("shares only the open part of a mixed description, with inert rolls and absolute links", () => {
    const html =
      '<p>Roll [[1d10]] on @UUID[.child]{Child}.</p><section class="secret"><p>GM note</p></section><!-- x -->';
    expect(
      shareableDescription(html, (relative) =>
        relative === ".child" ? "Actor.a.Item.child" : null,
      ),
    ).toBe("<p>Roll [\u200b[1d10]] on @UUID[Actor.a.Item.child]{Child}.</p>");
  });

  it("leaves relative links it can't resolve as written", () => {
    expect(
      shareableDescription(
        "<p>@UUID[.zzz]{Z} @Embed[.abc inline] @UUID[Item.x]{X}</p>",
        (relative) => (relative === ".abc" ? "Actor.a1.Item.abc" : null),
      ),
    ).toBe(
      "<p>@UUID[.zzz]{Z} @Embed[Actor.a1.Item.abc inline] @UUID[Item.x]{X}</p>",
    );
  });

  it("never leaves two brackets that a comment or secret had kept apart", () => {
    for (const html of [
      "<p>[<!-- x -->[1d6]]</p>",
      '<p>[</p><section class="secret"><p>s</p></section><p>[1d6]]</p>',
      "<p>[<span></span>[1d6]]</p>",
    ]) {
      const shared = shareableDescription(html)!;
      expect(shared, html).not.toContain("[[");
      // Parsed again, as a viewer's browser will, no text node (what
      // enrichment reads) has them either.
      const reparsed = document.createElement("template");
      reparsed.innerHTML = shared;
      const walker = document.createTreeWalker(
        reparsed.content,
        NodeFilter.SHOW_TEXT,
      );
      for (let node = walker.nextNode(); node; node = walker.nextNode())
        expect(node.textContent, html).not.toContain("[[");
    }
  });

  it("never stores `[[` anywhere in the raw string, which core scans at creation", () => {
    const shared = shareableDescription(
      '<p title="[[1d4]]">&#091;&#091;1d10&#093;&#093; [[2d6]]</p>',
    )!;
    expect(shared).not.toMatch(/\[\[/);
  });
});
