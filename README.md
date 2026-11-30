# Space Torpedo

Take on maneuvering 3D warships with eight Torpedo configurations or a playable Battleship. Chase the Scout in **Listening Post**, face the Frigate in **Shield Break**, strike the Carrier in **Launch Bays**, take on the Cruiser in **Iron Bastion**, challenge the Battleship in **Siege Line**, hunt three Scouts in **Scout Pack**, ambush a Carrier and two Frigates in **Carrier Group**, fight a Battleship with two Cruiser escorts in **Battle Line**, or take on eight warships in **Grand Fleet**. Every craft uses six-axis flight controls. Torpedoes deploy only inside the fixed wreck zone, a sphere with a 7,000 u radius. They start with a random drift of 8–22 u/s. The playable Battleship deploys at rest 10,000 u from the enemy.

## Play locally

On Windows, double-click **Play Space Torpedo.cmd** to start the game in your default browser. It requires Node.js 22.12 or newer and installs the game dependencies on the first launch if needed.

With Node.js 22.12 or newer, run these commands from the project directory.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite in a desktop browser with WebGL 2. Choose a mission and Torpedo configuration, then launch. After each strike, loss, or abandoned launch, return to the garage to choose the next loadout. Enemy ships cross the wreck zone and escape when they reach its far edge. The HUD shows how far the tracked ship has left on its course. In fleet missions, you can keep attacking ships still in the zone after an escape. A full victory requires sinking every enemy ship. Ship damage, positions, and timers carry forward and pause between launches. Torpedoes can fly beyond the wreck zone and turn back within the larger flight area. Use the target marker and radar to find the ship before boosting. In the garage, drag either model to rotate it independently, or focus a preview and use the arrow keys. Open **Flight settings** to try mouse steering or reduce camera motion.

| Action | Control |
| --- | --- |
| Pitch nose down and up | W / S |
| Yaw left and right | A / D |
| Roll | Q / E |
| Translate left, right, up, or down relative to the torpedo | Arrow keys |
| Thrust forward with the main booster | Hold Shift |
| Apply reverse RCS thrust | Hold R |
| Brake to a stop with RCS | Hold B |
| Arm Armor-Piercing and use its 3-second double boost | Press Space to arm, hold it to use the reserve |
| Deploy Smoke or Mine, or detonate High-Explosive or EMS | Press Space |
| Fire Beam, Cannon, Scatter, or Flak | Hold Space |
| Switch warships in fleet missions | Y or click the active ship name |
| Switch between chase and nose cameras | C |
| Toggle 2× camera zoom | Z |
| Pause | Escape |

Hold Shift to build up speed. Rotating changes where the nose points while your existing velocity carries you along the same path. At 2× zoom, keyboard and mouse steering use half sensitivity. Use the arrow keys to thrust relative to the hull, then release thrust to coast. The cyan velocity marker shows where you’re traveling, even when that direction is off-screen. The navigation panel shows relative fore or aft, lateral, and vertical drift, plus pitch and bank.

The 3D radar centers on your craft in both views. Cyan diamonds mark warships, coral circles mark the red interceptor screen, and blue circles mark the inner guards. Follow each contact’s stem to the grid to see where it is ahead or behind you. A solid stem means the contact is above your flight plane, and a dashed stem means it is below. Arrows show travel direction. A circled dot or cross indicates motion toward or away from the radar’s tilted viewpoint.

About 200 pieces of wreckage drift in random directions at 8–22 u/s from the start of an ambush. Put a piece of wreckage between you and the ship to break sensor contact. Wreckage also stops rounds and beams. A torpedo gently deflects off wreckage if its relative speed toward the contact surface is 50 u/s or less. Harder impacts end the launch. Active warship shields deflect wreckage and lose charge based on the chunk's size and how fast it hits the surface. An impact that overloads a shield is deflected. With the shield down, a chunk can bounce off the exposed hull and deal armor-scaled damage. Cannon shells from either side can split large chunks or destroy smaller pieces. Sinking warships hurl light pieces outward faster than the heavy chunks. Bigger hulls leave more and larger chunks. The debris field carries over between launches.

Enemy ships hold fire when a wreck is about to hit their shield. They use cannon or point-defense rounds when projected impacts threaten their shield reserve or an exposed hull. They need a clear shot and enough time for the rounds to land before impact.

**Armor-Piercing** uses Space to arm the hull strike and double main-engine thrust and fuel use for up to three seconds per launch. The HUD shows the remaining burst time. Release Space to save the rest, and use Shift for normal boost. An armed strike anywhere on the Scout causes at least 85% hull damage and clears the mission. Larger ships absorb more of the impact and can require several strikes. **High-Explosive** detonates where you are when you press Space, and its HUD shows estimated hull damage within blast range.

**Smoke** ends the launch and leaves a drifting cloud for 30 seconds of flight. Press Space for a 900 u radius. A shield impact or the first damaging hit deploys a 450 u cloud. Smoke obscures vision and sensors on both sides. The HUD and radar show the last known positions of obscured contacts. Weapons can still fire through the cloud. The cloud’s timer pauses during refits.

**Mine** uses Space to lay eight mines in two staggered rows behind the torpedo and end the launch. They arm in 3 seconds and detonate when a warship’s shield surface or exposed hull gets within 140 u. Any surviving mine detonates 90 seconds after deployment. Each 280 u blast deals up to 48 base hull damage or drains up to 40 shield charge, with falloff. The five newest fields can carry up to 40 mines across launches, and their timers pause during refits. Ship point defense and blue guards can clear mines within 750 u when they have a clear shot. Your HUD and radar show the remaining mines.

**EMS** shuts down an active shield for 30 seconds on direct shield contact. Detonating while a shield is open or from inside it disables individual systems within 320 units for 30 seconds. A bow pulse can disable the beam emitter and nearby guns while the ship keeps maneuvering and firing from its stern. The shield generator must be in the blast to keep an exposed shield down. Press **Space** to detonate. Contact with a hull or an interceptor also triggers the pulse. Exposed interceptors within 320 units lose their beams and keep flying. Shutdown timers pause between launches.

Shielded ships identify EMS torpedoes at close range and compare their firing and intercept times with when a pulse could first reach an online system. They can risk a short shot with time to spare. As the gap closes, they hold fire to keep the shield up and may maneuver away. A torpedo inside the shield can still draw defensive fire.

Shields stay up while ships track a target. Actual weapon fire and Carrier launches briefly open the shell. Active shields stop every incoming configuration, including Armor-Piercing. Cannon and Scatter hits and nearby High-Explosive detonations drain shield charge, which gradually returns between hits. Smoke covering the shield surface pauses recharge and can drain up to 5 charge per second. At zero charge, the shield overloads and stays down for 30 seconds of flight, then returns at full charge. The HUD shows charge and the recovery countdown. Any attack that gets inside during an opening can continue toward the hull. Destroy an exposed shield generator to shut it down for the rest of the ambush.

Hold Space to fire the continuous green **Beam** at a target within 2,400 units. It deals 20 base damage per second and uses 0.75 kg of shared fuel per second. **Cannon** and **Scatter** have a 6,000-unit nominal range. Their rounds inherit your craft’s drift and retain their speed and damage in flight. Cannon uses 0.55 kg per shot for recoil compensation. Scatter fires five rounds per burst for 0.95 kg. At long range, the spread makes it harder to land multiple pellets on a small target. All three weapons can shoot down interceptors.

**Flak** has a 3,600-unit nominal range and uses 0.85 kg of fuel per shot. Shells burst if they pass within 36 units of an interceptor’s surface. The 75-unit blast falls off with distance and can hit several interceptors. Hulls and active shields block the blast. A direct hit deals light hull damage or can disable an exposed subsystem with repeated hits.

Aim Beam, Cannon, Scatter, or Flak at weapon mounts and shield generators to damage them directly. Each has its own durability. A disabled mount stays offline for the rest of the ambush. Disabling a primary weak point on an armored ship adds to its hull damage.

The magenta X points opposite your velocity relative to the Scout. Aim the nose at it and thrust forward to brake, or use reverse RCS when facing along the closing direction. **Brake range** estimates how much distance you’ll close while turning and thrusting at your current mass. Start braking before target range drops below that estimate. The range clears when you stop closing.

Hold B to fire RCS against your current drift in all three axes, regardless of where the nose points. B takes priority over other translation controls and consumes propellant while the jets fire. It cancels your own world-space velocity, so the Scout can still move away from you after you stop.

The Scout and Frigate acquire you within 5,000 units and keep tracking you out to 6,000, the reach of the Scout’s cannons and the Frigate’s Scatter turrets. The Carrier acquires you within 8,000 units and keeps tracking you out to 9,000. The Cruiser acquires you within 6,500 units and keeps tracking you out to 7,200. Warships can also detect incoming Cannon, Scatter, and Flak rounds and maneuver to evade them. If you are within their tracking reach when they spot your rounds, they can acquire you and respond.

The Scout’s point defense engages within 480 units. The Frigate has eight mounts and engages within 1,300 units, with up to three mounts firing together. The Carrier has twelve mounts and engages within 1,650 units, with up to four firing together. The Cruiser has ten mounts and engages within 1,750 units, with up to three firing together. The faster bursts lead your current drift and boost. Change your drift when the HUD announces the lock.

The Frigate has ten Scatter turrets and ten flak turrets across its upper and lower decks. Each Scatter turret fires a five-round spread out to 6,000 units, with up to three turrets per volley. Up to two flak turrets fire proximity shells within 2,800 units. Its starboard Beam turret fires a short red burst within 2,400 units. Watch for each battery’s lock warning and change your drift before it fires. The shield generator is on the dorsal deck.

The Carrier cruises at 44 units per second. Its point defense can shoot down incoming rounds one at a time within 720 units. Line up from astern to hit either recessed bay. The upper shutter opens for 4 seconds each cycle. Sixteen red interceptors start at a radius of 4,000 units, each patrolling its own sector. Up to two nearby fighters can engage a torpedo within the outer defense band. They return to their sectors when the target leaves the band or gets too far from their stations. The lower bay can launch eight replacements into vacant sectors. Destroying it stops those launches.

The red screen and blue guards can use their beams to shoot down incoming rounds. Fighters with a clear shot can intercept up to three rounds from the same Scatter burst. Smoke can block their line of sight, and EMS disables affected fighters’ beams for 30 seconds of flight.

Eight blue guards start on patrol. They can leave station to pursue contacts within 1,450 units of the ship they guard and return at the 1,800-unit patrol limit. They can also fire from their patrol area at contacts within beam range. In Carrier Group, two guards patrol each Frigate and four patrol the Carrier. Interceptors switch to a surviving warship if theirs sinks. Both wings use a 2,000-unit beam that shows its fixed firing line for 0.8 seconds before firing and deals one integrity damage per burst. Wreckage, shields, and hulls can block the beam. A direct collision destroys both craft.

Both wings can use a quick beam pulse to destroy one incoming Cannon, Scatter, or Flak round within 2,000 units if they have a clear shot and the round is headed for a surviving warship. Fighters covering the same warship share a 1.2-second interception cooldown. Each fighter’s beam also cools for 1.35 seconds after its own pulse.

The Cruiser cruises at 52 units per second. Each deck carries eight heavy cannons and six flak turrets. Up to six heavy mounts with a clear shot fire three volleys out to 6,000 units. Within 2,800 units, up to two flak turrets at a time fire shells that burst near your Torpedo or at the predicted intercept point. Change your drift when the flak locks on. Both kinds of mount can be disabled individually. Two stern lasers cover upper and lower approaches out to 3,000 units, with one firing per lock. The reinforced hull takes 6% damage per Cannon hit and 1% per Flak shell or Scatter pellet. Direct hits on exposed weak points and subsystems use their normal damage.

The Battleship’s bow beam reaches 6,500 units, deals 3 integrity damage, and opens the ship’s shield as it fires. The HUD shows the 2.4-second charge, including a fixed firing line for the last 1.6 seconds. Strafe out of the line or take cover behind wreckage. The bow emitter and dorsal shield generator can each be destroyed. The Battleship also carries 20 heavy cannons, 16 flak turrets, four aft lasers, and 16 point-defense mounts.

In **Scout Pack**, three Scouts track, dodge, and fire independently. A Scout that crosses another Scout’s line of fire can take hull or subsystem damage from its cannon and point-defense rounds. The HUD identifies the two ships involved. Press **Y** to switch which ship you track. All active Scouts appear on the radar. Damage and neutralized ships carry forward between torpedo launches, and the mission clears when all three are neutralized.

In **Carrier Group**, two Frigates screen a shielded Carrier with Scatter, flak, beams, and point defense. Each ship has its own shield and destructible systems. The Carrier launches interceptors, and those already in flight can keep fighting after it sinks. Sink all three warships to clear the mission. Damage and wreckage carry forward through refits.

In **Battle Line**, two shielded Cruisers flank the Battleship and bring their heavy cannons, flak, point defense, and stern lasers. The Battleship’s bow-beam warning stays visible while you target either escort. Heavy cannon rounds can cause friendly fire. Sink all three ships to clear the mission.

In **Grand Fleet**, a Battleship covers the bow, two Cruisers guard the flanks, and four Frigates screen the Carrier. The Cruiser batteries carry sixteen heavy cannons each. Each Frigate carries ten Scatter and ten flak turrets. The Carrier deploys the sixteen-fighter red screen, and the eight blue guards are divided between the Carrier and its Frigates. Ships space their opening ranged volleys one second apart. Switch targets with **Y** and sink all eight warships. Damage and wreckage carry forward between launches.

Fleet batteries recheck their firing lines before every shot. They account for allied hulls, shields, and movement along the shell’s full flight path. They also check Scatter pellets and allow clearance for flak bursts. When an ally crosses a beam’s firing line, the battery holds or cuts the beam. Shells already in flight can still hit an ally that changes course.

## Playable Battleship

Select **Battleship** in the garage to deploy a shielded capital ship. It approaches from a random direction at 10,000 units, starts facing the fleet, and opens on the **upper bridge**. The mouse moves the gunsight while the keyboard steers the ship. Press **Tab** to switch between the upper and lower bridges and their gun banks. Press **C** for the chase camera. The heavier hull turns slowly and keeps its momentum until you counter it with thrust.

Press **Y** to switch the tracked ship in fleet missions. Aim the center gunsight with the mouse and press **F** to fire one volley from up to eight heavy cannons on the active deck. The shells reach 6,000 units, so lead moving targets by hand. Press **Space** to charge the bow beam for 2.4 seconds, then fire along the ship’s heading up to 6,500 units. Flak and point defense automatically engage interceptors and incoming shells. The ship’s shield opens while weapons fire.

The Battleship’s shield starts at full charge with a 925-unit radius, 210 charge capacity, and a recharge rate of 14 charge per second. A light-blue mist marks the active shield in both cameras. Enemy beams stop at the shell and drain its charge. An overload drops it for 30 seconds, after which it returns fully charged. Losing the shield generator keeps it down for the rest of that deployment. The HUD shows your shield charge and recovery status.

## Torpedo configurations

| Configuration | Fuel | Fueled mass | Launch acceleration | Full burn | Pitch and yaw limit | Cannon hits to destroy |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Armor-Piercing | 90 kg | 132 kg | 175 u/s² | 60 s | 110°/s | 1 |
| Smoke | 102 kg | 150 kg | 145 u/s² | 45 s | 95°/s | 2 |
| Mine | 102 kg | 150 kg | 145 u/s² | 45 s | 95°/s | 2 |
| High-Explosive | 108 kg | 172 kg | 105 u/s² | 30 s | 70°/s | 3 |
| EMS | 102 kg | 150 kg | 145 u/s² | 45 s | 95°/s | 2 |
| Beam, Cannon, Scatter, Flak | 84 kg | 136 kg | 145 u/s² | 45 s | 95°/s | 3 |

Every configuration includes a built-in booster. The fuel display shows the remaining booster burn time at its normal rate. Translation, rotation, automatic rotational damping, and weapon fire all draw from the same tank. Thrust and turns become more responsive as mass falls, and an empty tank ends the current launch. The flight clock shows cumulative time in flight. Enemy movement determines how long the ambush lasts.

## Build

```sh
npm run build
npm run preview
```

The production build goes in `dist/` and can be served by a static host. The browser saves your current loadout, selected mission, and best runs. Torpedo and Battleship runs have separate mission records. Ambushes that deploy both use the Mixed craft record, and any earlier combined record appears under its own label.
