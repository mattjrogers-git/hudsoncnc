# Online ordering: setup

`custom-cut.html` lets customers upload an SVG or DXF (or build a simple shape), see a price, and pay by card. Paid orders are emailed to the shop with the drawings attached.

The page works on GitHub Pages today, but without payment: at checkout it offers to email the order instead. Card payment and file uploads need the small server in `worker/index.js`, which runs on Cloudflare Workers. Cloudflare then serves the whole site, and the code stays in this GitHub repo.

## What lives where

| File | What it does |
| --- | --- |
| `shop/pricing.js` | Materials, thicknesses, costs, the price formula, quantity breaks, lead times, and shipping boxes. **Edit prices here.** |
| `shop/drawing.js` | Reads SVG and DXF files and measures size, cut length, cut paths, the tightest inside corner, and problems (open lines, doubled shapes, specks). `withCarve` adds how wide V-carved shapes are, so wide areas are priced as flat-bottomed pockets (Matt, 2026-12-21). |
| `shop/ai-rules.js` | The drawing rules for AI tools on the Designed with AI page, with materials and limits taken from `shop/pricing.js`. `llms.txt` and the page source hold a snapshot; the page refreshes itself. |
| `shop/custom-cut.js` | The page's live preview, price, and cart, and the feature list (cut through, pocket, engrave). |
| `shop/part-view.js` | The 3D view on the price page: the Flat and 3D switch, **Play the cut**, full screen, and what to show when a browser or a drawing can't do 3D. It is given the same measured drawing and the same choices the price is worked out from, and never changes a price. |
| `shop/solid.js` | Turns a measured drawing into solid parts (thickness, pockets, V-carving, bevels, the round corners the bit leaves) and into the bit's path. No drawing on screen, so other pages can use it. `node --import ./tools/no-cloudflare.mjs tools/test-solid.mjs` checks the volumes. |
| `shop/viewer3d.js` | Draws those parts: materials, spinning, zooming, and the moving bit. `createViewer(host)` works on any page. |
| `shop/fit-check.js` | Warns about slots drawn for a sheet's name instead of its real thickness. It only warns; the drawing is cut as it is. `tools/test-fit.mjs` checks it. |
| `shop/vendor/` | The libraries the 3D view uses, loaded only when it opens. Built from `src/vendor/` (steps in its README). |
| `shop/describe.js` | Reads a typed request ("10 rectangles 3 x 6 in 1/4 birch") into the simple-shape form. |
| `worker/admin.js` | The private order pages and weekly batch at `/admin`. |
| `worker/jobs.js`, `shop/batch-job.js` | The shop's own jobs and parts in the weekly batch: the form on Open orders, and what makes them different from paid orders (see below). |
| `worker/prices.js`, `worker/settings.js` | The Prices page at `/admin/prices`, and the saved prices in R2 (`settings/pricing.json`). |
| `worker/nest.js` | Builds cut files: layers by cut type and pocket depth, sheet layouts, DXF, and part pictures. |
| `worker/pack.js` | Fits parts together by their true shape on a fine grid, for `nest()` in `worker/nest.js`. |
| `src/pages/custom-cut.html` | The page itself (rebuild with `node src/build.js --repo .`). |
| `shop/codes.js`, `worker/codes.js` | The second-order code THANKS10 (Matt, 2026-12-28): 10% off all but rush, shipping, and tax, once, for an email with a paid order. `worker/codes.js` also has the code Matt sends to customers who are close to ordering (2026-12-31): the same 10%, once per email address, no past order needed. It has no end date on the site; Matt’s message says 14 days. This repo is public, so don’t write that code here: only its hash is kept (`SENT_HASH`, an HMAC-SHA256 of the code in capitals with the key `hudsoncnc-codes`). To change or stop the code, change the hash. `tools/test-codes.mjs` checks both. |
| `shop/exempt.js`, `worker/exempt.js` | Tax-exempt orders (Matt, 2026-12-30; see Tax-exempt orders below). `tools/test-exempt.mjs` checks them. |
| `worker/index.js` | Uploads, Stripe Checkout, the payment webhook, and the order email. |
| `worker/mcp.js` | The pricing connector for Claude and ChatGPT, at `/mcp` (see Pricing connector below). `worker/drawing-guard.js` checks drawings sent to it, `worker/quotes.js` keeps its quotes, and `worker/uploads.js` stores drawings for it and `/api/upload`. |
| `worker/shiprate.js` | Live shipping prices from EasyPost, to the customer's ZIP (see step 3 below). |
| `worker/labels.js` | Buying, printing, and voiding EasyPost labels from an order's page (see step 3 below). |
| `worker/parts.js` | Counts an order's parts, and checks the count before a label is bought. |
| `worker/track.js`, `track.js`, `src/pages/track.html` | The customer's order status page at `/track` (see Order status page below). |
| `worker/delivery.js` | The Shipped page in the admin, and the hourly check that marks orders delivered. |
| `worker/requests.js`, `worker/requests-admin.js`, `request.js` | The project request form on the contact page, its file uploads and email, and the Requests pages in the admin (see Project requests below). |
| `worker/customer-mail.js` | The automatic emails to customers (see Emails to customers below). |
| `worker/quote-mail.js` | "Email yourself this price" on the price page (see Emailed prices below). |
| `worker/source.js`, `worker/sales-admin.js` | Where customers came from, and the Quotes and Sources pages in the admin (see Where work comes from below). |
| `shop/ready.js`, `drawings/ready/`, `src/pages/ready-to-order.html` | Ready-to-order parts: drawings we keep, priced by the same tool (see Ready-to-order parts below). |
| `worker/mail.js` | Builds the emails sent to the shop. |
| `wrangler.jsonc` | Cloudflare settings: the storage bucket, email, and non-secret settings. |

The server recalculates every price from `shop/pricing.js` and re-measures every uploaded drawing from the stored file, so nothing typed or changed in the browser can lower a price.

## One-time setup (about an hour)

### 1. Stripe

1. Create or sign in to a Stripe account. Start in **test mode**.
2. Developers > API keys: copy the **secret key** (`sk_test_…`).
3. Developers > Webhooks > Add endpoint: `https://hudsoncnc.com/api/stripe-webhook`, events `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Copy the **signing secret** (`whsec_…`).
4. Settings > Emails: turn on **successful payment** receipts to customers.
5. Optional: Stripe Tax, registered for New York, then set `STRIPE_AUTOMATIC_TAX` to `"true"` in `wrangler.jsonc`.

### 2. Cloudflare

1. Create a free Cloudflare account and **add hudsoncnc.com**. Cloudflare copies the current DNS records; check them, then change the nameservers at GoDaddy to the two Cloudflare gives you.
2. **R2**: create a bucket named `hudsoncnc-orders` (uploads and order records; the free tier covers 10 GB).
3. **Email Routing** for hudsoncnc.com: turn it on, and add and verify `hudsonvalleycnc@gmail.com` as a destination address. The order emails come from `orders@hudsoncnc.com`.
4. **Workers & Pages > Create > Import a repository**: pick `mattjrogers-git/hudsoncnc`. The build command is empty, and the deploy command is `npx wrangler deploy`.
5. In the new Worker's **Settings > Variables and secrets**, add four secrets:
   - `STRIPE_SECRET_KEY`: the key from Stripe step 2
   - `STRIPE_WEBHOOK_SECRET`: the signing secret from Stripe step 3
   - `FILE_LINK_SECRET`: any long random string (it signs the drawing download links in order emails)
   - `ADMIN_PASSWORD`: the password for the shop's order pages at `/admin` (use a long one)
6. Check the site on the Worker's `*.workers.dev` address. Place a test order with card `4242 4242 4242 4242`, any future date, and any CVC, and confirm the order email arrives with the drawing attached.
7. **Settings > Domains & Routes**: add `hudsoncnc.com` and `www.hudsoncnc.com` as custom domains. The site is now served by Cloudflare. GitHub Pages can stay on as a backup, or be turned off in the repo settings.
8. Live mode: in Stripe live mode, add a webhook to `https://hudsoncnc.com/api/stripe-webhook` (same two events). Add two more secrets: `STRIPE_LIVE_SECRET_KEY` (the live `sk_live_…` key) and `STRIPE_LIVE_WEBHOOK_SECRET` (that webhook's signing secret). Keep `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` as the test ones: checkouts on hudsoncnc.com use the live key, and the workers.dev test site keeps using test mode.

Every push to `main` then redeploys the site automatically.

### 3. Live shipping prices and labels (EasyPost)

Matt, 2026-12-15: shipping is priced to the customer's ZIP, and labels are bought from the order page.

1. Make a free EasyPost account at easypost.com with **wallet carriers**. Under **Carriers**, make sure **UPS** is on (USPS is on by default). Skip shipment protection (EP Guard).
2. Under **Billing**, add a payment method: labels are paid for from the EasyPost wallet.
3. Under **API Keys**, copy the **production** key and the **test** key.
4. In the Worker's **Settings > Variables and secrets**, add two secrets: `EASYPOST_API_KEY` (production key) and `EASYPOST_TEST_API_KEY` (test key, optional: lets the workers.dev test site buy test labels).

Prices: when a customer picks shipping, the cart asks for their ZIP and `POST /api/ship-rate` asks EasyPost for the label price of the box (`pickBox`: size `l × w × h`, weight of the parts plus `tareLb`) from 30 Crispell Lane to that ZIP, priced as a home address. The cheaper of UPS Ground and USPS Ground Advantage is charged, plus the box's `packing` amount (`SHIPPING.live` and `pickRate` in `shop/pricing.js`, `worker/shiprate.js`). Checkout prices it again on the server. An order too heavy or too deep for one box goes in several (`pickBoxes`, Matt 2026-12-22): up to 49 lb packed per box and 6 boxes (`SHIPPING.ups.maxLb` and `maxBoxes`, both on the Prices page), one service for all of them, each with its own label and packing amount. A file priced as one layout is packed as its separate parts. A part over 36″ × 24″ goes in a **large flat box**: a wrap cut from a cardboard sheet to fit the parts (`SHIPPING.ups.wrap`, Matt 2026-12-23), up to about 46″ × 24″. Its limits (`fits`) keep the wrapped package under the sizes where UPS adds a handling fee: 48″ long, 30″ wide, 105″ length plus girth, 50 lb. Anything bigger goes in an **oversize box** (`SHIPPING.ups.over`, Matt 2026-12-23), up to UPS's own limits less a small margin: $25 packing and 10 lb of packaging a box, by UPS only. Its price is always UPS's live one through EasyPost, which already includes UPS's large package fee (checked against EasyPost estimates of Dec 16, 2026: 55 × 36 × 3.5, 58 lb to 28801 came back at $266.92); when EasyPost doesn't answer, an oversize order can't be checked out with shipping. A part that doesn't fit UPS at all is pickup only, or freight. If the address entered at checkout has a different ZIP, the order email and order page flag it. Without the key, with **Live label prices from EasyPost** off on the Prices page, or when EasyPost doesn't answer within a few seconds, the flat box prices are used (and flagged). Box depths, box weights, and packing amounts are on the Prices page under Shipping.

Labels (`worker/labels.js`): each shipping order's page has a **Shipping label** card. Fix the packed weight (and box or address if needed), press **Get label prices**, pick a rate (the service the customer paid for is picked), count the parts in the box, and **Buy label**. The count has to match the order's total parts or nothing is bought (Matt, 2026-12-28; `worker/parts.js`): with several boxes, the last one has to bring the total to the whole order. **Shipping a different number on purpose?** skips the check and notes it in the order's history. The page then opens at the label card, which says what happened (or why nothing was bought); if EasyPost had already sold the label, it is kept. **Insure this package** (Matt, 2026-12-28) buys EasyPost insurance with the label, 1% of the value, up to $5,000 (`INSURE`). It is off until ticked. The value filled in is what the parts sold for, less any discount code, without setup, rush, or shipping, which EasyPost doesn't cover. The order gets the tracking number and moves to Shipped; **Print label (4×6 PDF)** opens it as a one-page 4×6 PDF for the FlashLabel printer (`worker/label-pdf.js`: UPS labels come from EasyPost as 4×7 images with a blank inch at the bottom, which is cut off). **Void label** asks EasyPost for a refund (USPS within 30 days, UPS within 90, only if it hasn't been scanned) and moves the order back to Cut. An order in several boxes has one card per box, listing what goes in it; it moves to Shipped when every box has its label. An order paid in Stripe test mode only ever gets a test label (test key), and a live order a real one, whichever site the page is open on. Labels can also be bought from a Claude chat with the EasyPost connector.

## Tax-exempt orders

Matt, 2026-12-30. In the cart, **My order is tax exempt in New York** asks for a reason, an email, the name on the form, and the completed form (PDF or photo, up to 10 MB). Checkout makes a Stripe customer marked `tax_exempt: exempt` and opens the payment page for them, so Stripe Tax charges nothing and reports the sale as exempt. The order email starts with TAX EXEMPT and has the form attached, and the order shows **Check tax form** until it's answered on the order page: **Looks good**, **keep it on file** (blanket certificates: that email can then pick "You already have my certificate on file"), or **Not right**, which shows the tax to bill and adds a ready-written email. A form that comes after paying can be added on the order page too; refund the tax in Stripe. New York wants a good form within 90 days of the sale, kept at least 3 years.

## Tax on pickups

Matt, 2026-12-30. New York taxes a sale where the customer gets the goods, so pickups are taxed at 30 Crispell Lane, wherever the buyer lives. Checkout makes a Stripe customer with the shop as its shipping address (`worker/stripe-customer.js`), which is what Stripe Tax goes by when no address is asked for. Shipped and freight orders are taxed by the address given at checkout. If Stripe can't make the customer, the order still goes through and is taxed by the billing address, as before; an exempt order gets no tax but isn't in Stripe's tax report. The reason is on the checkout session in Stripe (`metadata.customer_error`). A restricted `STRIPE_LIVE_SECRET_KEY` needs **Customers: Write**.

## Running orders: /admin

Sign in at `https://hudsoncnc.com/admin` with `ADMIN_PASSWORD`.

- **Open orders**: every paid order that isn't finished, newest first. Each order email links straight to its page.
- **Add to the weekly batch** (Matt, 2026-12-26), on Open orders: drop DXF or SVG files, or pick the drawings from a project request, then a material, thickness, and quantity for each, and the depth of anything its layer names don't say. They nest with the paid orders. A job is saved in `orders/paid/` like an order, with `job: { name, request, requestNumber }`, no prices, and `paid.amount` 0, so the batch, stock, recuts, and cleanup need nothing special; the sales pages leave it out. Customers are emailed (In process, Shipped, Ready for pickup) only if the job has an email address. After **Mark all cut** a job says Cut (or Ready for pickup, with an address) and stays open until **Close job**. On its page, a part's quantity can be changed, or the part taken out, until its cut file is downloaded. `normalize(raw, { shop: true })` in `shop/pricing.js` skips the rules that are only for selling online: hidden materials, the laser pause, and pockets all the way through are allowed, and a layout only has to fit part by part. Tests: `node --import ./tools/no-cloudflare.mjs tools/test-jobs.mjs`.
- **Total parts** (Matt, 2026-12-28) is in large type on each order in the list and at the top of its page and job sheet: each line's quantity times the separate parts in its drawing (`worker/parts.js`). **Testing:** `node --import ./tools/no-cloudflare.mjs tools/test-parts.mjs`.
- **Order page**: the customer, pickup or shipping (box, weight, address, tracking), what they paid, and each part with a picture showing what is cut through, pocketed (with depth), and engraved. Download the original drawing, tick parts as cut, change the status, keep private shop notes, and open a ready-written email to the customer (ready for pickup, shipped, file needs fixing, material ordered). **Print job sheet** prints the page without the buttons.
- **Shipped** (`/admin/shipped`, `worker/delivery.js`; Matt, 2026-12-29): shipped orders in three lists: **Needs a look** (being returned, a problem or delay the carrier reports, held for pickup, a label not scanned after 3 days, or 10 days without a delivery), **On the way**, and **Delivered in the last 30 days**. Once an hour, an order whose every box has the carrier's delivery scan is marked **Picked up or delivered** by itself, with the scan's time kept as `delivered`. Scans come from EasyPost, for labels bought on the order page. A tracking number typed by hand links to the carrier and has a **Mark delivered** button. The order page has a **Delivery** card with the same facts. **Testing:** `node --import ./tools/no-cloudflare.mjs tools/test-delivery.mjs`.
- **Statuses**: Paid, waiting to cut → (On hold: waiting on the customer, for files that need fixing) → Cut, ready to ship / Ready for pickup → Shipped → Picked up or delivered. Cancelled or refunded for orders you refund in Stripe. When every part of an order is ticked as cut, it moves to the next status by itself.
- **Weekly batch**: every part not yet cut, from orders that are paid and not on hold, grouped by material, thickness, and machine. Each group shows a sheet layout, a table of whose part is which, and a **Download DXF** button (laser groups also get a **LightBurn** file per sheet; see Laser sheets below). Downloading a group's DXF locks its layout (R2 `batch/locks/<group>.json`, schema `hvcnc-batch/1`: the order lines and the offcuts it was laid out with), so the cut file, any recut files and Mark all cut all see the same sheets; parts paid for after that wait for the next batch, and **Start over** drops the lock. After cutting, **Mark all cut…** opens **Anything to recut?** (`/admin/batch/finish`): tap any bad part on the sheet picture, or type labels and counts (`1A2F-3 x2, 7C10-1`), pick why (material flaw or cut went wrong) and which sheet to nest into (the one cut last by default), and it makes a recut DXF (`/admin/batch/recut?g=…&round=N`). The recut nests those parts into what's left of that sheet in its own position, so the leftover stays put on the table; what was already cut is on a `DONE_NOCUT` layer for reference (`recutSheet` in `worker/nest.js`). A sheet that was kept whole is worked out again around the recut parts. Recuts can be recut again, and **Undo the last recut** drops one. **Nothing to recut: mark all cut** then ticks every part, stores what's left of each sheet (after its recuts) as offcuts, and logs each recut on its order. A recut that didn't fit on its sheet leaves that part open with just those pieces to cut (`line.recut = { qty, reason, at, pieces }`), so it comes back in the next batch. Orders paid for after a group is locked show in a big yellow box with their names and an **Add to this batch** button (the same as **Start over**); a group with recuts has no button, since it is already being cut.
- **The batch DXF** is in mm (Matt, 2026-12-27; it was inches before), with every copy laid out in rows on the material's sheet size, and these layers (the colors also suit LightBurn):
  - `CUT_OUTSIDE` (red): part outlines, profile outside.
  - `CUT_INSIDE` (magenta): holes and cutouts, profile inside.
  - `POCKET_3.18mm`, `POCKET_6.35mm`, and so on (green): one layer per pocket depth.
  - `ENGRAVE` (blue): lines to engrave or score.
  - `SHEET` and `LABELS` (gray): the sheet outline and part labels such as `792C-1` (end of the order number, then the part number). Don't cut these.
  - `TRIM` (yellow): square-off cuts after the parts, open lines cut on the line, last on the sheet, down to the 0.5 mm onion skin (all the way through on the laser).
  - `CUT_BLANK` (orange): square blanks cut from the waste between parts (12″, 8″, then 6″ on acrylic; 12″ on wood and PVC). Cut through after the parts; they go into the offcut inventory.
  - `OFFCUT_NEW` (gray): the pieces the trim cuts leave that go into the offcut inventory, or the outline of the rest of the sheet when it goes back whole. Don't cut these.
  - `SHEET_OFFCUT_<id>` (gray): replaces `SHEET` when a sheet is an inventory offcut.
  Router sheets always stand long side on Y, and parts fill from the bottom up, so the vacuum zones can be switched on in order. Each sheet is its own DXF at 0,0, with a NOTES layer listing depths, bits, tabs, and zones. The Job to G-code page reads these layer names, so keep them if you change the code.
- **Nesting** (Matt, 2026-12-24: "nest the parts like I would on VCarve so we don't have to do it again"): `nest()` in `worker/nest.js` fits parts together by their true outlines, one spacing apart (the bit plus 2 mm, 10 mm for an 8 mm bit, small tabbed parts too), turned by quarter turns, never mirrored, and never inside another part's cutout. It tries many layouts and keeps the cheapest: the fewest new sheets first, then the least material used, sheets loaded, and offcuts left over (weights in `NEST`). Matching parts that fit together well (triangles, tapers, L shapes) are also tried in pairs. Plywood parts longer than 12″ and more than 2.5 times as long as wide run with the grain; solid wood keeps more than 2 to 1; 5′ × 5′ sheets are laid with the grain the same way as 4′ × 8′. A drawing with several separate parts is nested part by part, each with a letter (`1A2F-1a`; `piecesIn`), so an order can be spread over several sheets; **Keep together** on the batch page nests it as drawn (`line.together`). The answer is always the same for the same parts and offcuts. It takes a second or two, so layouts are kept in R2 (`batch/plans/<group>.json`), and a locked group keeps its own (`plan` in the lock). Groups locked before this keep the older rectangle layout. The stock count uses a quicker search. Change `NEST.v` when the nesting changes, so saved layouts are worked out again.
- **Offcuts** (`/admin/offcuts`): the pieces in stock, kept in R2 at `offcuts/inventory.json` (schema `hvcnc-offcuts/1`; numbered OC-0001 and up, sizes in inches with the long side on Y). Router and laser groups in the weekly batch cut from matching offcuts first, smallest first, then full sheets (laser groups: see Laser sheets below). Each sheet then gets one full-width trim cut above the parts and at most one side piece, and only pieces at or above the minimum are kept: 12″ × 12″ in every material (Matt; change it in `worker/offcuts.js`). **Mark all cut** marks the offcuts that group used as used and adds the new pieces, then shows them with a **Print labels** button: 4″ × 6″ stickers, one per piece, for the shipping label printer (print from the browser at actual size, no margins). When more than 2 sq ft of the sheet is left and a 12″ × 12″ section fits in it (`KEEP_WHOLE` in `worker/offcuts.js`, Matt), the sheet gets no trim cut and no blanks: the rest of it goes back as one shaped offcut whose outline steps around the cut parts (`outline`, plus `cutouts`, the rectangles of its box that are gone), cropped to the material that's left. Shaped offcuts are stored turned so the bulk of each starts at 0,0 (Matt, 2026-12-13: nesting and cutting start at 0,0, and a sheet's leftover is at its far end): turned 180° so the missing corner goes to the top right, or 90° first if what's left is wider than it is long (`orientPiece` in `worker/offcuts.js`). Pieces stored before that are turned when the inventory loads, and the Offcuts page offers to reprint their labels. The next batch nests into that shape from 0,0, half an inch clear of the cut edges. When a shaped offcut is used again and a strip narrower than 12″ is left beside the new parts, keeping it would leave no real corner at 0,0, so one short `TRIM` line cuts it off. Each offcut's **DXF** link downloads its outline, origin at its bottom left, for VCarve. You can also mark pieces used or discarded, or add one by hand. **Add several pieces** takes one piece per line: `21 x 96` for a rectangle, or `48 x 96 minus 26.29 x 80.99` for the rest of a sheet after one part came out of its corner (kept whole as one L-shaped piece, allowing 1/2″ from the sheet edge plus the bit around the part, and turned so its full-width end is at 0,0). Add a note after a comma.
- **Prices** (`/admin/prices`): every number the instant quote uses (sheet prices, markups, the order minimum, quantity discounts, shop rates, feeds and passes, bits, edges, and shipping boxes), with its default from `shop/pricing.js`, whether that default is Matt's number or Claude's estimate, and when it was last changed. Type a sheet price as the price of one sheet; the page works out the cost per square foot. Each material and thickness can go on sale: a percent off every part, with an optional end date (New York time); the quote page shows a badge. **Save prices** writes only the changes to R2 (`settings/pricing.json`, schema `hvcnc-pricing/1`, with a log of the last 300 changes). The quote page loads them from `GET /api/pricing`, and checkout and the batch pages apply the same settings, so prices never differ between the page and Stripe. Clearing a box, or typing the default back, goes back to the number in `shop/pricing.js`.
- **Measured thickness** (Matt, 2026-12-21): each thickness on the Prices page has a box for what the sheets measure when they arrive, in mm or inches (`17.8`, `0.701 in`). It is saved as `MATERIALS/<material>/thicknesses/<key>/measured` in inches; blank goes back to the listed thickness, and more than 20% off the listed one is refused. It shows on the quote page, the AI drawing rules, the job sheet, and the cut depth in the batch notes, and sets how deep pockets and V-carving can go. It never changes a price, and the key stays the listed thickness. `thicknessLabel` in `shop/pricing.js` writes every thickness as the nominal size with the actual one in parentheses.
- **Adding materials** (`/admin/prices/add`): **Add a material** (name, group, quote-page line, swatch colors, edges, stock or ordered in, profile cut feed and passes, price factor, and its first thickness) or **Add a thickness** to any material (actual thickness in mm or inches, label, sheet price, sheet size 4×8, 5×5, 4×4, or 2×4, largest part, laser or not, weight, price factor). They are saved in `settings/pricing.json` under `custom` and laid over `shop/pricing.js` everywhere: the quote page, checkout, the typed "No drawing?" box (by name), the weekly batch (router bit from the thickness, nested on the sheet size), and the offcut list. Every material and thickness has an **On the quote page** switch (`hidden` in the settings): a hidden one can't be ordered, but old orders, the batch, and offcuts still know it. **Remove…** deletes one you added, only while no order or offcut uses it; built-in ones can only be hidden.
- **Laser sheets** (Matt, 2026-12-14): laser groups nest on 1000 × 800 mm sheets (the bed), X across and Y front to back, 0,0 at the front left as in LightBurn, 5 mm in from the edges (the LightBurn bridge's margin) and 1/8″ apart (`LASER` in `shop/pricing.js`). They share the router's offcut inventory. An offcut that fits the bed goes on as it is. A bigger one is cut down on the CNC (Matt's 1000 × 800 mm file) to a rectangle the size of the bed or smaller, from its 0,0 corner. A piece goes on the laser as stored, or turned a quarter turn clockwise when that leaves more of it on the bed (`laserFit` in `worker/offcuts.js`). Then blanks come from full sheets, one at a time from the corner of what's left: three from a 4 × 8 across its width, one from a 5 × 5 (`stockCuts` in `worker/nest.js`). What's left of each piece goes back as an offcut at **Mark all cut**. Strips narrower than 12″ beside or above the blank are scrap. The batch page lists these cut-downs in a yellow box above the layout. Each laser sheet then gets the same procedure as a router sheet: trim cuts, kept pieces, keep-whole, blanks and recuts (trim lines stop at the sheet edge instead of running 1/4″ past it). Each sheet and recut also comes as a LightBurn project (`/admin/batch/lbrn2?g=…&sheet=N` or `&round=N`, `worker/lbrn2.js`), in the format the LightBurn bridge writes: mm, the bed outline on tool layer T1, each batch layer on its own LightBurn layer in the DXF's colors (scores, fills, CUT_INSIDE, CUT_OUTSIDE, CUT_BLANK, then TRIM last), and the sheet outline, OFFCUT_NEW and DONE_NOCUT on a REFERENCE layer with output off. Its cut settings are low-power placeholders: set each layer from the LightBurn material library. Part labels are only in the DXF.
- **Stock** (`/admin/stock`): how many full sheets of each material and thickness are on the shelf, kept in R2 at `stock/sheets.json` (schema `hvcnc-stock/1`, with a log of the last 300 changes). A blank box means that thickness isn't tracked and always shows in stock. Type the count you have, or use **Received +** when an order of sheets comes in. Paid orders not yet cut, and orders on hold, are laid out the same way the weekly batch lays them out, offcuts first, and the full sheets they need are held for them; laser groups count the full sheets their 1000 × 800 mm blanks are cut from. **Free** is what's left. **Mark all cut** takes the full sheets that group used off the count. When nothing is free, the quote page still sells parts that fit a free offcut (with 1.5″ to spare); bigger ones show **Out of stock**. The switch at the top sets what happens then: still take the order with the ordered-in lead time (2–3 weeks, the default), or stop selling that thickness until sheets arrive. The offcut check is a quick fit test, not a full layout, so the batch page has the final word.

- **Part sizes** (Matt, 2026-12-26): up to 47.5″ × 95.5″ from 4′ × 8′ sheets, and 59.5″ × 59.5″ from 5′ × 5′ ones (`ROUTER` and `maxSize` in `shop/pricing.js`). Baltic birch takes both: a part too wide for a 4′ × 8′ (`wide` on the thickness, `item.wide` on the part) is priced as a whole 5′ × 5′ sheet, and has its own weekly batch group. The Stock page has a second row per birch thickness for 5′ × 5′ sheets; when the order needs more than are free, or a row is blank, it gets the ordered-in lead time. A group with a part that needs it is nested 1/4″ from the sheet edges instead of 1/2″ (`marginFor` in `worker/nest.js`).
- **Freight** (Matt, 2026-12-26): an order over UPS's size limit, or too heavy for 6 boxes, offers pickup or **Freight, priced separately** (`SHIPPING.freight`). The customer pays for the parts at checkout and gives their address. Email them the freight price with the ready-written **Freight price** email on the order page ($250 per pallet plus the carrier's charge); they pay it before it ships.

## Order status page (/track)

Customers type their order number at `hudsoncnc.com/track`, or open their private link, `hudsoncnc.com/track#<order id>`, which goes straight to their order (Matt, 2026-12-23).

- **What it shows** follows the order page in the admin: the status, parts ticked as cut, and labels. There is nothing extra to update. Shop notes are never shown.
- **Number or link:** an order number is short enough to guess, so typing one shows only the status and package tracking. The private link adds the parts and the town. Neither shows a name, street address, or price. Lookups are limited to 20 a minute per visitor (`TRACK_LIMIT` in `wrangler.jsonc`).
- **Package tracking** comes from EasyPost for labels bought on the order page, kept for 15 minutes. It uses the same keys as the labels. A tracking number typed by hand links to UPS or USPS instead. A labeled box shows as Packed until the carrier's first scan, then Shipped, then Delivered.
- **Where customers get the link:** the page after paying, the automatic emails (below), and the ready-written emails on the order page. The shop's order email and the order page have it too (**Copy its link**).
- **Testing:** `node tools/test-track.mjs`.

## Terms and conditions

Matt, 2026-12-24. Customers tick a box in the cart to agree to `src/pages/terms.html` before they can pay. `POST /api/checkout` refuses an order without it. The version and time are kept on the order (`terms`), on the Stripe payment's checkout session (`metadata[terms]`), in the shop's order email, and on the order page, and the customer's order email links the terms.

- **Changing the terms:** edit `src/pages/terms.html`, set its effective date, set the same date in `shop/terms.js`, and rebuild. Git history keeps the old wording, so an order's version can always be looked up.
- **Keep** the boxed sections, the capitals, and the type size. New York courts won't look at consumer contract print under 8 point, and warranty disclaimers have to be conspicuous.
- **Testing:** `node --import ./tools/no-cloudflare.mjs tools/test-terms.mjs`.

## Emails to customers

`worker/customer-mail.js` sends these by itself, from `orders@hudsoncnc.com` with replies going to `hudsonvalleycnc@gmail.com` (Matt, 2026-12-23):

- **Order received**, when the payment comes in: order number, status link, parts, and expected dates.
- **In process**, when a weekly batch cut file (DXF or LightBurn) with their parts is first downloaded. Once per order, even over several groups or after **Start over**. The status page then says In process.
- **Shipped**, 30 minutes after the order turns Shipped (usually when its last label is bought), with the tracking numbers.
- **Ready for pickup**, 30 minutes after a pickup order turns Ready for pickup.
- **How did it turn out?**, at 10 am the morning after the order has been in the customer's hands for a day: EasyPost's delivery scan, or the day you set it to Picked up or delivered. It has the Google review link (`REVIEW`) and a link that puts the same parts back in the cart. It goes to everyone, happy or not: Google doesn't allow asking only happy customers.

The 30 minutes (`WAIT_MIN`) are for undoing: if the label is voided or the status changes back first, nothing goes out, and the next Shipped or Ready queues it again.

The order page shows what was sent and what is waiting, with **Send now** and **Send again**. One that fails is tried again every 10 minutes for a day. Sign blanks (ColorCore, ColorBoard) aren't in the weekly batch, so send **In process** for those from the order page. Test-mode orders are emailed to the shop.

**Setup, once:** sending to customers needs the **Workers Paid** plan (3,000 emails a month included). In Cloudflare, open **Compute > Email Service > Email Sending**, press **Onboard Domain**, pick `hudsoncnc.com`, and **Done**. It adds its own DNS records and leaves Email Routing alone. Until then the emails fail quietly and the order page says why; orders and shop emails aren't affected.

**Testing:** `node tools/test-customer-mail.mjs`.

## Emailed prices

Matt, 2026-12-23. **Email yourself this price** in the order summary saves the cart as a quote (30 days, like the connector's) and emails its link. Nothing the customer typed goes in the email, and it is capped (`CAP` in `worker/quote-mail.js`, `QUOTE_LIMIT` in `wrangler.jsonc`), so the form can't be used to send mail to strangers. `/admin/quotes` lists them with **Ordered** or **Not ordered** (matched by email address) and a ready-written follow-up. Kept 90 days. No email goes to the shop. **Testing:** `node --import ./tools/no-cloudflare.mjs tools/test-sales.mjs`.

## Priced, not ordered

Matt, 2026-12-26. Every price shown on the price page (`shop/priced.js`), or given by the connector, is saved in R2 under `priced/` with the parts, the options tried, how far the visit got, and the source (`worker/priced.js`). An order carries the ids of the visits before it, so each item is counted as ordered or not. `/admin/priced` (**Not ordered** in the menu) shows it by material and lists what wasn't ordered. On Monday morning the daily job emails last week's report to `ORDER_TO`; if that fails it tries again each day. A browser that has opened the admin isn't counted. Kept 87 days, and the privacy page describes it. **Testing:** `node --import ./tools/no-cloudflare.mjs tools/test-priced.mjs`.

## Where work comes from

Matt, 2026-12-23. `site.js` keeps the first and latest outside site, ad link (`utm_` tags, or a Google, Bing, Reddit, or ChatGPT click id), or AI tool in the visitor's browser. It is saved with an order, an emailed price, or a project request, shown on each one's page and in the shop's emails, and added up at `/admin/sources` with sales for each. The Stripe page also asks **How did you find us?** (optional). For ads, put `utm_source`, `utm_medium=cpc`, and `utm_campaign` on the link. Links in our own emails carry `utm_source=hvcnc`, which is ignored.

GoatCounter also counts steps in the price tool, as events named `price-tool: drawing opened`, `added to order`, `price emailed`, and `checkout opened`.

## Ready-to-order parts

Matt, 2026-12-23. To add one: put its sizes in `src/generators/ready-drawings.py` and run it, add an entry in `shop/ready.js`, and add a card to `src/pages/ready-to-order.html`. List a part only when its sizes come from a published drawing, an open standard, or a design whose license allows selling it. Never use a customer's drawing. `custom-cut?item=<key>` opens one in the price tool.

## Day to day

- **Orders** arrive by email with the drawings attached, plus a download link that works for 90 days. Every payment is also in the Stripe dashboard, and order records are kept in the R2 bucket under `orders/paid/`.
- **Prices**: change the numbers in `shop/pricing.js`. `SHOP` holds fees, markups, the machine rate, tab allowance, second-bit charge, and quantity breaks; `MATERIALS` holds each material's cost per square foot and router feed; `ROUTER_BITS` sets which bit each thickness uses. Price is worked out as a router job on either machine (bit size, passes, tabs, and a second bit for tight corners). Laser jobs pay for material at `laserCost` where a thickness has one (Baltic birch 1/8″ and 1/4″, from 5x5 sheets).
- **Laser or router**: `laser: true` on a thickness lets customers pick the laser. `LASER` holds the laser bed (1000 × 800 mm), its edge margin and part spacing for the weekly batch, the largest laser part (38 7/8″ × 31″, which fits inside the margin), and the kerf. `ROUTER` holds the router's sheet size and minimum corner radius shown on the page.
- **Shipping**: `SHIPPING.ups` in `shop/pricing.js`. Set `enabled: false` to offer only pickup. There is no local delivery online; it is quoted with project work. The four box sizes and their flat prices are estimates; compare them with real labels and adjust.
- **Materials**: copy an entry in `MATERIALS`. Use `lead: 'order'` for materials bought for each job (2–3 weeks) and `laser: false` for anything that must never go on the laser (PVC, ColorCore).

## Project requests (the contact page form)

Matt, 2026-12-23: this replaces the Jotform "Request a Quote" form (262724476586066), with the same questions. Jotform stays linked under the form as a backup for now. Customers get an on-page "sent" notice and no email.

- **Where they go:** each request is saved in R2 (`requests/all/<ref>.json`, files under `requests/files/<ref>/`), then emailed to `ORDER_TO` with Reply-To set to the customer. Files up to 15 MB in all are attached, smallest first, and Job Starter and the intake sweep save those to the job's Drive folder; every file has a link that works for 90 days. All of them are at `/admin/requests`, with a status, notes, and delete.
- **If the email fails:** the request is still saved, and a timer sends it again every 10 minutes with links only.
- **Files:** up to 200 MB each, 20 files, 500 MB in all (`LIMITS`), sent in 10 MB pieces so Cloudflare's 100 MB request limit doesn't apply. Files added to a form that is never sent are deleted after 2 days by the daily cleanup. Sent requests are kept until deleted in the admin.
- **Spam:** a hidden field and a 3-second minimum catch simple bots; those are saved as "Possible spam" and not emailed. Cloudflare Turnstile is built in but off. To turn it on, make a widget for hudsoncnc.com in the Cloudflare dashboard (Turnstile), put its site key in `TURNSTILE_SITE_KEY` in `wrangler.jsonc`, and add its secret key as the `TURNSTILE_SECRET` secret. A request that doesn't pass is still emailed, marked "May be spam".
- **Previews:** `REQUEST_PRACTICE` lets the form be tried on a pull request preview. Nothing is saved or sent.
- **Testing:** with `npx wrangler dev` running, `node tools/test-requests.mjs http://localhost:8787 <ADMIN_PASSWORD>`.

## Pricing a drawing outside the browser (emailed drawings, quotes)

The numbers in `shop/pricing.js` are only the defaults. What the site actually charges is those plus everything saved on `/admin/prices` (R2 `settings/pricing.json`, served at `/api/pricing`). To price a part exactly like the instant price tool:

1. `tools/fetch-live-pricing.sh /tmp/pricing-live.json` starts the **Pricing snapshot** Action (`.github/workflows/pricing-snapshot.yml`), which copies `/api/pricing` to `data/pricing-live.json` on the `pricing-snapshot` branch, then downloads it with `gh`. The Action also runs once a week (Monday morning) and only pushes when prices changed; the branch is current main plus that one file, and it never touches the live site.
2. `node tools/quote.mjs --settings /tmp/pricing-live.json --file part.dxf --material baltic-birch --thickness 0.709 --qty 2` prints the same price, minimum, lead time and shipping the page shows, plus the per-piece breakdown and drawing checks. `--list` shows every material and thickness key with its live cost, sale and stock; `--parts parts.json` prices several parts as one order; `--show-hidden` prices hidden materials; parts too big for the online tool are still priced with the same formula and flagged.

Without `--settings` the script refuses to run unless you pass `--defaults`, so a quote never silently uses the repo numbers.

## Files with several parts, and layer names (2026-12-21)

- `splitParts` in `shop/drawing.js` finds the separate outlines in one drawing and groups identical ones. The page prices them apart or kept together as one layout, starts on whichever costs less, and lets the customer switch. Priced apart, each different part is its own order line with `rev: 2`, `part` and `parts`, all sharing one `fileId`; the order pays the file setup (`SHOP.fileSetup`, $15) once for each different material and thickness (Matt, 2026-12-26), however many files or parts it has.
- Layer names (DXF), group ids or labels (SVG), and the "6 mm deep" titles in Claude 3D Builds SVGs set pockets, engraving, and V-carving (`readMark`). Lines on SHEET, NOTES, DIMENSIONS, or anything named NOCUT are left out.
- Orders saved without `rev` are measured the old way (`measureItem`), so their feature settings still line up.

## Pricing connector (MCP)

A customer can ask Claude or ChatGPT what parts would cost. The connector at `https://hudsoncnc.com/mcp` answers with the price the site charges and an order link, `/custom-cut?quote=<id>`, which the customer pays on the site. It takes no payment, login, or customer data.

- **Turning it on and off:** the `MCP` variable in `wrangler.jsonc`. `"on"` serves `/mcp`; anything else answers 404. Previews have it off. Quote links already given out keep working either way.
- **Tools:** `get_drawing_rules`, `list_materials`, `price_drawing` (SVG or DXF text, up to 1 MB), and `price_simple_part` (shape, size, material, and holes as separate fields). Signs are listed but ordered on the site.
- **Protocol:** MCP over Streamable HTTP, one JSON answer per POST, no sessions. Revision 2026-07-28, and the `initialize` versions 2025-11-25, 2025-06-18, 2025-03-26, and 2024-11-05.
- **What is never sent:** cost or price breakdowns, markups, sheet costs, the machine rate, cutting minutes, or stock counts.
- **Quotes:** `quotes/<uuid>.json` in R2 (schema `hvcnc-quote/1`), up to 25 parts, expired after 30 days. Only the parts are kept; the page and checkout price them again. `GET /api/quote/<uuid>` returns them.
- **Storage:** every priced drawing is saved in `uploads/`, like a drawing added to a cart, and every price saves a quote. The daily cleanup below removes them. Don't add an R2 lifecycle rule for `uploads/`: paid orders need theirs.
- **Daily cleanup** (`worker/cleanup.js`, `triggers` in `wrangler.jsonc`): at 89 days old, deletes saved quotes, orders never paid, and drawings no paid order (or newer unpaid order) uses, as the privacy page promises. If any order can't be read, no drawing is deleted that day. The last run is in `cleanup/last.json` and at the bottom of `/admin`. Test: `node tools/test-cleanup.mjs`.
- **Open to anyone:** there is no rate limit in the code. If it is misused, add a Cloudflare rate limiting rule on `/mcp`, or turn `MCP` off.
- **Limits:** 1.5 MB per request, and drawings of up to 5,000 shapes and 200,000 points (60,000 with V-carving). The slowest drawing in the test takes a few seconds of computing, which needs a paid Workers plan.
- **Testing:** with the site running locally, `node tools/test-mcp.mjs http://localhost:8787` checks every tool and error path and compares prices with `tools/quote.mjs`. It saves test quotes, so it refuses to run against hudsoncnc.com. Add `--off` to check a copy with the connector turned off.

## Testing on your own computer

```
npx wrangler dev
```

Put test secrets in a `.dev.vars` file (it is ignored by git):

```
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
FILE_LINK_SECRET=anything
ADMIN_PASSWORD=anything
SITE_URL=http://localhost:8787
```
