# CardRank

Photograph a page of Pokémon cards and see each one identified, priced and ranked. Live at https://logankramer032007-blip.github.io/cardrank/

Static site on GitHub Pages plus one scheduled GitHub Action. No paid services. Graded prices use one optional free server. **Running cost: $0 per month.**

## How it fits together

| Part | Files |
|---|---|
| Interface | `index.html`, `css/app.css`, `js/app.js`, `js/chart.js` |
| Card finding and matching | `js/vision.js` (in a Web Worker, `js/worker.js`), queue and number reading in `js/scanner.js` |
| Prices, confidence, sales, grading, import/export (pure functions) | `js/core.js` |
| Catalog, prices, history: download and cache | `js/data.js` |
| Saved collection (IndexedDB) | `js/store.js` |
| Graded prices | `js/graded.js`, `js/config.js`, server in `worker/` |
| Offline app shell | `sw.js`, `manifest.webmanifest` |
| Daily data job | `.github/workflows/market-data.yml`, `scripts/` |
| Tests | `test/`, `.github/workflows/recognition-benchmark.yml` |

The daily job publishes to the `market-data` branch as a single replaced commit, so the repository does not grow. The site reads it from raw.githubusercontent.com and re-downloads a file only when its hash in `versions.json` changes.

`market-data` files: `catalog.json` (sets, cards, finishes, marketplace product IDs), `prices.json` (cents: `[market, low, mid, 7-day %, 30-day %, 30-day low, 30-day high]` per TCGplayer product and finish; `[trend, 1d, 7d, 30d, low]` standard then reverse for Cardmarket; ECB rate), `history/<set>.json` (daily for 35 days, weekly to 400 days, then about monthly), `movers.json`, `art.bin` + `art.json` (recognition index), `status.json`.

## Recognition

1. OpenCV.js proposes card-shaped outlines at several thresholds.
2. Each outline is straightened, reduced to 128 numbers and compared with an index of about 21,000 reference pictures. The projection is trained to ignore light, blur, glare and small misalignment. Only outlines that match a card are accepted, and their corners are then fine-tuned.
3. Rows and columns of found cards predict where missed neighbours are.
4. When a picture was printed more than once, only the pixels where the printings differ are compared. If that is not decisive, the collector number is read with Tesseract. If that fails too, the card is marked for a check. Matches under 0.74 similarity are shown as "Not sure" and are not named or priced.

Photos never leave the device. Only small reference pictures are downloaded.

### Measured results

The benchmark workflow composes test photos from real card pictures (binder pages, tables, tilt, glare, low light, touching cards) and writes results to the `bench-results` branch. Latest numbers are there. **These are synthetic scenes, not real photographs,** so expect lower accuracy on real photos, heavy foil and strong glare. Number reading and finish detection are not part of the benchmark.

## Values

**Raw.** The TCGplayer market price for the exact finish. Cardmarket (converted at the ECB rate) is a cross-check, and is used alone only when TCGplayer has nothing usable. One finish never borrows another's price.

`scripts/backtest.mjs` compared estimators on 29,211 forecasts from published history (23 Dec 2026). Median error after 7 / 30 days: latest price 0.4% / 4.1%, 30-day median 2.1% / 4.5%, a 50/30/20 blend of 0-30, 31-90 and 91-180 days 7.5% / 10.3%. The latest price is used. This tests how well it predicts TCGplayer's own later market price. It does not test actual sale prices.

**Stale quotes.** If the cheapest copy for sale asks more than four times the market price, the price is withheld. Above 1.6 times, confidence drops.

**Recorded sales.** Three or more sales you record replace the marketplace price: weighted median, 50/30/20 by period, renormalised when a period is empty, with weight reduced for periods holding one or two sales. Outliers are flagged on a log scale (median absolute deviation) unless other sales support the new level. With under three sales in 180 days the window grows to 12 months. The 50/30/20 weights here are an untested assumption, because no free source of individual sales exists to test them on.

**Graded.** An average of sold listings from Pokémon Price Tracker (its recent weighted median, or the plain median when it flags an outlier). Three or more recent sales you record replace it. Never estimated from the raw price. Its data has no finish, so cards whose finishes share one TCGplayer listing are marked low confidence.

**Confidence** starts at Moderate and moves with: number of marketplaces, how closely they agree, 30-day stability, price age, exact finish, and number of recorded sales. The reasons are listed on every card. It is a category, not a probability.

## Price sources

| Source | Status | Cost | Raw | Graded | Single sales | History | Notes |
|---|---|---|---|---|---|---|---|
| TCGplayer via [TCGCSV](https://tcgcsv.com/docs) | **In use** | Free, no key | Yes | No | No | Daily archives | Read once a day as its guidelines ask. TCGplayer's own API is closed to new developers |
| Cardmarket price guide | **In use** | Free, no key | Yes | No | No | 1, 7, 30-day averages | Public daily file, euros |
| TCGdex | **In use** (catalog, pictures) | Free | Same prices as above | No | No | No | Its prices come from the two sources above, so they are not counted again |
| ECB | **In use** | Free | | | | | Euro rate |
| Pokémon TCG API | Not added | Free | Yes | No | No | No | Repeats TCGplayer and Cardmarket |
| Pokémon Price Tracker | **In use** through the server in `worker/` | Free 100 credits a day, 2 per card. Its licensing page (checked 23 Dec 2026) allows showing averages on a free site with no ads, affiliate links or paid tier | No | PSA, BGS, CGC, SGC averages | Paid plan only | No | Blends eBay and Fanatics Collect sales. Must never go in the public `market-data` branch or any bulk export |
| PokeTrace, CompSniper, CompsAPI | Not added | Free tiers 100 to 250 requests | Yes | Varies | Varies | Varies | Need accounts. Terms for public display not confirmed |
| eBay Marketplace Insights | Blocked | | | | Yes | 90 days | Limited release, approved partners only |
| PriceCharting, JustTCG, PokeData, Collectr, Goldin, Heritage, Fanatics Collect, MySlabs, PSA APR and population | Not evaluated in depth | | | | | | Not integrated. Pages are not scraped |

## Develop

```
git fetch origin market-data && mkdir -p data && git archive origin/market-data | tar -x -C data
python3 -m http.server 8011        # localhost reads ./data; add ?live to use published data
node --test test/core.test.mjs     # logic
python test/ui.py binder.jpg table.jpg out/    # full interface test (Playwright, Chrome)
node test/bench.mjs data scenes    # recognition
```

The site itself has no secrets. Push to `main` to deploy. When changing shell files, raise the version in `sw.js`.

## Graded price server

`worker/` is a small Cloudflare Worker (free plan) that keeps the Pokémon Price Tracker key private. It looks up one card at a time, only for CardRank, and saves each answer for a week. When credits run out it serves the saved copy.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/logankramer032007-blip/cardrank/tree/main/worker)

Setup asks for `PPT_API_KEY`. Leave `ALLOWED_ORIGIN` as it is. Then put the Worker's address in `js/config.js`. `<address>/health` should answer `{"ok":true,"key":true}`. Tests: `node --test test/graded.test.mjs`.

## Maintenance

- The data job runs daily at about 21:47 UTC. If a source fails, the last good prices stay and Settings shows the failure. To run it by hand: Actions, Market data, Run workflow. `reindex` rebuilds the recognition index.
- GitHub may pause scheduled jobs in repositories with no activity for 60 days. Re-enable under Actions.
- The first version of the site is on the `backup-chatgpt-v1` branch.

## Known limits

- English cards only. 1st Edition stamps and condition are not detected from photos. Reverse holo is suggested from rainbow shine outside the picture and always marked as a guess. The cut-off was set on simulated foil, and a reverse holo photographed without visible shine will read as normal.
- Shine is measured against a reference picture, so cards without a TCGdex picture get no finish suggestion.
- Prices for worn copies are looked up through the Worker (`/conditions`) when a card in the collection is marked as worn. They are TCGplayer prices for that finish and condition. If there is none, the near mint price is shown with a warning. No discount is ever estimated.
- The collection is stored in one browser. Use Settings, Download backup.
- Results are estimates, not appraisals, and cannot verify authenticity or predict a grade.

Unaffiliated with Nintendo, The Pokémon Company, TCGplayer, Cardmarket, eBay or PSA. Card data from TCGdex (MIT). OpenCV.js (Apache 2.0) and Archivo (OFL) are bundled in `vendor/`.
