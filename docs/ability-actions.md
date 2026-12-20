# Item Actions

Items can carry one or more **actions**: discrete activations with their own action economy cost and optional usage tracking. An Item with no actions is passive; its effects are applied entirely through the Changes system. An Item with one or more actions is activatable: something a player triggers during play.

Actions are not limited to Abilities. Every Item type in `ACTIONS_ITEM_TYPES` (`src/module/documents/item.ts`) carries them: `ability`, `trait`, `effect`, `armor`, and `gear`.

Race, Soldier Type and Template deliberately carry no Actions and no Pinned flag. An Action one of them provides belongs on a linked child Trait or Ability, which has its own uses, recharge and pin, and follows its parent's `active` state (see `architecture.md`, "Character composition").

---

## Data model

Every Actions-bearing Item stores a single `system.actions` structure:

```ts
type Actions = {
  uses: ActionsPoolUses;               // the Item's shared uses pool
  items: Record<string, ActionData>;   // the actions themselves
  pinned: boolean;                     // shown in the Dashboard's quick-use row
  notes: ActionNotes;                  // Item-level Effect Notes and Footnotes
};
```

`items` is a plain keyed object, implemented with Foundry's `ObjectField`. Each key is a `foundry.utils.randomID()`-generated string, also stored as the action's `id`, so a single action can be updated by dotted path (`system.actions.items.${id}.uses.value`) without managing array indices.

An action carries its full authored definition. Abbreviated:

```ts
type ActionData = {
  readonly id: string;        // equals the record key
  img: string;
  name: string;
  identifier: string;
  type: ActionType;           // meleeAttack | rangedAttack | thrownAttack | healing | other
  description: string;
  activation: { type: ActivationType; cost: number | null };
  target: string;
  range: ActionRange;
  area: string;
  duration: ActionDuration;
  concentration: boolean;
  dismissible: boolean;
  uses: ActionUses;
  notes: ActionNotes;
  attack?: ActionAttack;              // attack action types only
  damage?: ActionDamage;
  specialRules?: ActionSpecialRules;
  opposedTest?: OpposedTest;   // pre-19.4; read as one response
  // Phase 19.4, all optional (see "Authoring an Action" below):
  tests?: TestOption[];
  evasion?: Partial<Record<ActionType, EvasionOverride>>;
  responses?: ActionResponse[];
  deliveries?: EffectDelivery[];
  dealsDamage?: boolean;
  template?: TemplateDefinition;
  onFailure?: { consume: boolean; roll: boolean };
};
```

An attack has no name of its own: the Action's `name` is the attack's only name, wherever it is shown. An earlier build stored an attack-level `attack.name`; it is dropped on load (`migrateActionSource`).

`src/module/items/action.ts` is the authoritative definition. All of these fields are edited through the Action editor (`ActionSheet`).

---

## Authoring an Action (Phase 19.4)

The Action editor has six tabs. **Damage** appears only when the Action
has a payload, and reads **Healing** for a Healing Action.

| Tab | What it holds |
|---|---|
| Description | Identifier; the text, Effect Notes and Footnotes as views |
| Usage | Activation, duration, the Item's and the Action's own resources; **On Failure** once the Action has a Test |
| Action | Type, **Deals Damage** (not for Healing), **Initiating Tests**; for Attacks, held, Firing Modes, Materials and Attack Properties |
| Damage / Healing | Dice (D5 or D10), base, pierce, Damage Types, Special Damage, Special Rules; for Attacks, probabilistic outcomes |
| Targeting | Target, range, area, **Measured Template**, and for Attacks **Scatter** |
| Effects | **Responses** (an Attack's inherited Evasion row first) and **Delivered Effects** |

How it behaves:

- **Initiating Tests** are alternatives: the user picks one when using the
  Action, and the first is the default. Each is a Characteristic, or a
  Skill restricted to some of its Characteristics, with a bonus and
  critical thresholds. An Attack keeps at least one. Dropping a Skill on
  the Action tab starts one from it. Changing the type moves an untouched
  default Test to the new type's Characteristic (Ranged WFR, Melee WFM).
- **Evasion** is inherited by every Attack, never authored as a named
  response: Ranged and Thrown Attacks are evaded with AGI, Melee and
  Natural with AGI or WFM. Edit narrows it (only to what the type allows)
  and adds a bonus; Disable removes it; Restore returns to the default.
  The override is kept per Attack type.
- **Responses** are named Resistance or Opposed Tests a target may make,
  each with one or more Test options. Opposed needs an initiating Test.
  A response can't be named "Evasion".
- **Delivered Effects** name an Effect Item, a trigger (On Use, On
  Success/Failure, On Critical Success/Failure, On Hit, On Damage, On
  Response Success/Failure with the response), the recipient (Target or
  User), and a duration: the Effect's own, or an override (a number of
  Half Actions, Turns, Rounds, Minutes, Hours or Days; Indefinite; End of
  Combat). Turn and Round overrides also say when they expire and on
  whose turn. Reapplying uses the Effect's own stacking rule. Drop an
  Effect on the Effects tab, or choose one in the dialog.
- A change that would strand a delivered Effect is refused: removing a
  linked response, disabling a linked Evasion, turning off Deals Damage
  under an On Damage Effect. Changing the type offers to move the
  stranded Effects to On Use instead.
- **Measured Template**: Automatic (Attacks' default) uses the effective
  Blast and Kill radii after Magazine and round overrides, both under one
  placement. Circle, Cone, Ray and Rectangle take a size (and an angle or
  width), an origin and a count. **Scatter**: Automatic, On Miss or Never.
- **On Failure**: whether a failed initiating Test still consumes the
  Action's resources (default yes) and still rolls its payload (default
  yes for Attacks, shown but never applied to a missed target).
- Ammunition and Magazine **Attack Overrides** can deliver Effects too:
  each round fired with them delivers its own, beside the Action's.

Every 19.4 field is optional and nothing is migrated: an older Action
reads its attack's Characteristic, bonus and thresholds as its one Test,
its Opposed Test as a response, and that Test's failure Effect as an On
Response Failure delivery. The editor stores a field whole once it is
edited. Records keep stable ids, so a duplicated Action's links stay
inside the copy. `src/module/items/action-authoring.ts` is the pure model.

---

## Activation types

| Type | Cost field |
|---|---|
| `nonaction` | Hidden |
| `passive` | Hidden |
| `free` | Hidden |
| `half` | Hidden |
| `full` | Hidden |
| `reaction` | Hidden |
| `attack` | Shown — N attacks |
| `round` | Shown — N rounds |
| `minute` | Shown — N minutes |
| `hour` | Shown — N hours |
| `special` | Hidden |

`COST_HIDDEN_TYPES` in `action.ts` is the single source for which types hide the cost. Where it's shown, `cost` defaults to `null`, treated as 1.

`useAction` ignores actions whose activation type is `passive`.

---

## Uses

Uses are tracked in two independent pools: the Item's **shared pool** (`system.actions.uses`) and each **action's own pool** (`action.uses`).

```ts
type ActionsPoolUses = {
  per: UsagePeriod;
  value: number;      // current remaining uses
  max: number;        // maximum uses; ignored when per === "unlimited"
  formula: string;    // intended source of max — not evaluated yet
};

type ActionUses = ActionsPoolUses & {
  itemCost: ChargeCost;     // deducted from the Item's shared pool
  actionCost: ChargeCost;   // deducted from this action's own pool
};

type ChargeCost = {
  value: number;
  formula: string;     // not evaluated yet
  perAttack: boolean;  // authored only; not applied yet
};
```

Using an action spends `itemCost.value` from the shared pool and `actionCost.value` from the action's own pool, so one action can draw on either pool, both, or neither. A pool whose `per` is `unlimited` is never checked or decremented.

No formula is evaluated yet: `max` and the cost `value`s are the numbers actually used, and are set by hand.

---

## Usage periods

| Period | Restores when |
|---|---|
| `unlimited` | Never tracked; always available |
| `encounter` | At combat start, at combat end, and on daily refill |
| `day` | On daily refill (sleep / rest) |
| `hour` | Every N hours of game time |
| `minute` | Every N minutes of game time |
| `charges` | Never automatically; only via explicit update |

### Recharge cascade

Time-based periods cascade downward. Triggering a recharge at period P also restores every pool whose period has a lower rank:

```
minute(0) < hour(1) < day(2)
```

So a daily recharge restores `minute`, `hour`, and `day` pools. `encounter` sits outside this ranking but is also restored by a daily recharge as a special rule (a full day's rest implies a fresh encounter budget). `charges` is never automatically restored.

The cascade logic lives in `shouldRecharge()` in `src/module/items/action.ts` and is the only place this ordering is defined.

### Recharge triggers

**Encounter** replenishment fires on both the `combatStart` and `deleteCombat` Foundry hooks, restoring every combatant's Actions-bearing Items at the start of a fight and again when it ends. The handler is GM-only, so multiple connected clients don't issue the same update, and it applies one batched `updateEmbeddedDocuments` per Actor.

**Daily** replenishment (and by cascade, all shorter periods) is intended to be triggered by the Dashboard's Rest button and by integration with the Foundry game clock. Neither is implemented yet: the Rest button is inert, and `rechargeActions(period)` / `rechargeUpdates(period)` on `Dos100Item` are the target call sites.

**Minute/hour** replenishment is intended for game-clock-based triggers. Not yet implemented.

**Charges** are never automatically restored. They decrement on use and only recover through explicit Item updates (e.g. a module macro, a GM edit, or a future restock mechanic).

---

## Per-day vs per-24-hours

`"day"` is understood as per-sleep — the culturally normal interpretation in tabletop play. Authors who want strict 24-hour replenishment regardless of sleep should use an `hour` period with a game-clock trigger instead, once one exists.

---

## Item methods

```ts
// Spend uses for one action from both pools. Warns and does nothing if a
// cost is negative or either limited pool can't cover its cost.
item.useAction(actionId: string): Promise<void>

// Restore every pool whose period matches the trigger (with cascade).
item.rechargeActions(period: UsagePeriod | "encounter"): Promise<void>

// The update rechargeActions would apply, or null if nothing needs
// restoring — for callers batching many Items into one update.
item.rechargeUpdates(period: UsagePeriod | "encounter"): Record<string, number> | null
```

All three are no-ops on Item types outside `ACTIONS_ITEM_TYPES`.

The Dashboard's pinned quick-use buttons are currently the only UI path to `useAction`. They support single-Action Items only: the first action is used directly. An Effect's quick-use button toggles the Effect's `active` state instead.
