// Minimal ambient shim for Foundry globals referenced inside page.evaluate()
// callback bodies. Deliberately narrow and independent from
// src/types/foundry.d.ts — this covers only what the E2E harness touches.

// Only the system fields specs read structurally. Row shapes stay unknown;
// a spec casts them to whatever subset it asserts on.
interface E2EItemSystem {
  actions: { items: Record<string, unknown>; pinned: boolean };
  changes: { computed: unknown[]; conditional: unknown[] };
}

interface E2EItemDocument {
  readonly id: string;
  readonly uuid: string;
  readonly name: string;
  readonly type: string;
  readonly img: string;
  readonly system: Record<string, unknown> & E2EItemSystem;
  readonly actor: E2EActorDocument | null;
  readonly effects: E2EEffects;
  readonly sheet: { id: string; rendered: boolean; render(force?: boolean): Promise<unknown>; close(): Promise<unknown> };
  getFlag(scope: string, key: string): unknown;
  toObject(): Record<string, unknown>;
  // `render: false` writes without re-rendering open sheets.
  update(data: Record<string, unknown>, options?: { render?: boolean }): Promise<unknown>;
  delete(): Promise<unknown>;
  // The directory's Delete: a confirmation, then delete().
  deleteDialog(): Promise<unknown>;
}

interface E2EActiveEffectDocument {
  readonly id: string;
  readonly name: string;
  readonly statuses: Set<string>;
  readonly disabled: boolean;
  readonly flags: Record<string, Record<string, unknown> | undefined>;
  readonly duration: { value: number | null; units: string; expiry: string | null; expired: boolean };
  toObject(): Record<string, unknown>;
  update(data: Record<string, unknown>): Promise<unknown>;
  delete(): Promise<unknown>;
}

// An embedded ActiveEffect collection.
interface E2EEffects {
  readonly size: number;
  readonly contents: E2EActiveEffectDocument[];
  [Symbol.iterator](): Iterator<E2EActiveEffectDocument>;
}

interface E2EActorDocument {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly img: string;
  readonly system: Record<string, unknown>;
  readonly sheet: {
    id: string;
    rendered: boolean;
    render(force?: boolean): Promise<unknown>;
    _onDrop(event: object): unknown;
    // The drop of an Item already resolved from its drag data.
    _onDropItem(event: object, item: E2EItemDocument): Promise<E2EItemDocument | null>;
    setPosition(position: { left?: number; top?: number; width?: number; height?: number }): unknown;
    close(): Promise<unknown>;
  };
  readonly statuses: Set<string>;
  readonly effects: E2EEffects;
  readonly isOwner: boolean;
  readonly prototypeToken: { flags: Record<string, Record<string, unknown> | undefined> };
  // A new, unplaced token built from the Prototype Token.
  getTokenDocument(): Promise<E2ETokenDocument>;
  // The latest preparation's full result (Dos100Actor#derivation).
  readonly derivation: Record<string, unknown> | undefined;
  toObject(): { system: Record<string, unknown> } & Record<string, unknown>;
  prepareData(): void;
  readonly items: {
    get(id: string): E2EItemDocument | undefined;
    getName(name: string): E2EItemDocument | undefined;
    map<T>(fn: (item: E2EItemDocument) => T): T[];
    filter(fn: (item: E2EItemDocument) => boolean): E2EItemDocument[];
    find(fn: (item: E2EItemDocument) => boolean): E2EItemDocument | undefined;
    [Symbol.iterator](): Iterator<E2EItemDocument>;
  };
  getFlag(scope: string, key: string): unknown;
  unsetFlag(scope: string, key: string): Promise<unknown>;
  update(data: Record<string, unknown>): Promise<unknown>;
  delete(): Promise<unknown>;
  createEmbeddedDocuments(
    type: "Item",
    data: object[],
  ): Promise<E2EItemDocument[]>;
  createEmbeddedDocuments(
    type: "ActiveEffect",
    data: object[],
  ): Promise<E2EActiveEffectDocument[]>;
  deleteEmbeddedDocuments(
    type: "Item",
    ids: string[],
  ): Promise<E2EItemDocument[]>;
  toggleStatusEffect(
    statusId: string,
    options?: { active?: boolean; overlay?: boolean },
  ): Promise<E2EActiveEffectDocument | boolean | undefined>;
  // Every Status the Actor has, with each one's sources (Phase 18).
  statusSources(): Map<string, { kind: string; label?: string; itemId?: string }[]>;
  // Records a Medical control's state with its episode rules.
  setMedicalState(control: string, state: string): Promise<boolean>;
}

// Read from page.evaluate bodies: the configured document classes.
declare const CONFIG: {
  Token: { hudClass: new () => object };
  statusEffects: { id: string; name: string; img: string }[];
  specialStatusEffects: { DEFEATED: string };
  Item: { documentClass: new (data: object, context?: object) => E2EItemDocument };
  // Core's source of every die face, replaceable to fix a roll's result.
  Dice: { randomUniform: () => number };
};

declare const Actor: {
  create(data: object): Promise<E2EActorDocument | undefined>;
};

declare const Item: {
  create(data: object, operation?: object): Promise<E2EItemDocument | undefined>;
  createDocuments(data: object[], operation?: object): Promise<E2EItemDocument[]>;
};

declare function fromUuid(uuid: string): Promise<{ delete(): Promise<unknown> } | null>;
declare function fromUuidSync(uuid: string): E2EItemDocument | null;

interface E2EUserDocument {
  readonly id: string;
  readonly name: string;
  update(data: object): Promise<unknown>;
}

declare const User: {
  create(data: object | object[]): Promise<E2EUserDocument[]>;
};

declare const CONST: {
  USER_ROLES: { GAMEMASTER: number; PLAYER: number };
  DOCUMENT_OWNERSHIP_LEVELS: { OBSERVER: number; OWNER: number };
};

// The system's inventory API (game.dos100.inventory), typed only as far
// as specs use it; results are inspected structurally.
interface E2EPlanResult {
  ok: boolean;
  error?: { reason: string; detail?: string };
  value?: unknown;
}

interface E2EInventoryView {
  ammunition: { id: string; system: { quantity: number } }[];
  magazines: { id: string }[];
}

interface E2EInventoryApi {
  view(actor: E2EActorDocument): E2EInventoryView;
  submit(actor: E2EActorDocument, plan: unknown, label: string): Promise<E2EPlanResult>;
  undoLast(actor: E2EActorDocument): Promise<E2EPlanResult>;
  history(actorId: string): unknown[];
  snapshot(view: unknown): unknown;
  planners: {
    planRefill(view: E2EInventoryView, magazineId: string, pattern: { snapshot: unknown; quantity: number }[]): E2EPlanResult;
    planTopUp(view: E2EInventoryView, magazineId: string): E2EPlanResult;
    planUnload(view: E2EInventoryView, magazineId: string): E2EPlanResult;
  };
  testing: {
    setExecutorMode(mode: "auto" | "local"): void;
    setExecutorUser(userId: string | null): void;
    setCommitBarrier(barrier: (() => Promise<void>) | null): void;
  };
}

// The system's Energy Shield API (game.dos100.energyShields).
interface E2EEnergyShieldsApi {
  // Resolves when this client's shield work on the Actor is done.
  settled(actor: E2EActorDocument): Promise<void>;
  manage(
    actor: E2EActorDocument,
    request: { shownPrimary: string | null; primary: string | null; edits: { itemId: string; field: "integrity" | "remainingDelay"; from: number; to: number }[] },
  ): Promise<string>;
  rest(actor: E2EActorDocument): Promise<string>;
  testing: { setCommitBarrier(barrier: (() => Promise<void>) | null): void };
}

// The system's ledger row API (game.dos100.ledger).
type E2ELedgerPlan =
  | { op: "delete"; kind: "xp" | "finances"; id: string }
  | { op: "append"; kind: "finances"; entry: { id: string; type: string; description: string; value: number; recordedBy: string | null; worldTime: number | null; realTime: number } };
interface E2ELedgerApi {
  submit(actor: E2EActorDocument, plan: E2ELedgerPlan): Promise<E2EPlanResult>;
  testing: { setCommitBarrier(barrier: (() => Promise<void>) | null): void };
}

// The system's XP operation API (game.dos100.xp).
interface E2EXpApi {
  plan(actor: E2EActorDocument, op: object, amount: number, description: string): E2EPlanResult;
  submit(actor: E2EActorDocument, plan: unknown): Promise<E2EPlanResult>;
  testing: { setCommitBarrier(barrier: (() => Promise<void>) | null): void };
}

// The system's sensory-mode API (game.dos100.senses).
type E2ESenseSelection = { itemId: string; senseId: string; choice: string } | null;
interface E2ESensesApi {
  testing: { setSubmitObserver(observer: ((plan: { expected: E2ESenseSelection; next: E2ESenseSelection }) => void) | null): void };
}

// The system's embedded-objects API (game.dos100.embedded).
interface E2EEmbeddedApi {
  submit(actor: E2EActorDocument, plan: object): Promise<E2EPlanResult>;
  ingest(actor: E2EActorDocument, consequences: object[]): Promise<E2EPlanResult>;
}

// A collection an Item can live in, as the system addresses it.
type E2ECollectionRef = { kind: "actor"; actor: E2EActorDocument } | { kind: "world" } | { kind: "pack"; pack: string };

// The system's Container operations (game.dos100.containers).
interface E2EContainersApi {
  copyTree(source: E2EItemDocument, destination: E2ECollectionRef, request: { containerId: string | null }): Promise<E2EItemDocument | null>;
  duplicateTree(item: E2EItemDocument): Promise<E2EItemDocument | null>;
  moveToContainer(item: E2EItemDocument, containerId: string | null): Promise<boolean>;
  deleteContainer(item: E2EItemDocument): Promise<boolean>;
}

interface E2ECompendium {
  readonly collection: string;
  readonly index: { size: number; get(id: string): { system?: Record<string, unknown> } | undefined };
  getDocuments(query?: object): Promise<E2EItemDocument[]>;
  deleteCompendium(): Promise<unknown>;
  render(force?: boolean): unknown;
}

declare const CompendiumCollection: {
  createCompendium(metadata: { label: string; type: "Item" }): Promise<E2ECompendium>;
};

declare const game: {
  ready: boolean;
  system: { id: string; readonly grid: { distance: number; units: string } };
  dos100: {
    inventory: E2EInventoryApi;
    containers: E2EContainersApi;
    energyShields: E2EEnergyShieldsApi;
    xp: E2EXpApi;
    ledger: E2ELedgerApi;
    senses: E2ESensesApi;
    embedded: E2EEmbeddedApi;
  };
  packs: { get(id: string): E2ECompendium | undefined };
  settings: { get(scope: string, key: string): unknown; set(scope: string, key: string, value: unknown): Promise<unknown> };
  user?: { id: string; isGM: boolean; name: string; getFlag(scope: string, key: string): unknown; unsetFlag(scope: string, key: string): Promise<unknown> };
  users: E2EUserDocument[] & { get(id: string): E2EUserDocument | undefined };
  actors: {
    filter(fn: (actor: E2EActorDocument) => boolean): E2EActorDocument[];
    get(id: string): E2EActorDocument | undefined;
    getName(name: string): E2EActorDocument | undefined;
  };
  items: {
    filter(fn: (item: E2EItemDocument) => boolean): E2EItemDocument[];
    getName(name: string): E2EItemDocument | undefined;
    get(id: string): E2EItemDocument | undefined;
  };
  combats: {
    filter(fn: (combat: E2ECombatDocument) => boolean): E2ECombatDocument[];
  };
  scenes: {
    filter(fn: (scene: E2ESceneDocument) => boolean): E2ESceneDocument[];
    get(id: string): E2ESceneDocument | undefined;
  };
  messages: {
    readonly contents: E2EChatMessage[];
    get(id: string): E2EChatMessage | undefined;
  };
};

// A chat message as stored, and whether the current user may see it.
interface E2EChatMessage {
  readonly id: string;
  readonly content: string;
  readonly speaker: { actor?: string | null; token?: string | null; scene?: string | null; alias?: string };
  readonly whisper: string[];
  readonly blind: boolean;
  readonly visible: boolean;
  // Whether the current user may see the content, not just the message.
  readonly isContentVisible: boolean;
  readonly author: { id: string };
  // Rolls evaluated into the message (none for an inert card).
  readonly rolls: { total?: number }[];
  toObject(): object;
  readonly flags: Record<string, unknown>;
  update(data: Record<string, unknown>, options?: { recursive?: boolean }): Promise<unknown>;
  delete(): Promise<unknown>;
}

// A Combatant, as core's Combat Tracker handler takes it.
interface E2ECombatantDocument {
  readonly id: string;
  readonly defeated: boolean;
  // Its own defeated flag, or its Actor's Defeated (Dead) Status.
  readonly isDefeated: boolean;
  update(data: Record<string, unknown>): Promise<unknown>;
}

interface E2ECombatDocument {
  readonly id: string;
  getFlag(scope: string, key: string): unknown;
  createEmbeddedDocuments(type: "Combatant", data: object[]): Promise<unknown[]>;
  startCombat(): Promise<unknown>;
  delete(): Promise<unknown>;
}

declare const Combat: {
  create(data: object): Promise<E2ECombatDocument | undefined>;
};

// A placed token, read as prepared data.
interface E2ETokenDocument {
  readonly id: string;
  readonly name: string;
  readonly sheet: { id: string; render(force?: boolean): Promise<unknown> };
  readonly sight: { visionMode: string; range: number };
  readonly detectionModes: Record<string, { enabled: boolean; range: number }>;
  // Its Actor: the synthetic one for an unlinked token.
  readonly actor: E2EActorDocument | null;
  toObject(): unknown;
  update(data: Record<string, unknown>): Promise<unknown>;
}

interface E2ESceneDocument {
  readonly id: string;
  readonly tokens: { get(id: string): E2ETokenDocument | undefined; getName(name: string): E2ETokenDocument | undefined; find(fn: (token: E2ETokenDocument) => boolean): E2ETokenDocument | undefined };
  getFlag(scope: string, key: string): unknown;
  createEmbeddedDocuments(type: "Token", data: object[]): Promise<E2ETokenDocument[]>;
  // Areas a use left (Phase 19.6: Foundry 14's Regions).
  readonly regions: { contents: { id: string; color: unknown; shapes: { type: string; radius?: number }[]; flags: Record<string, Record<string, unknown> | undefined> }[] };
  activate(): Promise<unknown>;
  delete(): Promise<unknown>;
}

declare const Scene: {
  create(data: object): Promise<E2ESceneDocument | undefined>;
};

// Core's hooks, for a test to watch a document's creation being attempted.
declare const Hooks: {
  on(hook: "preCreateChatMessage" | "createChatMessage", fn: (message: E2EChatMessage) => void): number;
  // Before an Actor update (false refuses it). This client also writes for
  // other lanes, so a refusal is for one Actor by id, never the next update.
  on(hook: "preUpdateActor" | "preUpdateItem", fn: (document: { id: string }) => boolean | void): number;
  // Returning false from a pre-hook refuses the creation.
  once(hook: "preCreateChatMessage", fn: (message: E2EChatMessage) => boolean | void): number;
  // After a message is created; and before a User update (false refuses it).
  once(hook: "createChatMessage" | "preUpdateUser", fn: () => boolean | void): number;
  off(hook: string, id: number): void;
};

declare const ui: {
  notifications: { clear(): void };
  // Core's Combat Tracker; its skull control's handler.
  combat: { _onToggleDefeatedStatus(combatant: E2ECombatantDocument): Promise<void> };
  // The sidebar, and its chat log.
  sidebar: { expand(): void; changeTab(tab: string, group: string): unknown };
  // Renders a message afresh from its stored data.
  chat: { updateMessage(message: E2EChatMessage): Promise<unknown> };
};

interface E2EApplication {
  readonly element: HTMLElement | null;
  setPosition(position: { width?: number; height?: number; left?: number; top?: number }): void;
  render(force?: boolean): Promise<unknown>;
  close(): Promise<unknown>;
}

declare const foundry: {
  utils: { randomID(): string };
  documents: { modifyBatch(operations: object[]): Promise<unknown[][]> };
  // Removes a key from an object field in an update.
  data: { operators: { ForcedDeletion: new () => object } };
  applications: {
    instances: {
      get(id: string): E2EApplication | undefined;
      values(): IterableIterator<E2EApplication>;
    };
  };
};
