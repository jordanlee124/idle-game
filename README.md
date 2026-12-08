# Idle Factory

A small idle game for Windows that keeps running while you work.

- Build machines that make credits for you. Upgrades double their output.
- A top-down factory map fills the window. Each machine type gets its own production row around a central hub, new machines pop in as you buy them, belts carry goods to the hub, and the factory walls expand (and the camera zooms out) as you grow. Click the hub to assemble by hand. Upgrades add lights to the machines.
- Progress is calculated from real elapsed time, so you never lose anything while the window is hidden or the app is closed (up to a week offline).
- Minimise the window (or press **Shrink to corner**) and a small always-on-top counter appears in the bottom-right corner. Drag it anywhere; click **Open** to bring the game back. The orange dot lights up when you can afford something.
- Tray icon: click to open, right-click for "Always show corner widget", "Reset widget position" and Quit.

Saves live in `%APPDATA%\Idle Factory\save.json` (autosaved every 10 seconds, with a `.bak` copy).

## Install

Download `IdleFactory-Setup-*.exe` from the latest successful run under **Actions → Build Windows installer**, then run it. The app is not code-signed, so Windows SmartScreen will warn the first time: click **More info → Run anyway**.

## Develop

```
npm install
npm start      # run the app
npm test       # game logic tests
npm run dist   # build the Windows installer into dist/
```
