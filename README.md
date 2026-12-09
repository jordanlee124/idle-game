# Emberkin

A living tribe that grows from two people on your desktop while you work.

- Every person is simulated: they get hungry, gather berries, chop wood, hunt, fish, farm, build huts, fall in love, have children, grow old and die. Wanderers sometimes join, which keeps the family tree from closing in on itself.
- The tribe starts with nothing, not even fire: nights are cold and dark, raw food fills less, and the very young die more often until they discover it.
- A tech tree of 61 discoveries across five ages (Embers, Hunters, First farmers, Bronze, Iron and letters), each with prerequisites and a real effect on how people live. Spears let them hunt but a cornered stag can wound or kill; archery makes hunting faster and far safer. The tribe chooses what to learn next from what it lacks (hungry tribes look for food, crowded ones for housing, grieving ones for healing). Everyday work also gives people ideas toward related discoveries (hunting toward Archery, fishing toward Canoes), with named moments of insight in the chronicle; enough ideas and something is discovered by accident. Until Writing, part of what is being learned dies with the old. Each tribe group has its own knowledge: new groups take what their parents knew, research on their own, and slowly pick up discoveries from neighbours (faster with Barter, Roads, Sailing and Writing); isolated groups fall behind. The side panel follows the largest group; the tech screen can switch between them, and coloured dots on a technology show which other groups already know it. Click the research box or **Tech tree ▸** to see the whole tree: age tabs, **Now learning**, a **Whole tree** overview, search, scroll or drag to pan, and click any technology to see its full path (everything it needs, all the way back, and what it leads to). The full tree takes roughly two working weeks of play (about 80 hours) without help; Bright minds and the speed buttons shorten that.
- You watch as a spirit. Believers give you faith, which you spend on permanent blessings, each with levels: Devotion (more faith), Fertile land, Guiding smoke (more wanderers), Bright minds, Warm hearths, Plentiful game, Cool caves, Long lives, Strong backs and Rich soil.
- Speed buttons (pause, 1×, 2×, 5×, 10×, 20×) change how fast time runs while the app is open; the setting is remembered. Time keeps running while the app is open, even minimised. If the app was closed or the computer slept, up to 4 hours of missed time is lived out when you return, and a summary shows what happened.
- Minimise the window (or press **Shrink to corner**) for a small always-on-top widget with the population, faith and latest event. A purple dot means you can afford a blessing.
- Land has value: fresh water, berries, timber and fertile soil (rich river valleys, poor uplands; richer soil is a deeper green and really grows more), and fish or farmland matter more once a group can use them. The first pair arrive in one of the best spots on the map, not the centre, and new settlements go to the most valuable land in reach, avoiding crowded areas. **▦ Land** on the map shows the value as the largest tribe group sees it.
- Fish are finite: every patch of water holds a stock that fishers deplete and that breeds back slowly (an emptied lake only refills from its edges). Fished-out water looks greyer, well-stocked water shows fish, and the chronicle notes when a settlement's waters are fished out and when the fish return. Canoes and Sailing reach further out from the shore. People walk around lakes and rivers rather than through them; only a group that knows Dugout canoes takes to the water, and then only when paddling across saves a long walk. Without canoes, a group's work, hunts and new settlements stay on land it can walk to.
- The first pair are wanderers: their band moves camp every few days to fresh ground with ripe berries, building no huts and sowing no fields, and leaves a trail of old campfires on the map. Wandering bands meet other wanderers more often. Once the band reaches 12 people it settles for good and starts building.
- You can see the ages change: hide huts give way to mudbrick homes and then cut stone with tiled roofs, and towns raise their own buildings as they learn (a shrine, granary, kiln, forge, chief's hall, watermill with a turning wheel, temple, market and school). Paths between settlements become paved roads with Roads; fishers go out in canoes and then sailboats; ploughmen walk behind oxen.
- Seasons turn once a day (a year is four days): spring blossom, summer, autumn colours and a snowy winter when nothing grows and people live on their stores, with cold nights for anyone without a roof. Weather sometimes strikes: summer droughts that wither the berries, harsh winters, and spring floods that wash out fields near rivers (Irrigation ditches save some). The current season shows in the top corner of the map.
- Before the Bronze age people live in camps and villages that grow in loose clusters. From the Bronze age a group's settlements hold far more people and grow by population into towns (from 22 people) and cities (60, or 50 in the Iron age): a central square with streets out from it and rings around it, homes packed side by side into the blocks between the streets, each turned to face its street, and outlying homes gradually rebuilt into the blocks. Every settlement builds only inside its own borders, and people never gather, hunt, fish, farm or cut wood on another tribe group's land (wild land is open to all); new settlements are founded on unclaimed land. Nothing is ever built on a street, the square or the roads between settlements; anything already standing there is rebuilt elsewhere. Streets are paved once a group knows Roads or Masonry, and cities with Masonry raise stone walls with gate towers.
- When a settlement gets crowded, a young family leads a group off to found a new one. Camps grow into villages, towns and cities, and far-flung offshoots become new tribe groups with their own colour.
- The map has three zoom levels (scroll, or the People / Settlements / World buttons): individual people and huts; settlements with names, sizes, territories and the paths between them; and a world map with tribe groups and unexplored land.
- Click a person (People view) to see their life, family and home; **Follow** tracks them.

A start screen opens with the app: **Continue** (a summary of your world; press Enter), **New world** (type any seed or roll a random one, with a map preview; the same seed always gives the same land) and **Quit**. Time keeps running behind it. After an automatic update the app goes straight back to your world. **New world…** in the side panel opens the same screen.

Saves live in `%APPDATA%\Emberkin\save.json` (every 10 seconds, with a `.bak` copy).

## Install and updates

Download `Emberkin-Setup-*.exe` from the latest [GitHub Release](https://github.com/jordanlee124/idle-game/releases/latest) and run it. Windows SmartScreen will warn because the app is not code-signed: click **More info → Run anyway**.

After that the app updates itself: it checks GitHub Releases on start and every 30 minutes, downloads new versions in the background and shows **Restart and update** (your world is saved first). If you ignore it, the update installs the next time you quit. The version and update status are shown at the bottom of the side panel; click it to check now.

To ship an update: bump `version` in `package.json` and push. The workflow builds the installer and publishes a release for that version.

## Develop

```
npm install
npm start      # run the app
npm test       # simulation tests
npm run dist   # build the Windows installer into dist/
```
