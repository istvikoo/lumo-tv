# Lumo

A media center for **Android TV, Android phones, macOS and Windows**: browse the TMDB / AniList catalog →
search torrents (Prowlarr / Jackett) → stream through TorrServer → play in the built-in player (Android, macOS, Windows)
or an external one (VLC, MX Player, Vimu, Just Player, IINA, PotPlayer…).

The interface is available in **English, Ukrainian and Russian**.

Join the [Lumo discussion on XDA Forums](https://xdaforums.com/t/app-5-1-foss-lumo-open-source-media-center-for-android-tv-mobile-hdr-dolby-vision-torrserver.4815264/) to ask questions, share feedback or report device compatibility issues.

![Lumo on macOS: home screen with rows of film posters](docs/screenshots/home.webp)

| Side menu | Settings |
|---|---|
| ![Cartoons section with the side menu open](docs/screenshots/cartoons.webp) | ![General settings](docs/screenshots/settings.webp) |

| Phone: home | Phone: film page |
|---|---|
| ![Lumo on an Android phone: home screen](docs/screenshots/phone-home.webp) | ![Lumo on an Android phone: Big Buck Bunny page](docs/screenshots/phone-details.webp) |

- Remote-friendly UI for TV (D-pad navigation), touch UI for phones, mouse and keyboard on desktop
- Catalog: trending, now playing, series, cartoons, anime (AniList), search
- Automatic release choice by quality, tracker and codec — press play and it starts
- Follows airing shows and finds new episodes from the same tracker and author
- Continue watching, history, bookmarks, watched marks
- Optional sync between your devices (your own account, e-mail + password; TV signs in with a QR code)
- Self-updates from GitHub releases

## Download

Get the latest version from **[Releases](https://github.com/istvikoo/lumo-tv/releases/latest)**:

| Platform | File | Notes |
|---|---|---|
| Android TV / phone | `Lumo.apk` | Android 6.0+ with Android System WebView 66 or newer (update it in Google Play). Allow installing apps from unknown sources |
| macOS 13+ (Intel and Apple Silicon) | `Lumo-mac.zip` | Unzip and move Lumo to Applications. Ad-hoc signed: if macOS says it is damaged, run `xattr -cr /Applications/Lumo.app` |
| Windows 10 / 11 | `Lumo-Setup.exe` | One-click installer, no admin rights. Unsigned: SmartScreen → *More info* → *Run anyway* |

Installed copies check for updates themselves (Settings → Updates).

### Android TV: install with Downloader

No computer or USB stick needed:

1. On the TV, install [Downloader by AFTVnews](https://play.google.com/store/apps/details?id=com.esaba.downloader) from Google Play.
2. In the TV settings, allow Downloader to install unknown apps. The TV may also ask for this during step 4.
3. Open Downloader and enter this address: `github.com/istvikoo/lumo-tv/releases/latest/download/Lumo.apk`
4. Press **Go**, wait for the download, then press **Install**.

If the file is not found, the latest release has no Android file: take `Lumo.apk` from an earlier one on the [Releases](https://github.com/istvikoo/lumo-tv/releases) page.

### Android: install and update with Obtainium

[Obtainium](https://github.com/ImranR98/Obtainium) installs apps straight from their GitHub releases and tells you about new versions.

[<img src="https://raw.githubusercontent.com/ImranR98/Obtainium/main/assets/graphics/badge_obtainium.png" alt="Get it on Obtainium" height="54">](https://apps.obtainium.imranr.dev/redirect?r=obtainium://add/https://github.com/istvikoo/lumo-tv)

With Obtainium already installed, open this page on your phone and press the button. Or add Lumo by hand:

1. Install Obtainium from [its releases](https://github.com/ImranR98/Obtainium/releases/latest).
2. Open **Add app** and paste `https://github.com/istvikoo/lumo-tv` into **App source URL**.
3. Press **Add**, then **Install**. Allow Obtainium to install apps when Android asks.

Already have Lumo from the releases page? Add it the same way: updates install over it and keep your data.
Keep **Fallback to older releases** on, because some releases have no Android file.

## What you need

Lumo does not host or download any content itself. You need two free, open-source components:

- **[TorrServer](https://github.com/YouROK/TorrServer)** — on the same device (default `http://127.0.0.1:8090`) or on your server / NAS
- **A torrent source** — [Prowlarr](https://github.com/Prowlarr/Prowlarr) or [Jackett](https://github.com/Jackett/Jackett); one is enough, the other can be added as a second source

The public build comes with catalog access built in; everything else is set in **Settings → Servers and keys**.

## Settings and remote config

Priority: **edits on the device > remote config > built-in defaults** ([src/defaults.ts](src/defaults.ts)).

The remote config is a JSON file (for example a secret gist). Point Lumo to it in Settings or with a link
`lumo://set?configUrl=<raw URL>`. It is loaded on every start and when the app comes back to the screen.

```json
{
  "force": false,
  "settings": { "tsUrl": "https://ts.example.com", "tsUser": "user", "tsPass": "password" }
}
```

- Keys: `tmdbKey`, `tmdbApi`, `tmdbImg`, `lang`, `parserType` (`prowlarr` / `jackett`), `parserUrl`, `parserKey`,
  `src2On` (`"1"` / `"0"`), `src2Url`, `src2Key`, `tsUrl`, `tsUser`, `tsPass`, `playerPkg`, `configUrl`,
  `posterQuality`, `autoPick`, `pickQuality` (`1080p` / `4K` / `720p` / `any`), `pickLang` (`uk` / `en` / `ru` / `hu` / `any`), `pickTracker`, `pickCodec` (`hevc` / `avc` / `any`).
- Values are strings (`"1"`, not `1`).
- `"force": true` also overwrites values changed by hand on the device.
- GitHub caches raw files for up to ~5 minutes.

### `lumo://` links

```bash
adb shell am start -a android.intent.action.VIEW -d "'lumo://set?tsUrl=https://ts.example.com&tsUser=me'" app.lumo.tv
open "lumo://set?tsUrl=https://ts.example.com"     # macOS
```

`lumo://set?key=value&…`, `lumo://sync`, `lumo://reset`. Every change has to be confirmed on screen.

## Development

```bash
npm install
npm run dev       # http://localhost:5173 — arrows = remote, Esc = Back
npm run apk       # Android APK → android/app/build/outputs/apk/debug/
npm run mac:dev   # run the desktop app without packaging
npm run mac       # macOS build → release/
npm run win       # Windows installer → release/ (works on a Mac too)
npm run security  # npm advisories and Gitleaks scan of local Git history
npx tsc --noEmit  # type check
```
Use Node.js 22 or newer. Before tests and packaging, `npm run release` runs
`npm run security`. It stops on moderate or higher npm advisories, secret matches,
or a failed check. Install Gitleaks 8 or Go (the fallback runs Gitleaks 8.30.1).


Private values (keys, server addresses, passwords) never go into the code: copy `.env.example` to `.env.local`
and fill it in. `.env.local` is git-ignored.

Mock data for the browser, no real servers needed: TMDB API = `http://localhost:5173/mock/tmdb` (key `demo`),
parser = `http://localhost:5173/mock/jackett`, TorrServer = `http://localhost:5173/mock/ts`.

Tests: `npm run test:episodes`, `test:seasons`, `test:anime`, `test:follows`, `test:autopick`, `test:i18n` and others
(see `package.json`).

### Project layout

- `src/main.ts` — start-up, keys, Back button
- `src/nav.ts` — spatial navigation for the remote
- `src/router.ts` — screen stack
- `src/api/` — TMDB, AniList, Prowlarr / Jackett, TorrServer
- `src/screens/` — home, sections, title page, torrents, search, settings
- `src/i18n/` — English and Russian texts (Ukrainian is the source language)
- `android/` — Capacitor app, external player and updater plugins
- `desktop/main.cjs` — Electron shell for macOS and Windows (CORS-free HTTP, players, self-update)

## Support the developer

I make Lumo in my free time — free of charge and without ads. If it has been useful to you,
your support helps keep it growing. Thank you!

| Bitcoin | Ethereum (and other EVM networks) |
|:---:|:---:|
| <img src="docs/support/btc.svg" width="200" alt="Bitcoin QR"> | <img src="docs/support/eth.svg" width="200" alt="Ethereum QR"> |
| `bc1pkywney5av6fwwg6yeswypk3xkuuaa37ky775ktyy36cmlt0safeqw9n6zr` | `0x01a5538e7da3e1377eb9177a8a4fcab77021686e` |

Always check the first and last characters of the address before sending.
The same addresses are shown in the app: **Settings → ♥ About Lumo**.

## License

Lumo is free software under the [GNU GPL v3](LICENSE). The macOS app includes libmpv, FFmpeg and other libraries:
their licenses are in [licenses](licenses), their source code is attached to the release as `Lumo-mac-player-sources.tar`.

## Credits

Catalog data comes from [TMDB](https://www.themoviedb.org) and [AniList](https://anilist.co).
This product uses the TMDB API but is not endorsed or certified by TMDB.
