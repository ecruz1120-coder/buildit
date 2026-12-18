# Fleet Wars

A single-player real-time strategy game for desktop browsers: the Rajian–Helian war from the pre-war years around 2210 RSY to 2930, on a procedurally generated 3D theater of 35 fronts around the Void Rift.

The design spec is [`docs/fleet-wars-spec.md`](docs/fleet-wars-spec.md); the technology chains are in [`docs/Fleet_Wars_Rajian_and_Helian_Tech_Trees.docx`](docs/Fleet_Wars_Rajian_and_Helian_Tech_Trees.docx). The build follows the spec's eleven milestones, one at a time.

## Status: milestone 11 of 11 — finish

Milestone 11 finishes the game. Games are saved to the browser's IndexedDB as a full snapshot of the simulation: Ctrl+S or the SAVE button takes a slot of its own (up to 12), an autosave is written every 5 in-game years and when you leave for the menu, and the start screen lists the saves to load or delete. A loaded game continues exactly as the saved one would have. A first game opens with the tutorial, a guided session in the pre-war years in the spec's eight parts: the camera, selecting and orders; the clocks and speed; the recon ship and scouting; a nest cleared and the world held; one building of each path; research; a fleet formed, its doctrine, auto and manual; a first skirmish and repairs. Each step finishes when you have done it, and the tutorial can be skipped. The Fleet Academy on the start screen teaches strategy and tactics in eight lessons: which craft counters which, holding a choke point, when to skip a system, orbital backing and infiltration, fleet morale and distance, handling a Quicksilver Lepidex swarm, running fronts with auto fleets, and when to retreat. Each lesson sets out a situation and two plans; **Run it** plays a plan out by the game's own rules in a moment, **Play it** opens the scenario in the theater with that plan in place. Sound is synthesized in the browser: battle and ground alarms, orders, selections, clicks, saves, a lesson's verdict and a low ambient drone, with M or the SND button to mute. A balance pass opens the Astrovalent fronts to the AI and keeps Phase 1's full fleet ceiling from the start. Milestones 1 to 10 are below it.

**Interface pass.** The map screen is laid out as one frame: fleets and the legend in a left column, reports and orders in a right column, and the selection panel, notices and tutorial in the centre between them, each bounded by its space and scrolling inside it; the selection panel stops at about 42% of the screen height so the middle of the map stays clickable. The top bar is a three-column grid: the clock and speed buttons can no longer slide under the stockpile readouts, and the date is never cut. Full-screen views (research, war room, designer, a system, a battle) are opaque and hide the map panels underneath. Map labels never draw over the interface, and fleet names join the label declutter so names do not pile on each other. Short screens get a foldable legend, a scrolling start screen with Take command pinned in view, and a scrolling Controls overlay. `npm run audit:ui` checks this at four screen sizes, top bar included.

| Built in milestone 11 | Where |
| --- | --- |
| Save format: a versioned snapshot of every system, shared data by path, the map as its changes from a fresh map, random generators by state, classes by registered name | `src/sim/snapshot.ts`, `src/sim/rng.ts` |
| One world object, built and stepped in a fixed order; save and load | `src/sim/world.ts` |
| IndexedDB store, the saved-games list, Ctrl+S, the SAVE button, autosave every 5 years and on leaving | `src/ui/saveStore.ts`, `src/ui/start.ts`, `src/ui/hud.ts`, `src/main.ts` |
| The tutorial: steps, texts, what finishes each, the training detachment and exercise aggressors | `data/game.json`, `src/sim/tutorial.ts`, `src/ui/tutorialView.ts` |
| The Fleet Academy: eight lessons, their scenarios, two plans each, the verdict | `data/game.json`, `src/sim/academy.ts`, `src/ui/academyView.ts` |
| Sound: cue voices, the ambient bed, mute | `data/game.json`, `src/ui/sound.ts` |
| Balance: the AI expands into Astrovalent fronts, builds dropships for its expanders, ferries infiltrators; Phase 1's five fleets open at every rank | `src/sim/enemyAI.ts`, `src/sim/autonomy.ts`, `src/sim/research.ts`, `data/ai.json`, `data/tech.json` |
| Data checks for saves, the tutorial, the Academy and sound | `src/data/load.ts` (`checkGameData`) |

### Milestone 10 — campaign

Milestone 10 gives the war its story. The game opens in the pre-war: both empires chart, settle and research with no enemy in sight. First contact comes when their forces first meet, no sooner than 20 years in, or in 2248 at the latest with the loss of the RSS Valor, fought where the two met. From there the war runs through fourteen acts in five phases, P1A1 to the Final Armada, each with three to five objectives that pay experience and reputation. An act ends at its last year, or earlier when its objectives are done and you advance from the war room (C). The act sets the tech tier and the story year for both sides, so advancing early opens hulls, story gates and anchor battles sooner. Ten anchor battles fire at their year and front with forces of their own: the Valor, Fleet C against the mothership, Nareth-6, Hollow Reach, the Silent Veil, the defense of Rajia Prime, Valor's Revenge, the Void Rift, Void's Deception and the Final Armada, where the Kundalians show themselves. Won battles fill the homeworld-intel meter; full, and from Phase 3, the enemy homeworld appears. Before Phase 3 no homeworld can be attacked and empire morale holds at 20%. The fleet ceiling is enforced on ships ordered, fleets joined and fleets split off, and rises act by act. From Phase 3 the war is won by holding the enemy homeworld five years, by breaking the enemy's morale, or by holding all nine lane keys and 25 fronts; otherwise the Kundalians impose the Treaty of Dalit in 2930, graded by fronts, lanes and morale.

| Built in milestone 10 | Where |
| --- | --- |
| The acts, objectives, anchor battles, intel, no-knockout rule, victory conditions and the treaty's grading | `data/acts.json`, `src/data/load.ts` (`checkActsData`) |
| The campaign: first contact, acts and story year, objectives, anchors, intel, homeworld location, victory and the treaty | `src/sim/campaign.ts` |
| Story phase and year for tech tiers, hull dates and story gates; the act-by-act fleet ceiling and "30 ships of any kind" | `src/sim/economy.ts`, `src/sim/research.ts`, `data/tech.json` |
| Hooks: no homeworld entry before Phase 3, the merge cap, the fleet-count cap, the morale floor, the enemy homeworld hidden until located | `src/sim/forces.ts`, `src/sim/morale.ts`, `src/sim/fog.ts` |
| The war room (C), the act in the top bar, campaign reports and the end-of-war screen | `src/ui/campaignView.ts`, `src/ui/hud.ts`, `src/ui/command.ts`, `src/main.ts` |
| The enemy AI keeps to the campaign: no homeworld targets before Phase 3, reinforcements that the ceiling turns back stay a fleet of their own | `src/sim/enemyAI.ts`, `src/sim/autonomy.ts` |

### Milestone 9 — enemy AI

Milestone 9 puts the other empire in the hands of an AI that plays under the player's rules: the same economy, the same fog, the same orders and the same fleet automation. A strategic layer scores fronts by yield, lane-key status and threat and gives each fleet a job: defend, attack, raid or expand. An economic layer follows a build order, keeps upkeep under income, builds to its personality's ship mix under the fleet ceiling, researches, upgrades, founds outposts, clears nests and draws on influence. A tactical layer focuses fire, forms escorts, screens and suppression groups and breaks off below its threshold. The Helians raid along the lanes, mass on one front at a time and raise interdiction fields over the lane keys they hold. The Rajians fortify, wait cloaked in ambush at their keys and fold onto quiet deep-space fronts. Easy plays the safe game. Medium mirrors the player and burns slowly, never going for the homeworld. Hard sets out to eradicate the player: it plans fifteen fronts ahead, spends whole fleets on choke points and reads the player profile, which is recorded from the first launch and kept in the browser between games. Cloaking and interdiction fields are open to the player too.

| Built in milestone 9 | Where |
| --- | --- |
| Difficulties, personalities, scoring, build orders, ship mixes, tactics, covert operations and the profile's counters, every number proposed | `data/ai.json`, `src/data/load.ts` (`checkAiData`) |
| Cloaking (Rajian, after Early cloaking) and gravitic interdiction fields (Helian, after Gravitic warp interdiction) | `src/sim/covert.ts`; hooks in `src/sim/forces.ts` and `src/sim/battle.ts` |
| The enemy AI: strategic, economic and tactical layers, the three difficulties and the two personalities | `src/sim/enemyAI.ts` |
| The player profile (lanes, ships, formations, doctrines, first attack, reactions to defeat, this game's aggression), kept in IndexedDB | `src/sim/profile.ts`, `src/ui/profileStore.ts` |
| Focus fire; a fleet's own break-off rule set by its owner | `src/sim/battle.ts`, `src/sim/autonomy.ts` |
| The difficulty picker on the start screen; Cloak and Interdiction field in the fleet panel; the AI's state in the debug panel | `src/ui/start.ts`, `src/ui/command.ts`, `src/ui/hud.ts`, `src/main.ts` |

### Milestone 8 — fleet designer and autonomy

Milestone 8 gives every fleet its own standing orders, so whole theaters can run themselves. A fleet carries ship designs (version and fit per hull), a composition it reinforces toward, a formation, a doctrine and goals. The holographic fleet designer draws every ship individually: the commander drags stacks and groups into position, forms groups and gives them roles and standing orders, draws plays leg by leg in kilometres, and sets the playbook that says when each play runs. On auto a fleet takes, holds, patrols or raids its fronts, runs its plays, breaks off when its doctrine says, orders its own reinforcements and reports back; any direct order takes it under manual command until it is handed back.

| Built in milestone 8 | Where |
| --- | --- |
| Formations, doctrines, roles, standing orders, playbook conditions, fits, goal kinds and the automation clock | `data/doctrine.json`, `src/data/load.ts` (`checkDoctrineData`) |
| The four formations as slots, drawn plays as legs of turns and kilometres, formation space to battle space | `src/sim/formations.ts` |
| Squads deploying at their slots facing the enemy; the nine standing orders (screen, advance, defend, suppress, jam, flank, escort, hold, regroup); plays flown leg by leg with a regroup; doctrine target weights and fit range | `src/sim/battle.ts` |
| Hand-made groups, joining and splitting fleets, reinforcement orders bound for a fleet | `src/sim/forces.ts`, `src/sim/economy.ts`, `src/sim/morale.ts` |
| Fleet plans: auto and manual, doctrines, goals, retreat, playbooks, composition and reinforcement, designs and fits, fleet reports | `src/sim/autonomy.ts` |
| The holographic fleet designer (formation and plays, doctrine and goals, composition and designs); auto and manual in the fleet panel; plays called with one order in the battle view | `src/ui/designerView.ts`, `src/ui/command.ts`, `src/ui/battleView.ts` |

### Milestone 7 — morale and commanders

Milestone 7 adds morale on three levels and the people who lead the fleets. Every world, station and fleet has its own morale; the empire's is built from them and the battle record, moves gradually, and jumps with shocks when strongholds and major worlds change hands. Every fleet has a named commander who is promoted, demoted, killed and replaced, and crews that grade up from green to elite. In battle a fleet's morale, crews and commander set its edge, with the Rajian command range and the Helian swarm link on top. Milestones 1 to 6 are below it.

| Built in milestone 7 | Where |
| --- | --- |
| Empire make-up (55% worlds by population, 25% fleets by size, 20% the last 20 battles), drift, shocks, the 85% lift and the pull below it, collapse at zero, the capital-at-zero decay; world and fleet morale rules; crew grades; commander ranks and rules; the signature rules | `data/morale.json`, `src/data/load.ts` (`checkMoraleData`) |
| Empire, world and fleet morale; fleet bases and home range; crews joining, grading up and diluted by replacements; commanders with promotion, demotion, death and replacement; communication-line relays, quantum-locked nodes and the end of the command-range limit | `src/sim/morale.ts`, `src/sim/forces.ts` |
| A squad's combat edge in every battle: morale, crew grade, commander rank, command range, swarm link (speed and attack) | `src/sim/battle.ts` |
| Empire morale in the top bar with its make-up; commander, morale, crew, combat edge, base and signature status in the fleet panel, with Appoint for a leaderless fleet; morale and commander reports | `src/ui/hud.ts`, `src/ui/command.ts` |

### Milestone 6 — research and upgrades

Milestone 6 adds progression. Each empire researches its own tree of five phase columns and three rows, gated by the story, by reputation and influence, by research and by capital. Science and research ships fly out to a system's bodies to study them, and ships climb from V1 to V5 through upgrades that spread across the empire as a growing sphere. Yards repair ships and replace losses. Milestones 1 to 5 are below it.

| Built in milestone 6 | Where |
| --- | --- |
| Both research trees (99 technologies), the point scale (25 to 25,600 a phase, +15% a step), story gates, Phase 4 stagnation; what every technology unlocks: buildings, hulls, version caps, the recon line and effects | `data/tech.json`, `src/data/load.ts` (`checkTechData`) |
| Research, paths opened with influence at a reputation threshold, the unlock rule; experience and the seven player ranks; reputation and influence from battles, fronts, lane keys and Astrovalents; emergency funds, captured charts, reinforcements | `src/sim/research.ts` |
| Hulls and buildings locked until researched; energy, supply-range and ground-level effects | `src/sim/economy.ts` |
| Version upgrade projects and the retrofit sphere (5 to 10 years from the credited yard; fleets outside it keep the old version); new ships built at the version that has reached their yard | `src/sim/research.ts` |
| The recon line (recon → science ship → research ship) with wider views; science ships' research and energy; research ships reverse-engineering what the enemy has, shields first; body studies (flight, then a cycle of study); AV cores broken down for research | `src/sim/research.ts`, `src/sim/forces.ts` |
| Victory payouts and salvage, defeat costs; repairs (10% × damage), replacements (50%), rebuilt fleets (90%) by yard class, overhaul docks doubling repair speed | `src/sim/research.ts` |
| Research command (R or the R&D button): tree, upgrades, standing, yards; Study in the system view with science ships drawn flying out; Repair and Replace in the fleet panel | `src/ui/researchView.ts`, `src/ui/systemView.ts`, `src/ui/command.ts` |

### Milestone 5 — ground war and Astrovalents

Milestone 5 adds the ground war and the third force. Barracks train scouts, infiltrators and defenders; dropships and warships carry them; landings clear Astrovalent nests or take enemy worlds in a round-by-round fight on the world panel, and a beaten world is held 6 cycles before it changes hands. Astrovalents nest on most unowned worlds, guard debris fields and nebulae, and roam: the Quicksilver Lepidex swarm answers energy surges and strips fleets and stations until tranquilizer beams disperse it. Milestones 1 to 4 are below it.

| Built in milestone 5 | Where |
| --- | --- |
| Ground units (scout, infiltrator, defender), militia and the defender branch, levels, orbital backing, scouts' bonus, round length, morale and supply draw; the dropship | `data/units.json` (`ground`, `dropship`) |
| The ten species with habitats, threat and abilities; nests, growth and phase scaling; guardians; the Lepidex swarm and the Celestial Acolyte; rewards | `data/astrovalents.json` |
| Barracks training lines, the training queue, troops based on worlds, the homeworld's opening troops | `src/sim/economy.ts`, `data/economy.json` |
| Troop space, embarking and unloading, scouting, landing; the world panel simulation (rounds, the damage rule, morale, supply, local stores); the 6-cycle hold, counter-landings, captured worlds at half yield | `src/sim/frontier.ts` |
| Nests and Astrovalent control gating outposts and class climbs; Cybat raids, Psyonite morale and order scrambling, Hounds against orbital fire, Wrems revealing stealth, Drakari landing losses, Behemoths, the Echelonarian Hive | `src/sim/frontier.ts`, `src/sim/forces.ts`, `src/sim/battle.ts` |
| Guardians fought by fleets in their system; Lepidex formation from energy surges, its stages (shields, weapons, engines), frenzy, station stripping, tranquilizer beams, lures; the Acolyte; AV cores | `src/sim/frontier.ts` |
| World panel: nests and control, landing buttons, the ground battle with troops and morale bars, garrison and barracks, fleets in orbit with troops aboard; AV cores in the top bar; swarms on the map | `src/ui/systemView.ts`, `src/ui/hud.ts`, `src/render/fleetView.ts` |

### Milestone 4 — worlds and economy

Every system can be entered to see its star, planets, moons, belts and sites; worlds and stations grow, build and yield; four stocks run the empire with upkeep and supply.

| Built in milestone 4 | Where |
| --- | --- |
| `economy.json`: stocks, world classes, habitability, ratings, stations, buildings on their three paths, upkeep, ship costs and build times, supply, opening buildings | `data/economy.json` |
| System contents rolled from the seed: planets by star class on log-spaced orbits, moons, belts, the habitable zone, one settleable world per habitable-world system, one site per station, listening or resource system | `src/sim/bodies.ts` |
| Settlements: worlds from O-1 outposts to the Prime homeworld, stations S-1 to S-5, population growth and class climbing, habitability caps, five ratings | `src/sim/economy.ts` |
| Materials, capital, energy and research; taxes and building yields; ship and structure upkeep; campaign-length scaling | `src/sim/economy.ts`, `src/sim/scaling.ts` |
| Supply (Helian lane chains, Rajian fold-range chains), front control and 65% claims from real holdings | `src/sim/economy.ts`, `src/sim/control.ts` |
| Buildings with phase, class and slot limits; construction and production queues; shipyards as production lines; new ships forming a yard fleet | `src/sim/economy.ts` |
| Expeditions that fly to a world or site, hold it 6 cycles (outposts) or build (stations) | `src/sim/economy.ts` |
| Movement energy drawn from the stock: no FTL at zero, shields at half | `src/sim/forces.ts`, `src/sim/battle.ts` |
| System view (3D orrery) with the world panel, build menu, shipyards and queues; stocks in the top bar; holdings, supply and projected yield on the panels | `src/ui/systemView.ts`, `src/ui/hud.ts` |

| Built in milestone 3 | Where |
| --- | --- |
| `combat.json`: battle space, cadence, damage floor, version step, craft rules, counters, point defense, launch steps, stances, hidden bonuses | `data/combat.json` |
| One battle sim for both auto-resolved and commanded battles: squads from the fleet markers, detection, targeting, movement, volleys, deterministic results | `src/sim/battle.ts` |
| Damage: attack − resistance, never under 10% of attack; +25% per version on each stat whose system may upgrade | `Battle.hit`, `Forces.stat` |
| Swarm drones split into five; stealth fighters seen at half range; interceptors twice as fast with half the range; a bomber's kill gives 10% speed for 2.5 s of Standard battle time | `src/sim/battle.ts` |
| Counter circle, point defense on corvettes and frigates, carried craft launching one squad per step and lost with their carriers | `data/combat.json`, `src/sim/battle.ts` |
| Contact rules (who starts a battle), joining battles in progress, retreat (Rajians not while recalibrating), evading, losses removing ships and empty fleets | `src/sim/forces.ts` |
| Hidden group bonuses for every warship formation in the spec, never shown in the interface | `Battle.bonusCondition` |
| Battle view: take command, select squads, attack and move orders, stances, hand back to auto; battle markers on the map, battle alerts, Space to the last alert | `src/ui/battleView.ts`, `src/render/fleetView.ts`, `src/ui/command.ts` |

| Built in milestone 2 | Where |

| --- | --- |
| Fronts as star clusters: 24–48 named systems each, 100–500 ly across, with 2–6 entry systems onto the main lane, local hyperlanes, and a region map to zoom into | `src/sim/clusters.ts`, `src/render/clusterStars.ts`, `Theater.enterRegion` |
| `units.json`: the full ship roster from the spec (V1 stats, costs, crew, troops, craft carried, sensors) | `data/units.json` |
| `balance.json`: movement, communications, opening forces, marker budgets | `data/balance.json` |
| Per-unit records in typed arrays: type, version, health, group | `src/sim/units.ts` |
| The 50-marker display: 1 to 1 up to 50, then 30 warship and 20 spacecraft stacks, hand-made groups | `src/sim/markers.ts`, `src/render/fleetView.ts` |
| Helian hyperlanes as flown (100× distance cut), entry systems, spurs as weaker lanes, enemy-held fronts blocking; local hyperlanes inside clusters with no recalibration | `src/sim/forces.ts` |
| Rajian instant folds and cluster jumps spending a jump budget; a recalibration after every fold between fronts (6 cycles for spacecraft); recalibration at 25% left (1 cycle for spacecraft inside a front, 6 → 1 cycles for warships by version) | `src/sim/forces.ts` |
| Energy ledger per side, recon survey and exploration, communications, fleet sensors in the fog, nebula hiding | `src/sim/forces.ts`, `src/sim/fog.ts` |
| Selection (click, box, double click), right-click orders, A/S/H/P/J, Shift queue, control groups, fleet panel, fleet list, command card, reports | `src/ui/command.ts` |

| Built in milestone 1 | Where |

| Built | Where |
| --- | --- |
| Seeded RNG, data loaders with shape checks | `src/sim/rng.ts`, `src/data/load.ts` |
| `map.json`: the 35-front skeleton, homeworlds, lanes, generation limits | `data/map.json` |
| Procedural generator with deterministic rerolls | `src/sim/mapgen.ts` |
| Independent validator for every generator rule and anchor | `src/sim/mapValidate.ts` |
| `calendar.json`, galactic calendar, world and battle clocks, five campaign lengths, six speeds | `data/calendar.json`, `src/sim/calendar.ts`, `src/sim/clock.ts` |
| Campaign-length cost and output scaling, in one place | `src/sim/scaling.ts` |
| Fog of war: unknown, surveyed and visible per front per side | `src/sim/fog.ts` |
| 3D theater: fronts at height with drop lines, reference plane, lanes, spurs, the Void Rift, gas-cloud boundary, starfield, homeworlds and home territory, volumetric fog | `src/render/*` |
| RTS camera: right-drag, arrow-key and edge pan, wheel zoom to cursor, middle-drag orbit and tilt | `src/render/cameraRig.ts` |
| Front selection and data panel, top bar with date and speeds, debug panel, start screen | `src/ui/*` |

The simulation (`src/sim`) never imports the renderer and runs headless under the tests.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (Vitest)
npm run build && npm run preview &   # then:
npm run e2e        # browser check: every front selectable, fog blocks unknown fronts, clock runs
npm run audit:ui   # layout check at 1280×720 to 1920×1080: overlapping panels, panels off-screen, clipped text
npm run build:artifact   # dist-artifact/: only project code; three.js from a pinned CDN, fonts from Google Fonts
```

Append `?seed=ANYTHING` to the URL to open a specific map.

## Controls

| Action | Input |
| --- | --- |
| Select a fleet, front, system or homeworld | Left click; Shift adds |
| Box-select own fleets | Left drag |
| All own fleets of a type on screen | Double click a fleet |
| Move: fold or ride the lanes | Right click a front, system or homeworld; or J then click |
| Attack-move, stop, hold, patrol | A, S, H, P |
| Queue orders | Shift + order |
| Control groups | Ctrl+1–9 set, 1–9 recall, double tap to center |
| Region map of a front | Zoom in, double click the front, or Enter; Backspace to leave |
| Enter a system (its star, worlds and sites) | Double click a system or your homeworld, or select it and press Enter; Esc leaves |
| Ground war (in a system's world panel) | Train at the barracks; **Embark** troops onto a fleet with troop space; **Scout world**; **Land** on a nest, **Assault** an enemy world or **Counter-land** an occupied one; the fight plays out on the panel |
| Lure Lepidex swarms | **Energy surge** on a fleet in the world panel's In orbit list |
| Sell an AV core | Click AV cores in the top bar |
| Research command: tree, upgrades, standing, yards | R or the R&D button in the top bar; R or Esc closes |
| War room: the act, objectives, anchor battles, intel, fleet ceiling and victory | C or the WAR button in the top bar; C or Esc closes |
| Advance to the next act | **Advance to the next act** in the war room, once every objective is done |
| Watch an anchor battle | **Fighting · watch** in the war room, or Take command in Reports |
| Research a technology · open a path · start an upgrade | Research, Open path and → V*n* buttons in the research command |
| Study a body with a science ship | Select the body in a system view; **Study with** a fleet carrying a science or research ship |
| Repair a fleet · replace its losses | **Repair** and **Replace** in the fleet panel at your own world or station with a fitting yard |
| Rebuild a lost fleet | Yards tab of the research command |
| Appoint a new commander | **Appoint** in the fleet panel of a fleet whose commander died |
| Empire morale and its make-up | Morale in the top bar (hover for worlds, fleets and battles) |
| Fleet designer | <kbd>D</kbd> with one fleet selected, or **Designer** in the fleet panel; <kbd>D</kbd> or <kbd>Esc</kbd> closes it |
| Place a stack or group | Drag it on the hologram (snaps to half a battle unit) |
| Draw a play | **Draw a new play**, pick a group, click its legs on the hologram (right click undoes one), name it, **Save play** |
| Auto or manual | **Take over** / **Hand back to auto** in the fleet panel, or Auto and Manual in the designer. Any move, attack, patrol, stop or hold order takes a fleet off auto |
| Call a saved play in battle | The play buttons under the stances in the battle view |
| Choose the enemy's difficulty | Enemy on the start screen: Easy, Medium (the default) or Hard; hover for what each plays like |
| Cloak a Rajian fleet | **Cloak** in the fleet panel, once Early cloaking is researched and the fleet holds still. Any order uncloaks it |
| Raise an interdiction field | **Interdiction field** in the fleet panel of a Helian fleet in a front, once Gravitic warp interdiction is researched (5,000 energy, 3 years) |
| In a system: select a body; orbit and zoom | Left click a body or a row of the list; drag, wheel |
| Jump to the last battle alert or report | Space |
| Fleet stance: aggressive, defensive, hold fire, evade | Command card stance buttons |
| Take command of a battle | Take command (Reports or the fleet panel), or click the ⚔ marker |
| In a battle: select squads, attack, move | Left click or drag; right click an enemy; right click space |
| In a battle: stances; select all; hand back | Q W E R; Ctrl+A; Esc |
| Pan | Right drag, arrow keys, or the screen edge |
| Zoom | Mouse wheel (zooms toward the cursor) |
| Orbit and tilt | Middle drag, or Alt + left drag; Q and E turn |
| Pause | Tab (the Pause key also works) or the II button |
| Faster or slower | + and − |
| Deselect | Esc |
| Debug panel (fog reveal, fog side, world or battle clock, map report, the enemy AI's state) | F9 |
| Save the game | Ctrl+S or the SAVE button (autosave every 5 years and on leaving for the menu) |
| Load or delete a save | Saved games on the start screen |
| Opening tutorial | Ticked on the start screen for a first game; Next and Skip on its card |
| Fleet Academy | **Fleet Academy** on the start screen; **Run it** or **Play it** under each plan; **Back to the Academy** after a lesson |
| Sound on or off | M or the SND button |
| Show or hide the map legend | Click its **Theater** heading (folded by default on short screens) |
| Controls | F1 |

## Tests

Milestone 11:

- `tests/snapshot.test.ts`: a random generator's state saved and restored; a game saved after two years and loaded continues identically for another year (fleets, battles, stocks, fronts and the generators compared); a save at the start; the save's metadata (seed, faction, length, difficulty, hours, label); a save from another version refused.
- `tests/tutorial.test.ts`: the spec's eight parts in order, every measure known; a step finishing when its measures rise from where they stood, then the next beginning; Next and Skip; the player's orders, fleets formed, doctrine, auto and repairs counted and not the enemy's; buildings of each path counted, queued or built; the landing step lending the training detachment (a dropship with 2 fighters); the exercise flight belonging to the enemy but commanded by no AI and not counting as first contact.
- `tests/academy.test.ts`: one lesson for each of the eight subjects; no lesson text promising a hidden bonus; for every lesson the wrong plan fails and the right one works, played out by the simulation; lessons deterministic; the counters lesson spending the same budget on both plans; the retreat lesson's commander dying above the 60% loss line and living below it; three years on station costing morale far from base and not near it.
- `tests/sound.test.ts`: every cue present; a voice's level = gain × master volume (0.6); its start after its delay, its peak one attack later and its end after its length; a click under 0.1 s, the battle alarm under 1.5 s and every cue at most 2 s; the ambient bed under a tenth of full level.
- `scripts/e2e.cjs` also saves with Ctrl+S, finds the save on the start screen, loads it and checks the same hour, fleets, ships and seed; follows the tutorial's first steps; opens the Fleet Academy, runs a plan and plays a lesson; and toggles the sound.

Milestone 10:

- `tests/campaign.test.ts`: the acts in order with 3 to 5 objectives, the pre-war first, Phases 2 to 5 opening in 2303, 2453, 2650 and 2920 and the last act ending in 2930; the act setting the phase and the story year; an act ending at its last year; advancing early only with every objective done and never out of the pre-war; the gravitic break opening with P2A3 and the first cloak with P2A4; 60 experience and 4 reputation an objective, for either side, once; first contact not before 20 years in, forced in 2248 at the Hollow Reach midpoint key, or where the sides first met; anchors firing at their story year at their front with their own forces, sooner when an act is advanced early; the Void Rift battle at the front nearest the rift; the Final Armada revealing Kundal; an anchor's rewards (150 xp, +12 and −8 reputation, 10 intel, ±6 morale); intel at 4 a victory plus 0.05 an enemy ship destroyed, at most 15 a battle and 100 in all; the homeworld located only with a full meter from Phase 3; no homeworld entered before Phase 3; morale held at 20% until then; ships ordered within fleets × ships per fleet; joining fleets within the per-fleet figure; no fleet split off at the fleet ceiling; Phase 0 and 1 fleets of 30 ships of any kind and never fewer than 30 a fleet; the ceiling rising act by act; the homeworld held 5 years (a battle there restarting the count, and not before Phase 3); enemy morale at zero; all nine lane keys and 25 fronts; the treaty in 2930 and its score (0.5 fronts, 0.3 lanes, 0.2 morale; terms at +0.12, forced at −0.12); the war ending once.
- `scripts/e2e.cjs` also opens the war room with C on the pre-war, brings first contact and checks P1A1 and the Valor's battle, checks that the act cannot be advanced with objectives undone, the act in the top bar, and the end-of-war screen when the enemy's morale falls to zero.

Milestone 9:

- `tests/covert.test.ts`: cloaking needing Early cloaking, a Rajian fleet holding still; a cloaked fleet seen only within 60 ly of an enemy sensor, or by an enemy fleet in its system; any order (move, stop, hold) uncloaking it; a cloaked fleet springing on arrivals unless it holds fire, and its squads hidden at the stealth distance until they first fire; interdiction fields needing Gravitic warp interdiction, a Helian fleet in a front and 5,000 energy, one per front; no Rajian fold landing in the front for 3 years, Helian travel unaffected, then the field fading.
- `tests/enemyAI.test.ts`: decisions every 300, 90 and 30 hours; front value (worlds ×3, sites ×0.5, lane key +6, lane +1.5, player-held +2, Astrovalent −2); 1.2 a thousand light years; threat within 1,200 ly weighed ×8, doubled at easy and halved at hard; the Rajian deep-space bonus (+4) and fortified keys (×2); easy keeping 60% home and sending 15%; hard keeping 15% and sending its strongest; doctrines, goals and break-off rules by difficulty; choke-point fleets that never break off; roles holding between decisions; the attack odds (3:1, 1.5:1, 0.9:1) and fleets staying home when no target meets them; the Helian AI massing on one front and raiding the player's lane fronts with 35% of its attackers; its weakest fleets expanding, never its only one; no difficulty but hard going for the player's homeworld; medium starting at 47.5% and moving a third of the way toward the player's aggression between 20% and 75%; medium raiding where hard takes; hard's fifteen-front plan, choke points first; the build order; net income kept above 10% of income; half a year's upkeep held back; ships in sixes under the fleet ceiling; new ships for the nearest fleet under 150 ships within 1,500 ly; hard's counters to the player's favourite ships (+3); research in the difficulty's row order; one outpost a decision; four companies of infiltrators for nests; focus fire ×1.6 for its fleets only; escort, screen and suppression groups; Rajian defenders cloaking at keys; Helian fields over held keys; a raid's lure within 900 ly; hard's counter-formation; the profile's ships, lanes, formations, doctrines, first attack, reactions over 10 sols, storage and per-game aggression; hard's early guard (+30%) and lane weight (×1.5).
- `scripts/e2e.cjs` also picks a difficulty on the start screen, checks the medium Helian AI has given its fleets jobs, and cloaks a Rajian fleet from the fleet panel.

Milestone 8:

- `tests/formations.test.ts`: the four formations (a line of warships with strike craft one rank behind, a wedge with the heaviest hull at the point, a screen 6 BU ahead, a sphere of radius 5 BU); a hand-placed slot wins over the preset; formation space turned to face the enemy; 10,000 km to a battle unit; a play of forward, left, forward, about; drawn legs replaying to the same points; squads deploying at their slots; hold keeping its slot; jamming doubling lock time within 10 BU; a screen 8 BU ahead of the main body; a flank swinging 14 BU out; suppress choosing the strongest squad; an escort within 3 BU of its ward; a play flown leg by leg, then a regroup at the slot.
- `tests/autonomy.test.ts`: new fleets on auto, defensive, in a line; the five doctrines and their stances; take over and hand back; doctrine target weights; fits at 10% (recon none) and versions capped at V5; forming, disbanding and detaching groups (crews and morale kept, a new commander); joining fleets (morale pooled by size, groups renumbered); at most six plays, legs between 10,000 and 500,000 km; the playbook's first matching play run at the start of a battle; outnumbered at 1.25 times; a play called by hand; breaking off by the doctrine's odds, but not in a battle fought by hand; the retreat thresholds; review once a sol; take, hold, patrol and raid goals (450 hours on target); a direct order stopping the goals; reinforcing below 75% of the composition at the nearest yard, the ships joining the fleet; requests at most once in 4,500 hours; design upgrade requests; victory reports.
- `scripts/e2e.cjs` also opens the designer with D, sets a wedge, forms a group, draws and saves a two-leg play on the hologram, sets the aggressive doctrine and a goal, and checks that a direct order takes the fleet off auto.

Milestone 7:

- `tests/morale.test.ts`: empire morale starting at 65%; the 55/25/20 make-up and the last 20 battles; winning and losing battles moving it; a quarter of the gap a year; a lane key or fortress lost (−8) and taken (+6); a major world lost (−4) and taken (+3); the 85% lift to 60% and the pull below it; a point a year with no capital; collapse at zero; world morale rising toward what it contributes (at most 70%) and falling per sol of battle in its system; a fleet's base; morale falling beyond home range, faster farther and longer away; recovering at base up to 80% and the time away resetting; losses (0.6 × share) and victories (+8); 0.6 + 0.6 × morale in combat; four crew grades, trained opening fleets, green or academy-trained new crews, battles raising grades and replacements lowering them, 5% a grade; nine commander ranks from Lieutenant Commander; 3 wins promote, 2 losses demote, more than 60% lost kills; replacement at 5 billion UC and 3 influence, halved with a fleet academy; 3% a rank and 5% slower morale loss a rank; Rajian command range (80% attack, 90% defense), relays and quantum-locked communication; the Helian swarm link (+15% attack and speed with a command ship).
- `tests/combat.test.ts` also checks that a squad's edge wins an even fight.
- `scripts/e2e.cjs` also checks morale in the top bar, the fleet panel's commander, morale and crew, and appointing a commander to a leaderless fleet.

Milestone 6:

- `tests/research.test.ts`: both trees with six phase columns (Pre-war to 5) and three rows, starting nodes researched; each building and hull unlocked by exactly one technology, no prerequisite from a later phase; the point scale (25, 100, 400, 1,600, 6,400, 25,600; +15% a step) and campaign-length scaling; stagnation tripling Phase 4 costs from 2870 until a breakthrough; researching; 20 points a year from the homeworld; phase, hull-date and story gates (first cloak 2425, gravitic break 2390, 2915 and 2925); cross-row prerequisites; paths opened for influence at a reputation threshold; buildings and hulls locked until researched; seven ranks and the experience floor; the rank's share of the fleet ceiling; influence and lane-key reputation per year; a won battle's experience, reputation, capital, salvage and research, a defeat's cost; lost fleets remembered; Astrovalent rewards; emergency funds, captured charts and reinforcements; version caps; all five conditions of the unlock rule in order; upgrade costs; rollout years (5 to 10, less for yards); the sphere reaching near fleets first, health shares kept, yard deliveries at the new version; one rollout per hull; the recon line and its wider view; science ships' research and energy; research ships working shields first and completing a technology; a study's flight, cycle and points; AV cores at half the phase's first cost; repair at 10% × damage (9% at 90% damage), 15% a cycle, double with an overhaul dock, refunds on leaving; yard classes; replacements at 50% and rebuilt fleets at 90%; the energy and ground-level effects.
- `scripts/e2e.cjs` also opens the research command with R, researches Fold navigation from the tree, starts the fighter V2 upgrade from the Upgrades tab and closes it with R.

Milestone 5:

- `tests/frontier.test.ts`: militia at 0.1% and the defender branch at 1% with built defenders on top; barracks training companies of 1,000, one line per barracks; troop space (dropship 1,800, corvette 800), embarking and unloading; troops lost with their fleet; no landing without control of the space (an enemy fleet or a guardian); no landing without infiltrators; scouts revealing a world; orbital backing and the contested cut; high-level units held to the 10% floor; the scouts' bonus; morale falling with losses and a broken side losing; supply drawn every round and a side that cannot pay losing; local stores of a cut-off world; about 70% of unowned worlds with 3 to 8 nests; cleared opening colonies and only threat 1–2 species on start fronts; nests hidden until explored; control as the share cleared and the 15% outpost rule; class climbs needing control; a landing clearing a nest with materials, an AV core and experience; nest growth (5% a year, capped at 2.5 times); phase scaling; the ten species; Drakari landing losses; Hounds halving orbital backing; the Echelonarian Hive; Wrems and Psyonites; Behemoth health; Cybat raids; taking an enemy world (the 6-cycle hold, class kept, half yield until morale recovers); a fleet stopping the hold and a counter-landing breaking it; militia losses from the population; guardians outside start fronts, blocking settling and paying AV cores; Whirlwinds' zone damage; the Lepidex's shields-weapons-engines order, frenzy, station stripping and tranquilizer beams; surges raising the formation chance; lures; the Acolyte unbeatable before Phase 3; selling AV cores.
- `scripts/e2e.cjs` also checks the AV cores in the top bar, the homeworld's ground forces and barracks, and a dropship wing scouting a nest world and landing from the world panel until the ground battle resolves.

Milestone 4:

- `tests/economy.test.ts`: system bodies (the same every time; one terran or ocean world per habitable-world system; one site of the right kind per station, listening and resource system; ratings 1–5); the world-class table from the spec; habitability caps (H-3 to S-3, H-2 to C-3, H-1 to O-3, UH-1 to O-1, UH-2 and UH-3 never); station levels and slots; the Prime homeworld with 20 slots; 4–6 opening colonies on held fronts; a year adding income less upkeep; ship and structure upkeep; stocks never below zero; campaign-length scaling of yields and costs; the rating factor; supply at the start, along Helian lanes and Rajian fold range, and a cut-off front yielding nothing and shrinking; control by holdings and an enemy fleet contesting it; 65% claims; growth and class climbing; growth stopping at or below 50% morale; S-1 needing a trade exchange and a shipyard; building limits by phase, class and slot; paid-up-front construction finishing on time; station site limits; refunds; shipyards as production lines and the yard fleet; hull years, faction hulls and hull costs; expeditions needing an explored system and a fleet, flying, holding 6 cycles and becoming an O-1 outpost; an enemy fleet stopping the hold; the Rajian recalibration after an in-system flight; unsafe worlds; folds drawing energy and no FTL at zero; shields at half with no energy.
- `scripts/e2e.cjs` also checks the four stocks in the top bar, opens the homeworld's system view with Enter, queues a fusion reactor and five fighters from the panel, and leaves with Esc.

Milestone 3:

- `tests/combat.test.ts`: the damage rule and its 10% floor; the version step on upgradable stats only; contact (arrivals meet defenders, passing recon and hold-fire fleets start nothing, attack-move always fights); orders held during a battle and the winner carrying on; losses on individual records with fleet counts and markers following; identical results on a rerun; the counter circle in equal-cost battles both ways round (bombers beat swarm drones, interceptors beat stealth fighters, fighters beat interceptors, stealth fighters beat fighters, bombers beat warships, corvettes and frigates beat massed strike craft); bomber blast and pierce; interceptors seeing stealth at full range; defensive squads answering fire; drone splitting; stealth detection at half range; interceptor speed and range; the bomber's speed boost; carried craft launching in steps and lost with their carriers; Rajians unable to retreat while recalibrating; recon evading; hold fire; every hidden bonus rule for corvette packs.
- `scripts/e2e.cjs` also starts a battle, takes command from the alert, sets a stance for every squad by hotkey and hands the battle back.

Milestone 2:

- `tests/forces.test.ts`: the opening forces and where they stand; instant folds spending a 2,200 ly jump budget and 500 energy; a recalibration after every fold (6 cycles for spacecraft, version-based for warships); recalibration at 25% left (1 cycle for spacecraft inside a front); a jump longer than what is left recalibrates first; no jump while recalibrating; cluster jumps counting toward the range (20 energy); warship ranges by hull and version and recalibration 6 → 1 cycles from V1 to V5; spacecraft riding a warship drive; warp designation points; recon view surveying to 2,500 ly; the hidden enemy homeworld; no targeting of unknown space; free spacecraft travel before warships, then one hop per order for uncarried strike craft from 2303 (or a side's first warship); the 100× hyperlane cut at 3× and 30× light; fleets flying on the drawn lane; lane hops only between entry systems; spurs as 50× lanes; enemy-held fronts blocking; no routing through unknown space; local hyperlanes inside clusters with no recalibration; phase factors; stop, hold, patrol and queues; fleet sensors in the fog; exploration; 2,200 ly communications; nebula hiding.
- `tests/markers.test.ts`: every rule of the 50-marker display, including the 2,000/10,000 example (about 67 and 500 per marker).
- `tests/control.test.ts`: front claims at 65% of a front's worlds and stations, for either empire or the Astrovalents; just under 65% claims nothing.
- `tests/clusters.test.ts`: 24–48 systems, 100–500 ly across, 80 ly between clusters, names, 2–6 entry systems with a gateway toward each neighbour, lane courses from front to front, connected local hyperlanes, determinism, system roles (3–5 habitable worlds on sun-like stars, station sites per slot, listening posts at the edge, resource systems), and fold reach at 2,200 ly on 150 maps.
- `tests/units.test.ts`: the roster against the spec's tables, and the typed-array records up to a full side of 1.2 million units.
- `scripts/e2e.cjs` also clicks and box-selects fleets, sets and recalls a control group, folds the recon ship by right-click, uses H and S, and opens a region map by zooming in and selects a system.

Milestone 1:

- `tests/mapgen.test.ts` generates 1,000 seeds and checks every map against the validator, plus each numbered rule directly: homeworld separation, the Rift between the homeworlds, 600 ly spacing, 2,200 ly lane gaps, 8,000–18,000 ly lanes with the shortest lane varying, 15% midpoint fairness, 10% home-yield fairness, the 1,000–2,000 ly home radius, 4–6 colonies, starting owners, 3–5 habitable worlds, the midpoint key in the middle third, rotation, tilt and mirroring, spurs at double time.
- `tests/validator.test.ts` breaks generated maps on purpose and checks the validator catches each break.
- `tests/calendar.test.ts`, `tests/clock.test.ts` cover sols, weeks, cycles, the 500-sol year, date reading and formatting, and every campaign length at every speed on both clocks.
- `tests/fog.test.ts`, `tests/scaling.test.ts`, `tests/rng.test.ts`, `tests/data.test.ts` cover the rest.

## Where the spec needed interpreting

Each of these is a tunable value in `data/map.json` or `data/calendar.json`, not a hard-coded rule. They need the designer's confirmation.

1. **The Rift "between" the homeworlds.** In the skeleton itself the Void Rift's projection falls just outside the Rajia–Helio–Kundal triangle (barycentric −0.056, beyond the Helio–Kundal edge) and 1,446 ly off its plane. A strict "inside" test can never match the reference layout. "Roughly in the middle" is therefore three tests the skeleton passes: no more than 0.12 outside an edge, no more than 2,500 ly off the plane, and nearer the triangle's centroid than 0.8 of the nearest homeworld's distance (the skeleton is at 0.69).
2. **Play volume.** The skeleton's own points define the 6,800 × 8,800 × 9,200 ly box, so any shift would push a homeworld outside it. The volume is padded to 9,600 × 11,600 × 12,000 ly and rotates with the layout.
3. **Midpoint travel fairness** is measured along the lane, homeworld to midpoint key. Straight-line distance can't be the measure: the skeleton's Kundal Shelf is 6,900 ly from Rajia and 10,100 ly from Helio (ratio 1.47).
4. **"The shortest lane differs from game to game."** Left alone, the geometry makes Hollow Reach the shortest 96% of the time. The generator now picks a shortest lane each playthrough. The result: Hollow 56%, Rift 38%, Vetra 6%; Vetra stays the high, long route.
5. **Gate fronts sit inside home territory**, because the start state says home territory holds them. The skeleton's Vetra Gate is 2,005 ly from Helio, outside the 2,000 ly maximum, so gates are placed at 55–85% of the rolled radius.
6. **Which fronts keep their type** (confirmed by the designer). Fronts with proper names keep theirs. Numbered working names (Vetra 3, Corridor 7, Passage 4, Deep 1…) draw a new type each playthrough, never fortress.
7. **Yields before the economy exists.** The 10% home-yield rule needs yields, so each front gets a projected yield in abstract units from `generation.yields`. Milestone 4 will replace it with real stocks.
8. **Calendar.** The two transition weeks fall at the end of the year (`transitionPosition`). The simulation steps in one-hour ticks.
9. **Sensor radii for the start state** (homeworld 2,200 ly, held front 1,300 ly, listening post 2,600 ly) are proposed values.
10. **Faction choice on the start screen.** The milestone lists only seed, length and new map, but fog of war needs a side.

## Milestone 11 interpretations

Every value is in `data/game.json` (the AI's in `data/ai.json`, the ceiling in `data/tech.json`), marked proposed there unless the spec fixes it.

1. **Saves.** The spec asks for a simulation snapshot in IndexedDB. The snapshot holds every system's state; the static data and the generated map are not stored but rebuilt from the seed, with only the map's changed fields (owners, names revealed, and so on) saved. A save names its format version and a save from another version is refused rather than half-loaded. One autosave slot, written every 5 in-game years and when you go to the menu; manual saves each take a slot, up to 12, the oldest making way. A loaded game starts paused.
2. **The tutorial** runs in a real pre-war game, so nothing it teaches is staged except two things it places for you: a training detachment (a dropship with 2 fighters) for the nest step, and 3 exercise fighters for the first skirmish. Exercise fleets are ignored by the enemy AI and by the campaign's first contact. It is offered ticked to a first game and can be ticked for any.
3. **The Academy.** Each lesson is a scenario on a fixed map seed (`front-a`) with the enemy AI and the campaign paused, the map surveyed, and two plans: the one the lesson warns against and the one it teaches. The plans are shown in an order that does not give the answer away. A lesson is judged by the simulation alone, with no hidden help: the same combat, morale, ground and Lepidex rules as the campaign. Academy games are not saved and leave no trace in the player profile.
4. **Lesson figures.** Counters: 400 swarm drones against the same budget in fighters (26) or bombers (16). Choke: 12 raiding fighters against a 16-fighter picket at the lane key or at the rich front. Skip: a 1,800-troop landing on a threat-3 or a threat-1 nest. Backing: the same landing on a threat-2 nest with or without 20 fighters in orbit. Distance: 20 fighters three years on station, near a base or far beyond one. Lepidex: firing on a swarm or venting a lure 3,000 ly away. Auto: 20 fighters holding a front on auto against 6 raiders, or waiting on manual. Retreat: 20 fighters against 45, fought to the end on manual or under the screening doctrine.
5. **Sound.** No sound files: every cue is a few oscillator voices from `data/game.json` (wave, pitch sweep, length, level, delay), and the ambient bed two low detuned drones under a slow filter sweep. Sound starts on the first click or key, as browsers require. Mute is kept in the browser.
6. **Balance pass.** Headless runs showed three faults. (a) The AI's expanders only went for unclaimed fronts, never the Astrovalent-held ones, though those can be claimed by clearing nests and settling. They now take them on once open ground runs out of reach. (b) Its expanders had no dropships, so the infiltrators it trained never left the depot. An expander facing nests now gets 2 dropships before anything else is built, with room under the ceiling kept for them, and it collects the infiltrators from the depot (an auto goal can now name a system) and returns to land them. (c) At the opening rank the ceiling opened 2 fleets of 30. Phase 1's 5 fleets of 30 now open at every rank, and rank gates only the rise above them.

## Milestone 10 interpretations

Every value is in `data/acts.json` (and the ceiling in `data/tech.json`), marked proposed there unless the spec fixes it.

1. **Acts.** The spec fixes Phase 2's acts and the phase years. Phase 1 is split into four acts of about 14 years at its own tags (P1A1 to P1A4: first contact, patrols, the first true fleets, corvettes), Phase 3 into two (the escalation to 2640, then the homeworld strikes to 2650), Phase 4 into three (the colony and proxy war, the research race from 2830, stagnation and the breakthrough from 2870), Phase 5 into one. The pre-war is an act of its own that ends only at first contact.
2. **Objectives** are drawn from what the game already measures: fronts charted, worlds and stations held, fronts claimed, technologies completed (counted past the start nodes, sized to each phase's share of the trees), ships fielded, battles won, lane keys held, anchors fought, intel, rank and empire morale. Each pays 60 experience and 4 reputation to whichever side does it first or later; the AI earns them too.
3. **Advancing early** moves the story year to the next act's first year. Tech tiers, hull dates, story gates and anchor battles go by the story year, so an act advanced early brings its anchors with it. The clock's own year still drives the economy, aging and the 2930 ending.
4. **First contact.** The sides "meet" when either side's sensors see an enemy fleet (not in transit) or the two fight. A meeting before 2230 is remembered, and contact comes at 2230. The Valor's anchor is then fought where they met if that was a front, otherwise at the Hollow Reach lane's midpoint key.
5. **Anchor battles** spawn both sides' forces as new fleets at the front's primary system, the defender defensive and the attacker aggressive, at the side's current versions. The winner gets 150 experience, 12 reputation, 10 intel and +6% empire morale; the loser −8 reputation and −6% morale. A battle that does not start, or ends with no winner, is a stalemate and pays nothing. The fleets stay afterwards: the "map control" the spec gives the winner is the fleet that survives to hold the ground. Rajia and Helio battles are fought at the homeworld, Void Rift battles at the front nearest the rift.
6. **Intel** fills at 4 a won battle plus 0.05 an enemy ship destroyed, at most 15 a battle, to 100. Full and from Phase 3, the enemy homeworld appears on the map (surveyed) and in the fog; until then it is not shown even to a fleet's sensors.
7. **No early knockout.** Before Phase 3 no order can enter the enemy homeworld (the AI does not target it either), and shocks and the yearly drift stop empire morale at 20%.
8. **Fleet ceiling.** The rank's share applies to the number of fleets (rounded, at least 1) and to the ships per fleet, but a fleet may always hold the opening 30. The pre-war uses Phase 1's figures. Phases 0 and 1 count "30 ships of any kind" as one figure for both kinds. Within a phase the k-th of n acts stands k/n of the way from the previous phase's figures to this phase's. It limits ships ordered (fleets × ships per fleet, less ships held and on order), fleets joined, and fleets split off at the fleet count. Yard deliveries and anchor forces are not blocked; reinforcements that would overfill their fleet stay a fleet of their own.
9. **Holding the homeworld** means owning its Prime world with no space or ground battle and no occupation in its system; any battle there restarts the five years.
10. **The treaty.** Score = 0.5 × (own fronts − enemy fronts) ÷ 35 + 0.3 × (own secured lanes − enemy's) ÷ 3 + 0.2 × (own morale − enemy morale). A lane is secured by holding its three keys. +0.12 or more is a peace on one's own terms, −0.12 or less a peace forced upon one, between them an equal peace.
11. **The war's end** pauses the game and shows the result; you can return to the menu or keep looking at the map.

## Milestone 9 interpretations

Every value is in `data/ai.json` and marked proposed there.

1. **Same rules as the player.** The AI sees only what its own sensors and charts show (fleets through `canSee`, fronts through its own fog), pays for everything, and moves its fleets through the same fleet automation: it gives each fleet a goal, a doctrine and a break-off rule and lets the fleet carry them out. It never reads the player's hidden state, with one exception: the hard AI reads the stored player profile, which the spec allows.
2. **Three layers on three clocks.** Strategy every 300 hours (10 sols), the economy every 90 hours (3 sols) and tactics every 30 hours (a sol).
3. **Front scoring.** Value = worlds ×3 + station sites ×0.5 + lane key 6 + on a lane 1.5 + held by the player 2 − Astrovalent-held 2, less 1.2 per 1,000 ly from the nearest place it holds, less threat × 8 × the difficulty's risk weight. Threat is the strength it has seen within 1,200 ly of the front against its own total.
4. **Jobs.** Its weakest fleets (two at easy and medium, three at hard) expand while unclaimed fronts remain, never its only fleet. Of the rest, a share defends (easy 60%, medium 35%, hard 15%) and a share attacks (easy 15%, medium mirroring the player between 20% and 75%, hard 85%). Fleets with no target worth the odds defend. A fleet keeps its job and target while they still hold.
5. **Odds.** It attacks only when its strength is at least 3 (easy), 1.5 (medium) or 0.9 (hard) times what it knows is at the target. Strength is attack × health at V1, summed.
6. **Break-off.** Its fleets break off at 30% losses or 1.2:1 odds (easy), 45% or 2:1 (medium), 80% or 5:1 (hard). Hard fleets sent to a lane key (a choke point) never break off: the spec's sacrifice for choke points.
7. **The three games.** Easy defends and runs. Medium mirrors the player's attacks per year (4 a year reads as fully aggressive), a third of the way each decision. Its attacks on the player's fronts are raids, not conquests: the slow burn that drains and stalls rather than wipes out. Neither goes for the player's homeworld. Hard plans its next 15 fronts, lane keys first, and will strike the homeworld once it knows where it is.
8. **Helian personality.** Every attack fleet goes to the single best target (massing on one front); 35% of attackers raid the player's lane fronts (raids last the raiding doctrine's 450 hours). A Helian fleet in a lane key it holds raises an interdiction field when it has the energy, and a raiding fleet near a Lepidex swarm (within 900 ly) vents a surge onto the player's front and withdraws.
9. **Rajian personality.** Lane keys it holds weigh double in defence (fortifying), quiet deep-space fronts get +4 as targets (folding onto the undefended), and once Early cloaking is researched its defenders at lane keys wait cloaked.
10. **Cloaking (proposed rule).** A Rajian fleet holding still can cloak. It is seen only within 60 ly of an enemy sensor, by an enemy fleet in the same system, or where Sirensight Wrems watch. It attacks whatever arrives unless it holds fire or evades, and in that battle its squads are spotted at the stealth distance until they first fire. Any order uncloaks it.
11. **Interdiction fields (proposed rule).** A Helian fleet in a front can raise a field for 5,000 energy. For 3 years no Rajian fold can land in that front or pass through it. Jumps inside the front, folds out of it and Helian travel are unaffected.
12. **Economy.** Each settlement with a free builder takes the first thing on the phase's build order it can. Nothing is ordered that would leave net capital or energy below 10% of income once its upkeep is paid, or that would dip below half a year's upkeep in the bank. Ships get a share of spare capital (35%, 50%, 70%) in batches of 6, of the hull furthest below its share of the personality's mix for the phase. The AI keeps to the fleet ceiling of its phase and rank, as the player will. New ships join the nearest fleet within 1,500 ly that has fewer than 150 ships; they gather at the yard until the order is done, then sail as one (this also applies to the player's reinforcement orders now). Otherwise they form a new fleet, which waits at the yard until it has 24 ships.
13. **Research.** Paths are opened in the difficulty's row order (easy: development, expansion, military; medium: development, military, expansion; hard: military first), then up to three technologies a decision, cheapest first in that order. A version step is taken when it costs no more than half of the research points in hand.
14. **Expansion and nests.** An expanding fleet goes to its front, then to the nearest system it can settle; one outpost (or station) a decision. If nests block every settleable system, four companies of infiltrators are trained, picked up and landed.
15. **Influence.** Emergency funds when capital falls below 5% of a year's upkeep; otherwise captured charts while it can afford a year's upkeep.
16. **Tactics.** Its fleets weight targets their squads already fire on ×1.6 (focus fire). In a fleet with heavy hulls, corvettes and frigates escort, cruisers and heavier suppress, and strike craft screen.
17. **The player profile.** It is recorded every game, at every difficulty, and kept in the browser's IndexedDB: each in-game year, when the page is hidden, and when a game ends. It holds lanes travelled, ships built, formations and doctrines fought in, the first attack's year, what a beaten fleet (one that lost half or more) does within 10 sols, and each game's attacks per year. The hard AI uses it: +3 in its mix for the counter of each of the player's two favourite hulls, the formation that counters the player's favourite, ×1.5 defence on the player's favourite lane, 30% more fleets home until a year past the player's earliest first attack, and pursuit of beaten fleets if the player usually retreats.

## Milestone 8 interpretations

Every value is in `data/doctrine.json` and marked proposed there unless the spec fixes it.

1. **Formations** are slots in battle units, x toward the enemy and y to the right. A line is one rank of warships with strike craft 3 BU behind; a wedge puts the heaviest hull at the point and the rest back in pairs; a screen puts strike craft and the lighter half of the warships 6 BU ahead; a sphere rings the heaviest third of the warships with everything else at 5 BU. A formation sets where squads deploy (and so which hidden group bonuses they earn); it carries no stat bonus of its own. Hand-placed positions override the preset per stack or group.
2. **Facing.** Fleets holding a system face the way a newcomer comes in; the newcomer faces back at them.
3. **Kilometres.** One battle unit is 10,000 km, so a fighter's reach is 40,000 km. Play legs run from 10,000 to 500,000 km, at most 8 legs a route, 6 plays a fleet, 12 groups a fleet.
4. **Roles** (advance, defend, flank, hold) are a group's default standing order; a standing order overrides the role. Loose stacks follow the fleet's stance.
5. **Standing orders.** Advance closes on the enemy. Defend holds near its slot and answers fire. Hold keeps its slot and fires only at what comes into reach. Screen keeps 8 BU ahead of the fleet's main body, intercepting what comes at it and preferring strike craft (×2). Escort keeps within 3 BU of the fleet's largest warship squad and fires at what threatens it. Flank swings 14 BU out to the side of the enemy (the side of its slot), then closes. Suppress fires at the enemy's strongest armed squads first. Jam holds its slot; enemy squads within 10 BU take twice as long to lock on. Regroup returns to its slot.
6. **Doctrines.** Aggressive (aggressive stance, attack-moves, breaks off at 75% lost or 4:1 odds); defensive (defensive stance, moves, 60% or 3:1); raiding (aggressive, prefers unarmed ships ×3, recon ×3, carriers ×2, bombers ×1.5, 30% or 1.5:1, home after 450 hours); siege (aggressive, prefers warships ×1.5 and battleships, dreadnoughts and motherships ×2, 70% or 3:1); screening (defensive, prefers strike craft ×2 and bombers ×3, 50% or 2:1). Odds are attack × health of everything present. A fleet that breaks off takes the evade stance and leaves as the evade rules allow (a recalibrating Rajian drive still holds it).
7. **Auto and manual.** New fleets start on auto with no goals, which holds them where they are. Any move, attack-move, patrol, fold, stop or hold order from the commander takes the fleet under manual command; stance changes do not. In a battle the commander fights by hand, the side's fleets run no plays and do not break off by themselves.
8. **Goals,** reviewed once a sol, up to five, worked in turn: take (go there by the doctrine's order and fight what is known in the front until the front is claimed, then the next goal), hold (go there and meet what comes), patrol (walk between two fronts), raid (attack-move there, stay 450 hours, return to the nearest held world or station with a yard or depot, or the homeworld).
9. **Playbook conditions:** outnumbered or outnumbering (1.25 times the strength), attacking (it arrived to fight), defending (the enemy came to it), station (an enemy settlement in the system), choke (a key front), always. The first that holds runs as the fleet enters a battle.
10. **Composition and reinforcement.** Below 75% of its composition an auto fleet orders what is missing at the nearest own yard able to build each hull, paid as any order, no more often than once a cycle (900 hours). The ships gather as "<fleet> Reinforcements", sail to the fleet and join it. When nothing can be built or paid for it posts a request, at most once in 4,500 hours (five cycles).
11. **Designs.** Fit is proposed as a 10% trade between two battle stats: assault (+attack, −range), armored (+defense, −speed), long range (+range, −attack), fast (+speed, −defense). Recon ships take no fit. Versions are retrofitted empire-wide (milestone 6), so a fleet's design version is a target: one above what the empire fields is posted as an upgrade request; the project itself is run from R&D.
12. **Joining and splitting.** Two idle fleets in one system can join: crews and morale pool by size, the receiving commander keeps command, groups are renumbered, and the later drive readiness holds. A group can leave as a fleet of its own, keeping its crews and morale under a new Lieutenant Commander.
13. **Reports.** Auto fleets report victories, defeats and stalemates with their losses, the plays they run, breaking off, reinforcements ordered and joined, and requests for reinforcement and upgrades.

## Milestone 7 interpretations

Every value is in `data/morale.json` and marked proposed there unless the spec fixes it. Morale is kept as a share and shown as a percentage.

1. **Empire morale** uses the spec's proposed make-up: 55% worlds and stations by population, 25% fleets by size, 20% the share of the last 20 battles won (65% before any). It moves a quarter of the gap to that figure a year. It starts at 65%. With capital at zero it loses a point a year (spec: Empire management). At zero the war is lost: the side is marked and told; the campaign ends it in milestone 10.
2. **Shocks.** A lane key or fortress front changing hands: −8 to the loser, +6 to the taker. A major world (C-1 or larger, the homeworld, a resource station, or anything with a trade line port) lost: −4, taken: +3. A new outpost or station: +1.
3. **World morale** rises toward 40% + 20% × its share of slots built + 5% if supplied + 5% if growing (at most 70%), a fifth of the gap a year. Each sol of a space battle in its system costs 1 point, of a ground battle on it 2, of a battle elsewhere in its front 0.2.
4. **Fleet morale** starts at 70%. A fleet's base is the nearest held world or station with a shipyard (any class), supply depot or forward depot (spec). At the base it recovers 40 points a year and the time away resets; within 1,600 ly of the base 15 a year; recovery stops at 80%. Beyond 1,600 ly it falls 4 points a year plus 3 per 1,000 ly beyond, growing by half for each year away. An unsupplied front costs 10 a year more and a leaderless fleet 10. Losses cost 0.6 × the share of ships lost; a victory adds 8 and a defeat costs 5.
5. **The links.** Above 85% the empire lifts every world, station and fleet to at least 60% at once. Below it, each is pulled 15% of the way toward the empire a year (spec: gradually).
6. **Morale in battle**: attack and defense × (0.6 + 0.6 × morale), so a fleet at two-thirds fights at par, at 100% at 1.2 and at 0 at 0.6.
7. **Crews.** The fleets that open the war are trained. New ships join green, or trained where their world has a fleet academy, and a fleet's grade is the crew-weighted average. So replacements lower it (spec). Each battle adds 0.15 to the survivors' grade (0.3 for a victory), up to elite. Each grade adds 5% to attack and defense.
8. **Commanders.** New fleets get a Lieutenant Commander free, with a name drawn per faction. Wins in a row and losses in a row count only decided battles. A commander dies when the fleet loses more than 60% of the ships it had at the start of the battle. A leaderless fleet fights at 90% and its morale drains until a new commander is appointed: 5 billion UC and 3 influence, halved with a fleet academy anywhere in the empire. Each rank adds 3% to attack and defense and cuts morale loss by 5%. Command abilities stay with the player's rank and arrive with the fleet designer (milestone 8).
9. **Rajian command range**: a Rajian fleet out of communications fights at 80% attack and 90% defense. Communications come from the homeworld, recon ships, a communication line on a held world or station (2,200 ly, the comms range), and a quantum-locked node (1,000 ly). Quantum-locked communication removes the limit.
10. **Helian swarm link**: Helian strike craft in a fleet that holds a warship (its command ship) gain 15% attack and 15% battle speed, and lose both when no warship is left in the fleet.

## Milestone 6 interpretations

Every value is in `data/tech.json` and marked proposed there unless the spec fixes it.

1. **The trees.** Every technology in the spec's tables and the tech tree document is a node. The document's proposed ([New]) items fill the gaps, among them three researchable pre-war nodes a side (Rajian: orbital docking, fold navigation, survey beacons; Helian: reserve power, navigation references, orbital maneuvering). Hulls get a node each so nothing is researched before its date. Starting nodes unlock the fighter, recon ship, dropship and the opening buildings.
2. **What unlocks what.** Every building and hull belongs to exactly one technology per side (the loader checks it). Version caps: pre-war navigation gives spacecraft V2; Phase 1 light-hull production (Rajian) or compact power units (Helian) V3; Phase 2 reinforced hulls or hull-penetrating missiles warships V2 and spacecraft V4, adaptive shielding warships V3; Phase 3 quantum-density shields or energy warp disruptors warships V4 and spacecraft V5; Phase 4 quantum-lattice armor or wave-tunneling cannons warships V5. The science ship is Phase 1 Expansion, the research ship Phase 2 (spec open question: their dates).
3. **Story gates by year until the acts.** First cloak 2425, gravitic break 2390, Rajian quantum-locked communication 2915, Helian parity 2925. Milestone 10 moves them to the acts.
4. **Stagnation** runs from 2870 for up to 50 years, ending when either side completes its quantum-locked communication.
5. **Research needs its path open.** Research needs the phase, its date or gate, its prerequisites and its row's path for that phase. Paths open for influence (8, 20, 45, 90, 180 for Phases 1–5) once reputation reaches 40, 120, 260, 450, 650. Pre-war paths start open. A path is one row of one phase (spec).
6. **The unlock rule for upgrades** checks, in order: the act's tier (the phase of the technology granting the version), the reputation threshold, the opened path, the technology itself and the money on hand. An upgrade also needs its hull researched.
7. **Reputation and influence** (spec open question: taken as a threshold and a currency). Reputation starts at 50 and is kept between 0 and 1,000: +5 a victory (plus 0.02 per enemy ship lost, up to 25), −6 a defeat, +4 a claimed front, −6 a lost one, +1 a year per lane key held, +3 per nest threat level, +5 a guardian, +10 a roamer. Influence starts at 10 and accrues 2 + 0.02 × reputation + 1 per lane key a year. It buys emergency funds (10: half a year of capital income), captured charts (6: the nearest uncharted front) and reinforcements (15: twelve of the best strike craft in service at the homeworld).
8. **Experience and ranks.** Commander 0, Captain 100, Commodore 300, Rear Admiral 700, Admiral 1,500, Fleet Admiral 3,000, Grand Admiral 6,000. +20 a victory (plus 0.1 per enemy ship, up to 250), −10 a defeat (never below the rank's floor), +30 a claimed front, +10 per nest threat level. Rank opens 40% to 100% of the phase's fleet ceiling; the ceiling is shown now and enforced with the fleet designer (milestone 8). Command abilities arrive with commanders (milestone 7).
9. **Battle payouts.** The winner takes 5% of the enemy's lost ship value in capital, salvage of 2% in materials, and 0.2 research points per spacecraft and 2 per warship destroyed. The loser pays 2% of its own losses. Battle morale arrives in milestone 7.
10. **Research sources before institutes.** The homeworld gives 20 points a year. A science ship gives 6 a year where the enemy holds nothing and has no fleet, or 300 TJ of energy a year where it does. A research ship adds 14 a year toward the cheapest technology the enemy has and the player lacks, shields first, while enemy territory is in its view. It needs no path or points. An AV core is worth half the current phase's first cost (12.5 points pre-war, 12,800 in Phase 5).
11. **Studies.** A science or research ship flies to a body at in-system speed, studies it for a cycle and earns 5, 10, 30, 80, 200 or 500 points (Pre-war to Phase 5), times 0.7 to 1.4 by body type. Each body once per side; leaving abandons the study.
12. **Version projects.** A step to V*n* costs 40 × 4^(n−2) research points and 30 × the hull's V1 price × (n−1), paid as a ship is (materials, capital, energy). The recon line costs 60 points and 400 million UC (science ship), then 500 and 3 billion (research ship); the science ship sees 1.5 times as far, the research ship twice. One rollout per hull at a time.
13. **The retrofit sphere** starts at the credited settlement: the supplied one with the most yards (the spec's "contributed most"). It spreads at a steady rate and reaches the farthest holding or fleet in 5 + 5 × (reach ÷ 14,000 ly) years, a quarter year less per yard or overhaul dock, kept to 5 to 10 years. Ships keep their health share as they change version. Yards build at the newest version that has reached them.
14. **Repairs and replacements.** Repairs restore 15% of a ship's health per cycle (30% with an overhaul dock, more with repair technologies) and are paid up front; leaving the yard refunds what was not restored. Replacements and rebuilt fleets arrive after half the hull's build time. Yard classes from the spec: light shipyards spacecraft, shipyards corvettes to cruisers (and spacecraft), capital shipyards battleships and larger. Replacement crews join green (or trained with a fleet academy) and lower the fleet's grade (milestone 7).
15. **Effects.** Sensor technologies widen fleet and survey views; Helian energy technologies raise energy yields by 10–15%; Rajian outpost links lengthen the fold-range supply chain by 400 ly each; neural links and conduit ground equipment train troops a level higher; repair technologies speed repairs. Quantum-locked communication's 1,000 ly range is recorded for the communications rules of milestone 7.
16. **The Helian side** researches nothing on its own until the enemy AI (milestone 9).

## Milestone 5 interpretations

Every value is in `data/units.json` (`ground`) or `data/astrovalents.json` and marked proposed there unless the spec fixes it.

1. **Troops in companies.** Ground units are counted in troops and trained in companies of 1,000. Per trooper: scout attack 3, resistance 2, health 12; infiltrator 10, 4, 30; defender 8, 6, 30; militia 3, 1, 12.
2. **Who fights for a world.** The garrison is the militia (0.1% of the people) or the defender branch (1%), never both, plus every unit based there. Militia and branch losses come out of the population. A garrison building adds 25% resistance to the world's defenders (two at most). The Military rating scales defenders' attack and resistance with the rating factor.
3. **Unit level** runs from 1 to 5; each level adds 25% to attack, resistance and health. Survivors gain half a level for a win, a fifth for a loss. Research raises levels from milestone 6.
4. **Orbital backing** is 1 + P / (P + 40 × troops), where P is the attack of the side's ships in the system. It multiplies attack, resistance and health, up to double. A contested orbit halves the bonus. Landing needs one of your fleets in the system and no enemy fleet or guardian there (spec: win control of the system's space first).
5. **Scouts** add up to 30% to infiltrator attack, the full bonus at one scout per ten infiltrators. Scouting a world from orbit reveals nest strength, defenders and levels. Without it, nests show only their count and species once the system is explored.
6. **A round** is one sol. Every trooper fires a tenth of its attack's worth of hits a round, each hit following the space damage rule. Damage is spread across the other side by numbers. Morale falls 1.6 times the share of starting troops lost and breaks at 12%. A world fights at its own morale.
7. **Supply** costs 4 kt, 20 million UC and 2 TJ per 1,000 troops a round, drawn from the empire's stocks. A cut-off world draws on local stores of 200 kt, 1 billion UC and 100 TJ per million people, three times that with a rations store.
8. **After the fight.** Survivors of a landing go back aboard their fleet, or another of theirs in the system with room; the rest are lost. A beaten enemy world is occupied: it yields nothing while the attacker holds it 6 cycles (spec), paused by a fleet of the owner in the system. The owner can counter-land. A captured world keeps its class, starts at 30% morale and yields half until morale reaches 50%, recovering 10 points a year.
9. **Nests.** About 70% of unsettled worlds hold 3 to 8 nests (spec: about 70%), all of one species. Fronts an empire starts holding see only threat 1 and 2; deep-space fronts lean to higher threats. Homeworld territory systems hold none. Nests grow 5% a year, up to 2.5 times their first size. Phase multiplies every creature stat (1, 1, 1.4, 2, 2.8, 3.8 from Pre-war to Phase 5).
10. **Control gates.** An outpost needs 15% control. A settled world climbs only with its class's control. Below it, growth stops at the next class's population.
11. **Species abilities.**
    - Cybats raid outposts and small stations on their front about 0.6 times a year with 30% of a nest, costing 15% of the people and 15 points of morale if they win. In debris fields they guard systems as flocks.
    - Psyonites cost settlements in their system 5 morale points a year (to a floor of 20%), and orders to fleets there start a sol late.
    - Pyroclasmic Hounds nest only where the system holds a volcanic body and halve the attacker's orbital backing.
    - Sirensight Wrems let both sides see stealth fighters at full distance in battles in their system.
    - Warbeast Drakari kill 15% of a landing force as it lands.
    - Scythehorn Behemoths are few, with 400 health each.
    - Echelonarian worlds have a Hive twice the size of the other nests; clearing it clears the rest.
12. **Guardians** (Cybat flocks in debris fields, Celestial Whirlwinds in nebulae) stand in about a third of those fronts' systems, never in start fronts. Fleets there fight them every sol, each ship firing once under the damage rule; hold-fire and evading fleets do not. Whirlwinds hit every ship in the system each sol.
13. **The Lepidex swarm** forms in nebula fronts: 4% a year, plus 0.0004% per TJ of surge within 1,800 ly. Folds, lane hops, reactors and battles all add to the surge. It heads for the biggest recent surge, then the nearest station or fleet of either side. Fleets in it lose shields, weapons and engines a stage every 60 hours. Firing on it does 10% damage and each volley speeds the stages 50%. Stations lose a building every 300 hours and are lost when bare. A fleet recovers a cycle after the swarm leaves. A swarm lives 6 years; at most 3 at once.
14. **Tranquilizer beams** are a Phase 2 station building (spec: a Phase 2 Expansion technology, proposed placement). One on a supplied station in a front disperses any swarm that arrives there. Support ships arrive with research in milestone 6.
15. **Lures.** A fleet can vent 8,000 TJ as a deliberate surge. Every Lepidex swarm within 3,500 ly turns toward it, and whatever it finds there when it arrives is its prey.
16. **The Celestial Acolyte** appears from Phase 2, 2% a year, in a deep-space front. It takes no damage before Phase 3, hits 20 ships a sol and strips stations fast.
17. **Rewards.** A nest pays 2,500 kt per threat level and an AV core per threat level above 1. A guardian pays 2 cores, a Lepidex swarm 3 and the Acolyte 8. Cores sell for 5 billion UC (click them in the top bar); research spends them from milestone 6.
18. **The dropship** is unarmed: 60,000 health, resistance 4,000, speed 0.8. Its cost, crew and 1,800 to 20,000 troops come from the spec. Light shipyards build it in 300 hours. Troop space counts each hull's V1 figure until versions arrive.
19. **Opening troops.** The homeworld starts with 3,600 infiltrators and 400 scouts, enough for two dropships.

## Milestone 4 interpretations

Every value is in `data/economy.json` and marked proposed there unless the spec fixes it.

1. **Units.** Materials in kilotonnes, capital in UC (the ships' price unit), energy in terajoules, research in points. Opening stocks: 400,000 kt, 600 billion UC, 150,000 TJ.
2. **Campaign phase by year.** Buildings need their phase. Until milestone 10 brings first contact and the acts, the phase follows the year: Pre-war until 2248, then the spec's phase years.
3. **What a system holds.** Planets by star class on log-spaced orbits, scaled by the star's light; moons around giants; belts. A habitable-world system's world is the planet nearest Earth-like light, made terran or ocean. Its habitability is rolled 30% H-3, 40% H-2, 20% H-1, 10% UH-1, since the spec calls these systems ideal to colonize. Other bodies are scenery, too poor to settle.
4. **Sites.** Station sites take any building that fits a station. Listening posts take sensors, communications, a reactor, a defense platform and a relay. Resource systems hold a mining station: extraction works and reactors, with materials ×1.5.
5. **Opening colonies** stand on the best habitable worlds of the side's held gate fronts, spread across them, 20 to 150 million people each (C-1 or C-2 where the world allows). The homeworld is Prime with 12 billion people and 15 opening buildings.
6. **Yields.** Taxes are 18 UC per person per year times the Economic rating factor. Each producing building gives its output times its rating factor (0.8 at 1 up to 1.6 at 5). Fabrication plants cut build cost 15% and time 25%; automated industry raises every yield 30%.
7. **Upkeep.** Ships cost 2% of their price in capital and 0.4 TJ (spacecraft) or 30 TJ (warships) a year. Each settlement costs a base amount per class step, plus each building's own upkeep.
8. **Population.** Growth follows habitability (8%, 6%, 4% and 2% a year), easing off near the grade's cap. Rations stores and colony support hubs speed it. Cut supply shrinks it 3% a year. A world climbs a class when it reaches the next population. Astrovalent control counts as complete on settled worlds until nests arrive in milestone 5. S-1 needs a trade exchange and a shipyard, read from "with trade, military and government". Classes do not fall.
9. **Stations** start at 800 people and grow 6% a year, climbing a level as each level's population is passed.
10. **Founding an outpost** needs an explored system with a settleable world and one of your fleets there. The expedition costs 30,000 kt, 25 billion UC and 3,000 TJ. It flies to the world at 0.05 AU an hour, then holds it 6 cycles (spec). An enemy fleet in the system stops the clock. Stations work the same way and take 6 cycles to build. Astrovalent nests do not block settling until milestone 5.
11. **Front control and claims** now come from real holdings: holding more worlds and stations than the other empire controls a front, unless an enemy fleet is there. Before anyone holds anything, the start state's owner keeps it. Owning 65% claims the front and makes its owner yours.
12. **Supply.** Helian supply runs along lanes, spurs and home links through controlled fronts. Rajian supply hops controlled fronts within 2,200 ly of each other. A cut-off settlement yields nothing and builds nothing.
13. **Ships** cost their UC price in capital, plus 1 kt of materials per 10 million UC and 1 TJ per 500 million UC. Each building that builds a hull is one production line. Frigates to cruisers need a supplied foundry somewhere in the empire, battleships and larger a capital foundry. New ships gather in a "Yard" fleet at the world that built them.
14. **At zero.** Stocks stop at zero. With no materials and no capital, production halts. With no energy, folds and lane hops wait, and shields drop to half their resistance.
15. **Rajian flights inside a system** recalibrate the fleet's drive for 1 cycle (the open question, proposed).

## Milestone 3 interpretations

Every value is in `data/combat.json` and marked proposed there unless the spec fixes it.

1. **Battle space.** A battle is fought in the system where the fleets meet, in battle units (BU): range 1 = 4 BU, speed 1 = 4 BU per in-world hour. Fleets already there hold the centre; an arriving fleet deploys 30 BU out along its approach. Squads see 24 BU; stealth fighters are seen at half that.
2. **Squads are the markers.** A fleet fights as its markers: one squad per ship up to 50, then the stacks. A hand-made group fights as one squad (so its size is what the hidden bonus counts). Every hit still lands on one ship's record.
3. **Volleys.** Every live ship in a squad fires once per in-world hour at its squad's target, after a quarter-hour lock (1.5 h for stealth fighters, which strike from farther out). The counter multiplier applies after the damage rule.
4. **Who starts a battle.** Fleets meet when one arrives where the other is at rest. A battle starts if either side is ready to fight: attack-move, aggressive, or defensive while not just passing through. Two hold-fire or evading fleets pass each other. A fleet arriving at a battle in progress joins it.
5. **Stances (proposed defaults).** Defensive is the default (recon ships evade). Aggressive hunts anything in the system. Defensive holds within 12 BU of its line but answers any enemy squad that has fired in the last two volleys, wherever it is. A fleet that arrived to attack closes on the enemy whatever its stance. Hold fire never shoots. Evade keeps away and slips out after 2 h clear of enemies, if its drive allows.
6. **Settling the counter circle (proposed).** The fixed counters needed rules as well as multipliers. A bomber's hit on swarm drones blasts on through the squad (damage beyond a kill carries to the next drone). A bomber's payload ignores warship and station resistance. Interceptors see stealth fighters at full detection range. Strike craft kite slower enemies they outrange; warships hold their line. Each counter is tested in an equal-cost battle both ways round.
7. **Point defense.** Corvettes fire 12 and frigates 16 extra shots per volley at strike craft, each at 10% of the main attack.
8. **Carried craft** stay docked at the start of a battle and launch one squad every quarter hour. Docked craft are lost with their carriers.
9. **Ending.** A battle ends when one side has no ships left, has withdrawn, or no damage has been done for 24 hours (a stalemate; 240 hours at most). Fleets that lose every ship are removed.
10. **Pause on battle (designer's call needed).** At world speed a skirmish is settled in a fraction of a second. So when a battle involving your forces begins, the world stops at that hour and pauses, and the alert offers Take command. Tab lets the automatic commander settle it.
11. **The battle clock** runs while you command a battle; the rest of the world moves at battle pace with it.
12. **Hidden bonuses** start at 5% when a formation's condition holds and grow to 25% with time held, ships alive and kills (10 for the full share). Losing a ship halves the time held. They last one battle and never appear in the interface.

## Milestone 2 interpretations

Proposed values are in `data/balance.json`, `data/units.json` and `data/map.json → clusters`.

1. **Hyperlanes cut distance 100× (designer).** A Helian hop takes the flown length ÷ 100 at the ship's drive speed. Drive speeds come from the spec's drive table, at proposed values: spacecraft 3× light (quantum ion, 1–5×), warships 30× light (antimatter, 10–100×). A typical 1,300 ly hop is about 4.3 years for spacecraft and 5 months for warships, close to the spec's "about 5 years" in Phase 1. Phases scale speeds by 1, 2, 3.3, 5.8 and 7 and divide recalibrations by the same factors. Until campaign phases exist (milestone 10), Phase 1 rates apply.
2. **Lanes as flown (designer).** Helian fleets fly on the drawn lane: the curve through the lane's fronts is computed once in the simulation (`src/sim/lanePaths.ts`), and the renderer draws that same curve. Each cluster joins the main lane at 2 to 6 entry systems (⇌ on the region map): first a gateway toward each neighbouring front, then the systems nearest the lane, spread apart (proposed spacing). A hop runs from an entry system onto the lane's nearest point, along the lane, and off to an entry system of the far cluster. Inside a cluster, local hyperlanes link the systems (minimum spanning tree plus each system's 2 nearest neighbours, proposed) with the same 100× cut. Helians never recalibrate.
3. **Spurs are weaker lanes (designer).** Spurs to deep-space fronts cut distance 50×, keeping the spec's double travel time.
4. **Rajian jump budget (designer).** A warp core holds the fleet's jump range. Every jump, a fold between fronts or a jump inside a cluster, spends its distance. Once 25% or less is left, the core recalibrates and the full range returns. Every fold between fronts is followed by a recalibration, even with range to spare (designer). Spacecraft: 2,200 ly; 6 cycles after a fold, 1 cycle inside a front once the budget runs low (designer). Warships: longer range by hull (proposed: corvette 2,600 ly up to dreadnought 4,400 ly), rising to 1.5× at V5 (proposed). Recalibration is 6 cycles at V1, falling evenly to 1 cycle at V5 (6, 4.75, 3.5, 2.25, 1). A jump longer than what is left recalibrates first. The fleet's oldest, shortest-ranged hull sets its drive, and spacecraft ride along on a warship drive. Folds are measured front to front (cluster centres), as the generator's reach rule is; jumps inside a cluster, system to system.
5. **A fold mid-route lands at the system nearest where it came from**; the last fold lands on the chosen system.
6. **Uncarried strike craft (designer).** Until warships exist, spacecraft jump and fly as they need. The carrier rule starts in the corvette's year, 2303, or earlier for a side that fields a warship. From then, craft count as carried when the fleet's hulls that carry their type have room at V1; uncarried craft hop one front per order.
7. **Routes avoid unknown space.** Helians plan only through fronts they have seen. Astrovalent-held fronts do not block lanes; only the enemy empire's do, until Astrovalents arrive in milestone 5.
8. **Exploration.** A recon ship explores every system of a front on arrival ("surveys a front on arrival"). Other ships explore the system they reach.
9. **Communications.** Sources are the homeworld and recon ships, at 2,200 ly ("one front away"). Relays and command ships join with the structures and hulls that carry them. The out-of-comms combat penalty arrives with combat in milestone 3.
10. **Sensor radii per ship** are proposed (recon 2,500 ly, fighters 700 ly, larger hulls more). Recon sees past the longest lane hop, so a recon ship always sees the next lane front.
11. **Stop in hyperspace.** A Helian fleet already on a lane or mid-cruise finishes that hop before it stops.
12. **Attack-move** always fights at its destination (milestone 3). Formations wait for the fleet designer (milestone 8).
13. **Versions raise stats by system** (milestone 3): weapons raise attack, engines speed, shields resistance, armor health and navigation range, each by 25% per version, only where the ship may upgrade that system.
14. **The test armada** in the debug panel (2,000 cruisers, 10,000 fighters, a pack of 4 corvettes) exists only to show the marker display at full size. Its corvettes count as fielded warships, so they start the carrier rule for that side.
15. **System roles (designer: 3 to 5 habitable worlds; the others hold stations, listening posts and the like).** The primary system is always a habitable world; the others go to sun-like stars (F, G and K weighted highest, never O or white dwarfs). Station sites match the front's orbital station slots. One listening-post site sits at the cluster's edge, two on listening-post fronts. Every other system is a resource system. The star weights and site counts are proposed (`data/map.json → clusters.roles`). Roles show on labels and panels once a system is explored.
16. **Front claims (designer).** Owning 65% or more of a front's habitable worlds and station sites claims it (`data/map.json → control.claimShare`). Taking worlds and stations arrives with colonies and conquest (milestone 4 on); the rule and its tests are in `src/sim/control.ts`.

## Designer decisions

- Each front is a tight cluster of dozens of star systems, 100–500 ly across, with region maps. Helians ride hyperlanes between fronts; Rajians fold. Inside a cluster Helians move faster and never recalibrate; Rajians jump and recalibrate (added to the spec's build plan).
- Rajian folds are instant. Every jump spends range; at 25% or less left the core recalibrates. Every fold between fronts is followed by one. Spacecraft: 6 cycles after a fold, 1 cycle inside a front; 6 cycles for warships at V1, down to 1 cycle at V5. Range scales with the hull and its upgrades.
- Hyperlanes cut effective distance 100× (not a speed boost). Helian fleets fly on the lane line. Each cluster connects to the main lane at 2 to 6 entry systems and has local hyperlanes inside.
- Layered maps go one level deeper: every system can be entered, showing its star, planets, moons, belts, stations and colonies, with ships flying between them to research, build stations and colonize. Added to the build plan under milestone 4 (worlds and economy), with science and research ships' work there under milestone 6.
- Rajian fold targets are fronts seen by a Rajian recon ship's view, plus held fronts and the homeworld.
- Fold and lane energy is a ledger until the energy stock arrives in milestone 4.
- Starting jump range is 2,200 ly (one front: the longest lane hop the generator allows). The generator now rerolls any map where folds of that length cannot reach every front and both homeworlds. At the spec's 1,500 ly, a typical map left the Rajians only 7 of 37 places in reach. This was decided without your answer; it is one value in `data/balance.json` and `data/map.json` if you'd rather change it.

- Arrow keys pan the camera; WASD stays free for unit orders (A attack-move, S stop). This replaces the spec's "WASD or edge scroll".
- Tab pauses and resumes.
- Right-drag pans the camera (the map stays under the cursor). A right-click without dragging is left for move and attack orders from milestone 2.
- Fronts with proper names keep their type; numbered working names draw a new type each playthrough (confirmed).

## Open questions for the designer

- **Research pace.** At 20 points a year plus studies and salvage, the pre-war nodes take a few years and Phase 1 a few decades. Institutes (Phase 3, 400 a year each) take over later. These rates are the first to tune.
- **Upgrade price.** A fleet-wide version step costs 30 V1 hulls' worth per step. Confirm it should be an empire project of that size.
- **Astrovalent roster** (spec open question). The ten species are built as listed; their numbers are the first to tune.
- **Ground war scale.** Militia at 0.1% makes a 100-million colony a 100,000-strong garrison, against 1,800 troops a dropship. Taking settled worlds is therefore a late, large-fleet affair, while nests (1,000 to 8,000 creatures) are within reach early. Confirm that is the intended balance.
- **The economy's scale.** The starting stocks, taxes and building outputs are first guesses: a homeworld earns about 260 billion UC a year, enough for some 800 fighters or 17 corvettes. These are the first numbers to tune in play.
- **Pausing for battles.** Should the world pause when your forces enter a battle (built that way now), only slow down, or carry on unless you take command?
- **Cloaking and interdiction.** The personalities need them and the spec has no rules for them. Both are built as proposed above (60 ly detection, a field of 5,000 energy for 3 years) and open to the player. Confirm the rules or replace them.
- **How hard is hard.** The hard AI has been run headless, not played against. Its aggression, odds and choke-point sacrifices are the first numbers to tune in play.
- **The fleet ceiling's scale.** Phase 1's 5 fleets of 30 now open at every rank (milestone 11). Both empires still reach the 150-ship cap in the first two years, so the pre-war and Phase 1 are about using the ships well rather than building more. Confirm, or let the pre-war ceiling sit below Phase 1's.
- **The pace of expansion.** After the balance pass the AI claims Astrovalent fronts, but slowly: a Rajian dropship trip costs a 6-cycle recalibration each way, and a Helian lane leg between fronts takes years for strike craft. In a headless run on `front-a` with hard AIs on both sides, 52 years in (2262): 37 battles (3 before the pass), the Rajians at 7 fronts, the Astrovalents down from 23 to 21, the Helians still at their 3, because their expanders spend most of those years on the lanes. Confirm the lanes should be this slow for strike craft before warships, or speed up the early war.
- **Academy lessons as scenarios.** Each lesson runs on one fixed map. Should lessons also be offered on the player's own seed?
- **The tutorial's pace.** The tutorial waits for each step to be done. Should it also pause the clock while a card is open?
- **Anchor forces.** The fleets of each anchor battle are proposed. Should they be scaled to the forces the two sides actually have, or stay fixed as the history's set pieces?
- **Fleets on auto by default.** New fleets start on auto with no goals, which leaves them where they are, but on auto they also break off by their doctrine. Should new fleets start under manual command instead?
- **Ship fits.** The spec names a fit per hull without saying what it changes. Built as 10% trades between attack, defense, speed and range. Confirm or replace with named fittings.
- **Morale scale.** World morale tops out at 70% from contribution alone and fleets rest at 80%, which keeps the empire in the spec's usual 60–70%. Only victories lift above that. Confirm.

- **Inside a system.** Built with proposed values: flights at 0.05 AU an hour that cost no energy, and planets by star class (0–3 for O, 3–10 for F and G). Rajian flights inside a system recalibrate in cycles; how many is open (proposed: 1, as inside a front).
- **Command ships.** "A fleet is a group under one command ship or mothership", but no command-ship hull exists in Phase 1. Which ship commands a fighter fleet, for the Rajian command range and the Helian swarm link?

- **Astrovalent share.** 80% of unclaimed fronts start Astrovalent-held, for "mostly held by Astrovalents".
- **Kundal and spacing.** The 600 ly minimum spacing is applied to the homeworlds and Kundal as well as the fronts.
