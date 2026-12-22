# Shadewalk

Shadewalk picks the planting spots where a few street trees will shade the most people walking.

**[Original release](https://aarav-nagar.github.io/shadewalk/)**

The v2 checkpoint models East Adams Street in Phoenix, between Central Avenue and 1st Street. Place or block a tree directly on the map or use the planting spot menu. The search compares your layout with even spacing on both sides and on the better side. The copy link restores species, budget, time, planted trees, blocked spots and the selected comparison view. The print button uses the plan currently displayed.

## The problem

A town has money for a few trees and a street with many possible spots. A badly placed tree can spend the afternoon shading a wall or an empty road.

- **Decision:** which open planting spots get a tree.
- **Goal:** move the largest share of walking time from sun to shade.
- **Limits:** a fixed number of trees, a minimum gap between trees, and blocked spots such as driveways.

## Phoenix block

The static [Phoenix snapshot](docs/blocks/phoenix-adams.json) contains mapped building ways, building parts, open canopies, road lines and two sidewalk paths. Regenerate it with `node scripts/fetch-blocks.mjs`. The script requests Overpass first and uses the OpenStreetMap map API as a fallback. The snapshot records the responding endpoint, data timestamp and height source per footprint. [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) provide the map data under the Open Database License.

Explicit height tags take precedence. An available building floor count is multiplied by 3 m. Buildings missing both use 9 m. Ways tagged `building=roof` are canopies with no walls: they are modeled as 0.3 m slabs, at 4 m when no height is tagged. Their real height is unknown and it changes how much sun the north sidewalk gets, so `canopySensitivity` in [the evaluation output](eval/results.json) reports 4 m, 6 m and 9 m. Road widths are taken from mapped tags where available and estimated by road class otherwise. Window bands are illustrative. Tree pits are placed about 0.75 m in from the kerb on both sides. Buildings in front of the south sidewalk are drawn cut down but cast their full shadows. Multipolygon relations and buildings outside the snapshot are omitted.

We sample each sidewalk in roughly 2 m sections. The stripe colors count direct sun from 09:00 to 18:00 in half-hour bins, using the sun's position at the middle of each bin. Each sample is 1.1 m above the ground. The sidewalks are drawn at that height, so the shadows on them match the score. Shadows on roads and lots are drawn at ground level. The tests compare scoring rays against the rendered building and crown meshes. Each drawn tree has leaves and a trunk that cast nothing, inside an unseen sphere that casts the shadow.

The `realBlocks` entries in the evaluation output hold the Phoenix results. On this block the search ties even spacing on the better side. The worker computes the results shown during play. The walk is assumed to have equal foot traffic on each side. A city would need to survey each spot, check planting conditions and measure local use and shade before making a real planting decision.

## Straight-street reference model

1. The sun's position comes from latitude, date and solar time, using Cooper's formula for the sun's declination.
2. Buildings are continuous walls. Each tree crown is a sphere at the top of the tree.
3. A walker is shaded when the line from chest height (1.1 m) to the sun hits a wall or a crown.
4. The model checks both sidewalks every 2 m and every half hour from 9:00 to 18:00. Each check is weighted by how many people walk on that side.
5. The search adds the best tree each time. It then swaps trees until no swap helps.

The street is 120 m long and 20 m wide, with 30 planting spots on each side.

## Straight-street results

All numbers come from `npm run eval`, which writes [`eval/results.json`](eval/results.json).

**200 random streets.** Building heights, direction, latitude, walkers, tree type, number of trees and blocked spots all varied.

| Plan | Walking time moved from sun to shade (mean) |
|---|---|
| Even spacing on both sides | 12.1% |
| Even spacing on the better side | 14.6% |
| Shadewalk | 14.8% |

Before planting, walkers were in the sun 60.6% of the time on average.

- Shadewalk's median gain over the both-sides plan was 21%.
- Its median gain over the better-side plan was 0%. It won by more than 10% on only 2 of 200 streets.

**Search check.** In 60 small cases with three trees, we also tried every possible layout. The search matched the best score in all 60.

**Sensitivity.** We changed one setting at a time, for 24 settings in total: latitude, date, building height, hours, tree type, walkers and number of trees. The same trees gave 1.7 to 3.0 times as much shade on an east–west street as on a north–south one.

**Young trees.** The best layout for full-grown willow oaks was also the best when they were half that size. Planning around the small size lost some shade later: 28.0% instead of 30.3%.

## What we recommend

1. Plant east–west streets first.
2. Work out which side is better before choosing spots.
3. Space the trees evenly on that side. Use the search when many spots are blocked.

The better side changes. On an east–west street at 40° or 47° latitude, all six oaks went on the north side. At 25°, four of the six went on the south side. When 70% of walkers used the north side, all six trees went there.

## Limits

- The reference streets are made up. The Phoenix scenario uses mapped geometry. Neither model has local measurements of shade, temperature or walker counts.
- Crowns are solid spheres. Real leaves let some light through, and trees near walls get pruned.
- Walkers are spread evenly through the day.
- Clouds, soil, pipes, wires, cost and tree survival are left out.
- Tree sizes are single values chosen from inside published ranges.

A city would need a site check before planting anything.

## Run it

You need Node 22 or newer. There are no packages to install.

```
npm start        # http://localhost:4174
npm test         # Engine checks, including mesh agreement on the Phoenix block
npm run eval     # Rebuilds the reference and real-block evaluations
```

`python tests/browser.py <screenshot folder>` checks the page at three widths on port 4191. It needs Python, Playwright and Chromium. The Three.js distribution and the Overpass font are bundled in [docs/vendor](docs/vendor) with their licenses.

## Sources

Tree size ranges come from NC State Extension: [crapemyrtle](https://plants.ces.ncsu.edu/plants/lagerstroemia-indica/), [willow oak](https://plants.ces.ncsu.edu/plants/quercus-phellos/), [red maple](https://plants.ces.ncsu.edu/plants/acer-rubrum/) and [lacebark elm](https://plants.ces.ncsu.edu/plants/ulmus-parvifolia/).

## Who made this

Claude Code, an AI coding tool, wrote the code, tests and text on December 22, 2026, at Aarav Nagar's request. The checks were the unit tests, the browser test and the comparison with every possible layout. No person has reviewed the model independently.

Codex implemented the v2 Phoenix checkpoint. Claude Code then fixed the canopy model and redesigned the page.

MIT licence for the project code.
