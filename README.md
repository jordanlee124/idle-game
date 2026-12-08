# Idle Factory

A small idle game for Windows that keeps running while you work.

- Build machines that make credits for you. Upgrades double their output.
- An animated factory scene at the top grows as you buy: each machine type has its own lot, more copies appear as you buy more, upgrades add lights, late-game machines fill the sky, and the bottom belt speeds up with your income.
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
