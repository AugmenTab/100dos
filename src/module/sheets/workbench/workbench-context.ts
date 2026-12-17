import { displayName } from "../../display-name.js";
import {
  type AmmunitionSnapshot,
  ammunitionAbbreviation,
  canonicalSnapshot,
  snapshotAmmunition,
} from "../../items/ammunition-snapshot.js";
import { calibersMatch } from "../../items/caliber.js";
import {
  type DiscreteStorage,
  STORAGE_TYPES,
  describeSequence,
  isDiscreteStorage,
  storedCount,
} from "../../items/storage.js";
import { installedMagazineId, weaponHolding } from "../../items/weapon-ammunition.js";
import {
  type InventoryView,
  type MagazineView,
  type PatternInput,
  installBlocker,
  planEject,
  planFill,
  planRecharge,
  planRefill,
  planTopUp,
  planUnload,
} from "../../inventory/planners.js";
import { INVENTORY_ERROR_LABELS, type InventoryError, type PlanResult } from "../../inventory/plan.js";

// One entry of the draft loading pattern being authored. `key` is the
// chosen definition's canonical form (canonicalSnapshot), which is also
// its option's key. So a row keeps the definition it chose however the
// options are rebuilt (stock reordered, added or used up). A fingerprint
// or an order-dependent collision suffix could resolve to another
// definition after a rebuild. The draft is the Workbench's own state and
// never changes a loaded Magazine until Refill is confirmed.
export type DraftRow = { key: string; quantity: number };

export type AmmunitionOption = { key: string; snapshot: AmmunitionSnapshot; label: string; abbreviation: string; available: number };

// A control and, when it can't be used, why. Shared with the Combat tab's
// ammunition controls, which plan the same operations.
export type Control = { enabled: boolean; reasonKey: string | null; reasonDetail: string };

export function control(result: PlanResult<unknown>): Control {
  return result.ok
    ? { enabled: true, reasonKey: null, reasonDetail: "" }
    : { enabled: false, reasonKey: INVENTORY_ERROR_LABELS[result.error.reason], reasonDetail: result.error.detail ?? "" };
}

function blocked(error: InventoryError["reason"], detail = ""): Control {
  return { enabled: false, reasonKey: INVENTORY_ERROR_LABELS[error], reasonDetail: detail };
}

// Every distinct compatible ammunition definition the pattern editor can
// choose: loose stacks (grouped by equivalence, quantities summed) and
// the definitions already in the Magazine's storage or pattern.
export function ammunitionOptions(view: InventoryView, magazine: MagazineView): AmmunitionOption[] {
  // Keyed by canonical definition: a fingerprint collision can't make two
  // choices share a key, and a key never depends on the order met.
  const options = new Map<string, AmmunitionOption>();
  const add = (snapshot: AmmunitionSnapshot, available: number, label: string): void => {
    const key = canonicalSnapshot(snapshot);
    const existing = options.get(key);
    if (existing) {
      existing.available += available;
      return;
    }
    options.set(key, { key, snapshot, label, abbreviation: ammunitionAbbreviation(snapshot), available });
  };
  for (const stack of view.ammunition) {
    if (calibersMatch(stack.system.caliber, magazine.system.caliber)) add(snapshotAmmunition(stack), stack.system.quantity, stack.name);
  }
  const storage = magazine.system.storage;
  if (isDiscreteStorage(storage)) {
    for (const snapshot of Object.values(storage.ammunition)) {
      if (calibersMatch(snapshot.caliber, magazine.system.caliber)) add(snapshot, 0, snapshot.name);
    }
  }
  // By name, so the editor's choices (and its default row) don't depend on
  // the Actor's Item order.
  return [...options.values()].sort((a, b) => a.label.localeCompare(b.label));
}

// The draft rows the editor starts from: the persisted pattern if there
// is one, otherwise a single row of the first available option.
export function initialDraft(magazine: MagazineView, options: AmmunitionOption[]): DraftRow[] {
  const storage = magazine.system.storage;
  if (isDiscreteStorage(storage) && storage.pattern) {
    return storage.pattern.entries.flatMap((entry) => {
      const snapshot = storage.ammunition[entry.ammunitionId];
      // Resolved by canonical equality, never by a fingerprint.
      const canonical = snapshot ? canonicalSnapshot(snapshot) : null;
      const option = options.find((o) => o.key === canonical);
      return option ? [{ key: option.key, quantity: entry.quantity }] : [];
    });
  }
  const first = options.find((o) => o.available > 0) ?? options[0];
  return first ? [{ key: first.key, quantity: 1 }] : [];
}

// The pattern a draft describes, or null when a row is invalid: a
// quantity below 1, or a definition no longer among the options. A row
// is never re-resolved to another definition, so Refill stays refused
// until the user chooses a replacement.
export function draftPattern(draft: DraftRow[], options: AmmunitionOption[]): PatternInput | null {
  const input: PatternInput = [];
  for (const row of draft) {
    const option = options.find((o) => o.key === row.key);
    if (!option || !Number.isInteger(row.quantity) || row.quantity <= 0) return null;
    input.push({ snapshot: option.snapshot, quantity: row.quantity });
  }
  return input.length > 0 ? input : null;
}

export function reorderDraft(draft: DraftRow[], from: number, to: number): DraftRow[] {
  const result = [...draft];
  const [moved] = result.splice(from, 1);
  if (moved) result.splice(to, 0, moved);
  return result;
}

type Labelled = { label: string; quantity: number; name: string };

function sequenceRows(storage: DiscreteStorage): Labelled[] {
  return describeSequence(storage, ammunitionAbbreviation).map((run) => ({ ...run, name: storage.ammunition[run.ammunitionId]?.name ?? "" }));
}

export type MagazinePanel = {
  id: string;
  name: string;
  storageLabelKey: string;
  caliber: string;
  count: number;
  capacity: number;
  internal: boolean;
  // Holds individual rounds (an empty sequence is still discrete; the
  // template can't tell [] from null).
  discrete: boolean;
  sequence: Labelled[] | null;
  pattern: Labelled[] | null;
  topUp: Control;
  unload: Control;
  eject: Control | null;
  recharge: Control | null;
};

export type WorkbenchContext = {
  weapon: { id: string; name: string; type: string; caliber: string; families: string } | null;
  magazine: MagazinePanel | null;
  magazines: { id: string; name: string; count: number; capacity: number; storageLabelKey: string; patternSummary: string; install: Control; actionLabelKey: string }[];
  // Opened on a Magazine: the owned detachable Weapons it could go into,
  // each with Install (or Swap, replacing what that Weapon holds) or why not.
  weapons: { id: string; name: string; holding: string | null; install: Control; actionLabelKey: string }[];
  loose: { id: string; name: string; abbreviation: string; caliber: string; quantity: number; fill: Control | null }[];
  editor: {
    options: { key: string; label: string; abbreviation: string; available: number }[];
    // `gone`: the row's definition is no longer available; its selector
    // shows that rather than silently selecting another.
    rows: { index: number; key: string; quantity: number; gone: boolean; options: { key: string; label: string; selected: boolean }[] }[];
    preview: Labelled[];
    previewCount: number;
    required: { label: string; needed: number; available: number }[];
    stopped: { reasonKey: string; ammunition: string } | null;
    refill: Control;
  } | null;
  emptyKey: string | null;
};

// The whole Workbench render context, derived from the Actor's inventory
// views. `targetId` is the Weapon or Magazine it was opened on.
export function workbenchContext(view: InventoryView, targetId: string, draft: DraftRow[]): WorkbenchContext {
  const weapon = view.weapons.find((w) => w.id === targetId) ?? null;
  const ammunition = weapon?.system.ammunition;
  const magazineId = weapon ? (ammunition ? installedMagazineId(ammunition) : null) : targetId;
  const magazine = magazineId ? view.magazines.find((m) => m.id === magazineId) ?? null : null;
  const holder = magazine ? weaponHolding(view.weapons, magazine.id) : null;
  const internal = holder?.system.ammunition.type === "internal";

  const weaponPanel = weapon && ammunition
    ? {
        id: weapon.id,
        name: displayName(weapon),
        type: ammunition.type,
        caliber: ammunition.type === "detachable" ? ammunition.caliber : ammunition.type === "internal" ? ammunition.magazine.caliber : "",
        families: ammunition.type === "detachable" ? ammunition.families.join(", ") : "",
      }
    : null;

  let magazinePanel: MagazinePanel | null = null;
  if (magazine) {
    const storage = magazine.system.storage;
    magazinePanel = {
      id: magazine.id,
      name: displayName(magazine),
      storageLabelKey: STORAGE_TYPES[storage.type],
      caliber: magazine.system.caliber,
      count: storedCount(storage),
      capacity: magazine.system.capacity,
      internal,
      discrete: isDiscreteStorage(storage),
      sequence: isDiscreteStorage(storage) ? sequenceRows(storage) : null,
      pattern: isDiscreteStorage(storage) && storage.pattern
        ? storage.pattern.entries.map((entry) => ({ label: ammunitionAbbreviation(storage.ammunition[entry.ammunitionId]), quantity: entry.quantity, name: storage.ammunition[entry.ammunitionId]?.name ?? "" }))
        : null,
      topUp: isDiscreteStorage(storage) ? control(planTopUp(view, magazine.id)) : blocked("notDiscrete"),
      // Unload, or Drain for a Tank or Battery.
      unload: control(planUnload(view, magazine.id)),
      eject: weapon ? control(planEject(view, weapon.id)) : null,
      recharge: storage.type === "battery" ? control(planRecharge(view, magazine.id)) : null,
    };
  }

  // Other owned Magazines, each with Install (or Swap) or why not.
  const magazines = weapon && ammunition?.type === "detachable"
    ? view.magazines
        .filter((m) => m.id !== magazineId)
        .map((m) => {
          const storage = m.system.storage;
          const check = installBlocker(view, weapon.id, m.id);
          return {
            id: m.id,
            name: displayName(m),
            count: storedCount(storage),
            capacity: m.system.capacity,
            storageLabelKey: STORAGE_TYPES[storage.type],
            patternSummary: isDiscreteStorage(storage) && storage.pattern
              ? storage.pattern.entries.map((e) => `${ammunitionAbbreviation(storage.ammunition[e.ammunitionId])}×${e.quantity}`).join(" ")
              : "",
            install: control(check),
            actionLabelKey: ammunition.magazineId ? "DOS100.workbench.swap" : "DOS100.workbench.install",
          };
        })
        .sort((a, b) => Number(b.install.enabled) - Number(a.install.enabled) || a.name.localeCompare(b.name))
    : [];

  // The same validation (installBlocker) as installing from the Weapon.
  const weapons = !weapon && magazine && !internal
    ? view.weapons
        .filter((w) => w.system.ammunition.type === "detachable" && w.id !== holder?.id)
        .map((w) => {
          const current = installedMagazineId(w.system.ammunition);
          const held = current ? view.magazines.find((m) => m.id === current) : undefined;
          return {
            id: w.id,
            name: displayName(w),
            holding: held ? displayName(held) : null,
            install: control(installBlocker(view, w.id, magazine.id)),
            actionLabelKey: current ? "DOS100.workbench.swap" : "DOS100.workbench.install",
          };
        })
        .sort((a, b) => Number(b.install.enabled) - Number(a.install.enabled) || a.name.localeCompare(b.name))
    : [];

  const caliber = magazine?.system.caliber ?? weaponPanel?.caliber ?? "";
  const loose = view.ammunition
    .filter((stack) => caliber !== "" && calibersMatch(stack.system.caliber, caliber))
    .map((stack) => ({
      id: stack.id,
      name: stack.name,
      abbreviation: ammunitionAbbreviation(stack.system),
      caliber: stack.system.caliber,
      quantity: stack.system.quantity,
      fill: magazine?.system.storage.type === "tank" ? control(planFill(view, magazine.id, stack.id)) : null,
    }));

  let editor: WorkbenchContext["editor"] = null;
  if (magazine && isDiscreteStorage(magazine.system.storage)) {
    const options = ammunitionOptions(view, magazine);
    const pattern = draftPattern(draft, options);
    const planned = pattern ? planRefill(view, magazine.id, pattern) : null;
    const next = planned?.ok ? (planned.value.updates[0]?.set["system.storage"] as DiscreteStorage | undefined) : undefined;
    const needed = new Map<string, number>();
    if (next) for (const run of next.sequence) needed.set(run.ammunitionId, (needed.get(run.ammunitionId) ?? 0) + run.quantity);
    const inMagazine = (snapshot: AmmunitionSnapshot) => {
      const storage = magazine.system.storage as DiscreteStorage;
      const canonical = canonicalSnapshot(snapshot);
      return storage.sequence.reduce((sum, run) => (storage.ammunition[run.ammunitionId] && canonicalSnapshot(storage.ammunition[run.ammunitionId]!) === canonical ? sum + run.quantity : sum), 0);
    };
    const stopped = planned?.ok ? planned.value.summary.stopped : null;
    editor = {
      options: options.map(({ key, label, abbreviation, available }) => ({ key, label, abbreviation, available })),
      rows: draft.map((row, index) => ({
        index,
        key: row.key,
        quantity: row.quantity,
        gone: !options.some((o) => o.key === row.key),
        options: options.map((o) => ({ key: o.key, label: `${o.label} [${o.abbreviation}]`, selected: o.key === row.key })),
      })),
      preview: next ? sequenceRows(next) : [],
      previewCount: next ? storedCount(next) : 0,
      required: next
        ? Object.entries(next.ammunition).map(([id, snapshot]) => ({
            label: snapshot.name,
            needed: needed.get(id) ?? 0,
            // Loose stock plus what is already inside: Refill returns it first.
            available: (options.find((o) => o.key === canonicalSnapshot(snapshot))?.available ?? 0) + inMagazine(snapshot),
          }))
        : [],
      stopped: stopped && stopped.reason === "unavailable" ? { reasonKey: "DOS100.workbench.stoppedUnavailable", ammunition: stopped.ammunition } : null,
      refill: pattern === null ? blocked(draft.length === 0 ? "emptyPattern" : "invalidPattern") : control(planned!),
    };
  }

  return {
    weapon: weaponPanel,
    magazine: magazinePanel,
    magazines,
    weapons,
    loose,
    editor,
    emptyKey: !magazine
      ? weapon && ammunition?.type === "detachable" ? "DOS100.workbench.noMagazine" : "DOS100.workbench.noStorage"
      : null,
  };
}
