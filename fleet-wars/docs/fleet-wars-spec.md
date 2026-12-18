# Fleet Wars RTS: baseline design spec

Dec 17, 2026 · @Z

## Overview

Fleet Wars is a real-time strategy game where the player commands the space force of the Rajians or the Helians from the pre-war years around 2210 RSY through the Fleet War to 2930, on a 3D map of 35 fronts between the two homeworlds that is generated fresh for each playthrough.

This spec is the baseline to hand to Claude Code. It fixes rules, structures and data shapes. Every number is a starting value to tune in play.

- **History drives the campaign.** Five phases from the Galactic Timeline set what exists, what can be researched and which battles must be fought.
- **Two ways to move.** Rajians fold point to point. Helians ride hyperlanes. The same map plays differently for each side.
- **Escalation.** The war opens with a recon ship and a handful of fighters and ends with a hundred fleets of thousands of ships.
- **An empire under strain.** Every order drains materials, capital or energy. Victories and defeats move morale, reputation and money.
- **Familiar RTS.** Controls, UI and systems follow genre standards. The closest model is a real-time theater of connected nodes with battles fought in place at each node.

**The player’s seat.** The player is the supreme commander of the whole military, not a ship captain. Most of the war runs as autonomous simulation, with each fleet following the strategy and doctrine the player designed for it. The player takes direct control only of the most crucial battles.

## Factions

Both sides share one economy, one UI and one set of victory rules. They differ in movement, ship roster and tech tree.

|  | Rajians | Helians |
| --- | --- | --- |
| Homeworld | Rajia Prime | Helio Prime |
| FTL | Warp fold: jumps point to point between warp designation points, ignoring lanes | Hyperlane: rides the lanes from front to front |
| Movement limits | Jump range (one front at start, about 1,500 ly on this map), spent by every jump. Every jump between fronts is followed by a recalibration; inside a front the core recalibrates once 25% or less is left. Spacecraft recalibrate 6 cycles after a jump between fronts and 1 cycle inside a front; warships 6 cycles at V1, down to 1 cycle at V5. Range grows with the hull and its upgrades. High energy cost per jump | Lanes only, which cut effective distance 100×. An enemy-held front blocks everything behind it |
| Strengths | Firepower, shields, sensors, communications, durable hulls | Speed, numbers, swarm coordination, swarm drones |
| Weaknesses | Slow to mobilize, expensive ships, cannot retreat while recalibrating | Fragile craft, weak in long sieges, swarm falters when its command ship dies |
| Doctrine | Disciplined formations built around corvettes, then frigates, then dreadnoughts | A command ship launching drones, fighters and interceptors |
| Signature rule | **Command range.** Fleets outside comms range of a command ship or relay (one front away at start) fight with reduced accuracy and coordination | **Swarm link.** Strike craft near their fleet command ship gain speed and accuracy and lose both if it is destroyed |
| Counter to the enemy | Gravitic collapse bomb, cloaked ambush, long-range scanners | Warp-interdiction fields: no fold can arrive at a front that has one |

The Rajian player thinks in range circles and cooldowns and can appear anywhere within reach. The Helian player thinks in lanes and chokepoints and arrives sooner, but on routes the enemy can predict.

## Theater map

The play space is a new 3D volume of 35 fronts built around the Void Rift, using the Vortex Galaxy map from the Mirror Worlds app as reference for where the three homeworlds sit. It is not a 1 to 1 copy. The coordinates below are the skeleton, and each playthrough generates its own layout from it.

**Reference taken from the Mirror Worlds galaxy**

| Place | System | Distance to the Void Rift |
| --- | --- | --- |
| Rajia Prime | Stella | 6,500 ly, level with the Rift |
| Helio Prime | Phantom | 6,800 ly, about 4,800 ly below the Rift |
| Kundal | Luminous | 4,600 ly, about 4,400 ly above the Rift |

Rajia Prime and Helio Prime are 9,200 ly apart. The Void Rift is a nebula about 1,000 ly in radius. The three worlds form a tilted triangle with the Rift inside it, which gives the map its height.

**The play volume**

- Coordinates are in light-years from the center of the Void Rift. The volume is about 6,800 wide, 8,800 deep and 9,200 tall.
- Fronts sit at different heights. The camera orbits and tilts, and each front shows a drop line to a faint reference plane so height reads at a glance.
- Everything outside the play volume is a dark gas-cloud nebula with distant stars behind it. Nothing out there can be entered or selected.
- Inside the volume, unexplored space is covered by fog, explored space is dimmed, and space in sensor range is fully visible.

**The three lanes**

| Lane | Route | Length | Character |
| --- | --- | --- | --- |
| Vetra Run | Climbs high over the Rift, passing beneath Kundal | 17,000 ly | Longest and highest. Good sensor ground |
| Rift Corridor | Straight to the Void Rift, then down to Helio Prime | 13,400 ly | Runs through the nebula. Fleets hide, debris damages |
| Hollow Reach Passage | The direct descending line between the homeworlds | 9,400 ly | Shortest and most exposed |

Each lane has three key fronts: the gate nearest each homeworld and the midpoint. A side secures a lane by holding all three.

**The 35 fronts**

| ID | Working name | Type | x | y | z |
| --- | --- | --- | --- | --- | --- |
| V1 | Valis Outpost | Fortress, key | 250 | -5350 | 650 |
| V2 | Outpost Vetra | Listening post | -100 | -4200 | 1300 |
| V3 | Vetra 3 | Shipyard site | -400 | -3000 | 2000 |
| V4 | Vetra 4 | Resource field | -750 | -1850 | 2650 |
| V5 | Kundal Shelf | Listening post, key | -1100 | -700 | 3300 |
| V6 | Rift Crown | Nebula | 100 | -550 | 1700 |
| V7 | Vetra 7 | Resource field | 1300 | -400 | 50 |
| V8 | Vetra 8 | Shipyard site | 2500 | -300 | -1550 |
| V9 | Vetra Gate | Fortress, key | 3700 | -150 | -3200 |
| R1 | Rift Gate | Fortress, key | 450 | -5050 | 0 |
| R2 | Corridor 2 | Resource field | 350 | -3650 | 0 |
| R3 | Corridor 3 | Shipyard site | 200 | -2350 | 0 |
| R4 | Rift Edge | Debris field | 100 | -1050 | 0 |
| R5 | Void Rift Core | Nebula and debris, key | 0 | 0 | 0 |
| R6 | Rift Descent | Debris field | 800 | 0 | -750 |
| R7 | Corridor 7 | Resource field | 1750 | 0 | -1750 |
| R8 | Corridor 8 | Shipyard site | 2750 | 0 | -2700 |
| R9 | Phantom Gate | Fortress, key | 3800 | 0 | -3750 |
| H1 | Stella Gate | Fortress, key | 1300 | -6050 | -650 |
| H2 | Passage 2 | Resource field | 1900 | -5600 | -1250 |
| H3 | Nareth-6 | Debris field | 2500 | -5050 | -1800 |
| H4 | Passage 4 | Shipyard site | 3000 | -4500 | -2350 |
| H5 | Hollow Reach | Resource field, key | 3450 | -3850 | -2850 |
| H6 | Passage 6 | Listening post | 3850 | -3200 | -3300 |
| H7 | Passage 7 | Resource field | 4200 | -2450 | -3750 |
| H8 | Passage 8 | Shipyard site | 4500 | -1700 | -4150 |
| H9 | Helio Gate | Fortress, key | 4700 | -850 | -4500 |
| D1 | Deep 1 | Resource field | 150 | -3900 | 650 |
| D2 | Deep 2 | Listening post | 1100 | -4600 | -600 |
| D3 | Silent Veil | Nebula | 1550 | -200 | -850 |
| D4 | Deep 4 | Resource field | 3000 | -1250 | -2750 |
| D5 | Deep 5 | Listening post | -1900 | 1500 | 1200 |
| D6 | Deep 6 | Resource field | 2600 | -2600 | 1500 |
| D7 | Deep 7 | Resource field | 3800 | -4800 | -3600 |
| D8 | Deep 8 | Listening post | 1500 | 2300 | -2600 |

Rajia Prime is at (600, -6500, 0), Helio Prime at (4900, 0, -4800) and Kundal at (-1300, -900, 4400). The homeworlds are not counted among the 35 fronts.

**Lane fronts** link in order along their lane, V1 to V9, R1 to R9 and H1 to H9, with each end linked to a homeworld.

**Deep-space fronts** sit off the lanes. Rajians fold to them directly. Helians reach each by a slow spur from its nearest lane front at double travel time: a weaker lane that cuts distance 50× instead of 100×. They hold the richest yields and the widest sensor views.

**Front types**

| Type | Effect |
| --- | --- |
| Resource field | High material yield |
| Shipyard site | Extra station slots, faster ship production |
| Listening post | Large sensor radius |
| Nebula | Fleets inside are hidden from outside |
| Debris field | Damage over time to ships, salvage income |
| Fortress | Defensive bonus for the holder |

**Warp designation points.** A front becomes a valid fold destination once a Rajian recon ship has surveyed it or a beacon stands there. A fold needs a surveyed point within jump range, measured in straight 3D distance.

**Kundal** stays hidden and inactive above the Vetra Run until the final phase.

**Fronts are star clusters.** Each front is a tight cluster of dozens of star systems, 100 to 500 ly across, for the player to explore and conquer system by system. The game has layered maps: the theater view shows the 35 fronts and the lanes between them, and zooming into a front opens its region map of systems. Each system can be entered in turn: its system view shows the star and everything in orbit around it (planets, moons, asteroid belts, stations, colonies and other sites), and ships fly between them to research, build stations, found colonies and so on.

- **Between fronts:** Helians ride the hyperlanes from front to front, flying on the lane itself. A hyperlane cuts effective distance 100×. Each cluster connects to the main lane (the lane between fronts) at only 2 to 6 entry systems. Rajians fold.
- **Inside a front:** Helians follow local hyperlanes between systems and never recalibrate. Rajian jumps between systems spend the same jump budget as folds; the core recalibrates once 25% or less of its range is left (1 cycle for spacecraft).
- **Inside a system:** both sides fly between the system's bodies (planets, moons, belts, stations) for research, building stations and founding colonies. Rajian moves inside a system need a recalibration counted in cycles.

**Each front stores:** owner, control percentage, 3 to 5 habitable worlds, orbital station slots, yields, type, lane, key flag and what each side can currently see.

**Start state.** Each side holds its home territory and the gate front nearest it on each lane. The other 29 fronts are unexplored and mostly held by Astrovalents, and neither side knows where the enemy homeworld is.

## Home territory and procedural generation

Every playthrough generates its own map from the skeleton above, so names stay the same but positions, order and direction change and no route can be memorized.

**Home territory.** Each empire starts owning a sphere of space reaching 1,000 to 2,000 ly in every direction from its homeworld. The radius is rolled per playthrough. It holds the homeworld, 4 to 6 settled colony worlds already cleared of Astrovalents, and the nearest gate front of each lane.

**What stays fixed**

- The two homeworlds, Kundal and the Void Rift exist, with the Rift near the center.
- 35 fronts with the same names: 27 on three lanes of 9, and 8 in deep space.
- The three lane names and three key fronts per lane.
- Named places keep their type: gates stay fortresses, the Void Rift Core stays nebula and debris.

**What changes each playthrough**

| Element | Variation |
| --- | --- |
| Whole layout | Rotated to any heading around the Rift, tilted up to 20 degrees, and sometimes mirrored |
| Homeworlds | Each shifted up to 800 ly from its skeleton position |
| Lane routes | Each lane’s curve is re-drawn, with its high point or low point moved by up to 2,500 ly |
| Lane lengths | Between 8,000 and 18,000 ly, so the shortest lane differs from game to game |
| Front order | Fronts between the gates are shuffled along their lane. The midpoint key front stays in the middle third |
| Front positions | Each shifted up to 400 ly, including height |
| Front types | Unnamed fronts draw a new type |
| Deep-space fronts | Placed fresh in the gaps between lanes |
| Worlds, yields, Astrovalents | Rolled per front |

**Rules the generator must pass, or it rerolls**

- Fronts are at least 600 ly apart and neighbors on a lane no more than 2,200 ly apart.
- Each empire’s travel distance to every lane midpoint is within 15% of the other’s.
- Total yield within 4,000 ly of each homeworld is within 10% of the other’s.
- Everything sits inside the play volume.

**Seed.** Each map comes from a seed shown on the campaign screen. Entering a seed recreates that exact map. Anchor battles find their front by name, so they fire wherever that front lands.

**Anchors that hold on every map**

- Rajia Prime, Helio Prime and Kundal always form a triangle. Its shape varies: acute, obtuse, right or isosceles.
- The Void Rift always sits roughly in the middle of the three.
- The homeworlds are never within 4,000 ly of each other.
- Battles tied to a fixed place keep that place.
- The generator concentrates rich resources, habitable worlds and choke points around the anchor-battle zones, so both sides are drawn into them without being forced.

## Campaign

The campaign runs in five phases taken from the Galactic Timeline. Each phase sets the tech ceiling, the fleet sizes and the anchor battles. Phases 1 and 2 use the timeline’s own act tags.

| Phase | Years (RSY) | What history does | What unlocks | Anchor battles |
| --- | --- | --- | --- | --- |
| 1. First Contact War (P1A1 to P1A4) | First contact, by 2248, to 2303 | The RSS Valor is destroyed. Patrols hunt each other. The first true fleets form | Interceptors, bombers and the faction craft, then corvettes, in fleets of up to 30 ships. Thin hulls, plasma cannons, nuclear torpedoes | Loss of the Valor (playable intro). Fleet C against the Helian mothership, with Fleets D and B arriving as reinforcements |
| 2. Skirmish Era and Energy Barrier Wars (P2A1 to P2A4) | 2303 to 2453 | Ambushes, convoy raids, an arms race | A1: reinforced hulls, AI targeting, swarm-link. A2 (2383): frigates, energy-dampening armor, barrier shields against Helian strike wings. A3 (2390 to 2420): interdiction fields against AI maneuvering and the gravitic collapse bomb. A4 (2425 to 2453): Helian 10x FTL against Rajian cloaking | Nareth-6 ambush (2307). Hollow Reach (2310). Silent Veil (2321) |
| 3. Homeworld Escalation | 2453 to about 2650 | Both sides locate the enemy homeworld and build invasion fleets | Colossus-class motherships, warp disruptors, siege cannons. Planet-crackers, quantum-density shields, hyperwave scanners, cloaked dreadnoughts. Homeworld assault | Three-month defense of Rajia Prime. Valor’s Revenge at Helio Prime. Battle of the Void Rift |
| 4. Colonial Arms Race and Stagnation | about 2650 to 2920 | Colony and proxy war to about 2830, then a 40-year research race, a 50-year stall and the quantum-locked breakthrough | Quantum-lattice armor, neural link, hyperwave propulsion, wave-tunneling cannons. Quantum-locked communication removes the command-range limit | Void’s Deception at the Void Rift, about 2920 |
| 5. Final Armada and Kundalian Intervention | about 2920 to 2930 | The Kundalians reveal themselves mid-battle | Nothing new. The last window to win | The Final Armada, then the ceasefire |

Dates after 2453 are estimates worked back from the 2930 end date using the timeline’s own spans: a final battle within a decade of the trap, 50 years of stagnation, 40 years of research before it, and homeworld strikes five years apart. Phase 3 spends its first 190 years on the race to build invasion fleets, with the three homeworld battles falling between about 2640 and 2650.

**Rules**

- **War clock.** The game runs on a world clock and a battle clock, set out under Time and clocks.
- **Acts.** Each act has 3 to 5 objectives. It ends when its last year arrives or when the objectives are done and the player chooses to advance.
- **Story gating.** Nothing above the current act’s tech tier can be researched or bought, by either side.
- **Anchor battles.** Each fires at its year at a set front. The result changes rewards, morale and map control. It does not stop the next phase from opening.
- **No early knockout.** In Phases 1 and 2 homeworlds cannot be attacked and enemy morale cannot fall below 20, because neither side can yet reach the other’s home.
- **Stagnation.** In Phase 4 research costs triple for 50 years, then drop when the first side completes its breakthrough.
- **Both perspectives.** The Helian campaign plays the same history from the other side, starting with the shot that kills the Valor.

**Pre-war.** The campaign opens around 2210 RSY, before the two empires have met. The player has 20 to 50 years to explore, colonize, build and research the pre-war technologies. Each side starts with a recon ship and its first fleet placed on the side of its territory that faces the enemy. First contact comes when the two sides’ forces meet, no sooner than 20 years in. If they have not met by 2248, the loss of the Valor forces it. Phase 1 begins at first contact.

## Time and clocks

The game keeps two clocks: a world clock for the campaign and a slower battle clock for any battle the player runs by hand.

**Calendar.** Dates follow the galactic calendar and are shown as year, cycle and sol.

| Unit | Length |
| --- | --- |
| Sol | 30 hours |
| Week | 10 sols |
| Cycle | 3 weeks, 30 sols |
| Year | 16 cycles and 2 transition weeks, 500 sols |

**World clock.** The player picks a campaign length at the start. The campaign spans about 720 years, from the pre-war opening to 2930.

| Preset | Full campaign | One year takes | Battle clock, per minute |
| --- | --- | --- | --- |
| Rapid | 5 hours | 25 seconds | 4 sols |
| Fast | 10 hours | 50 seconds | 2 sols |
| Standard | 20 hours | 100 seconds | 1 sol |
| Long | 40 hours | 200 seconds | Half a sol |
| Endless | 80 hours | 400 seconds | A quarter sol |

These lengths count world-clock time. Battles fought by hand add to them.

**Battle clock.** When the player takes manual control of a battle, time slows to the battle rate. The battle rate is one sol per minute on Standard and scales with the campaign length in the same proportion as the world clock, so a campaign running twice as fast also fights its battles twice as fast. When the battle ends or is handed back to auto, the game returns to the world clock. Simulated battles always run on the world clock.

**Speed control.** Both clocks have pause, quarter, half, normal, double and 4x.

**One timeline at every length.** Whichever campaign length is chosen, the war reaches the same events in the same in-world years. What changes is how much the player can build and how fast the game plays.

- **Durations are in in-world time.** Phase dates, anchor battles, technology dates, build and research times, travel, retrofits, hold periods, population growth and morale drift are all measured in sols, cycles and years. They take the same in-world time on every length and less real time on a faster one.
- **Effort scales with the length.** A faster campaign gives the player less real time per in-world year, so requirements are lower and output is higher. A slower campaign gives more time to plan, so requirements are higher and output is lower.
- **Ceilings never scale.** Phase gates, story gates, fleet caps and world class thresholds are identical on every length, so no one outruns the history.

| Preset | Costs and research requirements | Output per in-world year |
| --- | --- | --- |
| Rapid | 60% | 140% |
| Fast | 80% | 120% |
| Standard | 100% | 100% |
| Long | 120% | 85% |
| Endless | 140% | 70% |

Costs cover materials, capital, energy and research points for ships, buildings, upgrades, repairs and technologies. Output covers every yield and every battle reward. The enemy AI gets the same scaling as the player. The percentages are proposed and are the first thing to tune in play.

**For the build.** Every cost and yield in the data files is the Standard value. The code multiplies by the preset. Any figure given in real seconds, such as the bomber’s 2 to 3 second speed boost, is the Standard value and scales with the battle clock.

## Core loop and controls

The game is one continuous real-time map. The player zooms from the whole theater down to a single front, and battles are fought in place. Battles the player is not watching resolve through the same simulation.

**Loop:** scout a front, clear its Astrovalents, colonize its worlds, build stations, shipyards and labs, train fleets, fight for the next front, spend the rewards on upgrades and research, complete the act’s objectives, advance.

**Controls**

| Action | Input |
| --- | --- |
| Select | Left click, drag box, double click for all of a type on screen |
| Move or attack | Right click |
| Attack-move, stop, hold, patrol | A, S, H, P |
| Control groups | Ctrl+1 to 9 to set, 1 to 9 to recall, double tap to center |
| Queue orders | Shift + order |
| Fold jump or enter lane | Right click a front on the theater view, or J |
| Stances | Aggressive, defensive, hold fire, evade |
| Formations | Line, wedge, screen, sphere |
| Rally point | Right click with a shipyard selected |
| Camera | Right-drag, arrow keys or edge scroll to pan (a right-click without dragging stays an order), mouse wheel to zoom, middle-drag to orbit and tilt, Space to jump to last alert |
| Pause and speed | Tab to pause, plus and minus |

**Screen layout**

- Top bar: materials, capital, energy, morale, research rate, war year and act.
- Bottom left: minimap of the theater with fog, lanes and alerts.
- Bottom center: selection panel with ship health, shields, crew grade and cooldowns.
- Bottom right: command card for orders, abilities and build queues.
- Left edge: fleet list with status and location.
- Right edge: act objectives and event log.
- Full-screen panels: fleet designer, world panel, research tree, infrastructure, command standing, intel map.

## Empire management

Four stocks run the empire, and every action spends at least one of them.

| Stock | Comes from | Spent on | At zero |
| --- | --- | --- | --- |
| Materials | Extractors on held fronts, salvage from debris fields and won battles | Ships, structures, repairs | Production queues halt |
| Capital | Victory payouts, trade along held lane fronts, homeworld taxes | Upgrades, training, upkeep | Production halts and morale decays 1 per year |
| Energy | Reactors on held fronts and the homeworld | FTL travel, shields, abilities, structure upkeep | No FTL, shields drop |
| Morale | Victories, captured fronts, anchor wins | Lost by defeats, lost fronts, bombardment, shortages | The war is lost |

**Upkeep.** Every ship and structure costs capital and energy each year. A larger military needs a larger economy behind it.

**Movement cost.** A Rajian fold costs a large burst of energy per jump. Helian lane travel costs little per trip, but each held lane front needs a relay with its own upkeep.

**Supply.** A front produces only while connected to the homeworld. For Helians that means an unbroken chain of held lane fronts. For Rajians it means a chain of held fronts each within fold range of the next. A cut-off front yields nothing and its fleets lose morale.

**Morale**

Morale works on three levels, empire, world and fleet, set out under Morale.

**Structures** are the buildings on worlds and stations, listed under Infrastructure.

## Morale

Morale is a percentage from 0 to 100 and exists at three levels that feed each other.

**Empire morale** is the share of the empire that supports the war and decides its outcome. At 100% everyone is for the war, at 0% no one is and the war is lost. It normally sits between 60% and 70%.

- It is built from every world, station and fleet, plus how the fronts are going.
- Winning most battles raises it. Losing most battles lowers it.
- It moves gradually, except for shocks.

| Shock | Effect |
| --- | --- |
| Losing a strategic stronghold or choke point | Large sudden drop, well beyond a normal loss |
| Losing a major resource world, capital hub or trade route | Sudden drop |
| Taking any of the above | Sudden rise |
| A successful expansion | Small rise |

Proposed make-up: 55% from worlds and stations weighted by population, 25% from fleets weighted by size, 20% from the share of the last 20 battles won.

**World morale** belongs to each planet and station.

- It rises with how well the world contributes to the empire’s development, growth and improvement.
- It falls with war, death and destruction on the world or in its star system. The more fighting, the faster it drops.

**Fleet morale** belongs to each fleet.

- It falls the farther the fleet goes from its base, the longer it goes without returning, and the more damage and losses it takes.
- It rises when the fleet stays within its home range, returns to base, and wins battles. A fleet’s base is the nearest held world or station with a shipyard, supply line depot or forward depot.

**How they link**

- Empire morale is the collective of all world, station and fleet morale.
- When empire morale is above 85%, every world, station and fleet is lifted at once to at least 60%.
- Below 85%, empire morale pulls the others toward it gradually.

## Worlds and colonization

The economy grows by conquering and developing worlds, so the player has to expand the empire as well as push the military forward.

**Worlds.** Each front is a cluster of star systems. 3 to 5 of them hold habitable worlds, ideal to colonize and expand into. The other systems hold space stations, listening posts and the like: one station site per orbital slot, listening-post sites at the cluster's edge, and resource systems for the rest. Most unowned worlds are held by Astrovalents and must be cleared first.

**Taking a world**

1. Scout the front to reveal its worlds, yields and Astrovalent nests.
2. Win control of the system’s space against any fleet or space-dwelling Astrovalents.
3. Land infiltrators to clear nests, or to beat the defenders of an enemy world. The fight resolves on the world panel, as set out under Ground forces.
4. Hold the world for 6 cycles. It then belongs to the empire. An unsettled world becomes an O-1 outpost and a captured enemy world keeps its class.

**World classes.** Worlds follow the Peacekeep planetary classification. A world climbs a class when it reaches the population and the Astrovalent control shown. Higher classes hold more buildings. Astrovalent control is the share of a world’s nests that have been cleared. Clearing the first nests allows an outpost, and each later class needs more of them gone.

| Class | Population | Astrovalent control | Building slots |
| --- | --- | --- | --- |
| Outpost O-1 | 10,000 | 15% | 2 |
| Outpost O-2 | 100,000 | 30% | 3 |
| Outpost O-3 | 1 million | 50% | 4 |
| Colony C-1 | 10 million | 65% | 6 |
| Colony C-2 | 100 million | 80% | 8 |
| Colony C-3 | 1 billion | 95% | 10 |
| Secondary S-1 | 1 billion, with trade, military and government | 95% | 12 |
| Secondary S-2 | 7 billion | 95% | 14 |
| Secondary S-3 | 15 billion | 95% | 16 |
| Prime | Homeworlds only |  | 20 |

Population, control figures and class names come from the classification document. Building slots are proposed.

**Population.** A world’s population grows each year when it is supplied, its morale is above 50% and its Astrovalents are under control. Growth is faster on more habitable worlds. Bombardment, ground battles and cut supply shrink it. Population sets tax income, the size of the garrison and the world’s weight in empire morale.

**Habitability and ratings.** Each world is rolled a habitability grade and five ratings from 1 to 5.

| Habitability | Meaning | Highest class it can reach |
| --- | --- | --- |
| H-3 | Fully habitable | Secondary S-3 |
| H-2 | Habitable in places | Colony C-3 |
| H-1 | Needs terraforming or biodomes | Outpost O-3 until terraformed |
| UH-1 | Unsafe for long exposure | Outpost O-1 |
| UH-2, UH-3 | Unsafe for all life | Cannot be settled |

| Rating | Drives |
| --- | --- |
| Resource (RS) | Materials yield |
| Economic (E) | Energy and capital yield |
| Trade (T) | Capital from trade lines |
| Research (R) | Research yield |
| Military (M) | Defense strength and garrison quality |

The highest class per habitability grade is proposed.

**Stations.** Space stations and outposts fill a system’s orbital slots: they hold any building from the Infrastructure lists that fits a station. Stations grow from S-1 small outposts of up to 5,000 people to S-5 mega stations of 50 million, gaining building slots as they grow (proposed: 1, 2, 4, 6 and 8). They are the main targets of raids.

**Front control.** A side controls a front when it holds more of that system’s worlds and stations than anyone else and no enemy fleet contests it. A side that owns 65% or more of a front’s worlds and stations claims the front.

**Cost of growth.** Every colony and station adds upkeep in capital and energy and must be defended. Losing a colony costs its yield and lowers empire morale.

**Choosing what to take.** More colonies do not make a better empire. Yields vary widely, and about a third of systems cost more to hold than they produce. Once a system is scouted, its panel shows projected yield against upkeep. A poor system can still be worth holding for its position: one that sits on a hyperlane entry blocks the enemy from using that lane while it is held. Helian fleets can pass through unowned systems but not enemy-held ones. Rajian fleets can fold past a system they choose to skip.

## Infrastructure

Infrastructure is what a world or station actually builds, and it is the direct way to produce resources, units and reach. Technologies unlock buildings, and buildings do the producing.

**Three paths**

- **Development** grows the empire tall: more output from the worlds already held.
- **Military** lets the empire push forward and defend itself.
- **Expansion** grows the empire wide: more reach, more links, more worlds.

**Limits.** Each building needs its technology, the current phase, and a world of at least the class shown. A world can hold only as many buildings as its class has slots, so an outpost builds far less than a colony, a secondary world or a homeworld.

**Development**

| Building | From phase | Smallest world | Does |
| --- | --- | --- | --- |
| Fusion reactor | Pre-war | O-1 | Energy |
| Extraction works | Pre-war | O-1 | Materials |
| Fabrication plant | 1 | O-2 | Cuts build cost and time on this world |
| Thermal reactor | 2 | O-3 | More energy, best on volcanic worlds |
| Foundry | 2 | C-1 | Hull materials for frigates and larger |
| Trade exchange | 2 | C-1 | Capital from the population |
| Research institute | 3 | C-2 | Research points |
| Antimatter plant | 3 | C-2 | Large energy output for capital fleets |
| Capital foundry | 3 | C-3 | Hull materials for battleships and larger |
| Automated industry | 4 | S-1 | Raises every yield on the world |
| Sector reserve | 5 | S-2 | Stockpile that feeds nearby worlds and fleets |

**Military**

| Building | From phase | Smallest world | Does |
| --- | --- | --- | --- |
| Garrison | Pre-war | O-1 | Houses defenders and raises their defense |
| Barracks | Pre-war | O-2 | Builds scouts, infiltrators and defenders |
| Light shipyard | Pre-war | O-2 | Builds and repairs spacecraft and recon ships |
| Military recruitment center | 1 | O-3 | The defender branch: 1% of population as defenders |
| Shipyard | 1 | C-1 | Builds and repairs corvettes to cruisers |
| Fleet academy | 2 | C-1 | Trains crews and supplies new commanders |
| Defense platform | 2 | Any station | Guns in orbit |
| Capital shipyard | 3 | C-3 | Builds and repairs battleships, carriers and dreadnoughts |
| Planetary shield | 3 | C-3 | Blocks bombardment |
| Overhaul dock | 4 | C-2 | Faster repairs and faster retrofit spread |
| Armada command | 5 | S-1 | Coordinates fleets across a theater |

**Expansion**

| Building | From phase | Smallest world | Does |
| --- | --- | --- | --- |
| Communication line | Pre-war | O-1 | Extends communications and command range |
| Survey station | Pre-war | O-1 | Wide sensor view, reveals nearby worlds |
| Supply line depot | 1 | O-2 | Extends supply range and counts as a fleet base |
| Rations store | 1 | O-2 | Supports population growth and feeds ground battles |
| Lane relay or fold beacon | 1 | Any station | Helian lane travel or Rajian fold arrival |
| Colony support hub | 2 | O-3 | Speeds the growth of nearby outposts |
| Trade line port | 2 | C-1 | Capital from trade routes between worlds |
| Forward depot | 3 | O-2 | Repair and resupply far from home |
| Terraforming works | 4 | O-3 | Raises habitability one grade |
| Quantum-locked node | 4 Rajian, 5 Helian | C-1 | Instant communications across 1,000 ly |

The building list, phases and world classes are proposed from the designer’s examples and the tech tree document.

## Ground forces

Worlds are won and lost by ground units in simulated battles shown on the world panel, backed by the fleet in orbit.

**Unit types**

| Unit | Job |
| --- | --- |
| Scout | Reveals a world’s defenders, their level, nests, stores and yields. Boosts infiltrators fighting on that world |
| Infiltrator | Takes worlds and clears Astrovalent nests |
| Defender | Holds a world against infiltrators |

**Production.** Ground units are built in a queue at a station or on a colony world, the same way as fighters and warships, and cost materials, capital and time. Dropships land them, 1,800 to 20,000 troops each, and corvettes and larger hulls carry troops between systems.

**Garrisons**

- A world with no defender production relies on its citizens. Only 0.1% of the population turns out, as untrained militia.
- A world with a defender branch, built as a military recruitment center, fields 1% of its population as trained defenders.
- Built defenders are added on top of either.

**What decides a fight.** Numbers alone do not win. Each side’s attack, defense and health come from three things:

- **Unit level.** Raised by training, research and battle experience. High-level units shrug off most damage from low-level ones.
- **Orbital backing.** The strength of friendly ships in orbit multiplies attack, defense and health. A contested orbit cuts the bonus. Infiltrators cannot land without ships in orbit.
- **Scouting.** Scouts on the world add to infiltrator attack for as long as they survive.

**The simulation.** The battle runs in rounds. Each round both sides deal damage, losses lower morale, and both sides draw materials, energy and capital to keep fighting. The side that deals more damage wears the other down.

| Side | Loses when any of these runs out |
| --- | --- |
| The world | Its morale, its defense force, or the materials, energy and capital supplying its defense |
| The infiltration force | Its morale, its fighting units, or the materials, energy and capital supplying the attack |

A world cut off from the homeworld fights on its local stores only. Astrovalent nests fight as defenders using their species’ strength. A captured world produces at half yield until its morale recovers.

## Military

Fleets start small and fragile and grow each phase in size, toughness and killing power, following the timeline.

**Rosters by first appearance**

| Order | Ship | First available | Carries |
| --- | --- | --- | --- |
| Start | Fighter | Pre-war start |  |
| Start | Recon ship | Pre-war start. Upgrades to science ship, then research ship |  |
| 1 | Interceptor | About 2265 |  |
| 2 | Bomber | About 2278 |  |
| 3 | Stealth fighter (Rajian) or swarm drone (Helian) | About 2290 |  |
| 4 | Corvette | 2303 | Interceptors |
| 5 | Frigate | 2383 | Interceptors |
| 6 | Destroyer | About 2400 | Fighters, bombers, interceptors |
| 7 | Cruiser | About 2430 | Fighters, bombers, interceptors |
| 8 | Battleship | Phase 3, from 2453 | Fighters, bombers, interceptors |
| 9 | Carrier | Phase 3, about 2550 | Fighters, bombers, interceptors, the most of any hull |
| 10 | Dreadnought | Phase 3, about 2620 | Fighters, bombers, interceptors |
| 11 | Mothership | Phase 3, about 2635 | Fighters, bombers, interceptors, 3 to 10 times a carrier’s load |

Both empires climb the same ladder in the same order. Each hull must be researched, and nothing can be researched before its date.

**Carrying strike craft.** Corvettes and frigates carry interceptors only. Destroyers and larger carry fighters, bombers and interceptors. Carried wings travel with their ship and launch in battle. Wings without a carrier are based at a station or world and can only defend that front or hop to a neighboring one. This applies once warships exist: until then, spacecraft jump and fly as they need. Recon, science and research ships travel on their own.

| Hull | Craft carried at V1 | Craft carried at V5 |
| --- | --- | --- |
| Corvette | 2 | 6 |
| Frigate | 4 | 12 |
| Destroyer | 6 | 18 |
| Cruiser | 12 | 36 |
| Battleship | 20 | 60 |
| Dreadnought | 28 | 84 |
| Carrier | 40 | 120 |
| Mothership | 120 | 1,200 |

The carrier figures are fixed: 40 craft at base and 120 fully upgraded, gaining 20 per version. The other hulls are proposed in proportion. The mothership sits a step above the dreadnought and is larger than a carrier. It carries 3 to 10 times a carrier’s craft, read here as 3 times a base carrier at V1 and 10 times a full carrier at V5.

**Faction variants.** The ladder is shared and the timeline’s named ships are variants on it. The Colossus is the Helian mothership. The Rajian planet-cracker is a battleship fitted for bombardment. The cloaked dreadnought is a Rajian dreadnought upgrade. The stealth fighter is Rajian only and the swarm drone is Helian only. The Helian mothership in the 2303 Fleet C battle is a scenario asset, placed by the story before the hull can be built.

**Counters**

- Bombers beat swarm drones. A bomber kills a drone before it can split.
- Interceptors beat stealth fighters. They close the distance before the stealth fighter can lock on.
- Fighters beat interceptors, with more strength and twice the range.
- Stealth fighters beat fighters, striking from 30% farther out.
- Bombers beat warships and stations.
- Corvettes and frigates beat massed strike craft with overlapping fire.

The first two are fixed. The rest are proposed to complete the circle.

**Fleets.** A fleet is a group under one command ship or mothership. The phase sets the ceiling on fleet count and size, and the player’s rank decides how much of that ceiling is open.

| Phase | Fleets | Warships per fleet | Spacecraft per fleet |
| --- | --- | --- | --- |
| 1 | 5 | 30 ships of any kind |  |
| 2 | 15 | 200 | 1,000 |
| 3 | 50 | 1,200 | 6,000 |
| 4 | 85 | 1,800 | 9,000 |
| 5 | 100 | 2,000 | 10,000 |

Spacecraft are fighters, interceptors, stealth fighters, swarm drones, bombers and recon ships. Growth is steep through Phases 1 to 3 and tapers in Phases 4 and 5. Within a phase the cap rises act by act. The figures for Phases 2 to 4 are proposed steps between the fixed start and end.

**What the player sees.** Every unit is calculated individually as a small record of type, version, health and group. The screen never shows more than 50 moving markers per fleet.

- **Up to 50 units:** one marker per ship, 1 to 1. Thirty ships show as thirty ships.
- **Above 50:** units of the same type merge into stacks. Warships share up to 30 markers and spacecraft up to 20, split among types by their numbers, with at least one marker per type present.
- **Stack display:** each stack shows its count and is drawn slightly larger as it grows. A full fleet of 2,000 warships and 10,000 spacecraft shows about 67 warships or 500 craft per marker.
- **Hand-made groups:** a group the player forms, such as a pack of 4 corvettes, keeps its own marker so it can be steered and watched.
- **Losses:** damage to a stack lands on the individual ships inside it. Stacks shrink as ships die, and a fleet that falls back to 50 or fewer returns to 1 to 1.
- **Simulated battles** use the same per-unit math with nothing drawn.

**Training.** Crews have four grades: green, trained, veteran, elite. Academies raise new crews to trained for time and capital. Battles raise grades further. Replacing losses lowers a unit’s grade, so a fleet that keeps losing gets worse.

## Ship details

**The recon line.** One hull that upgrades twice. Each step keeps everything the step before it does.

| Ship | View | Does |
| --- | --- | --- |
| Recon ship | A good view of its region | Gives communications and visibility where it sits |
| Science ship | Wider | Produces science in uncontested territory and energy in contested territory |
| Research ship | Widest | Produces research toward any technology the enemy has and the player lacks, whenever enemy territory is inside its view. It works without the player choosing that technology and does not need to enter enemy space |

If the enemy has better shields, a research ship watching their territory starts building shield research on its own.

**Strike craft**

| Ship | Strengths | Limits | Upgradable |
| --- | --- | --- | --- |
| Fighter | The baseline. Balanced attack, range and speed |  | Weapons, engines, shields, armor, navigation |
| Interceptor | Twice a fighter’s speed | Weaker than a fighter, half the range, must attack up close | Weapons and engines only |
| Bomber | Very high attack, defense and range. Gains 10% speed for 2 to 3 seconds after a kill, and the boost does not stack | Very slow | Weapons, armor, navigation |
| Stealth fighter (Rajian) | 30% more range than a fighter. Enemies detect it at half the usual distance |  | Weapons, engines, shields, armor, navigation |
| Swarm drone (Helian) | More attack than an interceptor. When attacked it splits into five drones that share its health and attack and keep its speed | Far weaker and shorter-ranged than an interceptor. No armor, no shields. Must make contact | Weapons and engines only |

Every warship from corvette up can upgrade all five stats.

**Baseline stats at V1.** The ship documents give size, cost, crew, capacity and drives but no combat numbers. These are starting values scaled from the fighter and corvette figures already used in the Vortex Galaxy. Range and speed are relative to the fighter.

| Ship | Health | Attack | Resistance | Range | Speed |
| --- | --- | --- | --- | --- | --- |
| Recon ship | 15,000 | 0 | 1,000 | View only | 1.2 |
| Fighter | 20,000 | 4,000 | 1,500 | 1 | 1 |
| Interceptor | 12,000 | 3,000 | 800 | 0.5 | 2 |
| Bomber | 45,000 | 15,000 | 6,000 | 2 | 0.4 |
| Stealth fighter | 20,000 | 4,000 | 1,500 | 1.3 | 1 |
| Swarm drone | 5,000 | 4,000 | 0 | 0.2 | 2 |
| Corvette | 1.25 million | 300,000 | 125,000 | 3 | 0.8 |
| Frigate | 2.5 million | 500,000 | 200,000 | 6 | 0.7 |
| Destroyer | 5 million | 1.2 million | 450,000 | 5 | 0.6 |
| Cruiser | 12 million | 2.5 million | 1 million | 6 | 0.5 |
| Battleship | 30 million | 7 million | 3 million | 7 | 0.35 |
| Carrier | 40 million | 2 million | 2.5 million | 4 | 0.3 |
| Dreadnought | 100 million | 20 million | 9 million | 8 | 0.25 |
| Mothership | 300 million | 15 million | 20 million | 6 | 0.15 |

**Damage rule.** A hit does its attack minus the target’s resistance, and never less than 10% of its attack.

**Version steps.** Each step from V1 to V5 raises every stat that ship is allowed to upgrade by 25%.

**Roles from the classification report.** Frigates strike from a distance with long-range missiles. Destroyers are ship-to-ship and artillery ships. Cruisers coordinate fleets. Battleships bombard planets. Carriers hold space with their craft. Dreadnoughts are fleet command centers. Motherships are mobile fortresses with their own repair facilities and command hubs.

**Cost, crew and troops.** Costs are in UC from the vehicle class list. V1 costs the low figure and V5 the high figure.

| Ship | Cost, V1 to V5 | Crew | Troops carried |
| --- | --- | --- | --- |
| Recon ship | 5M to 50M | None, AI-run |  |
| Interceptor | 200M to 1B | 1 to 2 |  |
| Fighter | 300M to 1.2B | 1 to 2 |  |
| Bomber | 500M to 1.5B | 1 to 4 |  |
| Stealth fighter | 400M to 1.5B | 1 to 2 |  |
| Swarm drone | 20M to 100M | None |  |
| Dropship | 750M to 7B | 10 to 20 | 1,800 to 20,000 |
| Corvette | 15B to 50B | 50 to 150 | 800 to 8,000 |
| Frigate | 40B to 120B | 200 to 700 | 3,200 to 12,000 |
| Destroyer | 100B to 250B | 500 to 1,500 | 4,000 to 21,000 |
| Cruiser | 250B to 800B | 1,500 to 3,000 | 20,000 to 100,000 |
| Battleship | 800B to 2T | 5,000 to 15,000 | 5,000 to 15,000 |
| Carrier | 2T to 5T | 10,000 to 25,000 | 100,000 to 500,000 |
| Dreadnought | 5T to 15T | 25,000 to 50,000 | 200,000 to 850,000 |
| Mothership | 15T to 50T | 50,000 to 100,000 | 500,000 to 2.5 million |

The fighter, stealth fighter and swarm drone are not in the class list, so their costs are estimates.

**Propulsion.** Drives follow the propulsion report.

| Drive | Reach | Fitted to | In the game |
| --- | --- | --- | --- |
| Fusion | In-system only | Every ship | Movement inside a star system and in battle |
| Quantum ion | 1 to 5 times light | Spacecraft, dropships, some corvettes and frigates | Short hops. Spacecraft cannot cross between distant systems alone, so they ride carriers |
| Antimatter | 10 to 100 times light | Corvettes to dreadnoughts | Travel between systems |
| Dark matter hyperspace | Lanes only, 10 to 100 ly per step | Cruisers and larger | The Helian lane drive |
| Dark energy warp core | Jumps free of lanes | Carriers and larger | The Rajian fold drive |

In this war every Rajian ship with a jump drive folds and every Helian ship with one rides the lanes, from the first recon ship up. The hull limits in the table are the later-era standard and do not restrict the game. Warp core burn-out does not occur in this war. It belongs to later eras, when warp drives sit on far larger ships and cross far greater distances. Travel between neighboring fronts is proposed at about 5 years in Phase 1, falling to under 1 year by Phase 4.

**Hidden group bonuses.** Warships gain bonuses to damage, defense or range when used in the ways below. The game never explains or displays these. The player finds them by noticing the results. A bonus starts at 5% and grows to a maximum of 25% on three things: the number of ships in the formation, how long they hold it, and how well it does, counted in kills. Losing a ship from the group sets it back. The bonus lasts only for that battle and every battle starts again at 5%. For example, four corvettes that hold their pack for a whole battle, destroy 10 ships and all survive reach the full 25%.

| Hull | Bonus when |
| --- | --- |
| Corvette | Grouped in 4, 8 or 12 |
| Frigate | In a pair, or escorting cruisers |
| Destroyer | Grouped in 6 or 8, or escorting battleships |
| Cruiser | Rushing the enemy line in groups of 3 or 6, or holding at artillery range in groups of 5 or 10 |
| Battleship | Spearheading alone, or holding a choke point inside the enemy formation |
| Carrier | The more craft it has launched and the closer it sits to the line of fire, the better its fighters, bombers and interceptors fight |
| Dreadnought | The farther from allied forces and the deeper into enemy lines |

**Upgrade versions.** Each ship has five versions, V1 to V5, unlocked across the phases by technology or by certain victories. A version upgrade costs materials, capital, energy and research.

**Fleet-wide retrofit.** An upgrade applies to every ship of that type in the empire, but not at once.

- It starts at the location credited with the project: the one that contributed most in materials, capital or research.
- It spreads outward from there as a growing sphere, reaching nearer fleets first.
- The full rollout takes 5 to 10 years. A compact empire with good supply lines, shipyards and connection points finishes sooner.
- Until the sphere reaches a fleet, that fleet fights with the old version.

## Fleet doctrines and automation

Each fleet carries its own standing orders, so the player can leave some theaters to run themselves and take direct control where it matters.

**Each fleet has**

- **Ship designs:** which version and fit each hull uses.
- **Composition:** the target mix of hulls and craft. The fleet reinforces toward it at the nearest shipyard.
- **Formation:** how it deploys in battle.
- **Doctrine:** how it fights, such as aggressive, defensive, raiding, siege or screening.
- **Strategy and goals:** the fronts to take or hold, the targets to prioritize, and when to retreat.

**Auto and manual.** A fleet on auto pursues its goals with its own formation, doctrine and strategy. The player can take over any fleet at any time and hand it back. With four fronts in the north on auto, the player can put full attention on a failing front in the south.

**Reports.** Automated fleets post wins, losses and requests for reinforcement to the event log.

**The fleet designer.** Fleets are built and given their plays on a holographic design screen. It is the one place where every ship is shown individually, however large the fleet.

- **Formation:** the player drags ships and groups into position to set the fleet’s starting shape.
- **Drawn plays:** the player selects a group and draws its route, the way a football play is drawn. For example, cruisers escorted by corvettes and frigates push forward a set distance, turn left a set distance, push forward again, then turn around and regroup. Each leg has a distance in kilometers.
- **Roles:** each group is told who advances, who defends, who flanks and who holds.
- **Standing orders:** blanket instructions for a group, such as screen, advance, defend, suppress, jam, flank, escort, hold and regroup.
- **Playbook:** each fleet saves several plays, with a rule for when to run each, such as when outnumbered, when attacking a station or when defending a choke point.

A fleet on auto runs its plays by itself. In a battle the player controls directly, the standard RTS commands apply and any saved play can be called with one order.

## Repair and replacement

Ships and fleets are repaired and rebuilt only at a shipyard, on a planet or on a space station.

| Action | Cost |
| --- | --- |
| Repair a ship | 10% of the ship’s cost, times the share of damage. A ship with 90% damage costs 9% of its value |
| Replace a lost ship | 50% of the original ship’s cost |
| Replace a lost fleet | 90% of the original fleet’s cost |

Light shipyards handle spacecraft, shipyards handle corvettes to cruisers, and capital shipyards handle battleships and larger. An overhaul dock shortens repair time.

## Fleet commanders

Every fleet is led by a named commander whose rank rises and falls with the fleet’s record.

- **Promotion:** every 3 battles won in a row raises the commander one rank and gives a rank bonus.
- **Demotion:** 2 losses in a row cost one rank.
- **Death:** if a fleet loses more than 60% of its ships in one battle, its commander dies and must be replaced.
- **Replacement:** a new commander costs capital and influence.

**Ranks,** lowest to highest: Lieutenant Commander, Commander, Captain, Commodore, Rear Admiral, Vice Admiral, Admiral, Fleet Admiral, Void Marshal.

Proposed: a new commander starts as Lieutenant Commander, a fleet academy halves the cost of a new one, and each rank adds 3% to the fleet’s attack and defense and slows its morale loss.

## Astrovalents

Astrovalents are a hostile third force that holds most unclaimed worlds and attacks both empires.

**Where they live**

- **Planets and moons:** nests that must be cleared before a world can be colonized.
- **Open space:** creatures guarding a system, a debris field or a nebula.
- **Roaming swarms:** groups that travel between fronts and attack stations and fleets.

About 70% of unowned worlds start with a nest. Nests are hidden until the front is scouted.

**Species** (from the project stories)

| Species | Habitat | Threat | In play |
| --- | --- | --- | --- |
| Cybats | Planets, moons | 1 | Fast venomous flyers. Raid outposts in numbers |
| Psyonites | Planets | 2 | Telepathic. Lower colony morale and scramble nearby ship orders |
| Pyroclasmic Hounds | Volcanic worlds | 2 | Molten bodies. Resist plasma and heat weapons |
| Sirensight Wrems | Planets | 2 | Telepathic predators. Reveal cloaked units near them |
| Warbeast Drakari | Planets | 3 | Armored, venomous. Heavy losses for landing forces |
| Scythehorn Behemoths | Planets, moons | 3 | Huge and slow. Very high health |
| Echelonarians | Planets, moons | 3 | Hive mind. Destroy the Hive and the rest scatter |
| Celestial Whirlwinds | Nebula fronts | 3 | Storm entities. Damage everything in their zone |
| Quicksilver Lepidex swarm | Nebulae, roaming | 4 | See below |
| Celestial Acolyte | Roaming, rare | 5 | Apex threat. Cannot be beaten before Phase 3 tech. Leaves several AV cores |

**The Quicksilver Lepidex swarm**

- Radiant, butterfly-like creatures that live in nebulae and gather by the thousands.
- Their energy discharges cause cascading electrical failures. Ships and stations in a swarm lose shields, then weapons, then engines.
- Energy weapons do little to them. Warning fire makes the swarm more frenzied.
- Energy surges draw them. Heavy energy use near a nebula front, such as fold jumps, large reactors and big battles, raises the chance a swarm forms and heads for the source.
- Tranquilizer beams disperse a swarm without a fight. They are a Phase 2 Expansion technology, a proposed placement, mounted on stations and support ships.
- An unanswered swarm can strip a front of every station on it.

**Behavior**

- Nests grow stronger the longer they are left.
- Roaming swarms pick the nearest station or fleet, whichever side owns it.
- Threat scales by phase, so late-war Astrovalents can trouble capital ships.
- Either side can lure a swarm toward the enemy with a deliberate energy surge.

**Rewards.** Clearing Astrovalents gives experience, reputation, materials and AV cores. AV cores are spent on research and sell for capital.

## Progression

Progression is RPG-style and gated five ways: the story sets the ceiling, reputation and influence open the paths, research unlocks the item and capital pays for it.

| Track | Earned by | What it does |
| --- | --- | --- |
| Experience | Battles won, objectives completed | Raises the player’s own rank. Rank opens more of the phase’s fleet ceiling and grants command abilities |
| Reputation | Victories, anchor battles, held lane keys. Lost by defeats and lost fronts | Standing with the High Council or Helian command. Thresholds make upgrade paths available |
| Influence | Accrues each year from reputation and held lane keys | Spent to open an upgrade path, request reinforcements, buy captured maps or draw emergency funds |
| Capital | See Empire management | Buys the upgrade itself |
| Research | Research institutes, science and research ships, AV cores and salvage from won battles | Unlocks technologies in the tree |

**Unlock rule.** An upgrade can be bought only when all five hold: the act’s tech tier allows it, the reputation threshold is met, its path has been opened with influence, its prerequisite research is complete, and the capital is on hand. A path is one row of the research tree within one phase, such as Phase 2 Military.

**Research trees.** Each empire has its own tree with five columns, one per phase, and three rows: Development, Military and Expansion. Technologies unlock buildings, ships, weapons and ship versions. Each technology belongs to one row, and other rows can require it. Pre-war foundations are starting nodes.

**Rajian tree**

| Phase | Development | Military | Expansion |
| --- | --- | --- | --- |
| Pre-war | Quantum computing, autonomous nanites | Warp Fold Engine, scout navigation | Survey craft, nano-terraforming |
| 1 | Quantum shipyards, light-hull production | Light warships with early plasma. Interceptor, bomber, stealth fighter, corvette | Self-sustaining colonies, fortified outposts, survey beacons |
| 2 | Precision armor foundries, larger shipyards | Early cloaking, AI-assisted maneuvering, reinforced hulls, adaptive shielding, gravitic displacement. Frigate, destroyer, cruiser | Frontier relays, distress and dispatch relays, secure outpost links |
| 3 | Heavy foundries, capital shipyards, overhaul docks | Hyperwave scanners, cloaked dreadnoughts, quantum-density shields. Battleship, carrier, dreadnought, mothership | Observation stations, route markers, supply corridors |
| 4 | Lattice-material production, automated field repair | Quantum-lattice armor, neural link interfaces | Autonomous colony support, quantum-locked communication |
| 5 | Sector reserves, coordinated repairs | Fleet command across several theaters at once | Authenticated ceasefire channels |

**Helian tree**

| Phase | Development | Military | Expansion |
| --- | --- | --- | --- |
| Pre-war | Conduit-linked reactors, orbital energy platforms | Early cosmic propulsion | Deep-space transmitters |
| 1 | Compact power units | Swarm-fighters, command mothership with fleet relay. Interceptor, bomber, swarm drone, corvette | Orbital survey stations, staging worlds, forward outposts |
| 2 | Higher-output propulsion industry, energy reserves, carrier servicing | Faster drives, warp interdiction, hull-penetrating missiles, adaptive shielding. Frigate, destroyer, cruiser | Sheltered staging stations, redundant relay coverage |
| 3 | Colossus-capable yards, capital-ship servicing | Colossus-class motherships, expedition drives, energy warp disruptors, planetary siege cannons. Battleship, carrier, dreadnought, mothership | Forward depots, navigation checkpoints, expedition supply network |
| 4 | Conduit power grids, portable energy, colony resource processing | Hyperwave propulsion, wave-tunneling cannons, conduit-infused ground equipment | Colony grids, colonial research stations, evacuation links |
| 5 | Multi-theater resupply, reserve swarms | Swarm command across several theaters at once | Quantum-locked communication, catching up with the Rajians |

The recon, science and research ship upgrades sit in the Expansion row. The full dependency chains are in the tech tree document, which should go to Claude Code alongside this spec. Planet-crackers are scenario assets for Valor’s Revenge and are never a routine unlock.

**Story gates.** Four technologies unlock only at their story milestone: the first cloak, the gravitic break of the barrier stalemate, Rajian quantum-locked communication, and Helian communications parity.

**Research points.** Each technology costs 15% more than the one before it in its phase, and each phase starts at four times the phase before.

| Phase | First technology costs |
| --- | --- |
| Pre-war | 25 |
| 1 | 100 |
| 2 | 400 |
| 3 | 1,600 |
| 4 | 6,400 |
| 5 | 25,600 |

The point scale is proposed.

**Battle outcomes**

- Victory: experience, reputation, capital, salvage and morale.
- Defeat: lost morale, reputation and capital. Experience never drops below the floor of the current rank.

**Ranks:** Commander, Captain, Commodore, Rear Admiral, Admiral, Fleet Admiral, Grand Admiral. These are the player’s own ranks, separate from the ranks of fleet commanders.

## Fog of war

The player sees only what has been explored, researched, scouted or mapped. Every front is in one of three states for each side.

| State | Shown as | Meaning |
| --- | --- | --- |
| Unknown | Covered by dark fog | Never seen. Cannot be targeted or folded to |
| Surveyed | Dimmed, as last seen | Terrain and last known structures. No live units |
| Visible | Full | Live view of everything not hidden |

**Ways to reveal**

- **Explore:** any ship or structure reveals its sensor radius.
- **Recon:** recon, science and research ships have the widest view and survey a front on arrival.
- **Research:** sensor technologies widen every radius. Rajian hyperwave scanners detect fleets dozens of light-years out.
- **Maps:** salvage from won battles can reveal fronts, and maps can be bought with influence.

**Hiding.** Cloaked and stealth units stay invisible outside an enemy detection radius. Fleets inside a nebula front cannot be seen from outside it.

**The enemy homeworld.** Its location starts unknown. Salvage, prisoners and intercepted signals from won battles fill a homeworld-intel meter. The homeworld appears on the map when the meter is full and Phase 3 has begun.

## Victory and defeat

A side wins the war by meeting any one of three conditions from Phase 3 onward. The same conditions met by the enemy are defeat.

| Condition | Requirement |
| --- | --- |
| Take the homeworld | Take the enemy homeworld by ground invasion, then hold it for 5 years with ground forces in full control and no battle anywhere in its star system. Any battle in the system restarts the count |
| Break their will | Reduce enemy morale to 0 |
| Control the theater | Hold all three key fronts on all three lanes and at least 25 of the 35 fronts (70%) |

**If no one wins by 2930.** The Kundalians intervene and the war ends at the Treaty of Dalit, as in the timeline. The ending is graded by fronts held, lanes secured and morale: a peace on the player’s terms, an equal peace, or a peace forced on the player.

## Enemy AI

The AI plays the opposing empire under the same rules, economy and fog as the player.

- **Strategic layer:** scores every front by yield, lane-key status and threat, then assigns fleets to expand, defend or attack.
- **Economic layer:** follows a build order per act and keeps upkeep under income.
- **Tactical layer:** focus fire, counter-matching by ship type, protecting command ships, retreating below a strength threshold.
- **Helian personality:** raids along lanes, masses on one front at a time, places interdiction fields on lane keys.
- **Rajian personality:** fortifies, ambushes from cloak, folds onto undefended deep-space fronts.
- **Difficulty:** three levels that play three different games, set out below.
- **Anchor battles:** scripted starting positions and reinforcement timings, then normal tactical AI.

| Difficulty | The game it plays |
| --- | --- |
| Easy | The safe game. It takes the lowest-risk option every time, defends, retreats and runs often, and rarely pushes. It is easy to predict, trap and corner |
| Medium | It mirrors the player: aggressive against aggression, passive against passivity. Its one constant is a slow burn. It tries to drain, stall and break the player’s morale and does not go for a wipe-out |
| Hard | One goal: eradicate the player. It takes risky moves and will sacrifice whole fleets to seize a choke point that throws the player off. It plans 10 to 20 moves ahead |

**Player profile.** From the first launch the game records the player’s decisions and style across every playthrough: favored lanes, fleet mixes, timing, formations and reactions to losses. The record is always kept. Only the hard AI uses it, to build plans aimed at how this player plays.

**Scope.** The AI uses every system the player does: colonization, infrastructure, ground forces, fleet doctrines, commanders, and luring Astrovalent swarms.

## Tutorial and Fleet Academy

The game teaches itself in two parts: an opening tutorial for the mechanics and a Fleet Academy for strategy and tactics.

**Opening tutorial.** A guided first session set in the pre-war years. It can be skipped.

1. Moving the 3D camera, selecting and giving orders.
2. The two clocks and the speed controls.
3. Using the recon ship and scouting a system.
4. Clearing a nest with scouts and infiltrators, then holding the world for 6 cycles.
5. Building one Development, one Military and one Expansion building.
6. Starting research and reading the tree.
7. Forming a fleet, setting its doctrine and switching between auto and manual.
8. A first skirmish, then repairs at a shipyard.

**Fleet Academy.** A menu of short scenario lessons, open at any time. Each lesson sets up a situation, shows a wrong approach failing, shows the right approach, then lets the player try it.

- Which craft counters which.
- Holding a choke point, and when a poor system is worth keeping.
- When to skip a system.
- Orbital backing for a ground assault, and defending against infiltration.
- Fleet morale, distance from base and supply lines.
- Handling a Quicksilver Lepidex swarm.
- Running several fronts with auto fleets.
- When to retreat before a commander is lost.

**Hidden bonuses stay hidden.** The Academy never states them. At most it tells cadets that formations matter and to watch their results.

## Build plan for Claude Code

Build a single-player browser game in TypeScript, in eleven milestones. Each milestone must run in the browser and pass its tests before the next begins.

**Stack**

- TypeScript with Vite, in a desktop browser with mouse and keyboard.
- Three.js for the 3D play space, with instanced meshes for ships and markers.
- The simulation is separate from rendering: fixed-step, deterministic, with a seeded random generator. It must run with no renderer attached so it can be tested.
- All content is data. Code never hardcodes a ship, front, building, technology or date.
- Every cost and yield in data is the Standard campaign value. The campaign-length multipliers are applied in one place.
- Saves go to the browser’s IndexedDB as a snapshot of the simulation. The player profile for the hard AI is stored separately and survives across campaigns.

**Handling scale**

- Units are compact per-unit records in typed arrays: type, version, health, group. A side can reach 100 fleets of 12,000 units.
- Only fleets in a battle are stepped unit by unit. Idle and travelling fleets cost almost nothing.
- Simulated battles use the same math as manual ones in coarse steps of one sol.
- The renderer draws at most 50 markers per fleet, as set out under Military.

**Data files**

| File | Holds |
| --- | --- |
| `map.json` | The skeleton: 35 fronts with id, name, type, lane, key flag and coordinates, the homeworlds, the links, and the generation limits |
| `calendar.json` | Sols, cycles and years, the five campaign lengths, their clock rates and their cost and output multipliers |
| `units.json` | Every ship and ground unit: stats, range, speed, cost by version, crew, troops and craft carried, upgradable stats, first date, faction |
| `tech.json` | Both research trees: technology, faction, phase, row, cost, prerequisites, story gate, what it unlocks |
| `infrastructure.json` | Buildings by path: phase, smallest world class, cost, upkeep, output |
| `worlds.json` | World classes, population thresholds, slots, habitability grades, ratings, station classes |
| `astrovalents.json` | Species, habitat, threat, abilities, counters, rewards |
| `acts.json` | Pre-war, phases and acts: years, objectives, fleet caps, anchor battles with their year, front and forces |
| `balance.json` | Morale weights and shocks, hidden bonus values, repair and replacement rates, commander rules, AI settings |

**Milestones**

1. **Map and time.** Seeded map generator with its validation rules. 3D view of fronts, lanes, drop lines, the Void Rift, the dark nebula boundary and the starfield. Orbit camera and front selection. Calendar, both clocks, the five campaign lengths and the speed controls. Fog of war states.
2. **Fleets and movement.** Each front generated as a cluster of dozens of star systems, 100 to 500 ly across, with a region map to zoom into. Per-unit records and the 50-marker display. Helian lane travel and Rajian fold between fronts with range, cooldown and energy cost. Movement between systems inside a front: faster for Helians with no recalibration, jumps with recalibration for Rajians. Recon ship view and communications. Selection and the standard orders.
3. **Space combat.** Ship stats, the damage rule and counters. Interceptor, bomber, stealth fighter and swarm drone behavior. Carried craft. Manual battles on the battle clock and the simulated resolver. Hidden group bonuses.
4. **Worlds and economy.** Star systems with worlds, classes, habitability and ratings. The system view: every system can be entered to see its star, planets, moons, belts, stations and colonies, and ships fly between them to survey, build stations and found colonies. Population. The four stocks, upkeep and supply. Infrastructure on its three paths with slots. Stations and production queues.
5. **Ground war and Astrovalents.** Scouts, infiltrators, defenders and garrisons. The world panel simulation and the 6-cycle hold. Nests, control percentages, species and roaming swarms. The Quicksilver Lepidex swarm and tranquilizer beams.
6. **Research and upgrades.** Both research trees with the point scale and story gates. Science and research ships, flying between a system's bodies to study them. Ship versions and the spreading retrofit. Experience, reputation, influence and the unlock rule. Repair and replacement.
7. **Morale and commanders.** Empire, world and fleet morale with their links and shocks. Fleet commanders, promotion, demotion, death and replacement.
8. **Fleet designer and autonomy.** The holographic designer, formations, drawn plays and playbooks. Doctrines, goals, auto and manual control, fleet reports.
9. **Enemy AI.** The three difficulty games and the player profile, using every system the player has.
10. **Campaign.** Pre-war, phases, acts and objectives. Fleet caps by phase. Anchor battles. The three victory conditions and the Kundalian ending. Campaign-length scaling.
11. **Finish.** Opening tutorial, Fleet Academy, save and load, balance pass, sound.

**Standing instructions**

- Build one milestone at a time. Do not stub or scaffold later ones.
- Rules stated plainly in this spec are fixed. Anything marked proposed, and everything under Values to tune, goes in a data file.
- Where the spec is silent or two parts conflict, stop and ask. Do not invent game rules.
- Use placeholder shapes for ships until art exists: Rajian angular, Helian smooth with blue energy lines.
- Write a unit test for every rule that has a number in it.

## Open questions

These items still need the designer’s decision. None blocks milestone 1.

- [ ] **Front names.** Six fronts carry timeline names. The other 29 have working names.
- [ ] **Mission content.** Should the 100 missions of the Commander’s Briefings campaign become the act objectives?
- [ ] **Platform.** Desktop browser is assumed. Is phone or tablet play needed?
- [ ] **Lane control.** Is holding three key fronts per lane the right test for securing it?
- [ ] **Reputation and influence.** Reputation is treated as a threshold and influence as a currency. Confirm the split.
- [ ] **Astrovalent roster.** Ten species are drawn from the stories. Add, cut or re-rank them.
- [ ] **Science and research ships.** Their upgrade dates are not set.
- [ ] **Inside a system.** Rajian moves there recalibrate in cycles (answered); how many cycles is open (proposed: 1, as inside a front). Also open: how long do flights between a system's bodies take, and do they cost energy? How many planets, moons and belts does a system hold, and does that differ by role (habitable world, station site, listening post, resource system)? (Needed by milestone 4.)
- [x] **Worlds in clusters.** Answered: 3 to 5 systems hold habitable worlds; the rest hold stations, listening posts and the like.
- [x] **Holding a front.** Answered: owning 65% or more of a front claims it.

## Assumptions in force

These were decided during design and stand unless changed.

- Map distances govern. The timeline’s 20 to 30 ly jumps and 275 ly first contact are treated as flavor.
- The player can win outright. The treaty ending applies only when nobody has won by 2930.
- Home territory reaches 1,000 to 2,000 ly from each homeworld.
- The pre-war opening is about 2210.
- The calendar document’s sols, cycles and years apply to the war’s RSY dates.
- The spelling is Astrovalent.
- Both empires share one hull ladder.

## Values to tune

These are proposed starting values. All belong in data files.

- Combat stats for every ship, and the 25% step per version.
- Craft carried by every hull except the carrier.
- Unlock years for the interceptor, bomber, faction craft and every hull from destroyer up.
- Fleet caps for Phases 2 to 4.
- The building list, each building’s phase and smallest world class, and slots per world and station class.
- The research point scale.
- Empire morale weights and the size of each shock.
- Cost and output percentages for each campaign length.
- How formation size, time held and kills combine in a hidden bonus.
- Ground unit levels, the orbital backing bonus and round length.
- The commander rank bonus.
- Travel time between neighboring fronts in each phase.
- Generator limits: spacing, shifts and fairness margins.
- The front types and coordinates of the skeleton.

## Kickoff prompt for Claude Code

Export this doc as Markdown and save it as `fleet-wars-spec.md` in an empty project folder, next to the tech tree document. Then give Claude Code the prompt below.

```text
You are building Fleet Wars, a single-player real-time strategy game for desktop browsers.

REFERENCES (read both fully before writing any code)
- fleet-wars-spec.md: the design spec. It is the source of truth for every rule.
- Fleet_Wars_Rajian_and_Helian_Tech_Trees.docx: the full technology dependency chains.

HOW TO READ THE SPEC
- Rules stated plainly are fixed. Do not change them.
- Anything marked "proposed", and everything under "Values to tune", is a starting value. Put it in a data file so it can be changed without touching code.
- If two parts of the spec conflict, or a rule you need is missing, stop and ask. Do not invent game rules.

STACK
- TypeScript, Vite, Three.js. No game engine.
- Simulation separate from rendering: fixed-step, deterministic, seeded random generator. The simulation must run with no renderer attached.
- All content in the JSON data files listed in the spec's build plan. Never hardcode a ship, front, building, technology or date.
- Vitest unit tests for every rule that has a number in it.

BUILD ORDER
Follow the eleven milestones in the spec, one per session. Each must run in the browser and pass its tests before the next begins. Do not stub or scaffold later milestones.

THIS SESSION: MILESTONE 1, MAP AND TIME
Build:
1. Project scaffold, data loaders and the seeded random generator.
2. map.json holding the skeleton from the spec: the 35 fronts with ids, names, types, lanes, key flags and coordinates, the three homeworlds, the lane links and the generation limits.
3. The procedural generator. It takes a seed, applies every variation under "What changes each playthrough", enforces "Anchors that hold on every map" and "Rules the generator must pass", rerolls on failure, and returns the same map for the same seed.
4. The 3D view: fronts at their heights with drop lines to a reference plane, lanes drawn between them, the Void Rift nebula, labels, and a dark gas-cloud boundary with a distant starfield outside the play volume.
5. Camera: pan, zoom, orbit and tilt as in the controls table. Click a front to select it and show its data.
6. calendar.json and the clocks: sols, cycles and years, the five campaign lengths, and pause, quarter, half, normal, double and 4x. Show the date as year, cycle and sol.
7. Fog of war: the three states per front per side, with a debug switch to reveal everything.
8. A start screen with a seed field, a campaign-length picker and a new-map button.

Done when:
- The same seed always gives the same map.
- A test generates 1,000 seeds and every map passes the generator rules.
- The homeworlds are never within 4,000 ly of each other and always form a triangle with the Void Rift between them.
- The map orbits smoothly and every front can be selected.
- The clock advances at the right rate for every campaign length and speed.

Do not build in this session: ships, combat, economy, worlds, AI, or any UI beyond what is listed.

When finished, report what was built, what was tested, and anything in the spec that was unclear.
```

For each later milestone, reuse the prompt with the last section replaced by that milestone’s line from the build plan.
