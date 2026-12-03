# HandLedger · Poker Hand Tracker

A TH/EN, installable, local-first poker hand history tracker and reviewer for
GG / Natural8 and ACR / WPN No-Limit Hold’em cash games. Public use requires
no login and does not upload hands. v2.0 adds opt-in, single-owner cloud backup
and read-only Remote MCP. No tracking or All-in EV/equity simulation. v2.1 adds owner-approved OAuth for Remote MCP.

## Start locally

Use Node.js 24 LTS (22.12+ supported by the build configuration).

```sh
npm ci
npm test
npm run dev
npm run build
npm run preview
```

Deploy as a Vite project on Vercel: build with `npm run build`, publish
`dist`. Vercel also builds the three optional, authenticated `api/` functions.
Plain Vite dev/preview serves the public app without the serverless routes. The build generates a versioned service worker for the application shell
and Worker scripts. After the shell has cached, both the tracker and import work
offline. Hand histories are stored in IndexedDB **in this browser and this
origin**; different hostnames, devices, private windows and browser profiles
do not share data. Keep your original exports as backup. Clearing browser data
or using **Clear saved data** removes the stored hands from the current origin
(not the original files).

## Owner Cloud Sync and MCP

See [คู่มือตั้งค่า Owner Cloud (ภาษาไทย)](docs/owner-cloud.th.md) and
[คู่มือต่อ Gemini Web ด้วย OAuth](docs/gemini-oauth.th.md).
Use `DATABASE_URL` and `OWNER_SECRET_KEY` as production-only server
environment variables. Without an owner key the public app makes no cloud
requests. Never place a real key, connection string or hand export in GitHub.

## Import and review

Choose one or more PokerCraft or ACR `.txt` files, or ZIPs containing `.txt`
exports. Import/decoding, analysis and storage run in a dedicated Web Worker.
UTF-8, UTF-8 BOM and UTF-16 are handled; source line endings and text are
preserved in the stored hand. Duplicate keys are `site:handId`. Imports are
committed in batches, so a partially failed file may still have imported some
hands. There is a 256 MiB input/uncompressed ZIP budget and a 1,000 text-entry
limit per archive. Unsupported histories are skipped. Copy may require the
browser’s clipboard permission; manual selection is available in the review
dialog. Some operating systems normalize clipboard line endings when pasting.

Use the dashboard or filters to find hands. Open any hand for its original
actions, shown cards, street-opening pots and review navigation. No unknown
opponent cards are inferred. The review staging textarea is a scratchpad,
not permanent storage; copy it before leaving.

## How calculations work

- **Actual net:** collected plus Hero EV Cashout receipts minus Cashout Risk
  and net contributions. Existing site Cashout records affect net; the app
  does not compute All-in EV or equity. Fees in payouts are already accounted
  for and are not subtracted twice.
- **Hero fees:** gross pot is GG's reported total or ACR's reported net pot
  plus its fees. Hero’s estimated fee share uses Hero’s contribution divided
  by the player-funded pot (gross pot minus Cash Drop), capped at 100%.
  Rake and jackpot/other mandatory fees are separate.
- **Cash Drop:** if the data establishes a sole recipient the bonus can be
  attributed; a split is estimated proportionally to collectible payouts.
  The dashboard flags estimated or unattributable cases rather than implying
  it knows a private allocation.
- **Opening pot:** contributions incl. dead money and Cash Drop, net of returned
  bets, before actions on that street or collection. Multiple board runouts
  display the shared gross pot, not a second independent pot.
- **Leak Finder:** RFI references a published 6-max 100bb opening-chart
  example. Other rows are illustrative review thresholds, not universal GTO
  output. Stack depth, rake, sizing and pool affect all comparisons. Leak Finder shows a low-sample status below 100
  opportunities, or below 500 BB hands for BB winrate.
- **Pool stats** count observed responses and opportunities, not the number of
  imported hands. Last Session separates hands when their gap exceeds 30 minutes.

Public source/test fixtures must be synthetic. Do not add real hand histories,
private charts, or browser databases to the repository.
