# Shadewalk

Shadewalk picks the planting spots where a few street trees will shade the most people walking.

**[Open the page](https://aarav-nagar.github.io/shadewalk/)**

![Shadewalk showing six trees on a street seen from above](docs/screenshot.png)

## The problem

A town has money for a few trees and a street with many possible spots. A badly placed tree can spend the afternoon shading a wall or an empty road.

- **Decision:** which open planting spots get a tree.
- **Goal:** move the largest share of walking time from sun to shade.
- **Limits:** a fixed number of trees, a minimum gap between trees, and blocked spots such as driveways.

## The model

1. The sun's position comes from latitude, date and solar time, using Cooper's formula for the sun's declination.
2. Buildings are continuous walls. Each tree crown is a sphere at the top of the tree.
3. A walker is shaded when the line from chest height (1.1 m) to the sun hits a wall or a crown.
4. The model checks both sidewalks every 2 m and every half hour from 9:00 to 18:00. Each check is weighted by how many people walk on that side.
5. The search adds the best tree each time. It then swaps trees until no swap helps.

The street is 120 m long and 20 m wide, with 30 planting spots on each side.

## Results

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

- The streets are made up. No real street, temperature or walker count was measured.
- Crowns are solid spheres. Real leaves let some light through, and trees near walls get pruned.
- Walkers are spread evenly through the day.
- Clouds, soil, pipes, wires, cost and tree survival are left out.
- Tree sizes are single values chosen from inside published ranges.

A city would need a site check before planting anything.

## Run it

You need Node 22 or newer. There are no packages to install.

```
npm start        # http://localhost:4174
npm test         # 11 checks on the sun, shade and search code
npm run eval     # rebuilds every number above, in a few seconds
```

`tests/browser.py` checks the page at three screen widths. It needs Python and Playwright.

## Sources

Tree size ranges come from NC State Extension: [crapemyrtle](https://plants.ces.ncsu.edu/plants/lagerstroemia-indica/), [willow oak](https://plants.ces.ncsu.edu/plants/quercus-phellos/), [red maple](https://plants.ces.ncsu.edu/plants/acer-rubrum/) and [lacebark elm](https://plants.ces.ncsu.edu/plants/ulmus-parvifolia/).

## Who made this

Claude Code, an AI coding tool, wrote the code, tests and text on December 22, 2026, at Aarav Nagar's request. The checks were the unit tests, the browser test and the comparison with every possible layout. No person has reviewed the model independently.

MIT licence.
