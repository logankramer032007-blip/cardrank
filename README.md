# CardRank

Mobile-first Pokémon card scanner and eBay sold-comp collection tracker. Static site: no build, database, API key or subscription required for the basic workflow.

## Using the site

1. Take a photo of separated, upright cards against a contrasting background. Auto-detection is best-effort; use rows/columns or draw your own card boxes if necessary.
2. Identify cards. Browser-based Tesseract OCR suggests names and printed numbers; TCGdex provides real catalog matches. Confirm card artwork, exact set, number, variant, edition and language before adding.
3. Use each grade's **eBay sold** link. Confirm a single matching card actually sold; exclude unknown accepted offers, bundles, mismatched grades, reproductions and counterfeit cards. Record its actual USD price, date and item URL.
4. Raw prices rank high-to-low by default. PSA grades are separate. The total excludes unpriced cards. Collection data is stored locally in the browser; export CSV to keep a copy.

## Sold feed (optional, not activated)

The official eBay Marketplace Insights API is restricted and not open to new developers. Standard Browse search returns current listings, not historical transactions. CardRank does not scrape eBay or use asking prices. No paid service has been purchased.

An optional reference worker, `sold-worker.mjs`, queries the official Marketplace Insights endpoint using approved access. To activate:
- Obtain approved Marketplace Insights access and a valid server-side access token with the appropriate scope, and the authorized trading-card category ID.
- Deploy the worker only after configuring server-side token renewal, caching and rate limiting. Configure secrets `EBAY_ACCESS_TOKEN`, `EBAY_CATEGORY_ID` and `ALLOWED_ORIGIN` (the exact Pages origin). Never commit a credential or expose it in frontend JavaScript. CORS is not authentication: protect the production worker from misuse.
- Set `SOLD_FEED` in index.html to the approved worker endpoint.
- Fetch returned sold transactions from the grade-specific recording dialog, verify the title, exact version, and grade, then record. Search results are candidates rather than automatically assumed exact matches.

The worker has not been live-tested with eBay credentials and is intentionally inactive. It uses the API's lastSoldPrice and lastSoldDate, not active-list price. A licensed alternative can use the same JSON contract (`{sales:[{price,date,url,title,condition,source}]}`), with real eBay sold prices only.

Documentation: https://developer.ebay.com/develop/get-started/get-started-on-a-buying-application ; https://developer.ebay.com/api-docs/buy/ref-buy-browse-filters.html ; https://tcgdex.dev/rest/cards

## Development

Run `node test.mjs` for local core logic checks; serve this directory via `python3 -m http.server 8000`. Deploy GitHub Pages from main/root. The OCR model and public catalog load over the internet. No photos leave the browser. Card recognition is best-effort and requires user confirmation; it is not a card grader or authenticity checker.

## Collection workspace

Use up to six images per queue. The browser processes crops sequentially to limit memory use. The OCR worker loads on demand. Color comparisons can reorder the first eight English text candidates when catalog thumbnails allow cross-origin access. This is a heuristic, not a confidence score. Check the set and finish. The photo labels use confirmed collection entries with recorded raw comps, with rank local to that photo. Draw, rotate or use the grid to correct boundaries. Closing a photo clears its review. Only confirmed entries, settings and daily collection totals persist on this device.

Collection totals include quantities, across all binders. Search filters change the list only. Targets are local indicators based on recorded raw sales. There are no push notifications. Grading gain equals the sale-price difference after percentage fees minus grading and additional shipping per card. Enter your own fees. Break-even rounds up to a cent. No grade probability is assumed.

History stores up to 365 daily edit snapshots and displays the last 30. Recorded sales support period statistics. The optional adjusted median excludes extreme values only from that statistic, never from raw rankings. CSV exports the entire collection with one row per grade or sale. Repeated quantities are metadata for the same entry, not additional copies.

Use All scans to filter by the photo timestamp. It retains only links to confirmed collection entries. Merged entries show all copies, including copies from other scans. Original photos are not persisted.
