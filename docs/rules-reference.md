# 100DOS Rules Reference

Living reference for the mechanical framework of the 100DOS system as implemented in Foundry VTT. Contains schema-relevant facts only — no setting-specific content. Update as implementation reveals new requirements or corrects earlier assumptions.

---

## Core Resolution Mechanic

100DOS uses a d100 percentile roll-under system. Every test resolves by rolling equal to or under a target Characteristic value. Success or failure scales in **Degrees**: one Degree per 10 points of margin between the roll and the target.

- **Critical Success**: Natural roll of 01
- **Critical Failure**: Natural roll of 100
- Difficulty modifiers apply directly to the target number, not the roll

### Rolling a Test on the PC sheet

- **Click** a Characteristic on the Dashboard, or a Skill or Education value (on Skills, or pinned on the Dashboard), to open its Test dialog. Choose the Characteristic, an Education, the Difficulty, a Situational Modifier (blank is 0), Apply Mythic where offered, and Visibility (Public, GM, Blind, Self; it opens on your current chat mode). The target updates as you go; hover, focus or tap it for its breakdown. Enter or **Roll Test** rolls; Escape or Cancel closes without rolling.
- **Shift + Click** rolls one Test straight away with the defaults, using your current chat mode.
- **Several Tests** (such as repeated Evasions): set **Tests** above 1 and enter the **Stacking Penalty** by hand (for example −10). Each Test's target is shown in order before you roll; nothing infers the penalty for you.
- The chat card shows Roll, Target and the outcome with its degrees, or totals and a table for several Tests. Hover, focus or tap a Roll or Target for its details, including the margin. Click the card's header to collapse it.

---

## Characteristics

Ten Characteristics define every character. They group into three domains but the grouping is presentational — all ten function identically in tests.

| Characteristic | Abbreviation | Domain |
|---|---|---|
| Strength | STR | Physical |
| Toughness | TOU | Physical |
| Agility | AGI | Physical |
| Warfare Range | WFR | Combat |
| Warfare Melee | WFM | Combat |
| Intellect | INT | Mental |
| Perception | PER | Mental |
| Courage | CRG | Personality |
| Charisma | CHA | Personality |
| Leadership | LDR | Personality |

Characteristics are derived values — composed from multiple inputs including base values and bonuses from equipment, augmentations, and other sources. Tests roll against the derived Characteristic, not any single input in isolation.

**Characteristic Modifier**: The tens digit of a Characteristic value (e.g., 35 → Modifier 3). Derived from the Characteristic. Damage, carry weight, and many other values key off modifiers rather than raw Characteristics.

**Mythic Characteristics**: A second layer of bonus values on top of base Characteristics (Strength, Toughness and Agility). Not universal to all character types. Some formulas use the Mythic value directly rather than as a modifier, so they are tracked separately. A character may buy up to two Mythic advancements per Mythic Characteristic it has (+1 each); Changes may raise, lower or establish one.

**Absent Characteristics**: Some character types (e.g., Sentinels, certain Forerunner creatures, Cyborgs) lack a Characteristic entirely: it is removed from calculation rather than set to zero, and anything that depends on it is unavailable rather than computed from 0. *Implemented (Phase 15)*: absence is authored in the foundation's Base Characteristics (each value present or absent). A selected Race decides which Characteristics exist, with no fallback to the Soldier Type; ordinary Changes never establish an absent Characteristic.

**Advanceable/Non-advanceable**: Not all Characteristics on all character types can be advanced. Not modeled yet; an absent Characteristic simply has no advancements to buy.

---

## Resources

Five resource types appear on actor sheets.

| Resource | Notes |
|---|---|
| **Wounds** | Current and maximum. Maximum is derived. |
| **Luck** | Current and maximum. Spending Luck is recoverable; Burning Luck is permanent — maximum decreases. Current and maximum are independent. |
| **Experience (XP)** | Total accumulated and total spent both matter independently. |
| **Credits (cR)** | Currency. |
| **Support Points (SP)** | Discrete resource consumed during play. Replenishment mechanism is setting-specific. |

**Changes and resources**: A Change never affects a resource's current value, only its maximum or another derived value. A Change targeting Luck lowers or raises maximum Luck; current Luck moves only through spending and recovery.

**Item-owned resources**: Many item types (not only abilities) carry current/maximum counters for setting-specific pools or limited-use tracking. The replenishment model is configurable per item:

- **Period-based**: Automatically replenishes on a defined trigger (per encounter, daily, per rest, etc.)
- **Charge-based**: A finite pool of charges that depletes and is not automatically refilled — spent permanently until restocked (e.g., wands)
- **Non-replenishing**: No automatic recovery; current value changes only through explicit action (e.g., Oripathy counting toward a death threshold)

---

## Medical

The system shows these figures and records state. It applies none of the consequences: the table does. (Formulas and their Changes: `docs/architecture.md`, "Medical".)

| Figure | Rule |
|---|---|
| **Death threshold** | Death at Wounds **≤** the negative of maximum Wounds. |
| **Unconsciousness** | From Wounds at or below 0, or Fatigue **≥** half maximum Fatigue. |
| **Coma** | Fatigue strictly **above** maximum Fatigue. |
| **Bleedout** | 5 Wounds per Turn by default. |
| **Breath capacity** | 2 × TOU mod Turns. |
| **Looming Death** | TOU mod + Mythic TOU Rounds. |
| **Unconscious time** | 10 − TOU mod − Mythic TOU minutes, at least 1. |
| **Natural healing** | 1 Wound per day of normal rest. |
| **Assisted healing** | TOU mod Wounds per day under Extended Medical care, replacing natural healing. |
| **Fatigue** | 1 level per hour of normal rest; 8 consecutive hours clear it. |

**Extended Medical Test.** It takes four hours. Each Degree of Success restores 2 Wounds immediately and adds 1 to the assisted daily rate while the patient rests. Both are tripled aboard a ship or at a stocked medical facility. Field treatment benefits a patient once per day. The increased rate ends at full Wounds, or on losing more than 5 Wounds in one Turn (exactly 5 does not end it).

Example: TOU mod 5 with 3 Degrees. In the field, 6 Wounds immediately and 8 per day (5 + 3). At a facility, 18 immediately and 24 per day.

**Rest.** Normal rest excludes unconsciousness and strenuous activity. A coma has its own recovery rule.

**Body Locations.** Each location has a Condition (Healthy, Broken, Useless, Destroyed or Lost), a Bone Injury (None, Fracture or Shatter) and whether it is Splinted. A Destroyed or Lost location provides no Damage Resistance; its Armor stays fitted.

---

## Actor Types

### PC

Tracks all ten Characteristics plus Mythic variants, all five resources, an extensible Skill set, acquired Abilities/Traits/Educations, Size, and a gear loadout. Also carries Natural Armor (standalone numeric value), Hardpoints by body location (see Hardpoints section), and informational text fields for physical attributes (Height, Weight — not mechanically enforced).

### NPC

Shares the Characteristic structure. Resource tracking includes Wounds, Luck (not always present), XP Payout, and Bestiary Rank (1–5, drives stat scaling). Carries a gear loadout. Also carries Natural Armor and Hardpoints by body location.

### Vehicle

Largely distinct from character actors, but will reference other actor types to represent crew and calculate certain values.

| Field Group | Fields |
|---|---|
| Mobility | Top Speed, Accelerate, Brake (all in MpT), Maneuver (evasion test modifier) |
| Crew | Crew minimum, Complement capacity, named positions |
| Armor | Five locations: Weapon, Mobility, Engine, Optics, Hull — each with independent armor rating |
| Breakpoints | Five independent tracks (WEP, MOB, ENG, OP, HUL), current and max each |
| Weapon Points | Total budget and allocated amount |
| Size | Drives grid occupation, reach, and some combat interactions |
| Weapons | Linked loadout |
| Conceal | How effectively the vehicle hides from sensors — opposes Sensor in detection tests |
| Sensor | The vehicle's ability to spot concealed vehicles — opposes Conceal in detection tests |

### companion *(planned, not yet designed)*

A persistent follower NPC linked to a specific PC. Appears in multiple settings (Ghost in Destiny, War Dog in Titanfall/Frontier, etc.). The linking mechanism and any resource-sharing behavior between a companion and its owner are undecided.

### group *(planned, not yet designed)*

Represents a party or collective entity. Intended to accommodate party-level resources (e.g., a shared Luck pool). What fields it tracks and how it relates to member actors is not yet understood well enough to design.

---

## Item Types

This list is a minimum — additional Item types will be identified during implementation. Weapons and armor are each likely to be their own Item type. Modifications represent a broad and varied category.

**Confirmed Item types:**

### race

Covers the biological baseline of a character.

Fields: Base Characteristics (all ten), Mythic Characteristics, a flag controlling whether Mythic Characteristics advance for NPCs of this race, race-granted Abilities and Educations, Tier, XP Cost.

Implemented fields: Base Characteristics, Base Mythic Characteristics, Base Size, Body Locations, Characteristic Advances, XP Cost, plus the shared Changes and child links (granted Traits). Not yet modeled: the NPC Mythic-advancement flag, granted Educations, and Tier.

Subraces are Templates layered on a Race. Castes can be Races with the right adjustments. A selected Race decides the whole Characteristic lineup and Mythic profile, absences included; with no Race, the Soldier Type supplies them. For Size and anatomy, the Race's wins when it supplies one (see docs/architecture.md, "Character composition").

### soldierType

Covers the faction or occupation framework through which a character advances.

Fields: Characteristic Advancements by tier (Simple through Mastery), faction/occupation-granted Abilities and Educations, Training (weapon training categories granted), Tier, XP Cost.

Implemented with the same fields as race, each foundational property independently optional, so a Soldier Type can be a complete foundation on its own (Mythic) or a supplement to a Race (Empires and Orders). Not yet modeled: Training, granted Educations, and Tier.

### template

Additional modifications layered on a character without establishing foundational properties: Characteristic Advances, Changes, and granted Traits. Any number may be active at once.

### ability

Fields: Name, XP Cost, Prerequisites (referenced ability names and/or other conditions), Effect description. All ability content is module-provided.

### trait

Fields: Name, Effect description. All trait content is module-provided.

### education

Fields: Name, Effect description. All education content is module-provided.

### effect

Represents a temporary or conditional modifier — a buff, debuff, spell effect, cover bonus, status effect, or similar. Carries a Changes list that is applied when the effect is active.

Effects have an active/inactive toggle that can be set manually. Optionally time-based: when a duration expires, the effect de-activates automatically. Duration tracking ties into the Foundry combat tracker and system clock.

### spell

Spells are a confirmed Item type. Fields are not yet fully specified.

---

## Undecided Item Types

**Upbringing / Environment / Lifestyle**: Character background factors present in the sourcebook. Will likely be unified under a single item type (possibly with others) and applied to the actor. Schema is undecided. Soldier Type selection does not mechanically enforce a particular Upbringing.

**Jobs** (Paranoia Station setting): A confirmed item type with fields including Description, Traits, Access Locations, PDA Programs, and Starting Equipment. No XP Cost and no Characteristic Advancements. Requires a deeper dive before implementation.

**Specialization Packs**: Bundles of granted Abilities and Skills at specified training tiers (e.g., `Athletics (Trained)`, `Camouflage (+10)`), observed as granted by certain Soldier Types or acquired independently. Whether these become a dedicated item type is undecided.

---

## Skills

Skills provide a flat bonus to the Characteristic used when rolling them. The training tier determines the size of that bonus and whether an untrained penalty applies.

| Tier | Effect |
|---|---|
| Untrained | Penalty applies (Basic: -20, Advanced: -40) |
| Trained | No penalty, no bonus |
| +10 | +10 to the governing Characteristic for that test |
| +20 | +20 to the governing Characteristic for that test |

Each skill has a governing Characteristic or set of Characteristics and a classification of Basic or Advanced. The classification determines the untrained penalty.

The system will initialize a default set of skills on new PC sheets. Additional skills can be added to accommodate any setting. No specific skill list is hardcoded — all skill content is module-provided or user-defined.

---

## Armor

Three distinct armor subsystems can coexist on the same character.

**Physical Armor**: Locational. Each body location has an independent armor rating. Standard character locations are Head, Arms, Chest, Legs. Vehicles and some character types use different location sets.

**Natural Armor**: A standalone numeric armor value tracked directly on PC and NPC actors. Not derived solely from equipped items.

**Energy Shields**: Defined by three values — Shield Integrity (total HP), Recharge Delay (rounds after last hit before recharge begins), Recharge Rate (SI restored per round). Energy shield values are provided by items rather than being an item type themselves.

---

## Advancement Costs

Purchases spend XP and are recorded in the Experience ledger; a refund returns XP the same way. Default amounts (Mythic CU1), editable at the time of purchase:

| Purchase | Default XP |
|---|---|
| Characteristic advancement, by tier (Simple … Mastery) | 200, 400, 800, 1,200, 1,600 |
| Mythic advancement, first and second | 400, 800 |
| Wound upgrade, by tier | 500 … 3,000 |
| Luck point (up to seven) | 1,500 each |
| Language | 150 |
| Weapon Training: Basic, Long Range, Melee | 150 |
| Weapon Training: Infantry, Heavy | 200 |
| Weapon Training: Launcher, Cannon | 250 |
| Weapon Training: Advanced, Ordnance | 300 |
| Faction Training | no standard price; entered at purchase |

A Characteristic's tier follows its total applied advancements, granted ones (Race, Soldier Type, Template) included, so a granted Simple advancement makes the first purchase the Intermediate tier.

---

## Languages

Every character begins with one Language free and can learn up to their Intellect Modifier more (Mythic CU1 p.9), plus any Language limit Changes. Language names are setting content: the system keeps no list.

---

## Senses

Senses are open-ended capabilities granted by Items (Keen Smell, Motion Tracker, Echolocation): the system keeps no list of named Senses. A Sense is **passive** (always working while its Item does) or **selectable** (working only while chosen as the character's one sensory mode). What can be automated is a small vocabulary: environmental vision (Darkvision, Light Amplification) and detection of creatures, of invisible creatures, or of ground-bound movement (tremor), each with or without passing through walls, and a range in metres. A Sense may also carry Changes that apply only while it works. Perceptive Range is a Test threshold, not a limit on what can be seen.

---

## Materials, Attack Properties and Defenses

**Materials and Attack Properties** are open identities (Silver, Cold Iron, Blessed) authored on Weapons and Ammunition, or on an attack itself. A melee or thrown attack uses its Weapon's; a ranged attack uses the fired round's when the Weapon takes ammunition, and otherwise has no Materials but keeps its Weapon's Attack Properties; an attack's own replaces either. Ammunition that differs only in Material is different ammunition.

**Defenses** are Item-granted Resistances, Immunities and Vulnerabilities. Each acts on one kind of event (damage, special damage, Pierce, a Special Rule, special damage effects, a condition's application, Test, duration, severity, penalties or resources, an environmental exposure, or descriptively), modifies it (multiply, add or set an amount, before or after Damage Resistance for damage), prevents it, or suppresses a Special Rule, and may apply only to events with or without given Materials, Attack Properties, damage types, Special Rules, Action types or conditions. The classification is how it reads, not what it computes. Defenses sharing a stacking identity are one rule however many sources grant them.

---

## Weapons, Reload and Training

**Attack figures** shown before a roll are static: the Test target, damage and Pierce, and range. Melee range is the character's Reach plus any additional Reach on the Weapon or attack; ranged range is the Weapon's Optimal Range, not the furthest it can shoot. A ranged attack that fires ammunition takes the installed Magazine's and the **next loaded round's** overrides; other attacks on the same Weapon (a Butt Strike) take neither. An attack that needs ammunition and has none can't be fired. A Magazine holding several kinds of round shows each kind's figures beside the others, so the player can see what a round changes (its To Hit, damage, Pierce, range or Special Rules). A damage roll never has a negative number of dice: a formula that works out below zero is shown as unavailable.

**Reload Time** (Mythic CU1 p.12), in Half Actions: the Weapon's Base Reload Time (a Magazine may adjust it), less half the AGI modifier and half the WFR modifier (each rounded down separately), at least 1. **Single Loading** loads one round per two points of AGI mod + WFR mod per Half Action, at most four.

**Weapon Training** comes in nine groups, each covering Weapon Types: Basic (pistols, knives, shotguns), Infantry (rifles, carbines, SMGs, grenades), Heavy (machine guns), Advanced (energy weapons, railguns, sprayers, beams), Launcher, Long Range (sniper rifles), Ordnance, Cannon, and Melee (melee weapons other than knives, and Physical Shields). **Faction Training** names a Faction freely; Factions are open identities, so differently written names for the same Faction are one Training. Every physical Item records its Faction, if any; whether it can be bought on the civilian market is an ordinary Tag. Training penalties aren't applied yet.

**Armor fitting.** Each protective region of worn Armor covers the one body location of the same type, side and order. Where that's unclear (no such location, or several), the player assigns it; assignments are kept per anatomy, so a character with several Races keeps each one's fitting.

---

## Hardpoints

A body-location capacity system governing how many cybernetics or integrated items can be installed at each location. Confirmed as a core system, not setting-specific.

| Location | Default Capacity |
|---|---|
| Head | 3 |
| Chest | 6 |
| Arms | 3 per arm |
| Legs | 4 per leg |

Default capacities can be adjusted — either directly or via the Changes system; the mechanism is undecided. Cybernetics are linked to a body location. When that location takes damage, the cybernetic's breakpoints take damage.

---

## Blood Sugar / Strain

Both "Blood Sugar" (observed in at least one setting) and "Strain" (observed in others) describe a mechanic tracking the cumulative biological cost of cybernetic implants against a character threshold. Whether these are mechanically identical across settings or differ in any meaningful way has not been fully verified — they are recorded here together as likely the same schema but that equivalence is not confirmed.

---

## Size Categories

Size affects reach, grid occupation, carry capacity, and some combat interactions.

| Category | Height Range |
|---|---|
| Mini | 0.1–0.5 m |
| Small | 0.51–1.4 m |
| Normal | 1.41–2.0 m |
| Large | 2.01–3.0 m |
| Huge | 3.01–3.5 m |
| Hulking | 3.51–4.0 m |
| Giant | 4.01–4.5 m |
| Immense | 4.51–6.0 m |
| Massive | 6.01–10.0 m |
| Great | 10.01–40.0 m |
| Monumental | 40.01–120.0 m |
| Colossal | 120.01–500.0 m |
| Vast | 500.01–1,000.0 m |
| Unscalable | 1,001+ m |

---

## Open Questions

**Buildings**: Not expected to be a standard actor or item type. If modeled at all, a non-placeable actor is the more likely path. Undecided.

**Ship-specific vehicle fields**: Ships observed in splatbooks carry additional fields not present on standard vehicles — Manpower (a resource), Ship Type classification (Corvette through Supercarrier), and Ship Size derived from a length/width/height sum. Whether these belong on the vehicle schema universally, as ship-subtype fields, or elsewhere is undecided.

**Weapon modification tiers**: At least one splatbook uses Standard/Variant/Unique as a tier classification on weapon modifications. Whether this is a core item field or setting-specific content is undecided.
