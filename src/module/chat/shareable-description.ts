// The part of a rich-text description that may be shared in chat, worked
// out without Foundry so it can be unit tested. Content is the stored HTML
// of a ProseMirror field (an Item's or a Skill or Education record's
// description). Foundry re-enriches a message's content every time it
// renders it (ChatMessage#renderHTML, with each viewer's own permissions),
// so what is persisted is still unenriched text: document links stay
// `@UUID[...]` and are resolved for whoever is reading.
//
// What leaves the description:
// - HTML comments, never displayed but readable in the stored message;
// - every secret section (`section.secret`), revealed or not: who may see
//   the Item isn't who receives the message.
// What changes:
// - relative document links become absolute, since a message has no
//   document to resolve them against;
// - inline rolls (`[[...]]`) become inert text, so posting never rolls,
//   whether at creation (ChatMessage#_preCreate evaluates immediate rolls
//   in the raw content) or at each render (where they would enrich).

const COMMENT = /<!--[\s\S]*?(?:-->|$)/g;
const SECTION_TAG = /<(\/?)section\b([^>]*)>/gi;
const CLASS_ATTRIBUTE = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;
// A tag, or the text between tags.
const TAG_OR_TEXT = /(<[^>]*>)/;

function hasSecretClass(attributes: string): boolean {
  const match = CLASS_ATTRIBUTE.exec(attributes);
  const value = match ? (match[1] ?? match[2] ?? match[3] ?? "") : "";
  return value.split(/\s+/).includes("secret");
}

/** Removes every `<section class="secret">`, with its nested content. An
 * unclosed one takes everything after it: when unsure, nothing is shared. */
export function withoutSecrets(html: string): string {
  let result = "";
  let cursor = 0;
  // Section depth inside the secret being removed; 0 when not in one.
  let depth = 0;
  for (const match of html.matchAll(SECTION_TAG)) {
    const closing = match[1] === "/";
    const index = match.index ?? 0;
    if (depth === 0) {
      if (closing || !hasSecretClass(match[2] ?? "")) continue;
      result += html.slice(cursor, index);
      depth = 1;
      continue;
    }
    depth += closing ? -1 : 1;
    if (depth === 0) cursor = index + match[0].length;
  }
  return depth === 0 ? result + html.slice(cursor) : result;
}

export function withoutComments(html: string): string {
  return html.replace(COMMENT, "");
}

// Elements that show something without any text of their own.
const MEDIA =
  /<(img|picture|video|audio|iframe|object|embed|svg|canvas|document-embed)\b/i;
const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  zwsp: "",
};
// Whitespace, non-breaking and zero-width spaces, byte-order marks.
const BLANK = /[\s\u00a0\u200b-\u200d\u2060\ufeff]/g;

function decodeEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (entity, body: string) => {
      if (body[0] === "#") {
        const code =
          body[1] === "x" || body[1] === "X"
            ? parseInt(body.slice(2), 16)
            : parseInt(body.slice(1), 10);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : entity;
      }
      return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
    },
  );
}

/** Whether the HTML shows anything: text (a document link's `@UUID` text
 * included) or media. An editor's empty document (whitespace, `&nbsp;`,
 * empty paragraphs, a trailing `<br>`) shows nothing. */
export function hasMeaningfulContent(html: string): boolean {
  const visible = withoutComments(html);
  if (MEDIA.test(visible)) return true;
  const text = decodeEntities(visible.replace(/<[^>]*>/g, ""));
  return text.replace(BLANK, "").length > 0;
}

/** Makes every inline roll inert. In text, a zero-width space splits each
 * `[[` (entities for `[` decoded first, as the browser would): Foundry
 * enriches text nodes, so the brackets must stay apart once parsed. In a
 * tag, the second bracket becomes an entity, which ChatMessage's raw-text
 * scan at creation doesn't match. */
export function inertInlineRolls(html: string): string {
  return html
    .split(TAG_OR_TEXT)
    .map((part) => {
      if (part.startsWith("<"))
        return part.replace(
          /\[{2,}/g,
          (run) => `[${"&#91;".repeat(run.length - 1)}`,
        );
      return part
        .replace(/&(#91|#x5b|lbrack|lsqb);/gi, "[")
        .replace(/\[{2,}/g, (run) => run.split("").join("\u200b"));
    })
    .join("");
}

// `@UUID[.relative]` and `@Embed[.relative ...]`.
const RELATIVE_REFERENCE = /@(UUID|Embed)\[(\.[^\]\s]+)/g;

/** Rewrites relative document references as absolute ones, using
 * `resolve` (Foundry's `parseUuid` against the source document). A
 * reference it can't resolve is left as written: it renders as a broken
 * link, and the rest of the description is unaffected. */
export function absoluteReferences(
  html: string,
  resolve: (relative: string) => string | null,
): string {
  return html.replace(
    RELATIVE_REFERENCE,
    (match, kind: string, relative: string) => {
      const uuid = resolve(relative);
      return uuid ? `@${kind}[${uuid}` : match;
    },
  );
}

/** The description as it may be shared, or null when nothing in it may
 * be (empty, or nothing but secrets). */
export function shareableDescription(
  html: string | null | undefined,
  resolve: (relative: string) => string | null = () => null,
): string | null {
  const shared = withoutSecrets(withoutComments(html ?? ""));
  if (!hasMeaningfulContent(shared)) return null;
  return inertInlineRolls(absoluteReferences(shared, resolve)).trim();
}
