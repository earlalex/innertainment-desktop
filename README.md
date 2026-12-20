# Innertainment Media — Desktop Streaming App

Official downloadable desktop streaming app for **Innertainment Media** (*For Your Inner Attainment*) — slimmed down exclusively for the entertainment experience:

- **Cinema Streaming & Originals Vault:** *D.F.E.C.T.* Prologue & Originals Vault, Director's Cuts, and PPV Specials.
- **Podcasts & Audio Dock:** *The Ascension Avenue Podcast* full video/audio episodes + persistent Spotify-style bottom audio dock for *Kav Ticket — Automaton* and studio masters.
- **Personalization & Watch Progress:** Automatic second-by-second watch tracking, **Continue Watching** resume rails, **To Watch (Watchlist)**, **Watched History**, **Favorites**, total watch time, and overall catalog completion %.
- **In-App Account & Billing:** Live `innertainment.media/account` member portal + in-app Stripe Checkout for the `$4.95/mo` All-Access Pass, `$1.95` 72-Hour Watch Tokens, `$27.95/mo` Ascended Master Membership, and `$1.99` Kav Ticket Direct Master.
- **Native Auto-Updater & Automated Multi-OS Releases:** Checks GitHub Releases (`v*`), verifies `SHA256SUMS.txt`, and upgrades silently in place.

## Commands

```bash
npm start            # Run locally
npm test             # Run unit tests
npm run release      # Test & build Windows Setup + Portable installers
npm run release:install  # Build & silently install/update on Windows
npm run release:patch    # Bump patch, build, install, tag vX.Y.Z & trigger GitHub Release installers
```
