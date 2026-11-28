# CBP // Command Center

Unified commercial photography, UAS aerial mission planning, and Acadiana real estate intelligence command center for **Charles Braun Photography**, configured for **Cloudflare Pages** (with Edge Functions).

## Integrated Modules

| Code | Module | Project Folder | Hosted Production URL | Embed Support |
| :--- | :--- | :--- | :--- | :--- |
| **01** | **SkyFrame** | `lafayette-upcoming-commercial` | `https://upcoming-commercial.charlesbraunphotography.com/` | Direct inline iframe |
| **02** | **AEROGRID // CBP** | `cbp-uas-scout` | `https://uasscout.charlesbraun.app/` | Mission Console by default (`X-Frame-Options: SAMEORIGIN` on host — see below to enable inline embed) |
| **03** | **Acadiana Market Intel** | `Acadiana-re-market-trends` | `https://acadiana-re-market.charlesbraunphotography.com/` | Direct inline iframe |

## Key Command Center Features

- **Command Deck Overview**: Live Lafayette, LA (`30.2241° N, 92.0198° W`) NOAA solar ephemeris (elevation, azimuth, shadow ratio, morning/evening Golden Hour & countdown), live **KLFT** Lafayette Regional Airport METAR aviation weather via Cloudflare Pages Functions, live service latency probes, persistent pre-flight checklist, and synchronized shoot scratchpad.
- **Keep-Alive Stage + Dual Split-Screen**: Switch between SkyFrame, AEROGRID, and Market Intel without losing map pan/zoom state. Toggle **Split View (`S`)** with a draggable divider to view two apps side by side (e.g., SkyFrame + Acadiana Market Trends for commercial pitch prep).
- **Hosted vs. Local Project Folder Routing**: Click the **⚙ Sources** icon (or `HOSTED PRODUCTION` pill) to switch any or all modules between their live hosted deployments and local dev servers (`localhost:5173`, `localhost:5174`, `localhost:3000`).
- **Command Palette & Shortcuts**: `Ctrl+K` / `⌘K` command palette, `0` Overview, `1`/`2`/`3` Modules, `S` Split-Screen, `B` Collapse Rail, `N` Field Ops Drawer.

---

## Cloudflare Pages Deployment

This project is pre-configured with:
- `wrangler.toml` (`pages_build_output_dir = "dist"`)
- `public/_headers` (CSP, `Permissions-Policy: geolocation=*, fullscreen=*`, immutable asset caching)
- `public/_redirects` (clean deep-link routes `/skyframe`, `/aerogrid`, `/market`, `/split`)
- `functions/api/telemetry.ts` (server-side endpoint health, latency, and `X-Frame-Options` / `CSP` detection)
- `functions/api/metar.ts` (live `KLFT` Lafayette Regional Airport METAR feed from `aviationweather.gov`)

### Option A: Cloudflare Pages Git Integration (Recommended)
1. Push this repository to GitHub.
2. In **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**, select `cbp-comm-dashboard`.
3. Configure build settings:
   - **Framework preset**: `Vite` (or `None`)
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
4. Deploy. Cloudflare Pages automatically compiles and attaches `functions/api/telemetry.ts` and `functions/api/metar.ts`.

### Option B: Direct CLI Deploy via Wrangler
```bash
npm install
npm run cf:deploy
```

---

## Local Development

### Run Command Center Only (Vite)
```bash
npm install
npm run dev
```

### Run With Cloudflare Pages Functions Locally (Recommended for live `/api/telemetry` & `/api/metar`)
```bash
npm run build
npx wrangler pages dev dist
```

### Running Alongside Local Project Folders
Start any of your sibling project folders locally, then open **⚙ Sources** in the Command Center and switch those modules to **Local Project Folder**:
```bash
# Terminal 1 — SkyFrame
cd ../lafayette-upcoming-commercial && npm run dev -- --port 5173

# Terminal 2 — AEROGRID // CBP
cd ../cbp-uas-scout && npm run dev -- --port 5174

# Terminal 3 — Acadiana Market Intel
cd ../Acadiana-re-market-trends && npm run dev -- -p 3000
```

---

## Enabling Live Inline Embedding for AEROGRID // CBP

Currently, `https://uasscout.charlesbraun.app/` returns `X-Frame-Options: SAMEORIGIN`, so the Command Center presents a **Tactical Launch Console** (with live Lafayette solar/KLFT telemetry and a 1-click Mission Window pop-out) instead of a broken iframe.

To allow AEROGRID to embed directly inside the Command Center stage on Cloudflare Pages, update `cbp-uas-scout/public/_headers` to replace `X-Frame-Options: SAMEORIGIN` with `Content-Security-Policy: frame-ancestors`:

```text
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: geolocation=*, fullscreen=*
  Content-Security-Policy: frame-ancestors 'self' https://*.charlesbraunphotography.com https://*.charlesbraun.app https://*.pages.dev http://localhost:*
```

Once redeployed, `/api/telemetry` will automatically detect that `uasscout.charlesbraun.app` is embeddable and unlock inline embedding with zero changes required here.
