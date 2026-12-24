# Shadewalk: the full details

This is the long version, with the method, test results, sources and limits. The short version is in [README.md](README.md).

Which planting spots should get a town's few street trees, so that people walking get the most shade?

![North Stone Avenue in Tucson with the search plan shown](docs/screenshot.png)

**[Open the page](https://aarav-nagar.github.io/shadewalk/)** or [watch the 2:41 demo](https://youtu.be/0HEN59XpgkQ).

The page draws four real downtown blocks in 3D from OpenStreetMap data. You plant trees or block spots, watch the shadows cross the day, then compare your plan with a search and two simple rules.

## Decision, objective, constraints

- **Decision:** which open planting spots get a tree.
- **Objective:** the largest share of walking time moved from sun to shade, on both sidewalks, 09:00 to 18:00 solar time on July 15.
- **Constraints:** a tree budget (3 to 9), a minimum gap between trees (8 m or 0.8 crown widths), one of 4 species, and spots you block.

## Method

1. The sun's position comes from latitude, date and solar time (Cooper's declination formula).
2. Buildings and parts are prisms from their mapped outlines. Open canopies are thin roofs. Each tree crown is a solid sphere at mature size.
3. Each sidewalk is sampled about every 2 m at chest height, 1.1 m, every half hour. A sample is shaded if the line to the sun hits a building or a crown.
4. The search adds the best tree one at a time, then swaps trees until no swap helps. It is a heuristic and can stall.
5. Both baselines are also scored. If one beats the search, the page shows it and says so.

Tree pits sit 0.75 m in from the kerb. The kerb comes from the road width, and none of the four streets has a mapped width, so each uses a default for its road class. That is an assumption with real effect. The sidewalks are drawn at chest height, so their shadows match the score; a browser test reads the pixels back and compares them with the scorer.

## Baselines

- **Even on both sides:** half the trees spaced evenly on each sidewalk.
- **Even on the better side:** all trees spaced evenly on whichever side scores higher.

## Results

Six willow oaks, equal walkers on both sides. All numbers come from `npm run eval` ([eval/results.json](eval/results.json)). A test checks this table against that file.

| Block | In sun before | Search | Even, better side | Even, both sides | Winner |
|---|---|---|---|---|---|
| Tucson, North Stone Avenue | 42.8% | 17.1% | 14.7% | 11.6% | search |
| Austin, Congress Avenue | 36.2% | 11.1% | 10.7% | 6.6% | search |
| Los Angeles, South Spring Street | 39.1% | 7.5% | 6.2% | 5.7% | search |
| Phoenix, East Adams Street | 46.8% | 31.2% | 31.4% | 16.5% | simple rule |

In Phoenix the search reached 31.2%, slightly less than even spacing on the better side at 31.4%. That is a small loss for the search. The page shows the simple plan and says so.

| Block | Minutes of sun per day on each sidewalk | Better side for even spacing | Trees in the shown plan | Spots | Footprints | Heights tagged / from floors / assumed | Sidewalk shade involving a mapped height | Road width |
|---|---|---|---|---|---|---|---|---|
| Tucson | 257 east, 206 west | west | 2 east, 4 west | 32 | 380 | 290 / 8 / 82 | 90% | 10 m, class default |
| Austin | 180 east, 211 west | west | 1 east, 5 west | 32 | 95 | 19 / 38 / 38 | 94% | 15 m, class default |
| Los Angeles | 199 southeast, 223 northwest | northwest | 1 southeast, 5 northwest | 70 | 122 | 115 / 6 / 1 | 100% | 15 m, class default |
| Phoenix | 8 north, 498 south | south | 0 north, 6 south | 33 | 93 | 34 / 34 / 25 | 22% | 10 m, class default |

## How the blocks were chosen

[scripts/candidates.mjs](scripts/candidates.mjs) lists 11 downtown streets in six cities. [scripts/survey-blocks.mjs](scripts/survey-blocks.mjs) describes each one without planting anything, and imports no search code, so a block could not be picked for how well the search does. [eval/block-survey.json](eval/block-survey.json) holds the table, with each rule a street failed. Whether a street is commercial was judged by hand.

A street passed if it is a commercial block, sidewalks are mapped along at least 70% of both sides, both sidewalks get at least 90 minutes of sun, and at least 80% of its sidewalk shade involves a building with a tagged height or floor count. We wrote the thresholds down after seeing that table, though before running any search, and Miami misses the last one by a point. Tucson (North Stone Avenue), Austin (Congress Avenue), Los Angeles (two streets) and Atlanta (Peachtree Street) passed. We took one street each from three cities with different directions: north-south in Tucson, a tilted grid in Austin, a diagonal in Los Angeles. Of the two Los Angeles streets we took Spring, with slightly more tagged heights. Atlanta runs within 9 degrees of the Tucson street and was left out. Tucson opens the page because its two sidewalks are sunny for long and unequal stretches.

Phoenix was the first block built. It fails these rules: its north sidewalk is under mapped canopies and almost never sunny. We keep it as the example where a simple rule is enough.

## Validation

- Unit tests compare the scorer's rays with the rendered building and crown meshes on every block.
- A browser test reads shadow pixels from the screen and compares them with the scorer, on every block at three times.
- On a smaller version of each block (every third spot, 3 trees) we tried every layout. The search found the best one on all four.
- On a made-up straight street model, the search matched the best layout in 60 of 60 small cases.

Nothing has been checked against measurements on any real street.

## Sensitivity

The share of the achievable shade that is lost if you keep the six-oak plan after an assumption changes:

| Block | Assumed heights (worst case) | Pits moved (worst case) | Tree species (worst case) | 30% or 70% of walkers on one side (worst case) |
|---|---|---|---|---|
| Tucson | 0.7% | 2.2% | 34.4% (crapemyrtle) | 11.4% |
| Austin | 0.0% | 4.7% | 27.3% (crapemyrtle) | 6.0% |
| Los Angeles | 0.0% | 10.1% | 6.3% (crapemyrtle) | 35.1% |
| Phoenix | 0.0% | 0.4% | 1.8% (crapemyrtle) | 0.0% |

Pits were moved 1.5 m and 3 m towards the sidewalk and 1.5 m away. Species rows where the six spots would be too close for the wider tree are left out of the worst case. Heights tested: untagged buildings at 6, 9 and 15 m, floors at 3, 3.5 and 4 m, open canopies at 4, 6 and 9 m. Height assumptions change how sunny a street looks more than where the trees should go: on the Phoenix block, walking time in the sun before planting rises from 46.8% with 4 m canopies to 70.2% with 9 m ones.

With a different budget the plan is worked out again. Each cell gives the plan the page shows (the best of the search and the simple rules), then the better-side rule:

| Block | 3 trees | 6 trees | 9 trees |
|---|---|---|---|
| Tucson | 10.3% / 6.7% | 17.1% / 14.7% | 23.2% / 17.4% |
| Austin | 6.0% / 5.3% | 11.1% / 10.7% | 14.1% / 13.6% |
| Los Angeles | 4.2% / 3.3% | 7.5% / 6.2% | 10.7% / 9.6% |
| Phoenix | 18.1% / 16.5% | 31.4% / 31.4% | 37.1% / 37.1% |

On 200 made-up straight streets with random settings, the search's median gain over the both-sides rule was 21%, and over the better-side rule 0%.

## Recommendation, and when it changes

1. Score each side before choosing. The better side for even spacing is not always the sunnier one: in Tucson it is the one with less sun. Where one sidewalk is already covered, as in Phoenix, space the trees evenly on the other.
2. Where both sidewalks are sunny for part of the day, use the search. It does better than both rules in Tucson, Austin and Los Angeles, though only narrowly in Austin.
3. Run it again when the species, the budget or the split of walkers changes. Check the road width on site, because it decides where the pits can go. These move the answer more than the height assumptions do.
4. Survey each spot before planting.

## Limits

- Crowns are solid spheres at mature size. Real leaves pass some light, and young trees are smaller.
- The ground is flat. Roof shapes are flat. Courtyards in multipolygon buildings are filled.
- Sidewalks are drawn straight, at the middle distance of the mapped pieces. Phoenix uses its mapped lines.
- Existing trees, pipes, wires, driveways, soil, cost and tree survival are left out.
- Walkers are spread evenly through the day. There are no counts.
- Clouds and air temperature are not modeled. This measures shade, not heat.
- Buildings missing from the map, or beyond the downloaded area, cast nothing.

## Run it

Node 22 or newer. No packages to install.

```
npm start        # http://localhost:4174
npm test         # engine, mesh agreement and README checks
npm run eval     # rebuilds eval/results.json and docs/results.js
node scripts/fetch-blocks.mjs     # downloads the blocks again from OpenStreetMap
node scripts/survey-blocks.mjs    # rebuilds the candidate table
```

`python tests/browser.py <screenshot folder>` checks every block at three widths on port 4191. It needs Python, Playwright and Chromium. `python video/make_demo.py --check` checks the demo script (Windows).

## Sources

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), Open Database License. Each block file records when it was downloaded.
- Tree sizes are chosen inside ranges from NC State Extension: [crapemyrtle](https://plants.ces.ncsu.edu/plants/lagerstroemia-indica/), [willow oak](https://plants.ces.ncsu.edu/plants/quercus-phellos/), [red maple](https://plants.ces.ncsu.edu/plants/acer-rubrum/), [lacebark elm](https://plants.ces.ncsu.edu/plants/ulmus-parvifolia/). The species are there to compare sizes. They are not planting advice for these cities.
- [three.js](docs/vendor/THREE-LICENSE.txt) and the [Overpass font](docs/vendor/OVERPASS-OFL.txt) are bundled with their licences.

## How AI was used

Claude Code and OpenAI Codex models wrote the code, tests and text at Aarav Nagar's request. The demo narration is a computer voice. No person has reviewed the model independently.

MIT licence for the project code.
