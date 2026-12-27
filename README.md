# Innertainment Media — Desktop Streaming & Store App (`v1.3.2`)

**Official downloadable desktop app for Innertainment Media (*For Your Inner Attainment*) — frameless, single-instance cinema streaming, podcasts, music dock, cloud-synced watch progress, on-device personalization, and live Google Drive Direct Shop & Merch.**

---

## Features

- **Cinema Streaming & Originals Vault:** Stream *D.F.E.C.T.* Prologue & Originals Vault, Director's Cuts, Black Arizona, SongLab Live, and PPV Specials with auto-syncing `/api/media-catalog` and remote-upgrading **Unified Player Engine v2** (zero reinstall needed when new content or player updates ship).
- **Podcasts & Persistent Audio Dock:** *The Ascension Avenue Podcast* full video/audio episodes + persistent Spotify-style bottom audio dock for *Kav Ticket — Automaton* and studio masters.
- **🛍️ Live Shop & Merch Storefront:** Browse live **Google Drive Direct Catalog** items (`/api/drive-products`) and official **D.F.E.C.T. / Innertainment Printful Merch** with Direct Storefront filter chips (`✨ Handmade`, `📦 Physical`, `💾 Digital`, `☁️ Drive Catalog`) and direct checkout links.
- **On-Device Personalization & Cloud Watch Sync:** Second-by-second progress tracking, **Continue Watching**, **Recommended For You** (14-day decaying on-device taste engine — zero server lag), Watchlist, Watched History, and Firebase Auth cloud sync across Web, Desktop, and Mobile PWA.
- **In-App Account & Billing:** Native Firebase sign-in/sign-up, desktop profile editor, and Stripe Checkout for All-Access (`$4.95/mo`), 72-Hour Watch Tokens (`$1.95`), and Ascended Master (`$27.95/mo`).
- **Performance & Native Auto-Updater:** Frameless window, single-instance lock, minimized cache release, and SHA-256 verified GitHub Releases auto-updater (`Win / macOS / Linux`).

---

## Commands

```bash
npm start                # Run locally
npm test                 # Run unit test suite
npm run release          # Test & build Windows Setup + Portable installers
npm run release:install  # Test, build & silently install/update locally on Windows
npm run release:patch    # Bump patch, build, install, tag vX.Y.Z & trigger GitHub Releases
```
