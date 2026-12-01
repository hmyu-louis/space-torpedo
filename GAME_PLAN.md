# Space Torpedo Game Plan

You pilot the torpedo in a 3D space dogfight. Pitch into a dive beneath a warship, bank around a hull fin, and boost past an interceptor before lining up your strike. Switch between a first-person view from the torpedo’s nose and a third-person chase camera during flight. Each launch ends on contact, and a precise hit can clear a mission even when most of the ship stays intact.

The proposed first release is a single-player browser arcade game with six missions and launches that usually last 20–45 seconds. The first playable build has one Scout, one mission, two cameras, and four combinations of parts. Prove that flying around the Scout is fun in both views and that swapping a part changes the approach or the target.

## A Typical Run

1. **Read the briefing.** Inspect the target ship and selected Torpedo side by side. Drag either model or focus it and use the arrow keys to rotate independently. The first mission starts with a ready-to-fly build and puts Launch in focus.
2. **Choose a configuration.** Eight Torpedo configurations share one selector, with a built-in booster on each. The briefing stays visible while you compare.
3. **Fly the approach.** Start on a random heading with the same 8–22 u/s drift range as the wreck field. Find the ship on the HUD, then use Shift to build momentum. Rotate or translate with RCS, and hold B to counter drift before reaching the hull.
4. **Strike the ship.** Warhead configurations resolve on impact or detonation. Beam, Cannon, Scatter, and Flak fire from range. EMI creates openings for the next strike. The debrief shows cumulative damage.
5. **Refit between launches.** Pick the next configuration while enemy ships remain in the wreck zone. Keep hull damage, subsystem damage, surviving interceptors, and each ship's progress toward the exit. Pause the simulation between flights and randomize the starting position on each launch.

In a Frigate run, you can thrust below its shield shell, roll to keep the underside in view, and use an opposite burst to correct your sideways drift before hitting an exposed service bay. An early main engine burn buys distance from a pursuer and leaves more momentum to manage on the final approach.

## Flight and Controls

| Action | Desktop | Landscape touch |
| --- | --- | --- |
| Pitch | W pitches down, S pitches up, or use the mouse | To be designed with touch flight |
| Yaw | A/D or mouse | To be designed with touch flight |
| Roll | Q/E | To be designed with touch flight |
| Sideways and vertical thrust | Arrow keys, relative to the hull | To be designed with touch flight |
| Reverse thrust | Hold R | To be designed with touch flight |
| RCS brake | Hold B to cancel world-space drift | Brake button |
| Forward thrust | Hold Shift | Hold the right-side burn button |
| Attack | Space deploys Smoke or Mine, detonates High-Explosive or EMI, or fires Beam, Cannon, Scatter, or Flak | Attack button |
| Armor-Piercing | Press Space to arm. Hold Space to use the 3-second reserve at double thrust and fuel flow | To be designed with touch flight |
| Change view | C | Camera button |
| Toggle 2× camera zoom | Z | Zoom button |
| Pause or resume | Escape or pause menu | Pause button |
| Launch or confirm | Activate the focused button | Tap the button |

- **Rotation.** WASD and Q/E command pitch, yaw, and roll. The eight RCS jets create torque, and on release the attitude controller uses counter-thrust to settle the rotation. Mouse input can still command pitch and yaw, with sensitivity and an invert-Y setting.
- **Translation.** Launch at rest and retain the velocity you build while coasting. The arrow keys and reverse apply thrust along the hull’s local axes. B uses the eight-jet mixer to oppose velocity along all three axes, draws fuel from the shared tank, and stops firing translation jets at rest. Steering remains available during braking.
- **Propulsion and fuel.** Shift fires the main engine and R fires reverse RCS. Actual jet output uses fuel, including the counter-thrust that settles rotation. The main engine and the RCS draw from the same tank. Thrust and turn response increase as mass falls. The center of mass stays fixed relative to the hull. An empty tank ends the run immediately.
- **Recovery.** When the Scout’s range opens quickly, the HUD prompts you to turn and burn back toward it. A burn opposite your velocity relative to the Scout reduces the speed difference. The pilot can make another approach as long as fuel and the flight boundary allow it. Retry replenishes the fuel and starts from another ambush angle.
- **Pause.** Losing mouse capture or window focus, switching tabs, or opening the pause menu freezes flight and clears held input. Resume is deliberate. Keyboard flight stays available if mouse capture is unavailable.

### Flight Cameras and HUD

| View | What you see | How it behaves |
| --- | --- | --- |
| Third-person chase | The torpedo, its trail, and nearby hull geometry | Default for new players. Follow from a short distance behind and above, smooth camera motion, and pull the camera closer when a hull blocks the view. |
| First-person nose | A transparent cockpit HUD with peripheral flight instruments and a small aiming reticle | Anchor the camera to the nose and let players reduce camera roll. Keep the torpedo body out of this view and avoid shake or automatic zoom by default. |

Both cameras track the same torpedo pose and flight state. Project the nose marker in each view to show where the main engine would push. Show a distinct travel-direction marker when the torpedo is drifting away from its nose direction. Pin the marker to the edge when the travel direction is out of view. Switching cameras preserves the course, fuel, and target. A camera must stay readable during a climb through vertical, a full roll, or a close pass along the hull.

Show signed closing speed to the tracked ship, remaining burn time, current mass, and directional cues for off-screen threats. Label every active warship with its class and range in single-ship and fleet missions. Pin the marker to the screen edge when the ship leaves the view. The flight instruments show fore–aft, sideways, and vertical velocity relative to the hull, plus pitch and bank. The magenta cue shows where to point before a braking burn relative to the tracked ship. The brake range estimates how much distance the turn and counterburn need.

The compact radar uses a tilted plot centered on the torpedo in both camera views. Its front and rear labels stay aligned to the hull and the contacts stay visible when they move behind the pilot. Stems show displacement above and below the radar plane. Arrows show each contact’s direction of travel using its actual motion in the same frame. Draw the plot on an independent 2D canvas and refresh it about 30 times per second.

## Garage and Components

The Torpedo has one configuration slot. Each package sets booster performance, propellant, mass, maneuvering rates, and hull integrity. Cannon is the default.

| Configuration | Fuel | Fueled mass | Launch acceleration | Full burn | Pitch and yaw limit | Cannon hits to destroy |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Armor-Piercing | 90 kg | 132 kg | 175 u/s² | 60 s | 110°/s | 1 |
| Smoke | 102 kg | 150 kg | 145 u/s² | 45 s | 95°/s | 2 |
| Mine | 102 kg | 150 kg | 145 u/s² | 45 s | 95°/s | 2 |
| High-Explosive | 108 kg | 172 kg | 105 u/s² | 30 s | 70°/s | 3 |
| EMI | 102 kg | 150 kg | 145 u/s² | 45 s | 95°/s | 2 |
| Beam, Cannon, Scatter, Flak | 84 kg | 136 kg | 145 u/s² | 45 s | 95°/s | 3 |

Beam, Cannon, Scatter, and Flak weigh 52 kg dry and carry 84 kg of shared propellant. Beam deals 10 base hull damage per second within 3,000 units and uses 0.75 kg per second while firing. Cannon and Scatter fire visible rounds with a nominal range of 6,000 units. Cannon deals 5 base hull damage or shield drain per round, and Scatter deals 1 per pellet. The rounds inherit current craft velocity and retain speed and damage in flight. Recoil compensation costs 0.55 kg per Cannon shot or 0.95 kg per five-round Scatter burst. Flak fires proximity shells with a nominal range of 3,600 units and uses 0.85 kg per shot. Its 75-unit blast can catch several nearby interceptors, and direct hits can damage exposed subsystems. Flak deals zero base hull damage. Hull contact ends the run.

### Warheads

Space arms or triggers the fitted warhead. Subsystems have one to three durability points.

| Warhead | Extra effect | What it favors |
| --- | --- | --- |
| Armor-Piercing | Space arms contact damage and doubles main thrust and fuel flow for three seconds per launch. Releasing Space preserves the unused reserve. An armed hit cripples the Scout. Larger ships absorb more of the impact. | Timing a short boost through point defense and a shield opening |
| Smoke | Deploys a 30-second cloud with a 900 u manual burst or 450 u on shield impact or a damaging hit | Blocking sensors and draining shield charge for a follow-up launch |
| Mine | Lays eight mines per launch with 3 s to arm, a 140 u proximity trigger, and a timed blast after 90 s | Covering a projected route across launches |
| High-Explosive | Detonates on command within a 410-unit radius | Flexible approach geometry at lower acceleration |
| EMI | Direct shield contact suppresses the shield for 30 seconds. An exposed pulse temporarily disables individual systems within 320 units for 30 seconds. Systems outside the radius keep working. | Setting up a follow-up strike |

The garage shows the mass, booster acceleration, burn reserve, and turn rate for each configuration. The test range has a straightaway, a set of offset navigation rings above and below the launch heading, and marked dummy nodes on different faces of a practice hull. It uses the same cameras and flight code as the missions.

Show a center ring on each exposed weak point and indicate whether a target is within blast reach. A saved loadout returns on the next visit.

## Warships and Defenses

Build low-poly ships with recognizable silhouettes from above, below, and astern. Place target modules on different faces and use hull fins, outriggers, and bay openings to give the player things to bank around, dive under, and thread between. An armed Armor-Piercing hit on any hull panel clears the mission. Marked modules show durability pips so the player can plan around their warhead.

| Warship | What the player reads | What the player learns |
| --- | --- | --- |
| Scout | Dorsal and belly sensors, a core on each flank, and a prow core. The Scout turns and rolls into a dodge, then shows a main burn and RCS counterthrust as it settles | How to lead a moving target, manage closing speed, and use a different face of the hull after a miss |
| Frigate | A shield, eight point-defense mounts, ten Scatter turrets and ten flak turrets across both decks, and a laser turret on each flank | How to vary an approach and time a strike against different lock warnings |
| Carrier | Two recessed aft launch bays, a timed upper shutter, a shield, twelve point-defense mounts, and eight launched interceptors | How to reach a narrow attack angle while managing several pursuers |
| Cruiser | Reinforced hull, a shield, 16 Rapid Cannons and 12 flak turrets across both decks, four stern lasers, and ten point-defense mounts | How to manage several fire timings and expose the shield generator |
| Battleship | A fixed bow beam, a 210-point shield, 20 heavy cannons, 16 flak turrets, four bow lasers, four stern lasers, and 16 point-defense mounts | How to evade a committed bow shot and exploit its shield opening |

- **Interceptors.** The Carrier's 18 blue guards patrol at 1,000 units. Its six red squadrons of three guard the bow, stern, port, starboard, dorsal, and ventral sectors from stations 3,000 units away. One red squadron engages the player at a time inside the 1,800–4,200-unit screen. A 200-unit handoff buffer prevents rapid swaps on sector edges, and the incoming squadron inherits the last known contact. Red fighters maneuver inside their own sectors. The Carrier launches replacements into empty red slots from the lower bay. Both wings use 2,000-unit beams and can intercept incoming rounds.
- **Acquisition and main weapons.** The Scout and Frigate acquire the Torpedo within 5,000 units and lose it beyond 6,000. The Carrier acquires within 8,000 and holds contact out to 9,000. The Scout and Frigate scan for incoming rounds within 2,200 units and the Carrier within 3,200. Rounds projected to pass near the hull can trigger an evasion and let the ship acquire a shooter within its tracking reach. The Scout’s Rapid Cannon fires six rounds per burst. The Frigate’s Scatter turrets fire five rounds each out to 6,000 units, with up to three turrets per volley. Ship-mounted laser turrets reach 3,000 units. Each turret can be disabled separately.
- **Rapid Point Defense.** All ships use eight-round bursts at 2,200 u/s with visible yellow tracers. The Scout engages within 480 units, the Frigate within 1,300, and the Carrier within 1,650. Up to three Frigate mounts or four Carrier mounts fire together. They capture your drift and booster acceleration at the start of the warning and commit to that prediction for the burst. The Carrier can also use one mount at a time to intercept incoming rounds within 720 units. It needs an intact mount with a clear line to the intercept point.
- **Laser interception.** Frigate, Cruiser, and Battleship turrets can intercept cannon rounds headed for their hull or shield. An intact turret needs a clear line within 1,600 units. Each turret has one timer for both modes. It cools for 1.2 seconds after intercepting, or 3.8 seconds after an attack pulse. Other ready turrets can act during that time.
- **Flak.** The Frigate and Cruiser can each fire two flak turrets at once within 2,800 units. The turrets lock on and fire two volleys of proximity shells that can also burst at their predicted intercept point.
- **Cruiser.** Sensors acquire at 6,500 units and retain contact to 7,200. Up to six ready, unobstructed Rapid Cannons on the upper and lower decks fire six rounds each out to 6,000 units. They use the Battleship’s lead lock and spread across the predicted path. Four stern lasers cover both decks and fire one at a time after a lock warning within 3,000 units. Point defense engages within 1,750. The reinforced hull takes reduced impact, ranged, and blast damage.
- **Shields and weapons.** Working shields open during actual fire or a Carrier launch and come back up after the opening. Active shells stop all incoming attacks. Cannon and Scatter hits and nearby High-Explosive detonations drain shield charge. Smoke covering the shell surface pauses recharge and drains up to 5 charge per second. Outside Smoke, charge recovers gradually until an overload. An overloaded shield goes offline for 30 seconds of flight and returns fully charged. EMI can also suppress the shield for 30 seconds, and an exposed generator can be destroyed to keep it down for the rest of the ambush. Individual weapon mounts remain disabled when destroyed. Destroying the Carrier’s lower launch bay prevents further launches.
- **Carrier shutter.** The lower launch bay stays open. An armored shutter covers the upper bay for 7 seconds, then retracts for 4 seconds. When it is closed, shots and impacts hit the shutter and blasts cannot damage the upper bay module. The flight HUD shows the current state and time until it changes.
- **Shield gate.** Put a visible opening in a shield panel. Its edges fill during the closing warning and show the occupied space once closed. Contact with a closed segment ends the launch. Place the first shield near a visible ship landmark so the player can judge its depth from either view.
- **Turret sweep.** Draw a thin preview of the sweep, then light the active ribbon and show its width. A dive under or climb over the active space should read clearly. Contact ends the launch. Start with generous warning and recovery windows.

Pair colors with shapes and timing cues. Show fixed defense positions and initial patrol routes in the briefing model. When a mission introduces a defense, give the player room to see a full warning or get clear before a threat can make contact. The target ship and surviving escorts carry forward between launches and reset when starting a new ambush.

## Mission Progression

| Mission | Clear condition | Optional medal goal | What changes |
| --- | --- | --- | --- |
| 1. Listening Post | Destroy the Scout by disabling any primary weak point | Disable a three-point weak point or both linked belly nodes | Correct your course after the Scout dodges, or come around to attack a different face |
| 2. Shield Break | Destroy the Frigate | Disable a primary module | Time the firing opening or use EMI to expose the generator |
| 3. Launch Bays | Destroy the Carrier | Disable the upper bay during an opening | Approach while the Carrier launches interceptors and covers the bays with point defense |
| 4. Iron Bastion | Destroy the Cruiser | Disable the stern drive manifold | Evade deck cannons and stern lasers while setting up successive strikes |
| 5. Siege Line | Destroy the Battleship | Disable the bow beam emitter | Use wreckage for cover or flank the bow beam to expose the shield generator and weak points |
| 6. Scout Pack | Neutralize all three Scouts | Disable a primary weak point | Track three independently armed Scouts and switch targets with Y |
| 7. Carrier Group | Sink the Carrier and both Frigates | Disable the Carrier’s launch bay | Approach through the escort screen and manage overlapping fire |
| 8. Battle Line | Sink the Battleship and both Cruisers | Disable the Battleship’s bow beam emitter | Break through overlapping heavy batteries and manage three independent shields |
| 9. Grand Fleet | Sink the Carrier, Battleship, two Cruisers, and four Frigates | Disable the Battleship’s bow beam emitter | Approach through the Carrier’s interceptor screen and pick off escorts across a wider formation |
| Future Carrier Relay | Disable the three-point relay or both linked two-point and one-point bay nodes | Clear via the marked outer gate | Combine pursuit evasion, a shield opening, and a final approach from either side of the hull |

Every mission displays its clear condition before launch. The nine prototype missions are selectable in the garage. Torpedoes start at a clear point inside a fixed 7,000 u radius wreck zone, and the playable Battleship deploys 10,000 u from the enemy. Enemy ships enter on the inbound side and move across the wreck zone, with the remaining distance to escape on the HUD. Fleet missions continue while any ships remain inside and award a full victory only when every ship sinks. The expanded mission set can unlock in sequence, with Cruise and Pulse earned through mission clears. The test range and earlier missions remain available for comparing parts and improving medals.

### Siege Line Battleship

The Battleship is about 40% longer than the Cruiser, with a broad armored bow and a beam emitter built into the centerline. It cruises at 32 u/s and turns its nose at up to 8°/s. The long hull and slow turn give the player time to move off the firing axis, while the deck batteries cover the flanks and stern.

| Battery | Mounts | Range | Firing behavior |
| --- | --- | --- | --- |
| Bow beam | 1 fixed centerline emitter | 6,500 u | Fires within 12° of the bow. A 36 u wide beam deals 3 integrity damage on contact. |
| Heavy cannon | 20, split evenly across both decks | 6,000 u | Up to eight unobstructed mounts fire three volleys per lock. |
| Flak | 16, split evenly across both decks | 3,000 u | Up to three mounts fire proximity shells. |
| Auxiliary laser | 4 at the bow and 4 at the stern, one per side on both decks | 3,000 u | Two mounts can fire per attack lock. Laser turrets can also intercept cannon rounds. |
| Point defense | 16 around the bow, waist, and stern | 1,900 u | Up to four mounts fire together. |

Ships keep their far-side crossing route and clear wreckage only when it reaches the forward part of their shield envelope. The Scout uses a short clearance area ahead of its hull. The Battleship gives its bow beam first choice of eligible wreckage and tracks one target for the full 2.4-second charge. It trims the nose within 5° of the crossing heading, fixes the line when it fires, and checks for allies along the shot. The beam fires for 0.8 seconds and cools down for 10 seconds.

The 210-point shield recharges at 14 points per second and follows the 30-second overload and EMI rules. The exposed dorsal generator permanently drops the shield if destroyed. The bow emitter has 6 durability and permanently disables the main beam when destroyed. The ventral reactor and stern drive give a flanking torpedo exposed weak points. Cannon hits deal 4% to bare armor and normal damage to exposed subsystems. A shield-opening sortie can set up attacks on the generator, beam, or hull.

### First Mission Layout

The Scout is 72% of its original linear size and cruises at 105 units per second in Listening Post. Its two side cannons track and fire visible volleys at either craft. It makes quicker, sharper changes of course against both craft and can break across a fast Torpedo’s path even when the first approach misses. Each ambush selects a nearby weak point as the initial aim reference.

- **Dorsal route.** Add upward thrust early and check that your travel marker clears the fin. Use a downward burst when needed to adjust the approach. An armed Armor-Piercing hit on the dorsal sensor destroys the Scout.
- **Belly route.** Add downward thrust early and coast along the underside. Use the travel marker to judge the approach, and save a main burn for a line with clear space ahead. A short blast can damage both sensors if the detonation is close enough.

Tune the two routes for a first clear in roughly 20–30 seconds. Use the same map in the prototype and the first complete mission. Tune interceptor warnings and evasive play in Launch Bays. Check that a new player can describe why the routes feel different and that both cameras show enough of the ship to finish either one.

### Damage and Scoring

Resolve the first contact in order of when it happened. A defense intercept ends the attempt. A direct hull strike causes a major breach. Disabling any primary weak point destroys the Scout. If the tank empties inside a simulation step, stop at the depletion time and resolve any contact already reached. The debrief shows hull damage as a percentage alongside affected modules and depicts the blast on the face that was hit. Each retry starts with fresh ship durability.

- A clear earns 100 points. The mission’s optional goal adds 40, finishing at or under its displayed par adds 25, and finishing with at least 25% boost reserve adds 10. Medal thresholds start at 100 for Bronze, 125 for Silver, and 150 for Gold.
- A clear always advances progression. Medals reward replays, and each mission records the best score and fastest clear locally. Tune par per mission after observing successful routes. Check that a clear is possible with the starter pair on every unlocked mission and that each mission offers at least two engine and warhead combinations that feel distinct even when their winning routes overlap.
- A failed launch shows the hit location, the failure reason, and any damage. Show useful details such as “Closed shield” with the gate phase at contact, “Outer hull,” or “Command node damaged” with two of three durability points removed.

## Screens and Presentation

| Screen | What belongs there |
| --- | --- |
| Mission select | Available missions, best medal, and a direct route to the next uncleared target |
| Briefing and garage | Rotatable hull, objectives, route cues, equipped parts, and Launch. Keep them on the same screen for quick refits |
| Flight | Reticle, objective and threat cues, boost gauge, camera control, pause, and an elapsed-time clock |
| Debrief | Ship view with a marker on the face you hit, damage and clear result, medal or failure reason, and Retry, Refit, or Next |

Use low-poly hulls with a few strong silhouettes, surface markings, and light strips that give a sense of scale as they rush past. Put nearby geometry on routes where the player needs depth cues. Keep distant stars subdued so the hull and its defenses stay readable. Use short synthesized cues for launch, threat warnings, contact, and clear. Pair each warning sound with a visual cue.

Keep menus and debrief keyboard-accessible with visible focus and named controls. Offer volume, mute, camera field of view, and reduced motion. Reduced motion minimizes visual banking and removes shake, speed lines, and decorative flashes while keeping warnings legible. The first playable build targets desktop mouse and keyboard. Add landscape touch after the first mission feels good on desktop. Verify that the touch controls can steer and boost simultaneously, and keep menus usable in portrait with a rotate prompt before flight.

## Browser Implementation

Build a static site with JavaScript modules, HTML/CSS menus and HUD, and one Three.js canvas for flight, briefing, and debrief. Bundle and pin the renderer with the game. Use WebGL 2 and show a clear message if graphics initialization fails. Build the first hull and torpedo from low-poly geometry and shared materials. Run the simple flight and contact rules in game code. A backend or general-purpose physics engine would add little to this scope. [Three.js WebGLRenderer documentation](https://threejs.org/docs/pages/WebGLRenderer.html)

Request mouse capture when the player chooses Launch or Resume in mouse mode. Pause when the browser releases it. Offer keyboard flight when capture is unavailable, and leave menu navigation accessible by keyboard. [W3C Pointer Lock specification](https://w3c.github.io/pointerlock/)

The implementation can use these code boundaries.

| Area | Responsibility |
| --- | --- |
| App and UI | Mission selection, briefing, loadout, pause, debrief, and screen transitions |
| Input | Convert mouse, keyboard, and touch into pitch, yaw, roll, thrust, and camera actions. Clear held input on cancellation or focus loss |
| Flight simulation | Position, orientation, velocity, limits, pursuer and defense behavior, contact detection, damage, and objective checks |
| Rendering and sound | Shared 3D scene, two camera rigs, target projections, effects, and audio driven by simulation state and events |
| Content | Data for parts, hull and module shapes, launch poses, patrol and defense paths, subsystem links, missions, and par times |
| Persistence | Versioned local progress and settings, validation, and safe defaults when storage is unavailable |

Run gameplay at a fixed 60 updates per second and interpolate visuals at the browser’s refresh cadence. Store a quaternion for attitude and a separate world velocity. Keep camera damping, visibility, and input presentation outside the flight state. Clamp catch-up work after a long frame and reset timing when resuming.

Sum the forces and torques of the virtual jets each step. Transform the applied force into world coordinates, integrate velocity and position, and integrate rotation separately from angular velocity. Use the remaining propellant to update the mass and scale inertia with mass around the fixed center. Drive jet exhaust from the actual firing levels. The interceptor uses the torpedo’s world velocity when it predicts a path, and its patrol follows the moving Scout.

Represent the torpedo as a small sphere and the hull, modules, and hazards as simple 3D collision volumes aligned to the visible geometry. Transform each sweep endpoint through the Scout’s position and orientation at that instant. Resolve the earliest contact and transform the impact back into world space at the contact pose. Use the same orientation for the rendered ship, target markers, and line-of-sight checks. Account for relative motion on moving defenses and interceptors. Award score once at the transition to debrief.

Save unlocked parts, current build, mission records, camera preference, and settings in a versioned local record. Save at discrete events such as equipping a part or clearing a mission. Validate mission and part IDs on load. If a save is missing or damaged, use the starter loadout and first mission. Storage access errors leave the session playable and show a brief notice about progress lasting for that session.

### Performance Targets

| Metric | Initial target | How to check it |
| --- | --- | --- |
| Required initial transfer | At most 350 KB compressed to first launch, including renderer, code, styles, and the first scene | Measure a cold load on the static host |
| Full required content | At most 1 MB compressed for the six-mission release | Measure transfer across the complete mission set with an empty cache |
| Flight performance | Aim for 60 FPS on a laptop with integrated graphics and a stable 30 FPS or better on a representative landscape touch device | Record a trace through the busiest Carrier section in both views. Record the device, viewport, and render quality. |
| Rendering bounds | Start with a render scale capped at 1.5× CSS pixels, a fixed effects pool, and about 100 draw calls and 100,000 visible triangles in the busiest scene | Read renderer counters at the worst view and compare counts after repeated retries |
| Retry | Fly again in under 500 ms after selecting Retry with the game already loaded | Compare repeated transitions with browser timing marks |

Use a single star field, a few material types, and shared defense effects. Build scale and depth through lighting, close passes, and silhouette detail. Keep dynamic shadows and post-processing outside the initial rendering budget. Lower render resolution or decorative effects if the busiest mission misses its frame target. Keep warning volumes easy to read at each quality level. [Three.js guide to reducing draw calls](https://threejs.org/manual/pages/optimize-lots-of-objects.html)

## Build Milestones

| Milestone | Deliverable | Ready when |
| --- | --- | --- |
| 1. Flight prototype | Graybox Scout, six-axis flight with eight RCS jets, two engines, both cameras, and quick retry | Changing attitude preserves coasting velocity. Opposing thrust cancels drift. Both views make the nose and flight path readable. |
| 2. First complete mission | Two approaches, four build combinations, garage, damage, debrief, and medals | A new player can launch without coaching, finish in either view, and say how a part affected their attempt. |
| 3. Pursuit and mission set | One interceptor behavior, three hulls, six missions, all six parts, test range, progression, and local saves | A pursuer forces a readable evasive maneuver. The starter pair can finish each mission. Progress returns on a new visit. |
| 4. Controls and polish | Landscape touch, pause/resume, graphics, audio, and motion settings | Steering and boost work together on touch, and each defense reads at intended viewport sizes with sound off and reduced motion on. |
| 5. Release checks | Static deployment, performance measurements, and regression checks | The game opens from a cold load, the busiest mission meets the agreed performance targets, and repeated retries keep renderer resource counts stable. |

During the first playtest, ask three to five people to clear the Scout and fly the same approach in the other camera. Check a coast through a 90° rotation, a strafe after rolling, a forward burn followed by a coast, and sideways drift canceled by an opposite burst. Ask players which HUD marker guided their approach. In Launch Bays, check that a player can track several contacts, dodge a beam, and resume the approach when red interceptors break off.

Replay the same input through both views and compare position, fuel, and contact outcome. Compare the acceleration of equal-length burns at different fuel levels. Fly past the moving Scout, flip and burn back, then strike it on a return line. Test a chase camera near a hull, a first-person full roll, boost-speed contacts at bay edges, loss of pointer lock, background pause, and graphics context loss. Check mouse and keyboard on desktop Chrome, Firefox, and Safari where available. Check landscape touch and rotation on real Android and iOS devices. Run at least 20 retries while tracking geometry, effects, and held inputs.

## Design Decisions to Discuss

| Decision | Starting proposal | What a different choice would change |
| --- | --- | --- |
| Dogfight interactions | Evade interceptors and use the torpedo’s impact to clear the objective | A mid-flight ability, such as a limited electronic decoy, would add a slot or action and give the player a second way to respond to pursuit. |
| Single strike or sustained siege | One launch decides each attempt, with instant retries and fresh defense timing | A three-launch siege would carry subsystem damage forward and let the player open a route for a later strike. It needs a launch budget and inter-launch state. |

