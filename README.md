# Emberkin

A living tribe that grows from two people on your desktop while you work.

- Every person is simulated: they get hungry, gather berries, chop wood, hunt, fish, farm, build huts, fall in love, have children, grow old and die. Wanderers sometimes join, which keeps the family tree from closing in on itself.
- The tribe slowly discovers Shelter, Spears, Fishing, Farming, Pottery, Herbal medicine, Stone tools and Storytelling, each of which changes how they live.
- You watch as a spirit. Believers give you faith, which you spend on permanent blessings, each with levels: Devotion (more faith), Fertile land, Guiding smoke (more wanderers), Bright minds, Warm hearths, Plentiful game, Cool caves, Long lives, Strong backs and Rich soil.
- Time keeps running while the app is open, even minimised. If the app was closed, up to 6 hours of missed time is lived out when you return, and a summary shows what happened.
- Minimise the window (or press **Shrink to corner**) for a small always-on-top widget with the population, faith and latest event. A purple dot means you can afford a blessing.
- Map: scroll to zoom, drag to pan, click a person to see their life and family, **Follow** to track them.

Saves live in `%APPDATA%\Emberkin\save.json` (every 10 seconds, with a `.bak` copy).

## Install

Download `Emberkin-Setup-*.exe` from the latest successful run under **Actions → Build Windows installer**, then run it. Windows SmartScreen will warn because the app is not code-signed: click **More info → Run anyway**.

## Develop

```
npm install
npm start      # run the app
npm test       # simulation tests
npm run dist   # build the Windows installer into dist/
```
