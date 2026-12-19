import { describe, expect, it } from "vitest";
import {
  absoluteReferences,
  hasMeaningfulContent,
  inertInlineRolls,
  shareableDescription,
  withoutComments,
  withoutSecrets,
} from "./shareable-description.js";

// Sable-127's Broken Trait, as stored: two absolute document links.
const BROKEN =
  "<p>The Spartan begins with the @UUID[Item.t4PXcKcPmrgZ5lOW]{Emotionally Broken} Ability and the @UUID[Item.3xDgxm1E09mdWtvD]{Fast Foot} Ability at Character Creation.</p>";

describe("withoutSecrets", () => {
  it("removes a secret section and keeps what surrounds it", () => {
    expect(
      withoutSecrets(
        '<p>Open.</p><section class="secret" id="secret-abc"><p>GM only.</p></section><p>Also open.</p>',
      ),
    ).toBe("<p>Open.</p><p>Also open.</p>");
  });

  it("removes revealed secrets too, and finds secret among other classes or quoted either way", () => {
    expect(
      withoutSecrets('<section class="secret revealed"><p>A</p></section>'),
    ).toBe("");
    expect(
      withoutSecrets("<section class='note secret'><p>B</p></section>x"),
    ).toBe("x");
    expect(withoutSecrets("<SECTION CLASS=secret><p>C</p></SECTION>y")).toBe(
      "y",
    );
  });

  it("removes nested sections with their secret, and leaves ordinary sections", () => {
    expect(
      withoutSecrets(
        '<section class="secret"><section><p>inner</p></section><p>tail</p></section><p>after</p>',
      ),
    ).toBe("<p>after</p>");
    expect(
      withoutSecrets('<section class="sidebar"><p>kept</p></section>'),
    ).toBe('<section class="sidebar"><p>kept</p></section>');
    expect(
      withoutSecrets(
        '<section><section class="secret"><p>x</p></section><p>kept</p></section>',
      ),
    ).toBe("<section><p>kept</p></section>");
  });

  it("doesn't take a class merely containing the word for a secret", () => {
    expect(
      withoutSecrets('<section class="secretive"><p>kept</p></section>'),
    ).toBe('<section class="secretive"><p>kept</p></section>');
  });

  it("removes everything after an unclosed secret", () => {
    expect(withoutSecrets('<p>a</p><section class="secret"><p>b</p>')).toBe(
      "<p>a</p>",
    );
  });
});

describe("withoutComments", () => {
  it("removes comments, closed or not", () => {
    expect(withoutComments("<p>a<!-- hidden --></p><!-- tail")).toBe(
      "<p>a</p>",
    );
  });
});

describe("hasMeaningfulContent", () => {
  it("is false for an empty editor's markup", () => {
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
  it("splits each inline roll's brackets in text with a zero-width space", () => {
    expect(inertInlineRolls("<p>Deal [[/r 1d10]] and [[2d6]].</p>")).toBe(
      "<p>Deal [\u200b[/r 1d10]] and [\u200b[2d6]].</p>",
    );
    expect(inertInlineRolls("<p>[[[1d6]]]</p>")).toBe(
      "<p>[\u200b[\u200b[1d6]]]</p>",
    );
  });

  it("decodes bracket entities first, which the browser would turn back into brackets", () => {
    expect(inertInlineRolls("<p>&#91;&#91;1d6]] &lbrack;[2d6]]</p>")).toBe(
      "<p>[\u200b[1d6]] [\u200b[2d6]]</p>",
    );
  });

  it("encodes a second bracket inside a tag rather than splitting it with text", () => {
    expect(inertInlineRolls('<span title="[[1d6]]">x</span>')).toBe(
      '<span title="[&#91;1d6]]">x</span>',
    );
  });

  it("leaves single brackets and document links alone, and is idempotent", () => {
    const html = "<p>@UUID[Item.abc]{A [note]}</p>";
    expect(inertInlineRolls(html)).toBe(html);
    const once = inertInlineRolls("<p>[[1d6]]</p>");
    expect(inertInlineRolls(once)).toBe(once);
  });
});

describe("absoluteReferences", () => {
  it("resolves relative links and embeds, and leaves absolute or unresolvable ones as written", () => {
    const resolve = (relative: string) =>
      relative === ".abc" ? "Actor.a1.Item.abc" : null;
    expect(
      absoluteReferences(
        "@UUID[.abc]{A} @Embed[.abc inline] @UUID[.zzz]{Z} @UUID[Item.x]{X}",
        resolve,
      ),
    ).toBe(
      "@UUID[Actor.a1.Item.abc]{A} @Embed[Actor.a1.Item.abc inline] @UUID[.zzz]{Z} @UUID[Item.x]{X}",
    );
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
        '<section class="secret"><p>The twist.</p></section><p>&nbsp;</p>',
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
});
