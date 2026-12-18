# Fleet Wars

A single-player real-time strategy game for desktop browsers: the Rajian–Helian war from the pre-war years around 2210 RSY to 2930, on a procedurally generated 3D theater of 35 fronts around the Void Rift.

The design spec is [`docs/fleet-wars-spec.md`](docs/fleet-wars-spec.md); the technology chains are in [`docs/Fleet_Wars_Rajian_and_Helian_Tech_Trees.docx`](docs/Fleet_Wars_Rajian_and_Helian_Tech_Trees.docx). The build follows the spec's eleven milestones, one at a time.

## Status: milestone 1 of 11 — map and time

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
npm run build:artifact   # dist-artifact/: only project code; three.js from a pinned CDN, fonts from Google Fonts
```

Append `?seed=ANYTHING` to the URL to open a specific map.

## Controls

| Action | Input |
| --- | --- |
| Select a front or homeworld | Left click |
| Pan | Right drag, arrow keys, or the screen edge |
| Zoom | Mouse wheel (zooms toward the cursor) |
| Orbit and tilt | Middle drag, or Alt + left drag; Q and E turn |
| Pause | Tab (the Pause key also works) or the II button |
| Faster or slower | + and − |
| Deselect | Esc |
| Debug panel (fog reveal, fog side, world or battle clock, map report) | F9 |
| Controls | F1 |

## Tests

- `tests/mapgen.test.ts` generates 1,000 seeds and checks every map against the validator, plus each numbered rule directly: homeworld separation, the Rift between the homeworlds, 600 ly spacing, 2,200 ly lane gaps, 8,000–18,000 ly lanes with the shortest lane varying, 15% midpoint fairness, 10% home-yield fairness, the 1,000–2,000 ly home radius, 4–6 colonies, starting owners, 2–5 worlds, the midpoint key in the middle third, rotation, tilt and mirroring, spurs at double time.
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

## Designer decisions

- Arrow keys pan the camera; WASD stays free for unit orders (A attack-move, S stop). This replaces the spec's "WASD or edge scroll".
- Tab pauses and resumes.
- Right-drag pans the camera (the map stays under the cursor). A right-click without dragging is left for move and attack orders from milestone 2.
- Fronts with proper names keep their type; numbered working names draw a new type each playthrough (confirmed).

## Open questions for the designer

- **Astrovalent share.** 80% of unclaimed fronts start Astrovalent-held, for "mostly held by Astrovalents".
- **Kundal and spacing.** The 600 ly minimum spacing is applied to the homeworlds and Kundal as well as the fronts.
