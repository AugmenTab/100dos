import type { ItemRef } from "../../items/action.js";

// Reading an Item dropped on an editor, and the zone that takes it.

// The dropped Item, or null when what was dropped isn't one of the type.
export async function droppedItem(event: DragEvent, type: string): Promise<Item | null> {
  const raw = event.dataTransfer?.getData("text/plain");
  if (!raw) return null;
  let data: { type?: string; uuid?: string };
  try {
    data = JSON.parse(raw) as { type?: string; uuid?: string };
  } catch {
    return null;
  }
  if (data.type !== "Item" || !data.uuid) return null;
  const item = await fromUuid<Item>(data.uuid);
  return item && item.type === type ? item : null;
}

export function bindDrop(root: HTMLElement, onDrop: (event: DragEvent) => void): void {
  root.addEventListener("dragover", (event) => event.preventDefault());
  root.addEventListener("drop", (event) => {
    event.preventDefault();
    onDrop(event);
  });
}

// Outlines a drop zone while something is dragged over it.
export function markDropZone(zone: HTMLElement): void {
  zone.addEventListener("dragenter", (event) => {
    event.preventDefault();
    zone.classList.add("drop-target");
  });
  zone.addEventListener("dragover", (event) => event.preventDefault());
  zone.addEventListener("dragleave", (event) => {
    if (!zone.contains(event.relatedTarget as Node)) zone.classList.remove("drop-target");
  });
  zone.addEventListener("drop", () => zone.classList.remove("drop-target"));
}

export const effectRef = (item: Item): ItemRef => ({ uuid: item.uuid, name: item.name ?? "", img: item.img ?? "" });
