# Project Status

Snapshot as of 2026-11-24, taken from `sheet-review-fixes` at `e6ef3ec`. It
supersedes the July snapshot in `.local/project_state.md`. It will go stale;
cross-check against the source before relying on specifics.

**Update (2026-11-25, `project-status-analysis`): character composition.**
Template, Race and Soldier Type Item types now exist, replacing the planned
Archetype (removed: schema field, Dashboard selector, strings). See
docs/architecture.md, "Character composition". They are authorable (Advances,
Base Characteristics, Base Mythic Characteristics, Base Size, Body Locations,
XP Cost, plus the shared Changes/Links, but no Actions), selectable from independent Race and
Soldier Type Dashboard selectors (at most one active of each), acquirable by
drop through the XP ledger, and Templates are wired into Features. None of
it is derived onto the Actor yet. Body Locations were split out of Damage
Resistance (`body-location.ts`). The e2e tier was run for the first time
since the review-fix branch, using `docker run --network host` (see
.local/phase-01-handoff.md); four pre-existing e2e failures are listed
there.

**Update (2026-11-27, `review-all`).** The four e2e failures above were
stale tests, now fixed. Player simulations were added (see
docs/adr-0001-player-simulations.md). Links now work on world Items: a drop
on a sidebar Item stores a copy that becomes a real Item when the parent
lands on an Actor. Race, Soldier Type and Template no longer carry Actions
or a Pinned flag; their Actions come from linked child Traits and
Abilities. Item sheets keep their scroll position across re-renders.

**Update (2026-11-28, `phase-02`): Weapons, Ammunition and Magazines.**
Weapon and Magazine Item types now exist, and Ammunition is fully
authorable (see docs/architecture.md, "Physical Items, Weapons, Magazines
and ammunition"). Physical Items share Weight, Price, Carried and Equipped;
`active` is now declared only by the types that have it. Ammunition is
loaded, topped up, refilled, unloaded and swapped through planned,
undoable inventory operations, from the Ammunition Workbench, the Magazine
sheet and new PC Inventory tables. Actions gained Natural Attacks, formula
dice counts, a range union (including Weapon-inherited ranges), firing
modes with Charge, typed overrides and probabilistic outcomes. All of this
is stored and validated only: nothing fires, reloads or applies an
override yet.

**Update (2026-11-29, `phase-02r`): Phase 02 remediation.**
- **Transactions.** Foundry 14's batch write was verified not to be
  atomic across operations. Inventory operations now go through one
  executor (the active GM's client), read back what landed, and
  compensate a partial write. Their guarantees and limits are in
  docs/architecture.md.
- **Data.** Price now has `each` and `total` like Weight. Ammunition
  equivalence is an explicit projection, and fingerprint collisions can't
  corrupt references.
- **Interface.**
  - An owned internal Weapon presents its actual Magazine.
  - A Magazine's own Workbench can install or swap it into a Weapon.
  - Unload & Delete is one operation, and isn't offered for Undo.
  - Undo now appears after an operation another client executed.
- **Live verification.** The editors, the inventory workflows,
  cross-Actor copying and a Phase 01 world migration are now verified
  against live Foundry.

**Update (2026-12-04, `phase-03`): Armor.** Armor is complete as an
authorable physical Item (see docs/architecture.md, "Armor"). It carries
the shared Description, Tags, Identifier, Changes, child grants and
Actions, plus a nickname, a power classification (Standard, Semi-Powered,
Powered), an optional weight classification, Don and Doff durations,
Weapon Hardpoints, and an arbitrary anatomical protection profile: keyed
regions, each a Body Location with Piercing, Slashing and Bludgeoning
ratings (Universal is derived) and its own Permutation Hardpoints. It has
no quantity: each suit is its own Item. Pre-Phase-03 Armor is not
converted (see "Pre-alpha development data" in docs/architecture.md). Its sheet has
Description, Details, Protection, Changes and Links tabs, and the PC
Inventory's Armor table creates, equips, duplicates and deletes it.
Its felt weight is derived and shown read-only: equipped, a quarter of
its weight for Standard and nothing for Semi-Powered or Powered; carried
but not equipped, its whole weight. Nothing else derives from it yet: not
Damage Resistance and not Hardpoint use.

**Update (2026-12-04, `phase-04`): Gear.** Gear is complete as an
authorable physical Item (see docs/architecture.md, "Gear"). It carries
the shared Description, Tags, Identifier, Changes, child grants and
Actions, plus Breakpoints and an identity: an individual
object, or a homogeneous stack with a quantity. Weight and Price follow
the quantity. Identity converts only when no object is created or
discarded. A stack's shared uses may be Single: each use consumes
quantity, nothing recharges it, and an exhausted stack is kept,
unequipped (its children deactivate) and can't be used or equipped until
replenished. Spending charges on a stack of more than one object is
refused until the object is made a separate Item. The Gear sheet has the
standard four tabs and the physical sidebar; the PC Inventory lists all
Gear in one table with quantity −/+. The empty Equipment and Consumables
sections are gone. Placeholder Gear is not converted.

**Update (2026-12-05, `phase-05`): Containers.** Every physical Item now
has a `containerId` and Carrying Units, and the Container Item stores
other physical Items of its own collection: an Actor's Items, the world's,
or one compendium (see docs/architecture.md, "Containers"). Containers
nest to any depth; loops, self-containment and moves into a non-Container
are refused on every write. Each Container has two optional, advisory
capacities (Weight and Carrying Units) and a Weight Behavior: Normal,
Flat or Percent Felt Weight reduction (when equipped, or always), or
Fixed. Weight, Felt Weight and Price with contents resolve recursively on
demand, counting an installed Magazine once beside its Weapon. A stored
Item isn't equipped, and its carried state follows its outermost
Container. Items move between Containers keeping their identity (see the
05-R update below for how they leave and how deletion works). A populated
Container is duplicated or copied to another collection whole, with
remapped references and fresh grant children. The Container sheet has a
Contents tab; the PC Inventory lists root Items only, with an expandable
Containers hierarchy; the Items directory and compendiums hide stored
Items. The Actor's own totals still aren't summed: the accounting
contract (`rootTotals`) is documented for the Actor derivation.

**Update (2026-12-06, `phase-05r`): Container corrections.** A root-level
world or compendium Item is a reusable definition: dropping it into a
Container stores a new, independent copy and leaves the definition in the
directory, so one Rope can fill any number of Containers. An Item already
stored in a Container, or owned by an Actor, is an object, and dragging
it (by its Contents row) to another Container, or onto its Actor's
Inventory, moves it. There is no Take Out: every stored row has the
Inventory's Delete, which deletes that instance only, never its
definition or other copies. Deleting a Container deletes everything
stored in it at any depth, on an Actor, in the world or in a compendium,
however the deletion is asked for; a populated one is confirmed first,
naming how many Items go with it. A detachable Magazine installed in a
deleted Weapon stays, as it does when the Weapon is deleted alone. Any
number of equivalent nonstackable Items may be owned or stored together.
The world Items directory and compendium windows now redraw when an
Item's containment changes. A compendium
created mid-session is Container-aware and indexes containment without a
reload. The Container's totals with contents moved from the physical
sidebar to a summary at the top of the Contents tab, in the Inventory's
shape; the sidebar matches every other physical sheet. The two capacities
have their own labels. Gear and Containers no longer have a nickname
(Weapons and Armor keep theirs).

**Update (2026-12-08, `phase-13`): Dashboard refinement.** With Actor
derivation complete (Phases 06–12), the Dashboard reads as: identity;
Characteristics; a resource row (Mythic when present, Wounds, Fatigue,
Luck); a row of Movement, Initiative and Perceptive Range; then Quick
Use and pinned Skills & Educations beside Active Effects. Damage
Resistance left the Dashboard for the Combat tab (still fully derived; its
Combat-tab requirements are in docs/architecture.md, "Actor derivation").
The calculation-problems line sits beside the name instead of above the
page. At the default 1000 × 760 the populated Dashboard no longer scrolls
(it overflowed by 33–52 px before), and the resource row has room for a
future Energy Shields table. Other changes:
- The movement mode is now the Actor's current mode, kept available on
  every write: losing a capability while in it returns the Actor to land.
- Ordinary swimming shows Half / Full.
- The advancement pips explain their count by Race, Soldier Type,
  Template, purchases and cap.
- Active Effects lists only effectively active Effects.
- Unavailable pinned Items read depleted and say why.

**Update (2026-12-09, `phase-14`): Actor Energy Shields.** Any Item type
with `BaseItemData` can grant an Energy Shield: a stacking policy
(Exclusive, Stackable, Overshield Only), Integrity, Recharge Delay and a
signed Recharge Rate, edited as a whole from its Details tab. The PC stores
only which source is primary and each contributing source's remaining
Integrity and countdown; maxima, roles and the Overshield total are derived
(stage 11). The three shield Change targets apply to the primary only.
Shield state follows every Item operation (acquisition, activation, equip,
containment, grant chains, Race and Soldier Type selection, grant edits,
deletion, exhaustion) and Actor creation: a competing exclusive shield asks
Switch or Cancel, several candidates ask which, and losing the primary
promotes the strongest Stackable source. The Dashboard's resource row
shows Energy Shields only while protected (Integrity only beside Mythic),
with a refresh and a source-management dialog; owned Item sheets offer
"Use as primary". Round-by-round recharge, damage absorption and the
Combat tab's full shield table wait for Combat. See docs/architecture.md,
"Energy Shields".

**Update (2026-12-10, `phase-14` review): shield state integrity.** Shield
operations are now bounded by the Item writers themselves (a write and its
cascades, awaited), not a quiet-period timer, and every departure is
recorded, so a shield unequipped and re-equipped by two quick awaited
writes returns at its baseline. Shield writes are plans with expectations,
run by the inventory executor (the active GM) through its per-Actor queue;
a stale plan is refused and planned again, so two clients switching the
primary at once leave one coherent state. A decision answer applies only
to the decision shown; if things changed while the dialog was open it is
asked again, and a Cancel never turns into selecting the newcomer.
Refresh runs after pending reconciliations, with final roles and maxima.
The Dashboard's Integrity is no longer a field of the sheet's form, and
the management dialog sends only edited fields, each checked against the
value shown; a changed value is reported as a conflict and nothing is
written. The executor's accepted alpha limits apply; the remaining ones
are listed in docs/architecture.md, "Energy Shields". After re-review,
transition marks carry per-Actor event numbers, so acknowledging one
reconciliation never swallows a later transition of the same source, and
plans calculated from eligibility or resolved figures carry a snapshot of
them that the executor checks at the plan's turn: a refresh queued behind
a booster's removal refills to the new maximum, and a selection queued
behind its candidate's deletion is a conflict.

**Update (2026-12-12, `phase-15`): PC Record: Basics.** Record → Basics
is complete (see docs/architecture.md, "Basics, XP operations and
Languages", "Senses", "Open identities and Defenses"):
- **Characteristics.** Each Base Characteristic may be intentionally
  absent; a selected Race decides availability and the Mythic profile
  whole, with no fallback to the Soldier Type. Absent Characteristics
  have no value, and their dependents read as unavailable without
  diagnostics. `mythicStr`/`mythicTou`/`mythicAgi` Changes, and personal
  Mythic advancements (0–2).
- **Basics page.** One Characteristics table (Creation inputs,
  Advancement pips with purchase and refund), Race and Soldier Type
  tables, Size, Wound and Luck upgrades, Burnt Luck, Languages, Senses
  and Defenses.
- **XP operations.** Purchases and refunds of advancements, upgrades and
  Languages each write their record and ledger entry in one Actor update
  on the executor's authority, refusing a stale decision. Two clients'
  writes are serialized and both entries kept. Every other XP ledger
  append (manual entries, paid training, Ability and Education
  acquisition, Education refunds) goes through the same queue.
- **Languages** are Actor records with an INT mod + `languageLimit`
  limit; the free starting Language takes one slot (Phase 18-R ruling).
- **Senses** are authored on any Item in the Sense Builder (passive or
  selectable; vision, detection, their own Changes), chosen on Basics as
  the sensory mode, and applied to tokens' vision and Foundry 14
  detection modes (the Full detail resolution only; ranges may
  read `@perceptiveRange`). Selection and the clearing of a lost one are
  compare-and-set plans on the executor.
- **Materials and Attack Properties** on Weapons, Ammunition and attacks
  (an attack's own overriding what it inherits); condition identities on
  Effects; ammunition equivalence respects all of them. Each set reads as
  pills with one Edit control. Its dialog edits a draft and saves it
  once; an attack's set can inherit again from the same dialog (Phase 17
  review).
- **Defenses** are authored on any Item in the Defense Builder and shown
  on Basics, withdrawn with their Item. Like attack identities, they are
  prepared contracts: nothing applies them until Combat. Matching includes
  a target's named Special Rule or exposure; a stacking group keeps each
  member's own definition.

**Update (2026-12-13, `phase-16`): PC Settings.** The Settings tab is
complete (see docs/architecture.md, "PC Settings"):
- **Utility Functions.** Validate Actor opens a read-only dialog of every calculation
  problem, grouped by category, naming each one's target, detail and
  originating Item (with Open) or selected Race / Soldier Type. It follows
  the Actor while open and never writes. (A Prototype Token button was
  removed in Phase 18-R: Foundry's own header control opens it.)
- **Statistic Formula Overrides.** Per-Actor baseline formulas for Wounds,
  Fatigue, Luck, Initiative, Perceptive Range, Carry Capacity, Education
  Limit and Language Limit (`system.formulas`). An override replaces only
  the baseline: purchases (Wound upgrades, purchased and burnt Luck),
  Fatigue on Initiative, Changes, rounding and minimums still apply. A
  resolved override shows a "Custom Baseline" contribution; an invalid one
  leaves the statistic unavailable with a `statisticFormulaInvalid`
  diagnostic, never the default. Luck's maximum can now be unavailable.
- **Movement Configuration.** One dialog per group (Land with its
  traversal speeds, Climb, Swim, Fly, Burrow) authors the existing speed
  formulas, each shown with its standard calculation and current value.
  An alternate mode is made available or removed whole; removing the
  current mode returns the Actor to Land in the same write, and restoring
  one doesn't select it.
- **Vision Automation.** A world setting (on by default), an Actor
  setting (`system.automation.tokenVision`) and a per-token override
  (Inherit, System Managed, Custom Vision) on the Vision tab of Token and
  Prototype Token configuration. Custom Vision or automation off leaves a
  token's own vision and detection untouched; Senses still apply to the
  character's statistics. Placed tokens refresh when any of the three
  changes.
- **Review remediation.** Validation merges only exact repeats of a
  diagnostic record, so same-named Items' problems each keep their own
  source. A Movement save refuses to overwrite a group changed since its
  dialog opened. STR 0 keeps its zero capacity under a failing Carry
  Capacity override.
- **Later.** Spellbook declaration and management will join Settings with
  the spellcasting subsystem (no placeholder until then). Character
  creation remains a separate future workflow.

**Update (2026-12-14, `phase-17`): PC Combat.** The Combat tab is
complete as a static, read-and-manage page (see docs/architecture.md,
"PC Combat"); nothing on it rolls or spends Actions yet:
- **Combat Statistics** (Size, Reach, Initiative, Perceptive Range) and
  the Dashboard's Movement section with its mode selector, shared as one
  partial.
- **Weapons.** Equipped Weapons, each expandable into classification and
  Faction, adjustable Breakpoints with their condition, Reload Time, every
  Attack with its static projection (Test, damage, Pierce, Optimal Range
  or Reach, Special Rule pills reading `Name (X)` with each contributing
  step, the next round), a comparison of the loaded definitions' differing figures when
  several are loaded, and the compatible Magazines (the installed one
  followed by its firing order when it mixes rounds), as one left-aligned
  detail region. Each Magazine row is that Magazine's: its installation
  (Eject / Swap / Install), its own contents (Top-Up, Unload; Recharge,
  Drain) and its Workbench, so a spare is managed whatever the Weapon
  holds. A detachable Magazine's rounds change only while it's a spare,
  on Combat, its sheet and the Workbench alike; Batteries and Tanks are
  managed in place, internal storage always. Unequipped carried Weapons
  are listed compactly with Equip, or why they can't be equipped. Every
  control uses the inventory executor and its undo. An installation
  control whose Weapon holds a different Magazine than it showed is
  refused, and so is a spare's content control once that Magazine has
  been installed.
- **Natural and Other Attacks** from usable non-Weapon Items, naming their
  source.
- **Damage Resistance** by location with B, P and S columns, each
  expandable into per-source Contributions aligned across the three types
  and linking to their Items. **Armor Fitting** assigns each equipped
  Armor region to a location (Automatic or explicit), explains unmatched,
  ambiguous and overlapping regions. It saves every changed region of
  an Armor together, and writes nothing if the anatomy, the Armor or a
  changed region's assignment changed while it was open.
- **Energy Shields** with each source's role, Integrity and Delay editing,
  Use as primary, Refresh and Manage, through the coordinated shield
  writes.
- **One pill design** everywhere a label reads as a pill (Special Rules,
  overrides summaries, Languages, Training, Tags, identities, Senses,
  Defenses), after the Action editor's Special Rules pill.
- **The Action editor keeps its scroll** and focus through every render
  (its own edits, dialog saves, other clients' updates), starts a newly
  chosen tab at its top, and clamps when its content gets shorter.
- **Weapon and Faction Training** as pills with purchase and refund
  through the coordinated XP operation; Language and Faction Training
  Stamps acquire the same records by drag-and-drop.
- Physical Items gained a Faction (civilian availability is a Tag).
- Empty Natural, Other and Energy Shield sections are omitted; expansion
  survives re-renders. Combat, Basics, XP, Finances and Settings share
  one page layout in which no section shrinks; the page scrolls instead.

**Update (2026-12-22, `phase-19.9-19.10`): Healing, responses and the
functional audit.** A Healing or Other card now applies its healing, takes
its named responses and applies its damage, each from controls added to the
card and never by rewriting it (see docs/architecture.md, "Tests and Test
cards", and docs/ability-actions.md). Applying damage from both an original
card and one of its responses counts it twice: nothing records that a card
was applied.

A Conditional can carry a signed **Modifier**, authored beside its notes.
Tests, Attacks, Healing and Other uses and every kind of response offer
each one that applies as a checkbox, adding it to that one roll and naming
its source in the breakdown; one without a Modifier stays a reminder. The
player decides whether the condition holds. Numbers written in existing
notes aren't converted.

The audit of the whole Actor, Item, Action and chat surface found:

| Finding | Disposition |
|---|---|
| A use with charges but no Test and no dice couldn't publish. | Fixed; `test/e2e/apply-healing.spec.ts` (Self). |
| A use closed before its spend was written always reported a conflict when resumed. | Fixed; `pending-use.test.ts`, `test/e2e/action-use.spec.ts`. |
| A charge cost authored as a formula was checked, then spent as 0. | Fixed; `run-action.test.ts`, `test/e2e/action-use.spec.ts`. |
| A maximum authored as a formula was never evaluated, so Rest and encounter recovery restored nothing. | Fixed; `gear.test.ts`, `test/e2e/pc-sheet-dashboard.spec.ts`. |
| Damage whose Wounds update was refused outright said it might have been partly written, and closed its form. | Fixed; `apply-damage-run.test.ts`, `payload-damage.test.ts`, `test/e2e/apply-damage.spec.ts`. |
| A Self use sent its target Effects to whoever was targeted, or left them to be applied by hand. | Fixed; `spending.test.ts`, `test/e2e/apply-healing.spec.ts`. |
| A public Healing or Other card whose only target was hidden read as untargeted, so anyone could answer it or take its damage. | Fixed; `resolution.test.ts`, `test/browser/chat-action-card.spec.ts`, `test/e2e/named-responses.spec.ts`. |
| Row controls on Features, Effects and active Effects, and Add Ability and Add Trait, did nothing. | Fixed; `quick-use-context.test.ts`, `test/browser/pc-sheet-composition.spec.ts`. |
| The Status rules icons and the Miscellaneous Add controls have nothing behind them. | Deferred; disabled, saying so. |
| The Dashboard's Initiative control did nothing. | Fixed (pre-alpha stabilization): posts 1d10 + Initiative to chat, in the Test card; `test/e2e/pc-sheet-dashboard.spec.ts`. |
| An Attack fired with no token targeted offered no response and no Apply Damage. | Fixed (pre-alpha stabilization): the defender or recipient is chosen after the roll; `resolution.test.ts`, `test/regressions/sable-127-combat.spec.ts`. |
| An Item with several usable Actions can't be used from its row (Quick Use takes the first that isn't passive). | Fixed (pre-alpha stabilization): both ask which; `quick-use-context.test.ts`, `test/regressions/sable-127-combat.spec.ts`. |
| Effect durations and their formulas. | A formula is calculated for the Effect's Actor; the time left is edited by hand and nothing expires by itself. A Temporary Effect brought to 0, or switched off, is deleted. |
| Luck spent, burnt or recovered. | Manual: recorded on the Dashboard and Basics; a use spends only authored costs. |
| Encounter recovery, linked and unlinked tokens, hidden recipients, deleted sources, stale forms, double submission, resumed uses, a Characteristic of 0. | Verified; the live specs for each flow and `player-plays-session.sim.ts`, with an unlinked target's response and damage and a Test at 0 also checked by hand. |

Still deferred, as before the audit: NPC and Vehicle expansion, Combat
Tracker and clock automation, reaction history, automatic shield ticks,
primary and backup targets, four-arm coordination, weapon mods, physical
shield automation, sublocations and gear Called Shots, dropping and
retrieval, advanced Scene automation, Implantation, advanced healing and
repeated use, tracking or undoing applied cards, evaluating conditions
automatically, formula Conditionals, new target families, and configurable
Resistance damage.

The short version: the **PC sheet, the Item editors and the use of Actions
work end to end** for player characters, from authored data through derived
statistics to Tests, attacks, responses, damage and healing in chat. **NPCs
and Vehicles are still shells**, and time (rounds, durations, clocks) is
kept by hand.

Status terms used below:

- **Implemented**: works end to end in Foundry, with persistence.
- **Wireframed**: the UI and/or schema exists, but it's inert. Buttons with
  no handler, fields nothing writes, or values nothing derives.
- **Missing calculation**: the schema stores a value the rules say is
  derived, and no code derives it.
- **Not started**: neither schema nor UI exists.

---

## 1. Headline gaps

In rough order of how much they block:

1. ~~**Derivation layer is partial.**~~ The PC is fully derived
   (docs/architecture.md, "Actor derivation").
2. ~~**Core stats can't be entered.**~~ Record → Basics, Settings and the
   Dashboard author everything derivation reads.
3. ~~**Only Tests roll.**~~ Attacks, damage, opposed and named responses and
   healing all roll. Initiative rolls to chat; it isn't entered in the
   Combat Tracker.
4. ~~**No Changes engine.**~~ Changes are collected, evaluated and applied,
   with their contributions.
5. **NPC and Vehicle are placeholders.** Neither has a data model
   registered (`CONFIG.Actor.dataModels` only has `pc`). Each sheet renders a
   name input and a type label.

---

## 2. Implemented

### PC sheet structure

- Ten primary tabs (Dashboard, Record, Combat, Medical, Inventory,
  Features, Skills, Spells, Effects, Settings) and five Record sub-tabs, with
  scroll position kept across re-renders. Spells is hidden unless
  `system.spells` is populated.
- Item drag-and-drop onto the sheet: Abilities (with an XP acquisition
  prompt), Skill stamps and Education stamps (with identifier validation),
  and core same-Actor sorting.
- Biography and Notes as full-page rich text fields.

### Medical (Phase 18)

- Body Location state per anatomy source: Condition (Healthy, Broken,
  Useless, Destroyed, Lost), Bone Injury and Splinted, as each category
  takes them (a Head only Healthy, Destroyed or Lost; a Torso also a
  Bone Injury; limbs everything; a Lost part's other fields disabled but
  kept). Combat's Damage Resistance reads the condition. Nothing migrates
  pre-Phase 18 data: only disposable dev and test data predates the
  schema.
- Death is core's Dead Status, kept in the registry for the token HUD
  and the Combat Tracker. Medical shows it with Revive, and offers Mark
  Dead only on entering a lethal cause (Wounds at the Death Threshold,
  every Head or every Torso Lost or Destroyed). Either changes only the
  Status. Nothing dies automatically.
- The Bleedout, Consciousness and Respiration controls, with their
  episode rules, and eleven derived medical statistics with Changes
  targets and threshold warnings.
- Medical Effects: an urgent flag, treatment text and a Body Location
  (no longer authored on the Effect sheet since 2026-12-24; stored data and
  the Medical tab are unchanged), plus duration kinds (counted, formula, indefinite, until treated, until
  an event). Effects and the controls grant Statuses. Each Status is one
  membership with many sources, shown per source on the Dashboard and
  token HUD.
- The Medical tab: Vitals, Immediate Concerns, Body Locations, Injuries
  and Medical Effects, and Treatment and Recovery. Every control makes a
  targeted write and refuses blank or stale input. Wounds and Fatigue are
  one partial shared with the Dashboard.
- Still manual: applying recovery, timing episodes and expiring durations
  against world time, and every Status consequence.

### Phase 18-R: Actor sheet validation and remediation (2026-12-18)

Corrections from the owner's walkthrough of the whole sheet
(`.local/plans/phase-18r.md`):
- Carry Weight rounds down once, after Changes (the baseline stays
  exact). It has no Rounding row; its labels are "Mythic Strength × 5" and
  "Mythic Toughness × 5". Foundry's Roll engine was probed and not
  adopted (see docs/architecture.md, "Formulas").
- Rest (Dashboard) opens a confirmation: Natural or Assisted healing, and
  whether to restore daily Action Charges and recharge Energy Shields.
  It then applies one day's recovery. Which shields recharge (a positive
  Rate) is decided in the shield lane, at the recharge's own turn.
- XP and Finances rows delete by id, and Finance rows are appended,
  through the executor in the Actor's queue with every XP operation
  (review fix). Both ledgers have an oldest/newest view toggle; storage
  keeps creation order. XP dialogs drop the Standard Cost/Refund row.
- The Language limit is the INT modifier (the free Language takes a
  slot). Languages and Educations show the limit's breakdown over the
  whole count / limit reading.
- The Size tooltip names who supplies the base. Combat's shield controls
  read Manage, then Refresh. Medical banners put their actions beneath
  the message. Healthy clears a location's Bone Injury and splint. The
  Medical labels read "Full Recovery" and "Maximum Fatigue ÷ 2".
- The Templates table has no Active column. The duplicate Prototype
  Token button is gone. Every outlined and icon control shares one hover
  and pressed style (`control-feedback.less`). Test buttons are one width.

### Item description chat cards (Phase 19.1)

- Every Item image on the PC sheet is a button that posts that Item's
  description to chat: Dashboard (the selected Race and Soldier Type,
  active Effects), Basics composition tables, Features, Inventory, Combat,
  Effects and Medical. The Skills and Educations book buttons post the
  Actor's own record. See docs/architecture.md, "Chat: Item description
  cards".
- The card is a snapshot (name, type, image, description), collapsible
  per viewer, posted under the user's current message mode. An empty or
  secret-only description warns and posts nothing.
- The Energy Shield choice dialogs' images don't post (they're
  decisions, not the sheet).

### Tests (Phase 19.2)

- Every Characteristic on the Dashboard, every Skill and Education value,
  and the pinned Skills and Educations are Test controls. Click opens the
  Test dialog; Shift + Click rolls one Test at once with the defaults.
  See docs/architecture.md, "Tests and Test cards".
- The dialog chooses the Characteristic (from the Skill's valid ones), an
  optional Education (for an Education, the Skill or Characteristic it is
  tested with), a Difficulty (Trivial +60 to Hellish −60), a Situational
  Modifier, Apply Mythic (offsetting penalties, Mythic STR, TOU and AGI
  only), a number of Tests (1–99) with a Stacking Penalty, and the
  visibility. It shows the target and its breakdown as it changes, and
  follows the Actor while open.
- One chat message holds every Test's native 1d100 Roll and a card: Roll,
  Target and outcome with degrees for one, or totals and a table for
  several. 01 is a critical success (at least the Characteristic's modifier
  in degrees), 100 a critical failure. The card is a snapshot and renders
  the same after its sources change.
- Not yet: opposed and extended Tests, rerolls, Luck, Fatigue costs, and
  Tests from anything but the PC sheet. A Stacking Penalty is entered by
  hand; nothing infers it.

### Skills and Educations (the most complete Actor feature)

- Both are Actor records under `system.skills` and `system.educations`, not
  embedded Items. They're stamped from Skill and Education Items, or
  authored by hand through create and edit dialogs.
- Pinning (with a Dashboard "Pinned Skills & Educations" region),
  governing-Characteristic selection for Skills, target selection for
  Educations.
- XP integration matching the `.local/plan.md` handoff: training changes
  open a Record/Skip/Cancel dialog with an editable amount and append to the
  XP ledger. Education stamp acquisition, +5↔+10 changes and delete-refund
  are all wired. The cost math lives in tested pure functions
  (`trainingCostDelta`, `educationTrainingDelta`, `educationRefund`).

### Ability, Trait and Effect Items

Shared through `AbstractItemSheet`:

- **Description**, plus **Details**:
  - the Actions table, with create, edit, duplicate and delete;
  - the shared uses pool;
  - Effect Notes and Footnotes;
  - Tags (through a dialog editor) and an identifier;
  - type-specific fields: Ability XP cost, prerequisites and summary; Effect
    duration, stacking rule and delete-on-expire.
- **Changes** tab: computed and conditional Changes, with create, edit,
  duplicate and delete. Targets are chosen in a picker covering the full
  target vocabulary (`change-targets.ts`, `conditional-note-targets.ts`),
  including dynamic Skill and DR-location targets.
- **Links** tab: child and supplement grants, added by drag-and-drop.
  - On an owned Item, a drop creates the linked Item on the Actor.
  - On a world Item, a drop stores a copy in `system.grants`. The copies
    become embedded Items when the parent is added to an Actor.
  - Deleting the granter cascade-deletes its children.
  - Children start in the granter's `active` state, and toggling `active`
    on the granter propagates to them.
  - Race, Soldier Type and Template share the Links and Changes tabs
    through `CompositionItemSheet`, but have no Actions or Pinned flag.
- Identifiers are seeded batch-wide on creation, unique per Actor, with the
  Characteristic IDs reserved.

### Action editor

A separate sheet for one Action on an Item:

- Description and identifier.
- Usage:
  - activation type and cost;
  - target, range, area and duration;
  - concentration and dismissible;
  - limited uses, with separate Item-pool and Action-pool charge costs.
- Action:
  - Action type;
  - Attack: name, held, Characteristic, bonus and crit range;
  - Damage: dice, base, pierce and damage types;
  - Special Rules, each inherited, disabled or overridden;
  - Opposed Tests, including Skill stamps and a target failure effect.

An Action is used from Quick Use or its Item's row, through one dialog,
and posts one card (docs/ability-actions.md).

### Uses and recharge

- `Dos100Item.useAction()` uses an Action: through its dialog when it has
  anything to roll, choose or confirm, else spending its resources at once
  as one checked update. Costs and maxima authored as formulas are
  evaluated for the owning Actor; one that doesn't resolve refuses the use.
  The Dashboard's Quick Use asks which of several Actions to use, and a
  pinned Item whose Actions are unavailable stays listed, dimmed, with
  the reason in its tooltip.
- Encounter recharge runs on `combatStart` and `deleteCombat`, GM-only,
  with one batched update per Actor.
- The `shouldRecharge()` cascade is unit-tested.

### Effects tab and statuses

- Linked, Permanent and Temporary Effect tables, with an active toggle, a
  create button and the Dashboard's active-Effects list (Effects that are
  effectively active, so not one held off by an inactive granting Item).
- A 23-status palette registered as `CONFIG.statusEffects`, which toggles
  real Foundry statuses on and off.

### Inventory (partial)

- One Gear table for individual objects and stacks: a Quantity column
  with −/+ for stacks, carried and equipped toggles (an exhausted stack
  can't be equipped), weights, and edit, duplicate and delete, with an Add
  control that creates a blank Gear and opens it.
- An Armor table like the Weapons table: name, carried and equipped
  toggles, weights, and edit, duplicate and delete, with an Add control
  that creates a blank Armor and opens it. Protection belongs to the Armor
  sheet, and defensive use to the future Combat tab.
- Weapons, Ammunition and Magazines tables, with Ammunition quantity −/+.
  Ammunition status, Magazine installation and the Ammunition Workbench
  belong to the Combat tab (Phase 17); the Workbench also opens from a
  Weapon's sheet or a Magazine sheet's Refill. Deleting a loaded
  Magazine or internal Weapon offers Unload & Delete or Delete with
  Contents. Inventory rows drag to another Actor, and a Weapon dropped
  there is copied with its Magazine. Copying isn't transferring: gifting
  and trading aren't implemented, and gifting is to be planned as its own
  feature.
- A Containers table: root Containers, each expandable into its contents
  at any depth, with Carrying Units, weights with contents, an
  over-capacity marker, and the ordinary row controls (Delete of a
  populated Container is confirmed and deletes its contents). The type
  tables list only Items not stored in a Container. Dropping on a
  Container row stores an Item there; dropping elsewhere on the Inventory
  takes it to the top level; a Container dropped from elsewhere is copied
  with its whole contents.
- An encumbrance band display (`encumbranceBands()`, tested). It renders
  from values nothing sets, so in practice the bars are empty (§4).

### Infrastructure

- Vite build, strict TypeScript, ESLint and Prettier.
- 1272 Vitest unit tests (as of Phase 19.2).
- Two Playwright tiers: 226 browser-tier template tests, and 140
  live-Foundry tests (e2e, player simulations and the Sable-127
  regression; as of Phase 19.2), including a
  second-client race and a Phase 01 world-migration fixture.
- Three typecheck configs: `typecheck`, `typecheck:e2e` and
  `typecheck:browser`.
- Localization in `en.json`.
- A shared `PromptDialog` base for the single-answer dialogs.

---

## 3. Wireframed (UI exists, inert)

| Where | What's inert |
|---|---|
| Record → XP / Finances | Add opens a transaction dialog (type, description, whole positive amount) and the summaries derive from the ledger. There's no delete. |
| Spells | Placeholder page ("This page doesn't have any content yet"). `spellSources` is an empty tab group extension point. |
| Features | The Miscellaneous table: no such Item type, so its Add button is disabled. |
| Inventory | The Miscellaneous table renders permanently empty (no such Item type), its Add button disabled. There is no gift control; gifting is a possible future feature. |
| Effects | Each status's rules/journal icon (disabled). |
| NPC / Vehicle | Name and type label only; no schema. |

---

## 4. Missing calculation

Everything here is a stored field the rules or the code's own comments say
should be derived, with no derivation anywhere in `src/`.

### Characteristics and tests

- ~~**Characteristic `value` and `mod`.**~~ Derived from composition,
  creation points, advances, `temp` and Changes (Phase 07). The authored
  `creation` and `advances` fields exist, but no page edits them yet:
  the owner will design that page (likely Record → Basics).
- ~~**Skill `value`.**~~ Derived Test targets (Phase 11): Characteristic,
  training, Characteristic Test Changes, Fatigue, the load movement
  penalty for Movement Skills, and Skill Changes.
- ~~**Education `value`.**~~ Derived per Education (Phase 11). The
  aggregate `education.value` counts the purchased records, and
  `education.max` is 2 × INT mod + `educationLimit` Changes.
- ~~**Mythic Characteristics.**~~ Derived per axis from composition; null
  means absent.
- ~~**Calculation notices.**~~ Summarized beside the Dashboard's name and
  listed in full, by category and source, by Settings → Validate Actor
  (Phase 16).

### Resources

- ~~**Wounds, Luck and Fatigue maxima, Fatigue penalty, Initiative.**~~
  Derived (Phase 08), as is Perceptive Range. The authored Wound
  upgrades and purchased and burnt Luck have no editing control yet; that
  waits on the owner's page design.
- ~~**XP and Finances summaries.**~~ Derived from the ledgers every
  preparation (no longer stored), with `finances.carried` from physical
  accounting.

### Physical

- ~~**Movement.**~~ Derived (Phase 09). Authored formulas are evaluated
  with the safe evaluator. Settings → Movement Configuration authors the
  formulas and alternate modes (Phase 16). Sprint has no authoring
  control: its rows appear only where Sprint already exists.
- ~~**Damage Resistance.**~~ Derived per location and damage type (Phase
  10), with worn Armor fitted to the anatomy and a provisional
  highest-rating overlap preview. Still open:
  - The Medical tab authors each location's condition (`bodyState`,
    Phase 18). Combat's Armor Fitting authors `armorAssignments`
    (Phase 17).
  - Natural Armor has no authored source.
  - Layering, shields, called shots and degradation are out of scope.
- ~~**Encumbrance.**~~ Entirely derived (Phase 09): Carry Weight from STR,
  TOU and Mythic, thresholds, load, swim and flight bands, and named
  movement and swim Test penalties.

### Items and actions

- **Attack targets** (Phase 12): the static part of each Attack Test is
  derived into `actor.derivation.attacks`, and since Phase 17 projected
  with damage, Pierce, range, firing modes, Special Rules, the next round
  and Magazine and ammunition overrides, shown on the Combat tab. A
  target's inbound Changes are read in execution, and everything situational stay execution inputs (see
  docs/architecture.md, "The execution contract").
- **NPC and Vehicle preparation.** Both are still shells with no data
  model; see docs/architecture.md, "NPC and Vehicle".
- ~~**Uses maximum.**~~ `uses.formula` and charge-cost formulas are evaluated
  for the owning Actor, in use, Rest and encounter recovery.
- **Effect duration.** A Duration formula is calculated for the Actor that
  has the Effect; dice and functions are for the table to roll. Nothing
  expires an Effect by itself.
- **Recharge for `hour` and `minute`.** Rest restores the day's uses; there
  is no game-clock hook.

### Engines with no code yet

- ~~**Formula evaluation**~~ and ~~**Changes application.**~~ Built
  (docs/architecture.md, "Formulas" and "Actor derivation").
- ~~**The d100 roll-under test.**~~ Characteristic, Skill and Education
  Tests with degrees, fixed 01 and 100 criticals, Difficulty and a chat
  card (Phase 19.2). The crit threshold settings still only seed attacks.
- ~~**Attack, damage, special rules and opposed tests.**~~ Built (Phases
  19.3–19.9). Not executed: Breakpoint damage, Rail attachments and Vehicle
  Weapon Points.
- **Statuses.** They toggle, but carry no Changes and have no mechanical
  effect.

---

## 5. Deferred past the alpha

Decided in the pre-alpha stabilization; none is a defect to fix in passing.

- Stackable Weapons (a stack of grenades as one Item).
- Finding formula paths from the breakdown tooltips.
- A redesign of the Attack dialog's per-Test detail row.
- Choosing template colors.
- Filling in an Action's identifier automatically.
- Tracer timing relative to its source, and ending Effects from the combat
  tracker.
- A Flashbang's full duration: distance, minimum and order of steps, the
  partial reduction by Agility and rounding. Shield Eyes blocks the Effect
  or doesn't; the table shortens it. Polarized visors and the six-second
  fuse are likewise read from the Items' descriptions.
- Scatter of complex explosive ammunition.

Deleting templates needs nothing of ours: Foundry's Region Controls do it.

The **Short-Range Penalty** Special Rule stays. It is authored on an
Attack (`items/special-rules.ts`) and has one consumer, a melee Attack's
Test (`execution/attack-math.ts`): −10 within half the Weapon's own Reach,
and another −10 within one metre. In play only the second applies so far:
`use-context.ts` (`bandsOf`) knows the Attack's total Reach, not the
Weapon's share of it.

---

## 6. Not started

From `docs/rules-reference.md`, `.local/item_types_research.md` and the
sheet's own placeholders:

- **Actor types.** NPC schema (Bestiary Rank, XP payout), Vehicle schema
  (mobility, crew, 5-location armor and breakpoints, weapon points,
  conceal/sensor), and `companion` and `group` (both still undesigned).
- **Item types.**
  - Named in the rules reference: spell. (Race, Soldier Type and Template
    now exist; Archetype was dropped.)
  - Miscellaneous (it already has an empty Inventory table). Equipment
    and Consumables are covered by Gear; Containers exist (Phase 05).
- **Actor fields from the rules reference.** Characteristic Active and
  Advanceable flags, Natural Armor, Hardpoints, Size, Support Points,
  Blood Sugar/Strain. (Energy Shields exist since Phase 14.)
- **Luck spend and burn flows.** Luck is recorded by hand.
- **Default Skill seeding on new PCs.** Intentionally empty for now
  (`skill.ts` TODO).
- **Character creation wizard.** Explicitly post-MVP.

---

## 7. Inconsistencies and bugs found

1. ~~**Recharge skips most Action-bearing Items.**~~ Fixed:
   `rechargeUpdates()` now covers every `ACTIONS_ITEM_TYPES` Item, matching
   `useAction()`, instead of `ability` only.
2. ~~**XP totals never move.**~~ Fixed: derived from the ledger.
3. ~~**Gear Actions can't be edited from its own sheet.**~~ Fixed: Gear
   has the full shared sheet (Phase 04).
4. ~~**Finance ledger rows can't be created.**~~ Fixed: the Add dialog
   creates them, and their `id` defaults to `randomID()`.
5. **Mythic Characteristics cover only STR/TOU/AGI** in the schema, while
   `.local/project_state.md` and the race description assume all ten. If
   the three-Characteristic Mythic scope is the intended rule, the docs need
   updating, not the code. Worth confirming.

---

## 8. Suggested sequencing

The calculation and execution this section once ordered (derivation, the
d100 Test, formulas, Changes, combat execution) are built. What remains:

1. **Breadth:** the remaining Inventory Item types, and the NPC and Vehicle
   schemas.
2. **Time:** Combat Tracker rounds and turn order, durations and shield
   recharge.
