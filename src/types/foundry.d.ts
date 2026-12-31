// Foundry's global Handlebars is the same 4.x library pinned in devDependencies,
// so it's typed by that package's own declarations rather than hand-rolled here
// (which also keeps it compatible with the browser test tier's real import).
/// <reference types="handlebars" />

// Hand-rolled Foundry VTT v14 ambient declarations.
// Add types here as APIs are introduced into the system codebase.
// Extend Game via declaration merging in the relevant module, not here.

interface Game {
  settings: ClientSettings;
  system: { id: string };
  i18n: {
    lang: string;
    localize(key: string): string;
    format(key: string, data?: Record<string, string>): string;
  };
  user?: { id: string; isGM: boolean };
  // Foundry's shared tooltip (client/helpers/interaction/tooltip-manager.mjs):
  // it shows on hover by itself; activate shows it for an element
  // explicitly (focus or tap).
  tooltip: {
    activate(element: HTMLElement, options?: { html?: string; text?: string; direction?: string }): void;
    deactivate(): void;
  };
}

// A dice expression (client/dice/roll.mjs). Evaluating rolls each die once
// with Foundry's randomizer; the evaluated Roll is kept on its message.
declare class Roll {
  constructor(formula: string, data?: Record<string, unknown>);
  readonly formula: string;
  readonly total: number | undefined;
  readonly _evaluated: boolean;
  evaluate(options?: Record<string, unknown>): Promise<this>;
  toJSON(): Record<string, unknown>;
  // The evaluated dice terms, each with its results in order.
  readonly dice: { results: { result: number }[] }[];
  // Whether a formula parses as a Roll (no evaluation).
  static validate(formula: string): boolean;
  // A Roll rebuilt from its toJSON() data, as evaluated elsewhere.
  static fromData(data: object): Roll;
}

interface ClientSettings {
  get(scope: string, key: string): unknown;
  register(scope: string, key: string, config: SettingConfig): void;
}

interface SettingConfig {
  name: string;
  hint?: string;
  scope: "world" | "client";
  config: boolean;
  type: unknown;
  default: unknown;
  // Called on every client after the stored value changes.
  onChange?: (value: unknown) => void;
}


declare class FilePicker {
  constructor(options: {
    type?: "image" | "audio" | "video" | "imagevideo" | "folder" | "font" | "graphics" | "text" | "any";
    current?: string;
    callback?: (path: string) => void;
  });
  browse(path?: string): Promise<unknown>;
}

declare class User {
  readonly id: string;
  readonly name: string;
  readonly active: boolean;
  readonly isGM: boolean;
  // Sends a query registered in CONFIG.queries to this User's client and
  // resolves its handler's result. Rejects when the handler throws, the
  // timeout passes, or this User disconnects.
  query(name: string, data: object, options?: { timeout?: number }): Promise<unknown>;
}

declare const game: Game;

declare function fromUuid<T = unknown>(uuid: string): Promise<T | null>;
declare function fromUuidSync<T = unknown>(uuid: string): T | null;

declare const ui: {
  notifications?: {
    // `permanent`: stays until dismissed.
    warn(message: string, options?: { permanent?: boolean }): void;
    error(message: string): void;
    info(message: string): void;
    clear(): void;
  };
};

// Who a ChatMessage is spoken by (common/documents/_types.mjs).
interface ChatSpeakerData {
  scene: string | null;
  actor: string | null;
  token: string | null;
  alias: string;
}

declare class ChatMessage {
  readonly id: string;
  readonly content: string;
  readonly speaker: ChatSpeakerData;
  // User ids it is whispered to; empty for a public message.
  readonly whisper: string[];
  readonly blind: boolean;
  readonly flags: Record<string, Record<string, unknown> | undefined>;
  // The evaluated Rolls the message carries, in order.
  readonly rolls: Roll[];
  readonly isRoll: boolean;
  static get implementation(): typeof ChatMessage;
  // Given a Token, speaks as it; given an Actor, as one of its own active
  // Tokens (a controlled one first) or the Actor; given neither, infers
  // one from the canvas's controlled Tokens.
  static getSpeaker(options?: { actor?: Actor; token?: foundry.documents.TokenDocument; alias?: string }): ChatSpeakerData;
  // `messageMode` (a key of CONFIG.ChatMessage.modes) is applied in
  // _preCreate; without it the data's own whisper/blind stand.
  static create(data: Record<string, unknown>, options?: { messageMode?: string; chatBubble?: boolean } & Record<string, unknown>): Promise<ChatMessage | undefined>;
  delete(): Promise<this>;
}

declare class Combatant {
  actor: Actor | null;
}

declare class Combat {
  combatants: Iterable<Combatant>;
}

interface SheetRegistrationOptions {
  types?: string[];
  makeDefault?: boolean;
  label?: string;
}

interface ApplicationTabConfig {
  id: string;
  label?: string;
  icon?: string;
  cssClass?: string;
}

interface ApplicationTabsConfiguration {
  tabs: ApplicationTabConfig[];
  initial?: string;
  labelPrefix?: string;
}

interface ApplicationTab {
  id: string;
  group: string;
  active: boolean;
  cssClass?: string;
  label?: string;
  icon?: string;
}

interface Collection<T> extends Iterable<T> {
  get(id: string): T | undefined;
  filter(fn: (item: T) => boolean): T[];
  map<U>(fn: (item: T) => U): U[];
}

declare class ActiveEffect {
  readonly id: string;
  // Prepared from `statuses` each time the effect is initialized; a
  // subclass may adjust it during preparation (never stored).
  readonly statuses: Set<string>;
  name: string;
  img: string;
  readonly disabled: boolean;
  readonly transfer: boolean;
  readonly flags: Record<string, Record<string, unknown> | undefined>;
  // The Actor or Item it is embedded in.
  readonly parent: Actor | Item | null;
  // The Actor it applies to: its parent, or its parent Item's Actor.
  readonly actor: Actor | null;
  // !disabled && !isSuppressed.
  readonly active: boolean;
  get isSuppressed(): boolean;
  readonly duration: {
    value: number | null;
    units: string;
    expiry: string | null;
    expired: boolean;
  };
  prepareBaseData(): void;
  protected _preUpdate(changes: Record<string, unknown>, options: Record<string, unknown>, user: unknown): Promise<boolean | void>;
  protected _preDelete(options: Record<string, unknown>, user: unknown): Promise<boolean | void>;
  delete(options?: Record<string, unknown>): Promise<unknown>;
}

declare class Actor {
  readonly id: string;
  readonly uuid: string;
  // The compendium it is in, if any.
  readonly pack: string | null;
  readonly isOwner: boolean;
  readonly type: string;
  readonly name: string;
  readonly img: string;
  readonly system: object;
  readonly items: Collection<Item>;
  // A synthetic (unlinked Token) Actor's Token; null otherwise.
  readonly token: foundry.documents.TokenDocument | null;
  readonly isToken: boolean;
  testUserPermission(user: User, permission: "NONE" | "LIMITED" | "OBSERVER" | "OWNER", options?: { exact?: boolean }): boolean;
  // Live Set of currently-active status ids, derived from this Actor's
  // embedded ActiveEffect documents — not our own Item type of the same
  // conceptual name. See status.ts.
  readonly statuses: Set<string>;
  // The Actor's embedded ActiveEffect documents themselves (statuses and
  // otherwise) — statuses reads which ids are active; this is how their
  // own duration/etc. gets read back.
  readonly effects: Collection<ActiveEffect>;
  prepareData(): void;
  prepareBaseData(): void;
  prepareDerivedData(): void;
  // Applies native ActiveEffects for one phase ("initial", then "final").
  applyActiveEffects(phase: string): void;
  protected _onUpdate(changed: object, options: object, userId: string): void;
  createEmbeddedDocuments(type: string, data: object[], options?: Record<string, unknown>): Promise<Item[]>;
  updateEmbeddedDocuments(type: string, data: object[], options?: Record<string, unknown>): Promise<Item[]>;
  deleteEmbeddedDocuments(type: string, ids: string[], options?: Record<string, unknown>): Promise<Item[]>;
  readonly sheet: { render(force?: boolean): unknown } | null;
  update(data: Record<string, unknown>, options?: { render?: boolean }): Promise<unknown>;
  toggleStatusEffect(statusId: string, options?: { active?: boolean; overlay?: boolean }): Promise<unknown>;
  getFlag(scope: string, key: string): unknown;
  setFlag(scope: string, key: string, value: unknown): Promise<this>;
  unsetFlag(scope: string, key: string): Promise<this>;
  toObject(): Record<string, unknown>;
  updateSource(changes: Record<string, unknown>, options?: { recursive?: boolean }): object;
  protected _preCreate(data: Record<string, unknown>, options: object, user: unknown): Promise<boolean | void>;
  protected _onCreate(data: object, options: object, userId: string): void;
  protected _preUpdate(changes: Record<string, unknown>, options: object, user: unknown): Promise<boolean | void>;
}

declare class Item {
  readonly id: string;
  readonly uuid: string;
  readonly parent: Actor | null;
  readonly type: string;
  readonly name: string;
  readonly img: string;
  readonly system: object;
  // Set by Foundry's Duplicate (clone with addSource) to the original's uuid.
  // compendiumSource: set when made from a compendium entry (import, drop).
  readonly _stats: { duplicateSource: string | null; compendiumSource?: string | null };
  readonly actor: Actor | null;
  // Its own embedded ActiveEffects.
  readonly effects: Collection<ActiveEffect>;
  createEmbeddedDocuments(type: string, data: object[], options?: Record<string, unknown>): Promise<unknown[]>;
  readonly sheet: { render(force?: boolean): unknown } | null;
  prepareData(): void;
  prepareBaseData(): void;
  prepareDerivedData(): void;
  update(data: Record<string, unknown>, options?: { render?: boolean }): Promise<unknown>;
  delete(): Promise<this>;
  // Core's confirmation, then delete(); resolves without deleting on cancel.
  deleteDialog(options?: object, operation?: object): Promise<unknown>;
  toObject(): Record<string, unknown>;
  getFlag(scope: string, key: string): unknown;
  setFlag(scope: string, key: string, value: unknown): Promise<this>;
  updateSource(changes: Record<string, unknown>, options?: { recursive?: boolean }): object;
  protected static _preCreateOperation(
    documents: Item[],
    operation: { parent?: Actor | null; pack?: string | null; keepId?: boolean },
    user: unknown,
  ): Promise<boolean | void>;
  protected static _preDeleteOperation(documents: Item[], operation: Record<string, unknown>, user: unknown): Promise<boolean | void>;
  protected _preCreate(data: Record<string, unknown>, options: object, user: unknown): Promise<boolean | void>;
  protected _onCreate(data: object, options: object, userId: string): void;
  protected _preUpdate(changes: Record<string, unknown>, options: object, user: unknown): Promise<boolean | void>;
  protected _onUpdate(data: object, options: object, userId: string): void;
  protected _preDelete(options: Record<string, unknown>, user: unknown): Promise<boolean | void>;
  protected _onDelete(options: object, userId: string): void;
  // Validation across fields; runs on creation and on every update.
  static validateJoint(data: Record<string, unknown>): void;
  // The compendium this Item lives in, if any.
  readonly pack: string | null;
  // The world collection, compendium or Actor collection holding it.
  readonly collection: unknown;
  readonly isOwner: boolean;
  static canUserCreate(user: User): boolean;
  // Batch operations on one collection: an Actor's (`parent`), a
  // compendium's (`pack`), or the world's (neither). Each is one database
  // operation, applied atomically by the server.
  static createDocuments(data: object[], operation?: { parent?: Actor | null; pack?: string | null; keepId?: boolean } & Record<string, unknown>): Promise<Item[]>;
  static updateDocuments(updates: object[], operation?: { parent?: Actor | null; pack?: string | null } & Record<string, unknown>): Promise<Item[]>;
  static deleteDocuments(ids: string[], operation?: { parent?: Actor | null; pack?: string | null } & Record<string, unknown>): Promise<Item[]>;
  static get implementation(): typeof Item;
  // Core's "Create Item" dialog: `data` seeds the new Item, created in the
  // collection `operation` names, of one of `types`.
  static createDialog(data?: object, operation?: { parent?: Actor | null; pack?: string | null }, options?: { types?: string[] }): Promise<Item | null>;
}

// An index entry of a compendium document: its id, name, type and image,
// plus any configured index fields (CONFIG.Item.compendiumIndexFields),
// nested as in the document's data.
interface CompendiumIndexEntry {
  _id: string;
  uuid: string;
  name?: string;
  type?: string;
  img?: string;
  system?: Record<string, unknown>;
  folder?: string | null;
}

declare class CompendiumCollection implements Iterable<Item> {
  readonly collection: string;
  readonly documentName: string;
  readonly locked: boolean;
  readonly index: Collection<CompendiumIndexEntry> & { readonly size: number };
  // The documents loaded so far.
  readonly contents: Item[];
  get(id: string): Item | undefined;
  getIndex(options?: { fields?: string[] }): Promise<Collection<CompendiumIndexEntry>>;
  getDocument(id: string): Promise<Item | undefined>;
  getDocuments(query?: Record<string, unknown>): Promise<Item[]>;
  testUserPermission(user: User, permission: "NONE" | "LIMITED" | "OBSERVER" | "OWNER"): boolean;
  [Symbol.iterator](): Iterator<Item>;
  applicationClass: unknown;
  // The pack's windows; the first is built when the pack is.
  apps: { rendered: boolean }[];
  // Whether every configured index field has been loaded (see getIndex).
  readonly indexed: boolean;
}

declare const CONFIG: {
  Actor: {
    documentClass: typeof Actor;
    dataModels: Record<string, typeof foundry.abstract.TypeDataModel>;
  };
  Item: {
    documentClass: typeof Item;
    dataModels: Record<string, typeof foundry.abstract.TypeDataModel>;
    // Extra fields kept in every Item compendium's index.
    compendiumIndexFields: string[];
  };
  ActiveEffect: {
    documentClass: typeof ActiveEffect;
  };
  Token: {
    documentClass: typeof foundry.documents.TokenDocument;
    // The Token HUD's application class.
    hudClass: unknown;
  };
  ui: Record<string, unknown>;
  statusEffects: { id: string; name: string; img: string }[];
  // Status ids core gives a meaning: DEFEATED ("dead") is the Dead Status
  // the Combat Tracker toggles (client/config.mjs).
  specialStatusEffects: Record<string, string> & { DEFEATED: string };
  // Handlers for User#query, by name; `user` is the querying User.
  queries: Record<string, (data: unknown, context: { user: User; timeout?: number }) => Promise<unknown>>;
};


declare const Hooks: {
  once(hook: string, fn: (...args: unknown[]) => void): number;
  on(hook: string, fn: (...args: unknown[]) => void): number;
  off(hook: string, id: number): void;
  call(hook: string, ...args: unknown[]): boolean;
  callAll(hook: string, ...args: unknown[]): boolean;
};

declare namespace foundry {
  namespace utils {
    function randomID(length?: number): string;
    function deepClone<T>(original: T): T;
    function escapeHTML(value: unknown): string;
    function hasProperty(object: object, key: string): boolean;
    function setProperty(object: object, key: string, value: unknown): boolean;
    function getProperty(object: object, key: string): unknown;
    // Dotted keys, at any depth, into nested objects.
    function expandObject(object: object): Record<string, unknown>;
    // A relative UUID (".id") resolves against `relative`, a Document;
    // null when it can't be resolved.
    function parseUuid(uuid: string, options?: { relative?: object }): { uuid: string } | null;
  }
  namespace abstract {
    class TypeDataModel {
      static defineSchema(): Record<string, foundry.data.fields.DataField>;
      // Converts a source object from an older shape. Must return the source.
      // Also runs on update diffs, which arrive with `partial: true`.
      static migrateData(source: Record<string, unknown>, options?: { partial?: boolean }): Record<string, unknown>;
      // The owning Document (an Item for Item system data).
      readonly parent: Item;
      prepareBaseData(): void;
      prepareDerivedData(): void;
    }
  }
  namespace data {
    namespace operators {
      class ForcedDeletion {}
      // Replaces an object value wholesale on update, instead of the default
      // recursive merge. Used for discriminated unions whose variants have
      // different fields.
      class ForcedReplacement<T = unknown> {
        // Phantom: carries the replaced value's type.
        readonly value: T;
        static create<T>(value: T): ForcedReplacement<T>;
      }
    }
    namespace fields {
      class DataField {}
      class NumberField extends DataField {
        constructor(options?: {
          required?: boolean;
          initial?: number | (() => number) | null;
          integer?: boolean;
          min?: number;
          max?: number;
          nullable?: boolean;
        });
      }
      class StringField extends DataField {
        constructor(options?: {
          required?: boolean;
          initial?: string | (() => string) | null;
          blank?: boolean;
          nullable?: boolean;
          choices?: string[];
        });
      }
      class HTMLField extends StringField {
        constructor(options?: { required?: boolean; initial?: string; blank?: boolean; nullable?: boolean });
      }
      class BooleanField extends DataField {
        constructor(options?: { required?: boolean; initial?: boolean });
      }
      class ArrayField extends DataField {
        // `validate` receives the whole array, after its elements
        // (common/data/fields.mjs, DataField#_getValidators).
        constructor(element: DataField, options?: { required?: boolean; initial?: unknown[]; validate?: (value: unknown) => void });
      }
      class SchemaField extends DataField {
        constructor(
          fields: Record<string, DataField>,
          options?: { required?: boolean; nullable?: boolean; initial?: object | null },
        );
      }
      class ObjectField extends DataField {
        // `validate` runs on the merged value of every write; throwing
        // rejects the write.
        constructor(options?: {
          required?: boolean;
          nullable?: boolean;
          initial?: object | null | (() => object | null);
          validate?: (value: unknown) => void | boolean;
        });
      }
      class TypedObjectField extends ObjectField {
        constructor(element: DataField, options?: { required?: boolean; nullable?: boolean; initial?: object | null });
      }
    }
  }
  namespace documents {
    // A placed Token. Only what the Sense canvas boundary uses: its sight
    // and detection modes are prepared in prepareBaseData, which calls
    // _prepareDetectionModes last (Foundry 14, client/documents/token.mjs).
    class TokenDocument {
      readonly id: string | null;
      readonly name: string | null;
      // The base Actor's id (for an unlinked Token, its synthetic Actor's
      // source).
      readonly actorId: string | null;
      readonly actor: Actor | null;
      readonly sight: { enabled: boolean; range: number; visionMode: string };
      readonly detectionModes: Record<string, { enabled?: boolean; range?: number | null }>;
      // The placeable on the canvas, if drawn.
      readonly object: { initializeSources(): void } | null;
      reset(): void;
      protected _prepareDetectionModes(): void;
    }
    // Applies several Document operations as one request: all succeed or
    // none do. Operations can't reference each other's results, so created
    // ids are chosen up front (keepId).
    function modifyBatch(operations: object[]): Promise<unknown[][]>;
    namespace collections {
      class Actors {
        static registerSheet(
          scope: string,
          sheetClass: new (...args: unknown[]) => unknown,
          options?: SheetRegistrationOptions,
        ): void;
      }
      class Items {
        static registerSheet(
          scope: string,
          sheetClass: new (...args: unknown[]) => unknown,
          options?: SheetRegistrationOptions,
        ): void;
      }
    }
  }
  namespace applications {
    // Every open ApplicationV2, by id.
    const instances: Map<string, api.ApplicationV2>;
    namespace hud {
      // One Status palette choice (client/applications/hud/token-hud.mjs).
      interface StatusEffectChoice {
        id: string;
        isActive: boolean;
        isOverlay: boolean;
        cssClass: string;
      }
      class TokenHUD extends api.ApplicationV2 {
        // The Actor of the Token the HUD is over.
        readonly actor: Actor | null;
        // Marks each choice active from the Actor's own single-Status
        // effects only.
        protected _getStatusEffectChoices(): Record<string, StatusEffectChoice>;
      }
    }
    namespace sidebar {
      // A node of a directory's folder tree; entries are documents, or a
      // compendium's index entries.
      interface DirectoryTreeNode {
        root: boolean;
        folder: unknown;
        depth: number;
        visible: boolean;
        children: DirectoryTreeNode[];
        entries: { _id?: string; id?: string }[];
      }
      class DocumentDirectory extends api.ApplicationV2 {
        readonly collection: unknown;
        _prepareDirectoryContext(context: Record<string, unknown>, options: Record<string, unknown>): Promise<void>;
        _createDroppedEntry(entry: Item, updates?: Record<string, unknown>): Promise<Item>;
      }
      namespace tabs {
        class ItemDirectory extends DocumentDirectory {}
      }
      namespace apps {
        class Compendium extends DocumentDirectory {}
      }
    }
    namespace ux {
      class FormDataExtended extends FormData {
        object: Record<string, unknown>;
      }
      class DragDrop {
        constructor(config: {
          dragSelector?: string | null;
          dropSelector?: string | null;
          permissions?: { dragstart?: (selector: string) => boolean; drop?: (selector: string) => boolean };
          callbacks?: { dragstart?: (event: DragEvent) => void; dragover?: (event: DragEvent) => void; drop?: (event: DragEvent) => void };
        });
        bind(element: HTMLElement): this;
        static get implementation(): typeof DragDrop;
      }
    }
    namespace api {
      class ApplicationV2 {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        constructor(...args: any[]);
        static DEFAULT_OPTIONS: Record<string, unknown>;
        static PARTS: Record<string, { template: string; scrollable?: string[] }>;
        static TABS: Record<string, ApplicationTabsConfiguration>;
        get id(): string;
        get element(): HTMLElement;
        get rendered(): boolean;
        // Raises an open window above the others.
        bringToFront(): void;
        get minimized(): boolean;
        // Whether it is a window with a frame (not a fixed part of the UI).
        get hasFrame(): boolean;
        minimize(): Promise<void>;
        maximize(): Promise<void>;
        get position(): { left: number; top: number; width: number | "auto"; height: number | "auto" };
        // Merged with the current position and kept inside the browser window.
        setPosition(position?: { left?: number; top?: number; width?: number | "auto"; height?: number | "auto" }): void;
        static RENDER_STATES: Readonly<Record<"ERROR" | "CLOSING" | "CLOSED" | "NONE" | "RENDERING" | "RENDERED", number>>;
        get state(): number;
        tabGroups: Record<string, string | null>;
        render(force?: boolean, options?: Record<string, unknown>): Promise<this>;
        close(options?: Record<string, unknown>): Promise<this>;
        _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>>;
        // Checked before every render: false skips it (a thrown error is
        // shown as a warning and also skips it).
        _canRender(options: Record<string, unknown>): false | void;
        _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void;
        // HandlebarsApplicationMixin: reads a part's focus and scrollable
        // positions from the prior element just before the new one
        // (rendered, not yet in the document) replaces it.
        _preSyncPartState(partId: string, newElement: HTMLElement, priorElement: HTMLElement, state: Record<string, unknown>): void;
        // Restores them to the new element, now in the document.
        _syncPartState(partId: string, newElement: HTMLElement, priorElement: HTMLElement, state: Record<string, unknown>): void;
        // Replaces the rendered parts' elements, keyed by part.
        _replaceHTML(result: Record<string, HTMLElement>, content: HTMLElement, options: Record<string, unknown>): void;
        _prepareTabs(group: string): Record<string, ApplicationTab>;
        _getTabsConfig(group: string): ApplicationTabsConfiguration | null;
        changeTab(
          tab: string,
          group: string,
          options?: {
            event?: Event;
            navElement?: HTMLElement;
            force?: boolean;
            updatePosition?: boolean;
          },
        ): void;
        _onClickTab(event: PointerEvent): void;
        _onFirstRender(context: Record<string, unknown>, options: Record<string, unknown>): Promise<void>;
        _onDrop(event: DragEvent): void | Promise<void>;
      }
      class DialogV2 extends ApplicationV2 {
        // Resolves true for Yes, false for No or a dismissal.
        static confirm(config: { window?: { title?: string }; content?: string; rejectClose?: boolean }): Promise<boolean>;
        // Resolves the chosen button's action, or null when dismissed.
        static wait(config: {
          window?: { title?: string };
          content?: string;
          buttons: { action: string; label: string; icon?: string; default?: boolean }[];
          rejectClose?: boolean;
        }): Promise<string | null>;
      }
      // Provides _renderHTML and _replaceHTML via PARTS-based Handlebars rendering.
      // Typed as identity (returns T) so that extends expressions remain simple.
      function HandlebarsApplicationMixin<
        T extends new (...args: unknown[]) => ApplicationV2,
      >(Base: T): T;
    }
    namespace handlebars {
      // Fetches and registers each path as a Handlebars partial (keyed by
      // its own path), so it can be referenced elsewhere via {{> "path"}}.
      function loadTemplates(paths: string[]): Promise<unknown[]>;
      // Renders a template (fetched and cached on first use) to HTML.
      function renderTemplate(path: string, data: object): Promise<string>;
    }
    namespace sheets {
      class ActorSheetV2 extends api.ApplicationV2 {
        get actor(): Actor;
        get document(): Actor;
        // The Token whose synthetic Actor this sheet shows, if any.
        get token(): foundry.documents.TokenDocument | null;
        get isEditable(): boolean;
        _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>>;
        _onDrop(event: DragEvent): void | Promise<void>;
        _onDropItem(event: DragEvent, item: Item): Promise<Item | null>;
        // Disables every form control in the window's content; called on
        // each render of a sheet its user can't edit.
        _toggleDisabled(disabled: boolean): void;
        // Submits the form for a `change` in it, except while rendering.
        _onChangeForm(formConfig: object, event: Event): void;
        _onSubmitForm(formConfig: object, event: Event): Promise<void>;
        // DocumentSheetV2's form submission: the form's data as an expanded
        // update, validated, then written. An error thrown by any of them is
        // shown to the user and ends the submission.
        _processFormData(event: Event | null, form: HTMLFormElement, formData: applications.ux.FormDataExtended): Record<string, unknown>;
        _prepareSubmitData(event: Event, form: HTMLFormElement, formData: applications.ux.FormDataExtended, updateData?: object): Record<string, unknown>;
        _processSubmitData(event: Event, form: HTMLFormElement, submitData: object, options?: object): Promise<{ created?: Actor; updated?: Actor }>;
      }
      class ItemSheetV2 extends api.ApplicationV2 {
        get item(): Item;
        get document(): Item;
        get isEditable(): boolean;
        _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>>;
      }
    }
  }
}
