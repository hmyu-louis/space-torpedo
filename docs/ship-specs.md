# Ship specifications

These values describe the current local build. For damage, range, timing, and countermeasures by weapon, see [Weapon specifications](weapon-specs.md).

## Fleet comparison

Cruise speed depends on the mission. Sensor ranges are the configured acquisition and release thresholds. Silent torpedoes can be detected within 3,000 u. Once a torpedo uses thrust or fires, the game uses at least 7,000 u for detection, subject to cover, smoke, and sensor health.

| Class | Solo cruise | Sensor acquire / release | Incoming-round scan | Shield half-width / half-height / half-length | Shield capacity | Recharge |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Scout | 105 u/s | 5,000 / 6,000 u | 2,200 u | — | — | — |
| Frigate | 60 u/s | 5,000 / 6,000 u | 2,200 u | 260 / 165 / 390 u | 70 | 8/s |
| Carrier | 44 u/s | 8,000 / 9,000 u | 3,200 u | 425 / 240 / 660 u | 85 | 9/s |
| Cruiser | 52 u/s | 6,500 / 7,200 u | 2,800 u | 310 / 225 / 655 u | 135 | 12/s |
| Battleship | 32 u/s | 7,200 / 8,000 u | 3,200 u | 395 / 270 / 935 u | 210 | 14/s |

Shields are fitted ellipsoids that rotate with the ship. The Frigate, Cruiser, and Battleship shield centers sit 25, 38, and 50 u forward of the ship origin respectively. The Carrier shield is centered on the ship origin.

Mount counts include all installed weapons. The number in parentheses is the maximum number of eligible mounts selected together by the AI. Hull geometry and intact modules determine which mounts can fire.

| Class | Rapid Cannon | Heavy cannon | Scatter | Flak | Laser turret | Rapid Point Defense | Fixed bow beam |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Scout | 2 (1) | — | — | — | — | 2 (1) | — |
| Frigate | — | — | 10 (3) | 10 (2) | 2 (1) | 8 (3) | — |
| Carrier | — | — | — | — | — | 12 (4) | — |
| Cruiser | 16 (6) | — | — | 12 (2) | 4 (1) | 10 (3) | — |
| Battleship | — | 20 (8) | — | 16 (3) | 8 (2) | 16 (4) | 1 |

AI ships sink at 100 accumulated hull damage. The Scout also sinks when any primary module is destroyed. Armor factors below multiply the base damage of the listed attack. Weapon mounts and generators have their own durability.

| Class | Bare hull via Cannon | Scatter / Flak | Armor-Piercing impact | High-Explosive / Mine blast |
| --- | ---: | ---: | ---: | ---: |
| Scout | 0.86× | 0.86× / 0.86× | 1.00× | 1.00× |
| Frigate | 0.72× | 0.72× / 0.72× | 0.72× | 0.72× |
| Carrier | 0.56× | 0.56× / 0.56× | 0.56× | 0.56× |
| Cruiser | 0.25× | 0.12× / 0.12× | 0.42× | 0.336× |
| Battleship | 0.17× | 0.12× / 0.12× | 0.35× | 0.2695× |

## Scout

- **Missions.** Listening Post and Scout Pack. Scout Pack cruise speeds are 105, 100, and 110 u/s.
- **Weapons.** Two flank Rapid Cannons and two Rapid Point Defense mounts. Rapid Cannons fire six-round bursts. Both weapon types have 2 durability per mount. Rapid Point Defense engages within 480 u.
- **Systems.** The dorsal and belly sensors, flank cores, and prow core each have 3 durability. The backup sensor has 1. The sensor system stays online while any of its three sensor modules is online.
- **Behavior.** Its agility supports evasions at close range. For wreck clearance it uses a 300 u forward clearance range.

## Frigate

- **Missions.** Shield Break, Carrier Group, and Grand Fleet. Its cruise speed is 44 u/s in Carrier Group and 32 u/s in Grand Fleet.
- **Weapons.** Ten Scatter turrets, ten flak turrets, one laser turret per flank, and eight point-defense mounts. Scatter, flak, and laser mounts each have 3 durability. Point-defense mounts have 2 and engage within 1,300 u.
- **Systems.** Shield generator and vent manifold have 3 durability each. Shield tower, flank capacitors, and prow junction have 4 each.

## Carrier

- **Missions.** Launch Bays, Carrier Group, and Grand Fleet. It cruises at 32 u/s in Grand Fleet.
- **Weapons.** Twelve point-defense mounts with 2 durability each. Close fire reaches 1,650 u. Point defense can also intercept incoming projectiles within a 720 u ship-centered engagement range.
- **Systems.** Shield generator has 3 durability. The upper and lower bays each have 2. The upper shutter starts closed and cycles through 7 s closed and 4 s open.
- **Air wing.** Deploys with 18 blue guards and 18 red interceptors. The lower bay can replace up to eight red losses. Its first launch delay is 2.2 s and replacement launches are 1.35 s apart while it has contact, an online bay, and a vacant slot.

## Cruiser

- **Missions.** Iron Bastion, Battle Line, and Grand Fleet. It cruises at 32 u/s in the fleet missions.
- **Weapons.** Sixteen deck-mounted Rapid Cannons, twelve flak turrets, four stern lasers, and ten point-defense mounts. Up to six ready Rapid Cannons fire six rounds each, spreading their shots around the predicted path. Cannons and lasers have 4 durability, flak has 3, and point defense has 2. Point defense engages within 1,750 u.
- **Systems.** Shield generator, stern drive, command tower, and ventral coolant trunk each have 4 durability. Flank reactor vents and bow fire control each have 5. Disabling the stern drive cuts forward boost while preserving forward momentum. A destroyed drive stays offline across launches.

## Battleship

- **Missions.** Siege Line, Battle Line, and Grand Fleet. AI cruise speed is 32 u/s in all three.
- **Weapons.** Twenty heavy cannons, sixteen flak turrets, sixteen point-defense mounts, and eight laser turrets. Four lasers are near the bow and four near the stern, with one per side of each deck at both ends. The fixed centerline bow beam has its own emitter.
- **Durability.** Heavy cannon and laser mounts have 5 each, flak has 3, and point defense has 2. Point defense engages within 1,900 u. The shield generator, bow emitter, stern drive, command tower, ventral reactor, flank reactor vents, and bow fire control each have 6.
- **Behavior.** Keeps its crossing route while trimming its nose within 5° for the main beam. It tracks one target during the charge and locks its firing line for the final 0.1 s. The bow beam has first choice of eligible wreckage.

## Playable Battleship

| Integrity | Dry / fuel / launch mass | Full-tank boost acceleration | Main-engine reserve | Pitch and yaw / roll | Deployment range |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 42 | 60,000 / 18,000 / 78,000 kg | 32 u/s² | 150 s | 8°/s / 10°/s | 10,000 u from the enemy |

Uses the Battleship hull, mounts, and shield. Mouse aim and **F** fire one heavy volley from the selected deck. **Tab** switches bridges. **Space** charges and fires the fixed bow beam. Anti-interceptor flak, short-range point defense, and laser projectile interception operate automatically. The player’s integrity and weapon damage use their own rules, which are listed in the [weapon sheet](weapon-specs.md#playable-battleship-weapons).

## Carrier interceptors

| Wing | Starting count | Stations | Engagement behavior |
| --- | ---: | --- | --- |
| Blue guards | 18 | Distributed at 1,000 u around the Carrier | Patrol at 108 u/s. The pursuit gate is 1,450 u from the home ship while patrolling, with an 1,800 u leash. Guards can intercept projectiles and mines. |
| Red screen | 18 | Six groups of three at bow, stern, port, starboard, dorsal, and ventral | Each group shares a 2,400 u radius guard sphere centered 2,400 u from the Carrier. Up to three groups engage at once, with a 200 u handoff buffer. Fighters can fire outside their sphere at targets within beam range. Contact memory lasts up to 6 s. |

Each fighter has 2 integrity. Each attacks with a 2,000 u beam measured from the fighter. The [interceptor weapon stats](weapon-specs.md#projectile-interception) cover beam timings, caps, and cooldowns.

## Playable Green Interceptor

Select Green Interceptor in the garage. It shares the red and blue fighters’ 2 integrity, 10 u collision radius, 460 u/s top speed, 234°/s turn rate, and 2,000 u pulse beam. It uses the usual six-axis flight controls, with a two-second straight-line boost from rest to top speed and no fuel timer. **Space** locks the nose direction and fires the pulse after 0.1 s. The same emitter automatically aims at and intercepts threatening rounds while it is idle and ready.

Collision assist uses the RCS to brake and slide away from predicted impacts with wreckage, fighters, and ships. It can pause boost when the engine is pointed into an obstacle. The pilot controls the nose throughout the maneuver. Press **X** or use the HUD toggle to turn the assist on or off. The game saves the setting between launches.

## Training targets

Flight School uses a stationary unarmed hulk and an unarmed drone that moves laterally at 44 u/s. The hulk teaches Cannon fire, then the drone teaches leading a moving target.

## Source files

[Ship definitions](../src/ships.js) · [Shield geometry](../src/shield-shape.js) · [Mission and damage rules](../src/flight.js) · [Sensors and navigation](../src/scout.js) · [Playable Battleship](../src/battleship.js) · [Interceptor behavior](../src/interceptor.js) · [Flight School](../src/flight-school.js)
