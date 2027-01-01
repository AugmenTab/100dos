# Item Actions

Items can carry one or more **actions**: discrete activations with their own action economy cost and optional usage tracking. An Item with no actions is passive; its effects are applied entirely through the Changes system. An Item with one or more actions is activatable: something a player triggers during play.

Actions are not limited to Abilities. Every Item type in `ACTIONS_ITEM_TYPES` (`src/module/documents/item.ts`) carries them: `ability`, `trait`, `effect`, `armor`, and `gear`.

Race, Soldier Type and Template deliberately carry no Actions and no Pinned flag. An Action one of them provides belongs on a linked child Trait or Ability, which has its own uses, recharge and pin, and works only while its parent is active (see `architecture.md`, "Character composition").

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

- **Deals Damage** off means none is rolled, whatever figures the Action
  still stores, and a round's or a use's own Overrides add none. An On Hit
  Effect, or a Needle that lodges, is still confirmed through Apply Damage,
  for 0.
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
  Effect on the Effects tab to add it, On Hit for an Attack, then edit its
  row. An override's amount is a whole number, or a formula kept as
  written for the table to roll.
- **Strength** (melee, natural and thrown Attacks): None, Half or Full of
  the Strength Modifier plus Mythic Strength, added to Base Damage and to
  Pierce separately. Half rounds down. None is the default, and nothing is
  added to an Attack that doesn't ask for it: a formula that already names
  Strength should keep None.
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

## Using an Action (Phase 19.5)

An owned Action with something to resolve (any Attack, an initiating
Test, a healing or damage amount, or a delivered Effect) opens the
**Action Use** dialog. This happens wherever it is used: the Combat tab's
Attack row (the d10 button), Quick Use, Inventory, Features and Effects.
An Action with nothing to resolve spends its cost at once, as before.
Every path first refuses a use its resources can't cover.

- **Plan before rolling.** Choose the Test (when there is more than one),
  firing mode, Full, Half or Custom count, Situational Modifier and
  wielding. The dialog lists each Test in order with its target,
  distance, the actual next round and its TN. Hover, focus or tap a TN for
  its contributions. Nothing is written until you roll.
- **Conditionals.** Those that apply to the Test, or to this kind of
  Attack, are listed under the plan. One with a Modifier is a checkbox:
  check it when its condition holds, and its number is added once to every
  Test of this use. The next use starts with none checked. One without a
  Modifier is a reminder. The system never judges the condition.
- **Targets.** Tokens you target on the Scene fill the rows, and their
  measured distance in metres fills in when the Scene measures in metres.
  Targeting is optional. A typed distance is shown as manual. A Test aimed
  at an area takes its range from the aim, whatever its target. A changed
  target keeps that range, and a distance typed over it is kept as a
  correction until that Test's own aim moves; aiming another Test, or the
  shared point a separately aimed Test doesn't use, leaves it. An unknown
  distance never grants Close or Point Blank. Assign a range of Tests, or
  all of them, to one target with Assign Tests, or pick per row. Each
  target switch costs −10, cumulatively.
- **Called Shots.** Choose one per target per Half Action. A global choice
  fills in the targets that have that location. Otherwise the Test falls
  back to Random, with a warning. A row with no token offers generic
  locations.
- **Capacity.** Rounds, complete bursts and Item or Action charges cap the
  plan, and the dialog says which one limited it. With nothing to fire,
  Roll is disabled.
- **Wielding.** Arms come from the current anatomy: Lost and Destroyed
  arms can't be used, and Broken and Useless arms add their penalties.
  The dialog shows the original and effective tag, Dual Wielding and
  Bracing. A one-handed [TH] or [HW], or unbraced Heavy, adds a Strength
  check after each Test. A failed check stops the sequence there, and
  later Tests roll and spend nothing.
- **Overrides.** Damage (`2d10+3`, a flat number, or a deliberate `0`) and
  Pierce apply to this use only, and are never saved to the Action. When
  the damage allows several types, the use deals one: the type chosen, or
  the first allowed. **Attack Overrides** opens the editor Ammunition and
  Magazines use, for this use alone: its Overrides apply after the
  Action's, the Magazine's and the round's, are listed in the dialog, and
  can be removed there. Its Delivered Effects take the triggers and
  responses of this Action, where a round's take any Attack's. A die, or a
  value Set here (dice, base, Pierce, Special Damage), is kept against an
  Outcome, which still changes the rest, damage types included. The card
  and its snapshot record them. The next use starts from the authored
  values.
- **Inbound Changes.** A target's own `inbound` Attack Changes (Traced's
  +5 to ranged Attacks against it) count on each Test aimed at that
  target, and on no other. Exact timing (whose turn, which Attack) is
  adjudicated by the table.
- **Range.** A range set by hand, or taken from an aim, says so in its
  tooltip. A Long or Extreme band, a target beyond reach and a target past
  the throw's distance are each named, with the distance.
- **Roll.** The dialog first checks the plan against the Actor as it is
  now. If anything changed, it shows the new plan and waits. It then rolls
  native dice once and spends only what was performed: rounds fired (even
  on a miss), charges under the Action's failure policy, and one thrown
  object released. On Use and Test-triggered Effects are applied with the
  Effect's own Replace or Extend. Hit, Damage and response Effects stay
  pending on the card. If you lack permission on the recipient, the card
  says so instead of claiming the Effect was applied.
- **The card.** One message with the speaker and visibility you chose.
  Each hit says what it was: its Outcome (Handle Strike), round or Action,
  its damage type and its Pierce, as Apply Damage then shows.
  Attack rows are grouped by target in order of first appearance, and each
  keeps its original Test number. Attack Details gives the resolution
  order. A missed Called Shot that still beats the ordinary TN by 20 is an
  ordinary hit at the reversed location. Read the reversed digits on the
  target's own anatomy. A critical hit lets the attacker choose.
  Healing and Other cards show the Test only when there was one, and one
  shared amount for every recipient.
- **Self.** A Healing or Other Action whose target is Self is for its user,
  with or without a token. The dialog names them, and its target Effects go
  to them, on use, on its Test and on any later event. Whoever is targeted
  at the time is ignored.

`src/module/execution/` is the pure model (planning, Test math,
resolution, spending, deliveries). `src/module/sheets/actors/action-use-dialog.ts`
and `src/module/execution/run-action.ts` are its Foundry side.

## Areas and Scatter (Phase 19.6)

An Attack with an area (Blast and Kill, or its template's Circle, Cone,
Ray or Rectangle), or one whose misses scatter, adds an **Area** section
to the same dialog. There is still only one roller and one card.

- **Aim.** Choose Place Template. Every open window minimizes, and comes
  back afterwards, while a local preview follows the pointer. It snaps to the grid; hold Alt to place freely.
  Turn a directional shape with the wheel or Q / E (5°, or 15° with
  Shift), and move the aim with the arrow keys. Every control also has a
  button. Left-click or Enter accepts; right-click or Escape cancels and
  leaves nothing behind. The preview highlights the tokens the area would
  catch. It never targets them and never writes to the Scene. Accepting an
  aim never fires the weapon: Roll still does. Without a canvas, type the
  Range to Aim and Facing instead. Reposition moves an aim you already
  set.
- **What the dialog shows.** Each Test's range to the aimed point, the
  projected recipients nearest first with their zone (Kill ×2, Blast, In
  Area) and distance, and a warning when a friendly token or you are
  inside. Explosions catch everyone, you and your allies included. A spray
  anchored on you leaves you out. A token counts when its centre is in the
  shape, boundary included. Its size never widens the area. A token in
  both Kill and Blast is listed once, in Kill.
- **Rounds.** Each round fired brings its own Blast and Kill after its
  Magazine and round overrides, so a mixed load places mixed areas. The
  dialog plans from every child that could fire, so a standard first round
  never hides a later explosive one. A template with a count places that
  many areas per payload. Each area can reuse the shared aim or take its
  own, previewed with its own shape. A Test with an area takes its range
  (TN and Pierce) from its first area's aim; a Test without one keeps its
  target's range. Each projectile released is its own area and its own
  Scatter. A directional shape keeps the facing it was aimed with
  wherever it lands, scattered or moved.
- **Scatter.** A hit lands on the aim. A miss scatters when its template's
  Scatter allows it: Automatic for thrown objects and explosives, On Miss
  for any other Attack, Never for none. The direction is 1D10 relative to
  the attack's bearing (1–2 forward, 3 forward right, 4 right, 5 back
  right, 6–7 back, 8 back left, 9 left, 10 forward left), never screen
  north. The direction die is the GM's: a GM's own use rolls it in order,
  and a player's use asks the connected GM. With no GM connected, the
  landing waits in the review for the GM's direction, typed in by hand.
  The distance is (1 + Degrees of Failure)D10 metres, ×2 beyond the
  weapon's maximum (Long and Extreme) and ×4 only beyond Extreme (three
  times the maximum). It's halved for a throw made with WFM, whether the
  Test names WFM or a Skill is tested with it. A throw never lands
  behind the thrower or beyond its revised reach, whether it hit,
  scattered or was corrected by hand. An impossible throw (too heavy) is
  refused before anything is rolled or released. The card notes the limit,
  and the raw roll is kept. All of these are native dice on the same card.
- **Review.** When anything scattered, the dialog becomes Review Impact.
  For each landing it shows the roll, any limit and the final recipients,
  read from the Scene as it is now. Move Impact corrects a landing, on the
  canvas or by metres toward a bearing. Restore Roll puts it back. On the
  board, this user alone sees the aim, the displacement, the final area
  and who it catches, redrawn with each correction, with the other windows
  out of the way. Neither
  rerolls nor spends again. Confirm Impact finishes the use and freezes
  who was caught. Closing the review never confirms it: the rolled use is
  kept, and opening the Action again resumes the same review.
- **Kept until published.** Once rolled, a use is kept before anything is
  written, and its charges and rounds are spent at once, so another use
  during the review draws on what is left. A spend is computed from the
  charges, rounds and Magazine as they were when Roll was pressed, before
  any die, and written only over that state: a use or a reload while the
  dice rolled is a conflict, never charged against. It names its use in
  the resource's spend
  ledger in the same write. A retry finds that name and spends nothing;
  another use's matching value never counts. Two uses on one client
  write one at a time. When two clients read the same state, the use that
  wrote last keeps the spend. A refused write never counts as spent. If
  the spend conflicts, publication waits: Finish tries again, or the user
  adjusts the resource and chooses Adjusted by Hand, and the card says so.
  The spends are checked again just before the card is posted, on every
  attempt: one another client displaced after the recipients were frozen
  stops publication the same way, keeping what was already delivered or
  placed. Once the card exists, nothing is checked or charged again.
  The kept use belongs to the user who rolled
  it, with its dice and recipients; only that user resumes it, and the
  shared Actor holds just a reference. A rolled use stays in the open
  dialog even if its first save fails; Finish saves it again with the
  same dice, never fresh ones. It is then published in recorded
  steps: the frozen recipients, the Effects, the Regions, the card and
  the GMs' companion. If a step fails, the dialog shows Unfinished Use,
  and Finish does only what's left. A step that wrote before its record
  was saved is found by its execution, so nothing is rolled, spent or
  placed twice, even after a reload. An Effect remembers the last 16 uses
  that applied it, so one interrupted there and finished after that many
  others could apply it again. Effects reach the
  recorded token on its own Scene; a token that is gone is left to
  resolve by hand.
- **What stays.** Each confirmed area becomes a Region on the Scene, and a
  Kill radius one of its own over the Blast, darker, so both show without
  being selected. Each is linked to the use, its Test, its hit and its
  part. They are ordinary Regions: delete them with Foundry's Region
  Controls (Measured Template mode, select, Delete). They stay until then,
  and their visibility follows the roll mode:
  a blind roll shows them to the GM only. The card's Areas section freezes
  the aim, the Scatter, any correction, and each recipient's zone,
  distance and amount (Kill doubles the rolled total, never Pierce). Later
  token moves or Region deletions don't change it. Damage is applied only
  through Apply Damage (below), never by the card itself. Each recipient
  has its token's image and its own controls; pointing at its row
  highlights its token.
- **Hidden tokens.** A public card never names a hidden token, whether an
  area caught it or a Test targeted it: not in its rows, firing order,
  areas, deliveries or stored data. A Test aimed at one keeps its roll,
  but not where the hit fell on that target (called label, location or
  anatomy). A card posted on a retry also leaves out a token hidden since
  the recipients were frozen. What it leaves out goes to the GMs on a
  whispered companion card. If every target of a Healing or Other use is
  hidden, the public card doesn't say that no token was targeted, and
  offers nobody a response or Apply Damage: those are on the companion.
  Its shared Apply Healing stays.
- **What the card keeps.** Every Action card stores a versioned resolution
  snapshot: each Test and hit in order, with its roll, TN, location,
  round, damage and embedding rules. It also keeps the recipients by
  token (same-named tokens stay apart), the final areas, their facing and
  their Regions, pending deliveries with their recipient, duration and
  anchor, and each response as authored. A later phase can confirm a hit,
  such as a Supercombine on exactly that Test and hit, from the snapshot
  alone, even after the source Item is edited or deleted, and only for
  that Test's own target or someone its own area caught. A Called Shot
  keeps its location on the target's anatomy. The snapshot also keeps
  what the use chose for itself: its damage type and its changed rules.
- **By hand.** Without a Scene measured in metres, or without an aim, the
  roll proceeds and the card says to adjudicate the area. When only some
  areas have an aim, the rest land and the card names those left to the
  table. Without permission to create Regions, the card records the area
  and the Scene doesn't. A mortar's own Scatter pool isn't modelled: adjudicate it.
- **Spread.** +10 to hit; +1D10 at Close, another at Point Blank; −1D10
  and half Pierce at Long, −2D10 and no Pierce at Extreme. A Cone under
  Spread defaults to a 1 m half-width per 20 m. A chemical sprayer deals
  no damage beyond its maximum. At Point Blank, check Pierce Through
  before including others.

`src/module/execution/area.ts`, `scatter.ts` and `area-use.ts` are the pure
geometry, Scatter and landing model. `src/module/sheets/actors/area-placement.ts`
is the Scene side: preview, candidates and Regions.

## Responses (Phase 19.7)

Beneath each recipient on an Attack card, the recipient's owners (and
the GMs) see one compact row of controls: a button per response the
Attack allows, then Apply Damage. The row is added as the card renders
and is never stored, so the card's own rows and numbers stay as posted.
An area recipient gets the row beneath its area line. On the GMs'
companion card, the recipients the public card leaves out get theirs.
Beneath "No Token Targeted" there is one row anyone may use: its click
acts for the clicking user's controlled tokens, or with none controlled
their assigned Character. With several, the form asks which. The Tests
are then judged against that defender as they were rolled: nothing is
fired, rolled or spent again, and the card doesn't change. Both forms
cover only the Tests fired at nobody: what was aimed at someone, or caught
someone in a placed area, stays under their own name. A target merely hidden from
the public card never opens that row, nor does a Test whose every hit a
placed area decided. Cards posted before this have no such row. A
card from before responses were automated says so once, and offers only
Apply Damage.

- **Which responses.** Evade (Evasion with AGI) and Parry (Evasion with
  WFM), as the Attack type and the Action's Evasion row allow, then each
  named response with a Test option. A disabled Evasion offers neither.
  Only a character responds automatically. Anyone else is resolved by
  hand, and the dialog says so.
- **The dialog.** Every executed Test, in firing order with its own
  number, read from the card's frozen snapshot. The defender's hits and
  area exposures start checked. Each checked row shows its response TN
  with its penalty: Evade takes −10 per earlier response; Parry takes −10
  per earlier Evade and per earlier lost Parry. Until an earlier Parry is
  rolled, a later Parry shows a range. Named responses take no penalty.
  Unchecked rows cost nothing. A row expands to correct its target, its
  hit location or its attack TN (re-judged from the original roll). A
  response to a Test aimed at someone else takes that Test on if it
  fails. Taken shows what each row would cost from the defender's
  current shields and Wounds. "~" marks a hypothetical cost; ✦ marks
  Special Damage. Three projections compare the current pools with all
  responses failing and all succeeding.
- **Conditionals.** The defender's own are listed as in the Action Use
  dialog. A checked one is added to each response Test it applies to: one
  for AGI Tests changes every Evade and no Parry. It drops when no attack
  uses such a response any more.
- **Opposition.** A failed response loses. Against a miss, a passed
  response wins. Otherwise a critical success beats an ordinary hit, and
  only a critical success opposes a critical hit. Then more Degrees of
  Success wins, then the higher Characteristic modifier, then repeated D10
  roll-offs. A Resistance response is decided by its own Test, and the
  hit still lands.
- **Rolling.** Roll rolls the checked responses once, in firing order, as
  native dice. It posts one response card with each attempt, what was
  missed, what was left unopposed and the hits that remain. A row expands
  for its arithmetic and why it won or lost. The response's own Effects
  (on success or failure) are delivered. Nothing on the Attack card, its
  user or the defender's pools changes. A response is never more visible
  than its Attack: a whispered or blind card, or a hidden defender, keeps
  it to the GMs.

## Applying damage (Phase 19.8)

Apply Damage opens one form for one recipient. From the Attack card it
assumes no defenses: the recipient's executed damage rows, its hits and
area exposures checked, a miss listed (unchecked) so it can be
corrected. From a response card it starts after defenses: every row the
response covered, with only the hits that remain checked. Another
recipient's damage is never listed. Each damage-bearing child (a Burst's
hits, an area's parts) is its own row, in the Test's original child
order, numbered by Test (`3.2` for a second child). A child with a final
area reaches whoever its coverage caught; a child aimed at someone else
reaches the recipient only when deliberately redirected (the row's
target corrected, or a row no area brought them selected in a
response). A child whose area was never placed reaches nobody
automatically, and the form says to resolve it by hand.

- **What it shows.** Before → after Shield Integrity and Wounds, the
  selection count, and per row: result, round or damage type, location,
  rolled damage, Pierce, shield lost, Wounds lost and Special Damage. A
  row that is excluded reads —; an applied row that costs nothing reads 0.
  A row expands for its dice, interception per shield source, damage and
  Pierce reaching the body, armor, TOU components, effective DR, Wounds
  before and after, and the Special Damage trigger. It also offers a
  hit-location correction, a miss's included. Blast and Kill always strike
  the least armored location. A critical hit's location must be chosen;
  nothing is ever assumed to be the Torso. Reset Selection restores the
  route's defaults and locations; Clear unchecks everything.
- **One ordered calculation.** Every change restarts from the recipient's
  current shields, Wounds and armor, and only checked rows advance them,
  in firing order. EMP comes first, then Pierce the shields can take (×3
  for an explosive, the highest multiplier once; what they can't take is
  discarded), then the damage. Against a shield that was up, Pierce never
  reaches the body. Kinetic still deals its full damage to the body,
  without Pierce. Effective DR is DR less Pierce, never below 0. A
  Headshot on the Head drops ordinary TOU Mod and keeps Mythic TOU.
  Temporary Wounds take the loss first. Nonlethal never goes below 0.
  Special Damage needs Wounds lost, and either a natural maximum on the
  original dice or Wounds at or below 0. Its severity is the damage
  reaching the body plus a stored bonus. Severity never costs extra
  Wounds.
- **Consequences.** Each applied child, and each area part, is its own
  contribution on the recipient it actually reached, at the location it
  actually struck (a corrected one included); parts never sum. A Needle
  lodges only if no shield intercepted it. A Spike or Arrow lodges only
  with at least 4 Wounds lost by that child or part. The form shows each,
  and shows a Supercombine the selection would trigger apart from the
  definite costs, because its XD10 is rolled only when applied; the rows
  after it are recalculated from the state it leaves.
- **For the GM.** Rules with data the calculation doesn't apply are shown
  on the hits they affect, before anything is written: Hardlight on a die
  at its maximum (its extra D10 isn't rolled), and for a Headshot on the
  Head, base Natural Armor there (which a Headshot halves) and the
  Hard-Head Trait (identifier `hardHead`: keeps half the TOU Mod).
- **A corrected Called Shot.** Re-judged from its original roll, it keeps
  its outcome and location together: a correction that turns a called
  success into a fallback lands at the roll's digits, one that turns a
  fallback into a called success lands at the called location. A
  location chosen by hand still wins.
- **One click.** Apply Damage is disabled with nothing checked or a
  location to choose. Cancel, closing or Escape changes nothing. One
  click re-reads the recipient and recomputes the same selection. If any
  per-hit cost, shield source, pool or lodging outcome differs from what
  was shown, nothing is written. A warning says so, and the form refreshes
  for another look. Otherwise, up to each row whose lodging triggers a
  Supercombine: each shield source through the Energy Shield executor
  (expected as read), then Wounds and Temporary Wounds in one Actor
  update, then lodged objects (recorded once per child and part however
  often they're retried). Each Supercombine then rolls its XD10 once,
  keeps the dice on its record, and is resolved on the recipient from the
  state as it now stands (ignoring Armor, Blast 1 m) and on whoever else
  its Blast catches within 1 m: a character this user owns is resolved
  the same way, anyone else is named for the GM. A detonation that
  doesn't resolve on someone (no location, no usable DR) is never counted
  as applied: on the recipient it stops the run, on a Blast recipient it
  is named for the GM. Where the Blast can't be measured (a Scene not in
  metres, say), the damage still applies and the GM is told to check
  anyone within 1 m by hand. The next rows continue from the state actually
  left. The confirmed hit and damage Effects come last. The form then
  closes. A second click while it runs does nothing, and a form that
  wrote can't write again. Damage runs from this client go one at a time,
  each then in its recipient's write lane, so two runs whose Blasts catch
  each other's recipients never wait on each other.
- **On the Attack card.** A recorded Supercombine shows beneath the exact
  Test and child that triggered it, beside that hit's own damage: the
  recipient, weapon, XD10 and, once applied, the dice rolled and the
  Special Damage it actually caused, which the reviewed form couldn't
  know: on the detonation, on a later row of the same run (`#1.2`), or on
  a Blast recipient, each with location and severity. It follows the
  card's audience; nothing is posted to the chat log. For a Test fired at
  nobody the recipient is found by the record itself, and players aren't
  shown one whose token is hidden. A linked Actor is named by the token
  struck, which is recorded with the dice; if that token has been deleted
  or none was recorded, by the Actor's own name ("Unknown" to a player who
  can't see it), never by another of its tokens. Once no Attack card the
  viewer can see remains, a response card shows its defender's lines
  instead. If the record can't be kept, or no card is left to show it,
  the applying user is told in a warning that stays until dismissed.
- **Hidden Blast recipients.** The record is on the recipient's Actor,
  which its owners can read, so a hidden token's result is never written
  there. Only a GM's Blast catches hidden tokens, and that GM alone is
  told the result, in a warning that stays until dismissed.
- **Checked writes.** Each write's own result is checked: an executor's
  outcome, a Wounds update read back (one a hook cancelled or Foundry
  refused counts as failed), an ingestion's result; an operation that
  throws (a Roll that won't evaluate, a delivery that errors) fails its
  own step the same way. A detonation's shields and Wounds are separate
  steps, so a failure between them still reports the shields. The first
  failure stops everything after it. A run that threw before anything
  was confirmed written is never offered again either. The warning names
  what was written and what wasn't, with each Blast recipient by its own
  result (applied, Shield Integrity only, by hand, failed) and any
  Effects still owed; the form closes and never replays what landed;
  check the sheet before applying again. Effects that end manual or
  failed (one aimed at an Actor this user can't change, say) are named
  after an applied run.
- **A response card on its own.** A response card keeps the Attack's
  frozen facts it needs (its own Tests and defender only, as the Attack's
  card showed them), so its Apply Damage works after the Attack's card is
  deleted, without reading the weapon. A response's own Effects apply
  for the Test it answered: a round's delivery only when that round's
  children reached the responder, and two attempts never merge.
- **Limits (alpha).** Nothing records that damage was applied. Opening
  either card again starts from that card's facts against current
  defenses, and can apply the same damage again. Two clients applying at
  once aren't arbitrated beyond each write's own expectations. There's no
  Undo. Shield recharge timing is left for the Combat Tracker work.
  Special Damage injuries, sublocations and multi-location Blast damage
  are left to the GM. Non-character recipients are resolved by hand.

`src/module/execution/damage-engine.ts`, `responses.ts` and
`apply-damage.ts` are the pure rules. `src/module/sheets/actors/response-dialog.ts`,
`apply-damage-dialog.ts` and `src/module/chat/card-controls.ts` are their
Foundry side.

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
  max: number;        // the maximum when no formula is authored
  formula: string;    // the maximum, evaluated for the owning Actor
};

type ActionUses = ActionsPoolUses & {
  itemCost: ChargeCost;     // deducted from the Item's shared pool
  actionCost: ChargeCost;   // deducted from this action's own pool
};

type ChargeCost = {
  value: number;       // the cost when no formula is authored
  formula: string;     // the cost, evaluated for the owning Actor
  perAttack: boolean;  // once per initiating Test instead of once per use
};
```

Using an action spends its Item cost from the shared pool and its action cost from the action's own pool, so one action can draw on either pool, both, or neither. A pool whose `per` is `unlimited` is never checked or decremented, and a cost left on it isn't read.

Formulas are plain arithmetic over the owning Actor's Characteristics (`derivation/formula.ts`), read when needed and never stored:

- A **maximum** (`usesMaximum`) rounds down and is never below 0. One that doesn't resolve reads as a dash, and nothing recharges to it. The current `value` is edited by hand and isn't capped.
- A **cost** (`resolvedChargeCost`) must be a whole number of at least 0. Anything else refuses the use, spending nothing.

An Item no Actor owns resolves plain numbers only.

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

**Daily** replenishment (and by cascade, all shorter periods) is triggered by the Dashboard's Rest, when its dialog's restore option is checked. Game-clock integration isn't implemented.

**Minute/hour** replenishment on their own is intended for game-clock-based triggers. Not yet implemented.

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

On the sheet, `useAction` is reached from the Dashboard's pinned quick-use buttons, the Use Actions control on Features, Effects and active-Effect rows, and the Combat tab. An Item with several usable Actions asks which, whether from Quick Use or its row; dismissing the question uses none. Passive Actions are never used, so they aren't offered. An Effect's quick-use button toggles the Effect's `active` state instead.
