# Shadewalk

**[Interactive test](https://aarav-nagar.github.io/shadewalk/audit.html)** · The school bell can move, the trees can't. Compare six trees planted for one bell, for the whole day, or for three possible bells; start with exact branch-and-bound or switch to a fast shortlist, click street pits on the map to block utilities/driveways, test 5-year vs. mature canopy sizes, and export or print a field sheet. Added December 28 with OpenAI Codex.

**A town can afford six new street trees. Where should they go to give walkers the most shade?**

[**Open the site**](https://aarav-nagar.github.io/shadewalk/) · [Watch the 2:41 demo](https://youtu.be/0HEN59XpgkQ) · [Full details](DETAILS.md)

![A street in Tucson in 3D, with the best tree plan shown](docs/screenshot.png)

**Try one decision.** On Stone Avenue in Tucson, six trees planned for the usual 2:30 bell shade 47.0 m at that bell and just 19.6 m half an hour earlier. The three-bell plan shades 37.2 m and 33.3 m respectively. Its worst gap to the best plan at each time is 13.7 m, down from 27.4 m for the one-bell plan.

Under **Before anyone digs**, try 80 early, 10 usual and 10 late walks. Switching to the three-bell plan gains 9.6 m of average new shade per walk. Try 10 early, 80 usual and 10 late and the one-bell plan leads by 6.9 m. Both crowds are examples. Your counts stay in this tab. The comparison ranks three fixed layouts, with ties at the displayed precision. It does not search for a custom layout for each crowd.

The pick flips in Tucson, Austin and Los Angeles on each block’s first sidewalk at 2:30 with mature trees, exact search and no blocked pits. In Los Angeles the early-heavy advantage is only 0.2 m, too small for a field claim. In Phoenix one bell wins both times. None of these are measured walks.

## What it does

Shadewalk draws four real downtown blocks in 3D, in Tucson, Austin, Los Angeles and Phoenix.

- **Plant trees yourself** and watch the shadows move through a July day.
- **Compare your plan** with a computer search and with simple even spacing.
- **Change the rules:** number of trees, kind of tree, and spots where nothing can be planted.

## How it works

1. Work out where the sun is, every half hour from 9 AM to 6 PM.
2. Check points all along both sidewalks. Is a building or tree blocking the sun?
3. Add the tree that helps most, again and again, then try swapping trees until no swap helps.

## What it found

This is for six willow oaks. The plan columns show how much walking time moves from sun to shade. In Tucson, the search plan cuts time in the sun from 42.8% of the walk to 25.7%.

| Block | In sun before | Search | Even, better side | Even, both sides | Winner |
|---|---|---|---|---|---|
| Tucson, North Stone Avenue | 42.8% | 17.1% | 14.7% | 11.6% | search |
| Austin, Congress Avenue | 36.2% | 11.1% | 10.7% | 6.6% | search |
| Los Angeles, South Spring Street | 39.1% | 7.5% | 6.2% | 5.7% | search |
| Phoenix, East Adams Street | 46.8% | 31.2% | 31.4% | 16.5% | simple rule |

- The search won on three blocks, though only narrowly in Austin.
- In Phoenix a simple rule was slightly better. The site says so and shows that plan.
- The sunnier sidewalk is not always the better one to plant. In Tucson it was the other side.
- On 200 made-up streets, the search typically did no better than even spacing on the better side. It helps on some streets and not on others.

## Run it on your computer

You need Node 22 or newer. There is nothing to install.

```sh
npm start        # open http://localhost:4174
npm test
npm run eval     # rebuild the results
```

## Good to know

- It measures shade, not heat.
- Trees are drawn full grown, as solid round crowns. Young trees give less shade.
- It leaves out existing trees, pipes, wires, driveways and cost, and road widths are estimates. Check each spot before planting.
- Nobody has compared it with measurements on a real street.

## Credits

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), Open Database License. Tree sizes are based on NC State Extension. Built with [three.js](docs/vendor/THREE-LICENSE.txt) and the [Overpass font](docs/vendor/OVERPASS-OFL.txt).

**AI help:** Claude Code and OpenAI Codex wrote the code, tests and text at Aarav Nagar's request. The demo voice is computer generated. No person has independently reviewed the model. Code: [MIT](LICENSE).
