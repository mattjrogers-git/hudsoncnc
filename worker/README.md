# Online ordering: setup

`custom-cut.html` lets customers upload an SVG or DXF (or build a simple shape), see a price, and pay by card. Paid orders are emailed to the shop with the drawings attached.

The page works on GitHub Pages today, but without payment: at checkout it offers to email the order instead. Card payment and file uploads need the small server in `worker/index.js`, which runs on Cloudflare Workers. Cloudflare then serves the whole site, and the code stays in this GitHub repo.

## What lives where

| File | What it does |
| --- | --- |
| `shop/pricing.js` | Materials, thicknesses, costs, the price formula, quantity breaks, lead times, and shipping boxes. **Edit prices here.** |
| `shop/drawing.js` | Reads SVG and DXF files and measures size, cut length, cut paths, the tightest inside corner, and problems (open lines, doubled shapes, specks). |
| `shop/custom-cut.js` | The page's live preview, price, and cart. |
| `src/pages/custom-cut.html` | The page itself (rebuild with `node src/build.js --repo .`). |
| `worker/index.js` | Uploads, Stripe Checkout, the payment webhook, and the order email. |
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
5. In the new Worker's **Settings > Variables and secrets**, add three secrets:
   - `STRIPE_SECRET_KEY`: the key from Stripe step 2
   - `STRIPE_WEBHOOK_SECRET`: the signing secret from Stripe step 3
   - `FILE_LINK_SECRET`: any long random string (it signs the drawing download links in order emails)
6. Check the site on the Worker's `*.workers.dev` address. Place a test order with card `4242 4242 4242 4242`, any future date, and any CVC, and confirm the order email arrives with the drawing attached.
7. **Settings > Domains & Routes**: add `hudsoncnc.com` and `www.hudsoncnc.com` as custom domains. The site is now served by Cloudflare. GitHub Pages can stay on as a backup, or be turned off in the repo settings.
8. Switch Stripe to live mode: replace `STRIPE_SECRET_KEY` with the live key and add a live-mode webhook (step 3 again) with its own signing secret.

Every push to `main` then redeploys the site automatically.

## Day to day

- **Orders** arrive by email with the drawings attached, plus a download link that works for 90 days. Every payment is also in the Stripe dashboard, and order records are kept in the R2 bucket under `orders/paid/`.
- **Prices**: change the numbers in `shop/pricing.js`. `SHOP` holds fees, markups, the machine rate, tab allowance, second-bit charge, and quantity breaks; `MATERIALS` holds each material's cost per square foot and router feed; `ROUTER_BITS` sets which bit each thickness uses. Price is the same on the laser or the router: it's always worked out as a router job (bit size, passes, tabs, and a second bit for tight corners).
- **Laser or router**: `laser: true` on a thickness lets customers pick the laser. `LASER` and `ROUTER` hold the bed sizes, laser kerf, and minimum router corner radius shown on the page.
- **Shipping**: `SHIPPING.ups` in `shop/pricing.js`. Set `enabled: false` to offer only pickup. There is no local delivery online; it is quoted with project work. The four box sizes and their flat prices are estimates; compare them with real labels and adjust.
- **Materials**: copy an entry in `MATERIALS`. Use `lead: 'order'` for materials bought for each job (2–3 weeks) and `laser: false` for anything that must never go on the laser (PVC, ColorCore).

## Testing on your own computer

```
npx wrangler dev
```

Put test secrets in a `.dev.vars` file (it is ignored by git):

```
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
FILE_LINK_SECRET=anything
SITE_URL=http://localhost:8787
```
