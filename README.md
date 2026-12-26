# Cambridge C-1 zoning playground

An interactive website built on the **Residence C-1 Development Viability Model v8**
(`model/C-1_Development_Viability_Model_v8.xlsx`). It estimates which C-1 parcels in Cambridge
could be redeveloped as condos at a profit under current zoning and under the CDD-proposed setback,
open-space and inclusionary changes. You can move any model input and watch parcels, units and
square feet respond.

## What's on the site

- **Header**: live headline finding and key figures for the chosen inclusionary case (A 20%, B 10%, C 0%).
  A "No-IZ max" toggle caps buildings without inclusionary units at 4 or 3 stories (the base-height
  input, applied to current zoning and the proposal); the Insights tab shows the impact of 3 vs 4.
- **Model inputs** (left): every input from the workbook's Inputs sheet, as a slider plus a number
  box: setbacks for both scenarios, coverage, inclusionary shares and discount, zip prices, building
  program, costs, hurdle, and which property classes count. Each input resets on its own (↺); you can
  also reset everything or undo. There are presets for the proposed scenario (CDD, no change,
  5 ft / 7.5 ft all around). Inputs are remembered in the browser.
- **Overview**: current vs proposed for viable parcels, units, gross sf, net saleable sf and zoning
  capacity; all three cases side by side; breakdowns by lot size, zip and property class.
- **Lot archetypes**: the most common C-1 lot shapes and lot sizes from the assessor data. Pick one
  and compare two setback envelopes side by side, with a site-plan sketch, basement + 4 stories
  (no inclusionary) vs basement + 6 stories (inclusionary), unit mix, residual land value and the
  break-even inclusionary share. A setback sweep shows the floor area falling in a straight line
  while units drop in steps, and marks the points where a unit is lost or the hurdle is crossed.
  The "hold unit count" mix mode shows a building with the same unit count shifting to smaller units.
- **Additions**: parcels whose teardown doesn't pencil can keep the existing building and add on (no land cost,
  hard-cost premium, under the inclusionary trigger). Inputs in the sidebar; an Insights card shows the effect.
- **Map**: every parcel coloured by status (viable both / lost / gained / not viable); tap for its pro forma.
- **Parcels**: searchable, sortable table of all parcels; copy the filtered rows as CSV.
- **Ask the model** (right): plain-English sensitivity questions answered by running the engine.
  It handles sweeps ("is it linear?"), what-ifs, goal seeks ("what hard cost restores today's count?"),
  a breakdown of which proposed change does the most damage, and inclusionary break-even by lot size.
  It runs locally and calls no AI service.

## How it is built

- `scripts/extract.py` reads the workbook and writes `site/data/parcels.json` (10,505 parcels),
  `site/data/defaults.json` (all inputs) and `tests/expected.json` (the workbook's cached results).
- `site/js/engine.js` is a formula-for-formula port of the Parcels sheet plus the Summary aggregates.
  It is pure JS with no DOM, so it runs in the browser and in Node.
- `tests/verify.mjs` checks the engine against the workbook: Summary headline, by zip, by lot size,
  all three Sensitivity sweeps and the one-change-at-a-time table. **807 / 807 checks match.**
- The site is static, with no build step and no dependencies (Google Fonts only).

## Run it

```bash
python3 -m http.server 8000 --directory site
```

Then open http://localhost:8000. Any static host works, including GitHub Pages pointed at `site/`.

```bash
npm test
```

After editing the workbook, re-extract the data:

```bash
python3 scripts/extract.py model/C-1_Development_Viability_Model_v8.xlsx
```

## Caveats

The model's own flagged guesses apply: coverage as 1 − permeable share, a 15 ft minimum buildable
dimension, a 1,200 sf average unit, 5% sales cost and a 15% hurdle. The site adds a unit-mix split
and a schematic floor sketch for archetypes; these are illustrations, not architectural plans.

## Feedback storage (Vercel)

The Feedback tab posts to `api/feedback.js`, a Vercel serverless function. It needs a Redis store:

1. In the Vercel project, open **Storage** (or the Marketplace), add **Upstash for Redis**, and connect it to this project. That sets `KV_REST_API_URL` and `KV_REST_API_TOKEN` (or the `UPSTASH_REDIS_*` equivalents).
2. Redeploy.

Submissions are listed only to someone who enters the owner password on the Feedback tab. The password is never stored in this repository (only a salted scrypt hash). To change it, set a `FEEDBACK_PASSWORD` environment variable in Vercel; it takes precedence over the built-in hash.

Wrong owner passwords are logged in the same store (password typed, encrypted; IP address, place, device, time) and shown to the owner on the Feedback tab. To get an email when there are 5 or more in 24 hours (at most one a day), set `RESEND_API_KEY` (from resend.com) and `LOGIN_ALERT_EMAIL` in Vercel. Optional: `EMAIL_FROM`; the default sender only reaches the Resend account's own address.

## Claude answers on the Query tab (Vercel)

The citywide Query tab can answer with Claude. `api/ask.js` holds the key and calls Claude (Opus 5.5) with a fixed system prompt and four tools; the tools (`site/js/city-claude.js`) run in the visitor's browser against the model with the sidebar inputs, so every number in an answer comes from the model. The tools are: the current inputs, a parcel search (by neighborhood, district, overlay, zip, allowed or built height, viability), one parcel at every height, and the built-in question answerer. Each answer lists the model runs Claude made.

1. In the Vercel project settings, add an `ANTHROPIC_API_KEY` environment variable (a key from the Claude Console).
2. Redeploy. Vercel installs `@anthropic-ai/sdk` from `package.json` (`installCommand` is `npm ci --omit=dev`).

Without the key, the "Answer with Claude" box is greyed out and the built-in parser answers, as before. With the Upstash store above connected, each visitor is limited to `ASK_LIMIT` Claude requests an hour (default 120; one question takes a few). `node tests/claude.mjs` tests the endpoint and the tools with a stand-in for Claude.

## Citywide view

The toggle at the top of the page switches between the C-1 model and a citywide view (`site/city.html`, shown in place; `#citywide` opens it directly). It covers all 12,838 FY2027 city parcels with their zoning district, overlays and PUDs, and compares a baseline with two policy packages (10% inclusionary + corridor abatements; abatements everywhere with no minimum lot size), each shown as if it passes in full. It includes PUD special-permit paths, the Harvard Square height limit and Central Square upzoning options (CDD's 2024 18/8 recommendation by default). Several district and PUD rules are estimates, marked GUESS on the page.

- Data: `site/data/city.json` and `site/data/shapes.json`, built from the city's GIS repository with `scripts/city/build_parcels.py` then `scripts/city/make_city_json.py`.
- Totals: `node tests/citywide.mjs`. The C-1 engine change only adds optional hooks; `node tests/verify.mjs` still matches the workbook.
