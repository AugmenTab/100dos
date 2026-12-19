// What an Item description card shows, whatever it was shared from: an
// embedded Item, or an Actor-owned Skill or Education record (an acquired
// Stamp, which is no longer an Item). Every source converges on this one
// shape, so one template presents them all. Pure, for unit tests.

/** Where a card came from: lightweight provenance kept on the message,
 * never read back to render it. */
export type ItemCardProvenance =
  | { kind: "item"; itemId: string; uuid: string; type: string }
  | { kind: "skill" | "education"; identifier: string };

export type ItemCardSource = {
  name: string;
  /** Localization key of the type label shown above the name. */
  typeLabelKey: string;
  img: string;
  /** The stored description, unprepared (see shareable-description.ts). */
  description: string;
  provenance: ItemCardProvenance;
};

// Foundry's own icons: an Item's default, and a book for records, which
// have no image of their own.
export const ITEM_FALLBACK_IMG = "icons/svg/item-bag.svg";
export const RECORD_FALLBACK_IMG = "icons/svg/book.svg";

export const RECORD_KINDS = ["skill", "education"] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

export function isRecordKind(value: unknown): value is RecordKind {
  return RECORD_KINDS.includes(value as RecordKind);
}

type ItemView = {
  id: string;
  uuid: string;
  type: string;
  name: string | null;
  img: string | null;
  system: object;
};

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** An embedded Item of any type: its current name, type, image and
 * description. */
export function itemCardSourceFromItem(item: ItemView): ItemCardSource {
  return {
    name: item.name ?? "",
    typeLabelKey: `TYPES.Item.${item.type}`,
    img: item.img || ITEM_FALLBACK_IMG,
    description: text((item.system as { description?: unknown }).description),
    provenance: {
      kind: "item",
      itemId: item.id,
      uuid: item.uuid,
      type: item.type,
    },
  };
}

type RecordView = { name?: unknown; description?: unknown };

/** A Skill or Education record of the Actor, by its kind and identifier,
 * read from the Actor's own record (which may have been created by hand,
 * with no Item behind it). Null when the Actor has no such record. */
export function itemCardSourceFromRecord(
  kind: RecordKind,
  identifier: string,
  records: Record<string, RecordView | undefined>,
): ItemCardSource | null {
  const record = Object.hasOwn(records, identifier)
    ? records[identifier]
    : undefined;
  if (!record) return null;
  return {
    name: text(record.name),
    typeLabelKey: `TYPES.Item.${kind}`,
    img: RECORD_FALLBACK_IMG,
    description: text(record.description),
    provenance: { kind, identifier },
  };
}

/** The message flag: provenance and the presentation snapshot's identity.
 * The card itself is the message's content. */
export type ItemCardFlag = {
  version: 1;
  name: string;
  type: string;
  img: string;
  actorUuid: string;
  source: ItemCardProvenance;
};

export function itemCardFlag(
  source: ItemCardSource,
  typeLabel: string,
  actorUuid: string,
): ItemCardFlag {
  return {
    version: 1,
    name: source.name,
    type: typeLabel,
    img: source.img,
    actorUuid,
    source: source.provenance,
  };
}
