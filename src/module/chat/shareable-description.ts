// The part of a rich-text description that may be shared in chat. Content
// is the stored HTML of a ProseMirror field (an Item's or a Skill or
// Education record's description). Foundry re-enriches a message's content
// every time it renders it (ChatMessage#renderHTML, with each viewer's own
// permissions), so what is persisted is still unenriched text: document
// links stay `@UUID[...]` and are resolved for whoever is reading.
//
// The HTML is parsed, never pattern-matched: a `<template>`'s content is
// inert (nothing in it loads or runs), and parsing is what decides which
// elements are secret, which text shows and which brackets are adjacent,
// exactly as a viewer's browser will. Only the shareable result is
// serialized. It needs the DOM, so its unit tests run under jsdom.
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
//   found in the raw content string) or at each render (where enrichment
//   would find them in text nodes).

// Elements that show something without any text of their own.
const MEDIA =
  "img, picture, video, audio, iframe, object, embed, svg, canvas, document-embed";
// Characters that show nothing: whitespace (non-breaking included),
// format characters (zero-width spaces and joiners, soft hyphens, marks,
// byte-order marks) and blank fillers.
const BLANK = /[\p{White_Space}\p{Cf}\u034f\u115f\u1160\u3164\uffa0]/gu;
// The first of two adjacent opening brackets.
const ROLL_OPENING = /\[(?=\[)/g;
const ZERO_WIDTH_SPACE = "\u200b";
// `@UUID[.relative]` and `@Embed[.relative ...]`.
const RELATIVE_REFERENCE = /@(UUID|Embed)\[(\.[^\]\s]+)/g;

/** The HTML parsed as an inert fragment. */
function parse(html: string): HTMLTemplateElement {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template;
}

function nodesOf(root: Node, show: number): Node[] {
  const walker = document.createTreeWalker(root, show);
  const nodes: Node[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode())
    nodes.push(node);
  return nodes;
}

function removeComments(root: DocumentFragment): void {
  for (const comment of nodesOf(root, NodeFilter.SHOW_COMMENT))
    comment.parentNode?.removeChild(comment);
}

/** Removes every `section.secret`, with everything inside it. */
function removeSecrets(root: DocumentFragment): void {
  root.querySelectorAll("section.secret").forEach((secret) => secret.remove());
}

function showsAnything(root: DocumentFragment): boolean {
  if (root.querySelector(MEDIA)) return true;
  return (root.textContent ?? "").replace(BLANK, "").length > 0;
}

function textNodes(root: Node): Text[] {
  return nodesOf(root, NodeFilter.SHOW_TEXT) as Text[];
}

function absolutize(
  root: DocumentFragment,
  resolve: (relative: string) => string | null,
): void {
  for (const text of textNodes(root)) {
    const data = text.data.replace(
      RELATIVE_REFERENCE,
      (match, kind: string, relative: string) => {
        const uuid = resolve(relative);
        return uuid ? `@${kind}[${uuid}` : match;
      },
    );
    if (data !== text.data) text.data = data;
  }
}

function separateBrackets(value: string): string {
  return value.replace(ROLL_OPENING, `[${ZERO_WIDTH_SPACE}`);
}

/** Splits every `[[` in text and attribute values, after adjacent text
 * nodes are joined (so a removed comment or secret can't leave two halves
 * that a viewer's parser would join back into a roll). */
function inertTree(root: DocumentFragment): void {
  root.normalize();
  for (const text of textNodes(root)) {
    const data = separateBrackets(text.data);
    if (data !== text.data) text.data = data;
  }
  root.querySelectorAll("*").forEach((element) => {
    for (const attribute of Array.from(element.attributes))
      if (attribute.value.includes("[["))
        attribute.value = separateBrackets(attribute.value);
  });
}

/** Serializes, keeping the raw string free of `[[` too: that is what
 * ChatMessage#_preCreate scans at creation. A zero-width space is valid,
 * and inert, in text and attribute values alike. */
function serialize(template: HTMLTemplateElement): string {
  return separateBrackets(template.innerHTML);
}

/** Whether the HTML shows anything once comments are gone: text (a
 * document link's `@UUID` text included) or media. An editor's empty
 * document (whitespace, `&nbsp;`, zero-width characters, empty
 * paragraphs, a trailing `<br>`) shows nothing. */
export function hasMeaningfulContent(html: string): boolean {
  const { content } = parse(html);
  removeComments(content);
  return showsAnything(content);
}

/** Makes every inline roll inert, however its brackets were written
 * (literally or as character references): a zero-width space keeps each
 * pair apart in the parsed text, attributes and the raw string. */
export function inertInlineRolls(html: string): string {
  const template = parse(html);
  inertTree(template.content);
  return serialize(template);
}

/** The description as it may be shared, or null when nothing in it may
 * be (empty, or nothing but secrets). `resolve` turns a relative document
 * reference absolute (Foundry's `parseUuid` against the source); one it
 * can't resolve is left as written and renders as a broken link. */
export function shareableDescription(
  html: string | null | undefined,
  resolve: (relative: string) => string | null = () => null,
): string | null {
  const template = parse(html ?? "");
  const root = template.content;
  removeComments(root);
  removeSecrets(root);
  if (!showsAnything(root)) return null;
  absolutize(root, resolve);
  inertTree(root);
  return serialize(template).trim();
}
