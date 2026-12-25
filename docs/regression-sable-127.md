# Regression: Sable-127

`test/regressions/sable-127.spec.ts` builds the reference character
Sable-127 from a blank Actor, through the sheet, and checks that the result
is the character the owner built by hand: the same authored data, the same
derived values, and the same after its sheet is reopened and after the
Foundry client reloads.

## Running it

It runs with the rest of the Playwright suite, in its own project:

```bash
npx playwright test --project=regressions
```

It takes about a minute. It uses fixed world Item ids, so run repeats one
at a time (`--repeat-each=N --workers=1`). Leftover fixture world Items
(from a run that was killed outright) are removed before it starts. The
Actor it builds is found by its own id, never by name. Teardown runs in a
`finally`, whatever happened to the test, and deletes only that Actor and
the fixture world Items.

The comparison helpers have unit tests, which run with the rest of the
unit suite (`npx vitest run test/regressions`, no Foundry needed):
`test/regressions/support/semantic.test.ts`.

## How it builds the character

Everything authored on the Actor is entered through the UI, in the order
of `fixtures/sable-127/construction.ts`:

- the Actor is created from the Actors sidebar, and its Dashboard filled in;
- Items are dragged from the Items sidebar onto the sheet: the Soldier
  Type, Language Stamps, Skills, Educations, Templates, Traits (with their
  granted Items), Abilities and the armor;
- XP goes through the purchase prompts: acquisitions, Basics advancements
  and upgrades, Skill and Education training changes, Weapon and Faction
  Trainings, and the Starting XP reward from Record → XP;
- the free acquisitions' zero-value ledger entries are deleted with the
  ledger's Delete controls;
- the Security Skill record is filled in with the Skills tab's Edit dialog,
  and Lifestyle: Hunter's Change retargeted in its owned Item sheet;
- Support Points is pinned and shown in Combat from its owned Item sheet;
- current Wounds and Luck are set on the Dashboard, and the medical history
  is set and resolved with the Medical page's controls.

Foundry's document API is used only to stock the world with the standalone
Items (`fixtures/sable-127/world-items.json`), to clean up before and after,
and to read state for the assertions.

## Fixtures

`test/regressions/fixtures/sable-127/`:

- `reference.json`: the owner's "Export Data" of the original Sable-127,
  unmodified. It is only ever the expected result; nothing is built from it.
- `world-items.json`: the standalone content the original was built from,
  as the world it was built in holds it, with each Item's id kept. Templates
  and Traits keep their id when dropped, and Change sources, granted Items'
  Changes and description links name these ids, so keeping them lets those
  references resolve as they did there. Carry Weight existed only on the
  Actor; its world definition is the embedded copy without Actor state.
- `construction.ts`: the ordered construction steps, as data.
- `expected-derived.json`: every prepared value: the fields preparation
  publishes onto `actor.system`, every derivation stage, and (as
  `collected`) the projection of the collection and containment stages
  described below. It was captured once from an isolated import of
  `reference.json` into the test world, checked against the checkpoints
  below, and committed. It is never regenerated from the constructed Actor.
  Its Item ids are the reference's. A deliberate change to what preparation
  publishes is written into it by hand, from `reference.json` and the rule,
  and listed here:
  - Phase 19.2 review: each Skill's `noteTargets`, and each Education's
    tested through a Skill, gained the narrow Skill scopes after
    `skill:<identifier>` (its types, its types with its selected
    Characteristic, then `skillCharacteristic:<identifier>.<id>`), from
    each reference Skill's `type` and `characteristic`. No value changed.
  - Phase 19.10: nothing was edited. Conditional rows gained `modifier`,
    null by default, which neither the reference nor this fixture has. The
    comparison reads a row without it as null (`support/semantic.ts`, rule
    5), and any other value still fails.

## What is compared

1. Checkpoints, by value: STR 90, TOU 61, Mythic STR 7, Mythic TOU 5,
   Carry 211, Lift 633, Push 1,055, Languages 3 / 3, Natural Healing 2,
   Assisted Healing 6, Full Recovery 8 hours, primary Energy Shield maximum
   125 with Integrity 125, remaining delay 0, rate 50 and delay 2; XP earned
   20,000, spent 21,100, available −1,100, Tier 6; 30 ledger entries (1
   reward, 29 purchases); 27 embedded Items, 5 of them granted; the two
   medical control Effects.
2. The whole exported Actor (what "Export Data" writes) against
   `reference.json`, semantically.
3. Every prepared value against `expected-derived.json`, semantically.
   The collection and containment stages hold whole Item documents in
   collection order, so they are compared through a projection
   (`support/projection.ts`) of what preparation decided:
   - each Item's activation inputs (active, carried, equipped) and its
     grant relationships as collected (granting parent, children,
     supplements);
   - the Race and Soldier Type selections;
   - the effective-activation lists: contributing, usable, equipment,
     equipped Armor, pinned Items, Templates, physical Items and Actions;
   - every collected Change and Conditional Note, with its source and
     owning Item, and the collected Energy Shields, Senses and Defenses;
   - containment: each physical Item's parent and holder, Container
     children, containment diagnostics and Containers.

   For Sable that is 27 Items, all contributing and usable; Spartan-II
   selected; Broken's and Augmented's 5 children under their parents; 21
   Changes and 3 Conditional Notes; and the Compass equipped, uncontained.
4. On screen: Evasion and Aeronautics pinned on the Dashboard, Support Points
   in Quick Use, and Validate Actor reporting no problems.

All of it is asserted once the character is built, again after the sheet is
closed and reopened, and again after a full client reload.

## Combat

`test/regressions/sable-127-combat.spec.ts` puts copies of Sable-127, each
an Actor of its own, on a Scene of one-metre squares, with the equipment
the owner made for her. The dice are fixed through the suite's usual
`CONFIG.Dice.randomUniform`; what each case expects is worked out in the
spec from the authored figures and the rules. Every case builds its Actors,
tokens, ammunition, shields, Regions and cards afresh and removes them.

```bash
npx playwright test --project=regressions sable-127-combat
```

| Case | What it holds |
|---|---|
| Baseline | 35 Items; load 223.75 kg, felt 3.75; value 54.4 cR; Characteristics, Shield, Wounds, DR; Magazines A–D; pins; Combat's groups; Validate Actor; a reload |
| Rattlesnake | APHE 4D10 + 6 / P8 with no Blast; AP ×4, Tracer from Magazine D, 30 → 27 → 24; Traced, Temporary, +5 on ranged Attacks at its bearer only, replaced and not stacked, deleted when ended |
| Rattlesnake, Tracer first | Magazine D as Tracer, AP ×4: T/AP/AP, then AP/AP/T, 30 → 27 → 24; Apply Damage names each round T or AP |
| Rattlesnake, untargeted | six rounds at nobody, T/AP/AP/AP/AP/T; the defender chosen after the roll evades and takes the original damage, with no die rolled again and no round spent; a choice among several |
| Rattlesnake, mixed targets | two rounds at B and one at nobody: each row's controls cover only its own hits; a Supercombine from an untargeted card drawn beneath its hit, and not for a player once its token is hidden |
| Toothpick | the Quick Use question; 63 twice, 2D10 + 20 / P13; both defenses failed 125 → 66; Evade at 84 then Parry at 53, mixed; None, Half and Full |
| Thrown knife | 53, −10 for Dual Wielding and −5 when braced; 25% Handle Strike on both sides of its chance: 31 damage, P13 Piercing or P0 Bludgeoning, on the card and in Apply Damage; no longer carried |
| M9 Frag | 23 and Kill 46, once each; 2.5 m Scatter reviewed, moved and restored; 30 to everyone in the Blast |
| Flashbang | failed Shield Eyes blinds and deafens that recipient alone; success, Evade and plain damage don't; a reload; ended at 0 |

`fixtures/sable-127/combat-items.json` holds that equipment, read from a
copy of the owner's development world with every id kept: the 8 Items she
had that `reference.json` lacks (`actor`), the Flashbang her unlinked token
carried (`token`), and the world Ammunition and Effects those name
(`world`). Dropped: user ids, `_stats` and the record of past spends. The
rest is as authored, with these differences in the tests:

- Magazines C and D were saved empty. The spec loads them, 30 APHE and AP
  ×4, Tracer ×1, through the inventory's own refill, from loose rounds
  given to each copy. The owner later turned Magazine D's order around:
  "Rattlesnake, Tracer first" loads Tracer ×1, AP ×4 instead, and every
  other case keeps the first order.
- The knife was authored with Full Strength on both damage and Pierce. The
  rulebook gives Half on Pierce, and the owner ruled for the book: outside
  the Baseline, both its Actions use Full and Half (5 + 8 = P13).
- The Flashbang's authored delivery is On Hit with the Effect's own
  duration. That test alone, and saying so, makes it On Response Failure
  of Shield Eyes for a fixed 3 Half Actions, and carries the grenade again.
- The reference has no hit-location ranges, so a direct hit's location is
  chosen in Apply Damage, as at the table.

A response's Effects apply when the response is rolled; a hit's or
damage's, with Apply Damage. The Attack's card and a response card each
apply damage when asked: using both applies it twice, and Apply Damage
shows the current Shield and Wounds each time. A Resistance that succeeds
blocks its Effect, not the damage.

What only a drawn board shows (the preview, the two rings, hovering, the
review) has no canvas here. It was checked by hand on a real canvas.

## Normalization

`test/regressions/support/semantic.ts` normalizes both sides before
comparing, by these rules and no others:

- Generated ids become identities: an embedded Item is `<item:type:name>`,
  an XP ledger entry `<xp#position>`, a Language or Faction Training record
  key its name. They are replaced wherever they appear (including as a
  segment of a `:`-joined contribution key), so a link to the wrong record
  still differs.
- User ids become `<user>`.
- Dropped: `_stats.createdTime`, `modifiedTime`, `lastModifiedBy`,
  `exportSource` and `systemVersion` (the reference was exported on 0.0.1,
  before the version moved), each ledger entry's `realTime`, and an Effect's
  `start.time`. The last is the world clock when the Effect was made: the
  shared test world's clock has moved on, the reference world's was 0.
- Embedded Items and Effects compare by identity, not collection order.
  `contributions`, `advancementContributions`, `childItemIds`,
  `supplementItemIds` and the projection's lists compare as multisets.
  Ledger order, grant order and grant slots are compared as stored.

Normalization never merges records. These all throw a `SemanticCollision`
instead of one record silently replacing another:

- two Items of one type and name;
- two Languages or two Faction Trainings of one name;
- an id used twice (Items, ledger entries, Effects);
- an id that is also a user id;
- two keys of one object that normalize alike (for example, ownership
  granted to two users).

Nothing else is ignored: any extra or missing record fails, and a failure
lists each differing path with the expected and actual values.

## Differences found in the reference

Two parts of the original were edited on the Actor after acquisition, so the
standalone Items alone don't produce them. The regression repeats those
edits through the UI instead of changing the inputs:

- The world's Security Skill is a blank stub (Basic, no Characteristics,
  costs 0). The original's Security record is Advanced, Fieldcraft, INT,
  300 / 500 / 700.
- The world's Lifestyle: Hunter (1-5) adds +3 to WFR Tests; the original's
  copy adds +3 to the WFR Characteristic.
