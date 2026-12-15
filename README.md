# InvestTrack (PWA)

Track your investments in one place: total value, gains and losses, allocation, performance and monthly contributions.
A Progressive Web App built with plain HTML, CSS and JavaScript. There is no build step and no dependency.
It works offline, installs to the iPhone home screen, and keeps your data on your device, with optional backup to your own Google Drive or iCloud Drive.

## Run it on Ubuntu

You only need Python (already installed on Ubuntu) and a browser.

```bash
cd investtrack-pwa
python3 -m http.server 8080
```

Open http://localhost:8080 in Chrome or Firefox. Click **Load demo data** to see it with sample content.
Use the browser dev tools in mobile view (Ctrl+Shift+M) to see the phone layout.

Opening `index.html` by double-click will not work: ES modules and the service worker need http.

## Publish on GitHub Pages

1. Create a new GitHub repository, for example `investtrack` (public, or private if your plan allows Pages on private repos).
2. Upload the contents of this folder to the repository root, including the hidden `.nojekyll` file:
   ```bash
   cd investtrack-pwa
   git init -b main
   git add -A
   git commit -m "InvestTrack PWA"
   git remote add origin https://github.com/<your-user>/investtrack.git
   git push -u origin main
   ```
3. On GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, branch `main`, folder `/ (root)`, then Save.
4. After about a minute the app is live at `https://<your-user>.github.io/investtrack/`.

All paths are relative, so it works under the `/investtrack/` sub-path without changes. HTTPS is provided by GitHub Pages, which installing and offline mode require.

## Install on your iPhone

Open the GitHub Pages URL in **Safari**, tap **Share → Add to Home Screen**. It then opens full screen like a native app and works offline.
On Android or desktop Chrome, use the browser menu → **Install app**.

## Keep your data safe (cloud backup)

The app stores data in the browser first, so it works offline. Browsers can still erase that storage, so there are two ways to keep a copy outside the browser. Use both if you can.

### 1. Google Drive (automatic)

The app writes one file into your Drive's hidden **app data folder**. It cannot see or touch any other file in your Drive. Changes are uploaded a few seconds after you make them, and a new device restores everything on first connect.

One-time setup, about 5 minutes (Google's menus change names from time to time):

1. Go to https://console.cloud.google.com and create a project called `InvestTrack`.
2. **APIs & Services → Library**: search for **Google Drive API** and click **Enable**.
3. **APIs & Services → OAuth consent screen** (or **Google Auth Platform**): choose **External**, fill in the app name and your email. Under data access, add the scope `https://www.googleapis.com/auth/drive.appdata`. This scope is classed by Google as non-sensitive.
4. Set the publishing status to **In production**. If you leave it in **Testing**, add your own Google account as a *Test user*, and Google may ask you to approve access again after about a week.
5. **Credentials → Create credentials → OAuth client ID → Web application**. Under **Authorized JavaScript origins** add `https://<your-user>.github.io` (origin only, no path) and, for testing on Ubuntu, `http://localhost:8080`. No redirect URI is needed.
6. Copy the **Client ID** (ends with `.apps.googleusercontent.com`). Either paste it in the app under **Settings → Google Drive sync**, or put it in `js/config.js` once so every device is ready (it is not a secret).
7. Tap **Connect Google Drive** and approve.

Things to know:
- Google sign-in tokens last 1 hour. When you reopen the app the status line may say **Tap Sync now**: that is the browser blocking a silent sign-in, so one tap reconnects. Changes made in the meantime are not lost, they upload at the next sync.
- If two devices both changed data, the app never overwrites the newer cloud copy silently: it asks you which one to keep.
- **Disconnect** keeps the copy in Drive. **Delete all data** asks whether to erase the Drive copy as well.

### 2. iCloud Drive (manual, one tap)

A web app cannot write to iCloud by itself (Apple only allows that for native apps or a paid developer account). Instead, **Settings → Save to Files** opens the iPhone share sheet: choose **Save to Files → iCloud Drive**. To restore, **Import** and pick the file. The app reminds you on the Overview screen when your last backup is older than 7 days.

### Other protections

- Add the app to the Home Screen (Safari → Share → Add to Home Screen). Apple's 7-day cleanup of website data is documented to exempt Home Screen apps, although some developers report data loss anyway, so do not rely on it alone.
- The app asks the browser for persistent storage; Settings shows whether it was granted.

## Updating the app

After changing any file, bump `VERSION` in `sw.js` to a new value (for example `investtrack-v14`) so installed copies pick up the new version, then push.

## How the numbers work

- Transactions are **Buy** or **Sell** records with an asset name and type, total amount in EUR, fees in EUR, date, and optional details.
- Sell choices include only assets whose recorded buys exceed recorded sells; this uses net EUR amounts as a holding proxy because per-asset quantities are not tracked.
- Wallet valuations are recorded separately. Each valuation stores one manually entered EUR value for every asset type currently represented in the wallet.
- Total return is calculated as the latest wallet value plus net transaction cash flows (sell proceeds less buy amounts and all fees). It is not a per-position realized-gain calculation.
- Asset types are Private Market, ETF, Stocks, and Crypto. You can add custom types when creating an asset.
- The new v2 data store starts empty. Existing v1 local data and cloud backups are left untouched; v1 backup files cannot be imported into the new schema.
- All amounts are in EUR.

## Files

| File | Role |
| --- | --- |
| `index.html`, `styles.css` | App shell and design |
| `js/engine.js` | Portfolio calculations and demo data |
| `js/charts.js` | SVG charts (line, donut, bars), no library |
| `js/store.js`, `js/format.js` | Local storage, backup snapshot and validation, formatting |
| `js/cloud.js`, `js/config.js` | Google Drive sync, your Client ID |
| `js/app.js` | Screens, forms, interactions |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline support and installability |

## Ideas for later

Live price APIs, CSV import, goals and alerts, multi-currency conversion, passcode lock, encrypted backups.
