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

## Normalization

`test/regressions/support/semantic.ts` normalizes both sides before
comparing, by these rules and no others:

- Generated ids become identities: an embedded Item is `<item:type:name>`,
  an XP ledger entry `<xp#position>`, a Language or Faction Training record
  key its name. They are replaced wherever they appear (including as a
  segment of a `:`-joined contribution key), so a link to the wrong record
  still differs.
- User ids become `<user>`.
- Dropped: `_stats.createdTime`, `modifiedTime`, `lastModifiedBy` and
  `exportSource`, each ledger entry's `realTime`, and an Effect's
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

# Combat

`sable-127-combat.spec.ts` plays the owner's manual combat tests again:
Sable against two independent copies of herself, with the Items she was
tested with. `sable-127.canvas.ts` covers what needs a drawn Scene.

```bash
npx playwright test --no-deps --project=regressions sable-127-combat
npx playwright test --no-deps --project=regressions-canvas
```

## Fixture

`fixtures/sable-127/combat.json` holds only Items, taken from a read-only
join of the owner's development world on 2026-12-22:

- `owned`: the eight Items Sable-127 had gained since `reference.json` (four
  AR Mags, the MA5K "Rattlesnake", loose 7.62x51mm, the M1 knife
  "Toothpick", the M9 "Frag"), and the Flashbang Grenade her token held;
- `world`: what those fire and deliver (APHE, AP and Tracer rounds, Traced,
  Flashbanged) and the world's Flashbang Grenade.

Every Item, Action, Magazine and pattern id is kept. User ids, ownership,
folders, timestamps and spend ledgers were removed. Nothing else changed:
Mag A still holds its 24 rounds.

The Actor is `reference.json` with these Items added. The tests change the
following, each in `support/combat.ts`:

- **Mag C and Mag D** were empty in the world. They are filled, through the
  inventory's own Refill, with 30 APHE and with four AP then one Tracer.
- **The knife** authors its Strength in formulas. The tests use the
  Strength selectors (4 and Pierce 5, Full and Full) and check the authored
  formulas give the same.
- **The Flashbang** is simplified for the test: Flashbanged on a failed
  Shield Eyes, for a fixed three Half Actions. It is not the Flashbang rule,
  whose authored form stays in the fixture.
- **World Effects** end in Playwright's slot number so that workers don't
  collide; the deliveries and Change sources that name them follow.

Before each case the Actors, Scene, Effects, cards and any kept use are
deleted and made again. The Scene's grid is set to 1 m explicitly.

## Known behavior it records

- The Attack's own Apply Damage doesn't know a response card's was already
  used: both offer the hits, and applying both applies them twice.
- An Effect on a failed response is delivered by the response itself,
  before and apart from Apply Damage, whatever the damage.
- The −5 for throwing a [DW] knife isn't in the authored Action, so the
  test enters it as a Situational Modifier.
- A round with no Abbreviation (the owner's AP and APHE have none) reads STD
  in Apply Damage's Round column, with its name in the tooltip; the card
  names it.
