# Weapon specifications

These values describe the current local build. [Ship specifications](ship-specs.md) lists which classes carry each battery and how many mounts they have. `u` is a game distance unit. Hull damage, shield drain, module durability, and player/interceptor integrity are distinct pools.

## Torpedo weapons

These are base damage values. Projectile values are per round or pellet, and Beam values are per second of contact. Projectiles inherit the firing torpedo’s velocity. Their nominal range is the muzzle speed multiplied by the projectile lifetime.

| Weapon | Nominal range | Speed | Firing interval | Fuel | Base hull | Module | Interceptor | Shield |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Beam | 3,000 u | Instant | 0.1 s pre-aim, then continuous | 0.75 kg/s while firing | 10/s | 1.6/s | 1.55/s | 0 |
| Cannon | 6,000 u | 920 u/s | 0.56 s | 0.55 kg/shot | 5 | 2 | 1 | 5 |
| Scatter | 6,000 u | 800 u/s | 0.62 s | 0.95 kg/volley | 1 | 0.65 | 0.56 | 1 |
| Flak | 3,600 u | 950 u/s | 0.78 s | 0.85 kg/shot | 0 | 1.65 | 2.2 | 0 |

- **Beam.** Hold Space to aim for 0.1 s, then fire a continuous green beam. Releasing Space cancels the aim or stops the shot. An active shield blocks it.
- **Cannon.** A solid round travels for about 6.52 s. Cannon hits damage wreckage and can split large pieces.
- **Scatter.** Five pellets in a cross, with one central pellet. The four outer pellets are offset by about 2.7°. A full volley has up to 5 base hull damage or shield drain before misses, armor, and interception.
- **Flak.** A 36 u proximity fuse detects interceptors and a 75 u burst damages nearby interceptors. Damage falls beyond the fuse radius. Direct hits on exposed warship modules can damage those modules.

Bare-hull damage uses the target ship’s armor factor. A direct hit on a weapon or system applies module damage. A hit to an exposed non-system weak point deals 9 hull damage per point of durability actually removed. Destroying a primary module adds 14 hull damage to a larger warship or sinks a Scout outright.

## Torpedo warheads

| Warhead | Trigger | Effect |
| --- | --- | --- |
| Armor-Piercing | Arm with Space, then impact exposed hull | 85–100 base hull damage based on relative impact speed, reaching the maximum at 360 u/s. A direct module hit destroys that module. A shield blocks the impact. |
| Latch | Arm with Space, then make an aligned impact on exposed hull | 12 base hull damage before armor. An attached Latch pushes and twists the ship for up to 30 s or the remaining booster reserve, whichever is lower. One can burn per ship. |
| Smoke | Space, a shield impact, or being shot down | 900 u radius when deployed manually, 450 u on shield impact or when shot down. The cloud lasts 30 s and fades in the final 5 s. It obscures lines of sight and can pause shield recharge and drain up to 5 charge/s. |
| High-Explosive | Space to detonate | 410 u blast radius. Base values are 145 hull, 195 shield drain, and a 4.6 module damage coefficient. Range falloff and armor apply. Interceptors strictly inside the radius are destroyed if an active shield does not separate them from the blast. |
| EMI | Space or impact with a ship, shield, or interceptor | 320 u pulse and 30 s suppression. A direct shield hit shuts down the shield. An exposed pulse suppresses eligible modules within range, including weapons, the shield generator, and stern drive, as well as interceptor beams. |
| Mine | Space to deploy eight drifting mines | 3 s arming delay. A ship’s hull or shield within 140 u triggers an armed mine with a clear path. Untriggered mines detonate 90 s after deployment. Each has a 280 u blast with base hull 48, shield drain 40, module coefficient 2.4, and interceptor damage 2.4. |

High-Explosive and Mine scale damage with distance from the relevant hull or shield surface. Blast module damage is rounded down and hull damage is capped at 100 per explosion. Mines use linear falloff against interceptors. Up to five minefields and 40 mines can be active. A sixth deployment replaces the oldest remaining field. Smoke, mines, Latch burns, and EMI timers advance during flight and pause between launches.

Armor-Piercing and Latch have up to **3 s of 2× boost** on Space. Latch requires both an inward-pointing nose and a sufficiently aligned relative approach. Destroying or suppressing the stern drive makes it harder for the ship to counter Latch thrust.

### Torpedo handling by loadout

Full-tank acceleration is the initial main-engine acceleration. The same thrust accelerates the torpedo more as its fuel mass falls. The main-engine reserve assumes full normal boost with no fuel used by weapons or RCS.

| Loadout | Dry / fuel / launch mass | Integrity | Full-tank acceleration | Main-engine reserve | Pitch and yaw / roll |
| --- | ---: | ---: | ---: | ---: | ---: |
| Armor-Piercing, Latch | 42 / 90 / 132 kg | 5 | 175 u/s² | 60 s | 110°/s / 140°/s |
| Smoke, EMI, Mine | 48 / 102 / 150 kg | 6 | 145 u/s² | 45 s | 95°/s / 120°/s |
| High-Explosive | 64 / 108 / 172 kg | 8 | 105 u/s² | 30 s | 70°/s / 90°/s |
| Beam, Cannon, Scatter, Flak | 52 / 84 / 136 kg | 7 | 145 u/s² | 45 s | 95°/s / 120°/s |

An interceptor beam pulse deals 1 hull HP. Rapid Cannon rounds and Rapid Point Defense rounds deal 0.5 hull HP each to torpedoes. Every new launch starts with full hull HP.

## AI ship batteries

The range column is the configured engagement range. Burst intervals are measured between firing waves. Each mount has its own cooldown, which starts after its last shot or the end of its beam pulse. The AI can form its next salvo with other ready mounts. Ship cooldowns advance only during flight.

| Weapon | Range | Speed | Warning | Burst | Cooldown | Damage to torpedo HP / other player hull / shield |
| --- | ---: | ---: | ---: | --- | ---: | ---: |
| Rapid Cannon (Scout, Cruiser) | 6,000 u | 630 u/s | 0.90 s | 6 rounds per mount, 0.20 s apart | 2.6 s | 0.5 / 1 / 14 |
| Heavy cannon | 6,000 u | 920 u/s | 1.18 s | 3 rounds per mount, 0.26 s apart | 3.5 s | 1 / 1 / 22 |
| Frigate Scatter | 6,000 u | 800 u/s | 1.05 s | 5 pellets in one volley per mount | 3.0 s | 1 / 1 / 5 per pellet |
| Ship flak | 2,800 u, or 3,000 u on Battleship | 1,120 u/s | 1.10 s | 2 rounds per mount, 0.28 s apart, 32 u burst radius | 2.8 s | 1 / 1 / 8 |
| Ship-mounted laser | 3,000 u | Instant | 0.10 s | 0.65 s pulse | 3.8 s | 1 / 1 / 15 per beam hit |
| Rapid Point Defense | 480–1,900 u by class | 2,200 u/s | 0.60 s | 8 rounds per mount, 0.09 s apart | 1.45 s | 0.5 / 1 / 4 |
| Battleship bow beam | 6,500 u | Instant | 2.4 s | 0.80 s pulse, 18 u radius | 10 s | 3 / 3 / 65 |

- **Cruiser Rapid Cannon and Battleship heavy cannon.** Both lock their lead 0.30 s before firing and bracket the predicted path. Both start with a tight wave, widen the spread, and rotate the offsets in later waves. The outer spread scales with distance from 45 to 180 u. Cruiser bursts have six waves and Battleship bursts have three.
- **Battleship bow beam.** Tracks a single target within the limits of a 5° nose trim and 8°/s turn rate. It locks the firing line for the final 0.1 s of its 2.4 s charge. The AI can vaporize nearby wreckage in its forward shield envelope with the beam.
- **Friendly fire.** Rapid Cannon, heavy cannon, Scatter, and Rapid Point Defense shots can hit allied ships that cross their path. Ships check for allies when committing fire. Wreck-clearing shots target pieces in the forward shield envelope, with the Scout using its own clearance range.

## Playable Battleship weapons

| Weapon | Range | Timing | Base hull / module / interceptor / shield |
| --- | ---: | --- | ---: |
| Heavy cannon | 6,000 u at 920 u/s | F fires one volley from up to 8 ready mounts on the selected deck. Each fired mount reloads for 3.5 s. | 28 / 1.5 / 2 / 22 per round |
| Fixed bow beam | 6,500 u | Space charges for 2.4 s, including a 0.1 s aim lock, fires for 0.80 s, then cools for 10 s. One hit per target per pulse. | 90 / 6 / 3 / 135 per hit |
| Automatic anti-interceptor flak | 3,000 u at 1,120 u/s | 32 u fuse, 55 u burst, 1.4 s cooldown per mount. | 0 / 0 / 2.2 / 0 |
| Automatic Rapid Point Defense | Up to 720 u from the mount | Scans for incoming rounds within 1,150 u of the ship. Its intercept bolt travels at 2,200 u/s. The firing mount cools for 0.85 s. | Removes one incoming round. |
| Automatic laser interception | Up to 1,600 u from the mount | The firing turret cools for 1.2 s after its pulse. | Removes one incoming cannon round. |

## Projectile interception

| Defense | Range | What it can stop | Timing and limits |
| --- | ---: | --- | --- |
| Ship-mounted laser turrets | 1,600 u from the turret | Hostile Cannon, Rapid Cannon, or heavy cannon rounds headed for the ship | Each turret intercepts one round per 0.18 s pulse, then cools for 1.2 s. Attack and interception use the same turret timer. Stops 0 Scatter pellets. |
| Blue and red interceptor beams | 2,000 u from the fighter | Incoming player projectiles projected to threaten a ship | 0.16 s pulse and 1.35 s cooldown per fighter. Shared 1.2 s cooldown per defended ship for new shots or volleys. Across all fighters, up to 3 pellets from a single five-pellet Scatter volley can be intercepted. |
| Green Interceptor beam | 2,000 u from the fighter | Incoming enemy rounds on a collision course | One round per 0.16 s pulse and 1.35 s cooldown. Pressing Space on a ready emitter takes priority. |
| Carrier Rapid Point Defense bolt | 720 u from the Carrier center | Incoming projectiles tracked by the Carrier | Fires a 2,200 u/s bolt from one available mount. The firing mount cools for 0.36 s. Other mounts can intercept separate threats. |
| Mine defense | 750 u from the firing guard or mount | Mines | Blue guards use their defensive beam. AI ship point-defense mounts use an intercept bolt. A cleared mine produces a small effect instead of its normal blast. |

Ship and interceptor laser defenses aim for 0.1 s before firing and need a clear firing path. Interceptor offensive beams fix their firing line for 0.1 s before each 0.24 s pulse, then cool down for 2.6 s. A beam hit deals 1 player integrity or 8 shield charge when it strikes the playable Battleship’s shield.

The playable Green Interceptor shares that offensive pulse timing and uses one emitter for both modes. Each offensive hit deals 1 interceptor integrity, 8 shield charge, 8 base hull damage before armor, or 0.5 module damage depending on what the pulse hits.

## Shields and wreckage

- Shield collision, blast distance, and smoke drain follow the fitted oval shown around each ship.
- Shields recharge gradually between damaging hits. Hitting zero charge causes a 30 s overload recovery, then the shield returns fully charged. Direct EMI suppression lasts 30 s. Destroying the shield generator keeps it down for the ambush.
- Actual weapon fire opens the shield. Common projectile fire opens it for 0.22 s, and offensive beam fire holds it open during the beam. A defensive ship-laser pulse opens it for 0.18 s.
- Shields deflect wreckage and lose charge based on the size and impact speed. Exposed hull collisions can deal damage. Cannon rounds damage a wreck piece over successive hits. An applicable bow beam destroys a piece in one hit.

## Source files

[Torpedo profiles and damage](../src/flight.js) · [AI batteries and shield rules](../src/combat.js) · [Playable Battleship weapons](../src/battleship.js) · [Interceptor beams](../src/interceptor.js) · [Mines](../src/mines.js) · [Smoke](../src/smoke.js) · [Latch](../src/latch.js)
