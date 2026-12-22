# InvestTrack (PWA)

Track your investments in one place: total value, gains and losses, allocation, performance and monthly contributions.
A Progressive Web App built with HTML, CSS and JavaScript. It works offline, installs on mobile devices, and synchronizes a private portfolio to Neon PostgreSQL through Vercel serverless functions.

## Run it on Ubuntu

Install Node.js 20 or later, then install the Vercel CLI:

```bash
npm install
npm install --global vercel
vercel dev
```

Open the local URL printed by Vercel. For local API testing, set `APP_ORIGIN` to that local origin and temporarily set `API_BASE_URL` in `js/config.js` to the same URL; restore the deployed API URL before pushing to GitHub. Configure `DATABASE_URL`, `APP_PASSWORD`, and `SESSION_SECRET` in the Vercel project before testing Neon sync. Click **Load demo data** to see sample content.

Opening `index.html` directly or serving it with Python does not provide the required `/api` functions.

## Keep GitHub Pages and connect Neon

GitHub Pages continues to host the PWA. Vercel hosts only the `/api` functions because GitHub Pages cannot run a database API.

1. Keep the existing GitHub Pages publishing source and URL.
2. Create a Neon PostgreSQL project at https://console.neon.tech and copy its connection string from **Connect**.
3. Import this repository into Vercel. In **Project Settings → Environment Variables**, add:
   - `DATABASE_URL`: the Neon connection string. Keep it server-side; never put it in browser code.
   - `APP_PASSWORD`: a private password of at least 24 characters. This is the password used to log in to InvestTrack.
   - `SESSION_SECRET`: a separate random secret of at least 32 characters used to sign session tokens.
   - `APP_ORIGIN`: comma-separated allowed frontend origins, with no paths or trailing slashes. Include `https://fakiri-ismail.github.io` for GitHub Pages; optionally include your Vercel URL, such as `https://invest-tracker-dun.vercel.app`, if you also open the app on Vercel.
4. Generate secrets locally with `python3 -c 'import secrets; print(secrets.token_urlsafe(32))'` (run it separately for each secret). Do not commit them or send them in chat.
5. Deploy on Vercel and copy the deployment's base URL (for example, `https://your-project.vercel.app`).
6. Put that public URL in `API_BASE_URL` in `js/config.js` (no trailing slash), then push the change to the GitHub Pages publishing branch. This URL is public configuration, not a secret.
7. Open the GitHub Pages URL and sign in. The first authenticated data-sync request creates the relational schema in Neon.

The Hobby plan may suit a personal app, subject to Vercel and Neon plan quotas and terms.

## Install on your iPhone

Open your GitHub Pages URL in **Safari**, tap **Share → Add to Home Screen**. It then opens full screen like a native app and works offline.
On Android or desktop Chrome, use the browser menu → **Install app**.

## Sign in and data migration

The app uses one private login password shared across your devices. There is no public account registration. A signed 30-day session token is stored in this browser to work across GitHub Pages and the Vercel API; it is cleared when you log out. The Neon database password never reaches the browser. Because the token is kept in browser storage, protect the device and keep the app updated. Rotating `SESSION_SECRET` invalidates all existing session tokens.

- If Neon is empty, the first login uploads the portfolio already saved in that browser. This preserves existing local data and does not require starting over.
- If Neon contains the previous JSON portfolio table, the first data-sync request migrates its records into the relational tables in one transaction. The old table is retained as a backup.
- If both Neon and the device already contain different portfolios, InvestTrack asks you to choose **Neon copy** or **This device** before replacing either copy.
- After login, changes sync automatically. Offline changes remain in the browser and retry when connectivity returns.
- Google Drive and iCloud files are not automatically moved or deleted. Export a JSON file from the old app and import it in **Settings → Local backup file** if you need to move a previous manual backup.
- **Delete all data** removes the portfolio from this device and Neon. Export a separate JSON copy periodically if you want an independent backup.

### Neon database structure

The private, single-user portfolio is stored in normalized PostgreSQL tables. Database constraints enforce valid transaction types, positive cash operations, non-negative EUR amounts, and references between assets, transactions, asset types, and valuation values.

| Table | Contents |
| --- | --- |
| `asset_types` | Built-in and custom asset-type keys |
| `assets` | Asset names, type references, and display order |
| `transactions` | Buy/sell amounts, fees, and dates |
| `cash_operations` | Deposits and withdrawals |
| `wallet_valuations` | Dated wallet snapshots |
| `wallet_valuation_values` | One EUR value per asset type in each snapshot |
| `portfolio_state` | Sync revision, update time, and legacy-migration status |

Valuations are stored as a parent snapshot and child rows per asset type. Transactions and cash operations remain separate histories. The API converts these rows to the app's existing backup shape; no dashboard calculations or browser data format need a database-specific implementation. Saves replace the portfolio atomically and use the state revision to reject stale writes.

### Other protections

- Add the app to the Home Screen (Safari → Share → Add to Home Screen). Apple's 7-day cleanup of website data is documented to exempt Home Screen apps, although some developers report data loss anyway, so do not rely on it alone.
- The app asks the browser for persistent storage; Settings shows whether it was granted.

## Updating the app

After changing any file, bump `VERSION` in `sw.js` to a new value (for example `investtrack-v17`) so installed copies pick up the new version, then push.

## How the numbers work

- Transactions are **Buy** or **Sell** records with an asset name and type, total amount in EUR, fees in EUR, date, and optional details.
- Sell choices use net EUR transaction amounts as a simple holding proxy. Per-asset quantities, open cost basis, and individual realized/unrealized returns are not tracked.
- Wallet valuations are recorded separately. Each valuation stores one manually entered EUR value for every asset type currently represented in the wallet.
- If an investment transaction is newer than the latest wallet valuation, update the valuation before relying on the displayed total or return.
- Cash deposits and withdrawals are external portfolio flows. Buys reduce cash by amount plus fees; sells add proceeds less fees. Record starting cash as a deposit dated before the first investment transaction.
- Total wallet value is the latest asset-type valuation plus the cash ledger. Total Invested is net deposits minus withdrawals; buys and sells are internal transfers and are not counted as new contributions.
- Total Return is total wallet value minus net contributions since tracking began. Its percentage uses cash-flow-weighted contributions; fees are already reflected in cash and must not be subtracted twice.
- The top-right action menu provides **Cash**, **New Transaction**, and **Wallet Value**.
- Return and Top Gainers are shown by asset type. Individual asset gains cannot be calculated from type-level valuations without per-asset quantities and values.
- Asset types are Private Market, ETF, Stocks, and Crypto. You can add custom types when creating an asset.
- The new v2 data store starts empty. Existing v1 local data and cloud backups are left untouched; v1 backup files cannot be imported into the new schema.
- All amounts are in EUR.

## Files

| File | Role |
| --- | --- |
| `index.html`, `styles.css` | App shell and design |
| `js/engine.js` | Portfolio calculations and demo data |
| `js/charts.js` | SVG charts (line, donut, bars), no library |
| `js/store.js`, `js/format.js` | Local cache, backup validation, formatting |
| `js/neon.js` | Login state and Neon synchronization |
| `api/`, `lib/server/` | Vercel API, signed sessions, Neon database access and validation |
| `js/app.js` | Screens, forms, interactions |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline support and installability |

## Ideas for later

Live price APIs, CSV import, goals and alerts, multi-currency conversion, passcode lock, encrypted backups.
