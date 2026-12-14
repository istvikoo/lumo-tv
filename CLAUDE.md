# Lumo — notes for Claude

Lampa-like media center: TMDB catalog → torrent search (Prowlarr + jac.red) →
TorrServer → **external** player. One web codebase, four targets:
Android TV, Android phone (same APK), macOS and **Windows** (Electron, 0.30.0).
User speaks Ukrainian; replies are in Ukrainian. The interface is Ukrainian **with English and Russian** (0.29.0): every UI string goes through `t('<Ukrainian text>')` (src/i18n.ts), dictionaries `src/i18n/en.ts`, `ru.ts`; **a new UI string needs both translations** — `npm run test:i18n` fails otherwise (`node dev/i18n-keys.mjs` lists all keys). Since 0.31.2 the test also finds Cyrillic strings **outside** `t()` (the «Серії» block had been missed); messages of the Android plugins and `desktop/main.cjs` stay Ukrainian there and go through `tNative()` — add each new one to `NATIVE` in i18n.ts. Never `t()` strings that recognise release titles (сезон, серия, studios in releases.ts / seasons.ts / anime.ts / copies.ts) or keyboard alphabets.

## Layout

| Path | What |
|---|---|
| `src/main.ts` | boot: cached remote config → UI at once, fresh gist applied in background (first run waits ≤3 s), key handling (D-pad / Esc / ⌘F / ⌘[), back button, focus marking |
| `src/nav.ts` | spatial navigation: `.f` = focusable; nearest band then cross axis. Up/down never cross menu↔content; left/right stay in their row (only the menu may be at another height) |
| `src/router.ts` | screen stack. `Screen.touched` (user moved focus) / `Screen.busy` (blocking overlay, only Back) |
| `src/platform.ts` | `p-desktop` / `p-android` / `p-web` + `m-touch` / `m-remote` classes on `<html>`; `applyInputMode()`; `isAndroid` = TV **and** phone |
| `src/store.ts` | localStorage: settings layers, favorites, history, watched (per torrent file **and** per `watchKey` = title+episode / film), progress, last queries |
| `src/homerows.ts` | Home's catalog rows from last time (localStorage `home-rows`, per language): shown at once on a cold start or without a network, replaced when the fresh list comes (0.32.0). Tests (with the ticks): `npm run test:store` |
| `src/resume.ts` | pure: going on from where it was stopped (see «Resume»). Tests: `npm run test:resume` |
| `src/episodes.ts` | season/episode parser (SxxExx, 2x06, E06, Серія 5, `- 05`, `05.mkv`, season from folder / torrent title); bare numbers only when `series`; years 1900–2099 rejected. Tests: `npm run test:episodes` (`dev/episodes.test.ts`) |
| `src/seasons.ts` | what a series torrent contains, from its **title** (`parseContents`) + TMDB check (`showInfo`, `seasonLabel`: FULL / S01–S03 / S03 / S03 · 1–7/13 / S03E05, `…` = airing or incomplete). FULL only if all aired seasons are covered (or bare COMPLETE). Unknown → no label. Anime labels come from `anime.ts` (`contentsOf` / `isShow` in releases.ts choose the right parser). `showInfo` is null only for anime with TMDB data (AniList didn't answer), so following and the automatic choice skip it. Tests with real titles: `npm run test:seasons` |
| `src/anime.ts` | anime, **pure** part: AniList entries → seasons (`pickRoot`, `sequels`, `buildAnime`), `withAnime` (TMDB details with AniList's seasons), titles (`parseAnime`) and files (`animeEpisode`). See «Anime». Tests: `npm run test:anime`, `npm run test:animeshow` (seasons without TMDB, automatic choice, following, `moveTitle`) |
| `src/api/anilist.ts` | everything about anime from AniList: `animeRows()`, `aniSearch`, `aniDetails` (page in the form of TMDB details), `showOf` (seasons), `animeOf` (never fails), `aniIdOf` (TMDB title → AniList). localStorage `anilist` (200 keys; 7 days, 12 h while airing or the next season is announced; bump `VERSION` when `Anime` or its rules change) |
| `src/api/title.ts` | `details()` / `recommendations()` for any title: negative id = AniList, else TMDB. **Use these, not tmdb's, for anything that may be anime** |
| `src/releases.ts` | following, **pure** part: author of a release (`-GROUP`, known studios, one-studio trackers), `sameShow` (whole-name match), `covers` (yes / maybe / no), `pick` (ready / alt), TMDB `showState`, `playedEnough`. Tests: `npm run test:follows` |
| `src/follows.ts` | followed shows (localStorage `follows`, `unfollowed`): start/stop/rebind/undo, `statusOf`, background checks. Every change goes through `patch()` (re-reads storage) and fires `lumo:follows` |
| `src/playback.ts` | `play()` → player's answer → tick, progress, following; `recoverPlay()` if Android killed Lumo meanwhile (localStorage `playing`) |
| `src/screens/all.ts` | «Всі»: one row of a section opened whole as a grid (`openAll`), pages on focus / scroll (≤ 50). In sections every row has «Всі ›» beside the title and a «Всі» tile at its end. Remote (0.21.3, the user wanted it as on the phone and tried "up" first): "up" from any card of the row = the button ("left" goes to the menu, never to it — the user asked), "down" = back to the card it came from, "right" = the first card; other rows never stop on it, so "down" through rows is one press, "up" two per row; focused it is white like a focused button (0.21.2: the grey one was not seen on the projector) (`rowAll` in nav.ts); such rows page only up to 3 themselves. `Row.all`: false = none, a function = opens something else (Оновлення / Історія → their sections) |
| `src/ui/layout.ts` (phone) | phone held upright: bottom bar = 4 sections with names + «Ще» (0.26.0, the user's choice: 10 icons were too tight). Unmoved menu: Головна, Фільми, Серіали, Пошук; moved: its first four (`barIds`). «Ще» opens a sheet with the rest (3 columns, Back / tap outside closes) and is lit when the open section is in it; the «Оновлення» badge goes onto «Ще» then. TV / Mac side menu unchanged (`--bar-order` only applies in the phone media query) |
| `src/screens/settings.ts` | Settings in **two panes** (0.25.0, the user's choice of 3 layouts): sections Загальне / Перегляд / Синхронізація / Оновлення / Сервери і ключі on the left, rows «name · value ›» on the right (`choiceRow` → `askChoice` with the current value marked, `toggleRow` switches at once, `textRow` → prompt / askText, `actionRow`, `infoRow` without focus). Remote: moving onto a section opens it (watched via the `focused` class — focus events don't come while the window is unfocused), `data-nav-column` keeps up / down inside a column, "left" from any row → the open section and "right" from the side menu → it (`data-enter-active="all"`, nav.ts). Phone: the list of sections, a section on its own, Back returns. Servers and keys are last: the gist sets them; inside, the user's order (0.29.1): TorrServer → parsers (Prowlarr, extra source) → remote config → TMDB |
| `src/links.ts`, `docs/links.json` | Settings → «♥ Про Lumo» (0.31.0): version, **support by crypto only** (the user's choice: Bitcoin `bc1p…` Taproot and an EVM `0x…` address — both checked: bech32m checksum, format), QR = `bitcoin:` / `ethereum:` URI + the address in full, «Копіювати адресу» off the TV remote (clipboard needs a real tap — a scripted click is refused), GitHub / 4PDA links, TMDB + AniList attribution. Addresses come from `docs/links.json` on GitHub Pages (once a day, kept; a built-in copy in links.ts), so they change without a release. **Never change an address without the user** |
| `src/screens/updates.ts` | «Оновлення» + follow settings |
| `src/screens/open.ts` | starting a torrent **without a list of files** (the user does not want that window): `openRelease()` (a search result) / `openTorrent()` (played before) show «Готую відео…» over the page (Back cancels only that), then the player; afterwards the page's `onShow()`. `files.ts` = `chooseFile()`, only if Lumo can't tell which file is meant (several films, episodes without numbers, free search); it closes once one is chosen |
| `src/pickfile.ts` | pure: samples, the film among its extras (≥ 3× bigger), the episode to start in a pack. Tests: `npm run test:pickfile` |
| `src/ticks.ts` | the tick set / removed by holding OK on a title's page (episode button, or the first button of a film) |
| `src/ui/editfield.ts` | the torrents query: edited in its own line from the old text (remote: our keyboard below it, with a cursor; else an input). Don't use `window.prompt` for it: a separate window, and Capacitor drops the default text (still so for the fields in Settings) |
| `src/siblings.ts` | single-episode torrent → one search for the other episodes of that season (same source, 3 h cache in localStorage `siblings`, filtered by tracker + author when shown; another author = dashed button). Playing them never rebinds |
| `src/input.ts` | holding OK (`onHold`: 0.6 s or the system's key repeat; long press / right click too; such elements click on key **up**; Android WebView sends a held key as separate `keydown`s with `repeat: false`, so `okRepeats()` tracks key up itself — never use `e.repeat` for OK) and `grabKeys` (a dialog or a menu item being moved takes all keys, Back included) |
| `src/next.ts` | pure: `episodeToPlay` (what «Продовжити» starts), `resolveNext`, `mergeOrder` (side menu). Tests: `npm run test:next` |
| `src/ui/keyboard.ts` | on-screen keyboard (remote only): search (7 columns) and the torrents query (14). One 🌐 key, like on a phone: English ↔ the **interface language** (`settings().lang`); the user disliked a row of languages. `kb-lang` = `en` / `own`; ≤ 35 letters each |
| `src/copies.ts`, `src/quality.ts` | pure: cinema copies in titles (`cinemaCopy`, shared with autopick) and the poster badge (`bestBadge`, `badgeTtl`). Tests: `npm run test:quality` |
| `src/badges.ts` | poster badges, **no requests of their own**: see «Quality on posters» |
| `src/tint.ts` | (0.35.0) the background takes the color of the poster in focus after 1 s (the user's request, as in Lampa); not on touch phones; switched off in Settings → Загальне (`posterTint`, on by default, not synced). Called from `mark()` in nav.ts (`focusin` doesn't come while the window is unfocused). Small picture (`w92`) → 16×24 canvas → the heaviest vivid hue; one opaque layer behind `#app`, only opacity is animated, the next key ends the fade at once. Mi TV, 2026-12-14: median frame the same with and without, slow frames 36 % → 39 % when moving through rows. Tests: `npm run test:tint` |
| `src/autopick.ts` | automatic choice of a release, **pure** part: `pickSeason` (episode → release), `pickMovie`, `sameMovie` (whole name + exact year), `codecOf`. Tests: `npm run test:autopick` |
| `src/picks.ts` | automatic choice, the search: answers cached in memory per source + query (3 h, 10 min after an error), `skipPick` = dead / incomplete releases until restart |
| `src/ui/episodes.ts` | episode buttons on the series page: episodes of the user's own torrent (`Progress.eps`, refreshed by `prepare()` in open.ts) + seasons loaded when opened (`more`): `siblings.ts` or `picks.ts`, wired in `episodesBlock` (details.ts). Holding OK = tick; own torrents > 30 episodes per season are split |
| `src/defaults.ts` | built-in defaults; private ones (TMDB key, Prowlarr, TorrServer, gist URL) come from `.env.local`. `lang` = `deviceLang()` (0.22.0): the device's language if Lumo has it (uk / ru / en), else English; Settings «Мова» has «Авто» (= no edit on the device, `unsetSetting`). Since 0.29.0 it is the language of the **interface and the catalog** (the user's request); changing it reloads Lumo back into Settings (`sessionStorage lumo-open`), dates follow `locale()`, the TV sign-in page gets it in the QR (`&l=`). Tests: `npm run test:lang`, `npm run test:i18n` |
| `src/remote.ts` | remote config from the gist |
| `src/sync.ts`, `src/syncdata.ts`, `src/fb.ts` | sync between the user's devices through **Firebase** (0.27.0, see «Sync»). `syncdata.ts` = pure diff / apply; `sync.ts` = hook in `store.write()`, pending items, `syncNow()`, sign-in / out; `fb.ts` = Auth + Firestore through REST (no SDK), the TV's sign-in through a phone. Tests: `npm run test:sync` (pure + the old server), `npm run test:fb` (the Firebase emulator with the real rules; Java 17) |
| `firebase/firestore.rules`, `firebase/firebase.json` | the rules (each user only their own items, newest `t` wins, a tie keeps; `pairs/{id}` for the TV, 15 min, never listed) — **published by hand in the Firebase console** (Firestore → Rules); the emulator config for `test:fb` |
| `docs/tv/index.html` | the TV's sign-in page on GitHub Pages (`istvikoo.github.io/lumo-tv/tv/`): the QR carries `#p=<random id>&k=<web key>&pr=<project>` (after `#`, never sent to GitHub); the phone signs in / up there and leaves its refresh token under that id |
| `proxy/tmdb-worker.js`, `proxy/wrangler.toml` | the **public build's TMDB proxy** (0.28.0): Cloudflare Worker `lumo-tmdb` at `lumo-tmdb.lumo-appapi.workers.dev` (the user's Cloudflare account; subdomain renamed from one made of their e-mail). It adds the key (worker secret `TMDB_KEY` = the user's own TMDB key: TMDB gives one per account), GET only, allow-listed catalog paths, ~120/min per address, cached 10 min / 1 day. Deploy: `cd proxy && npx wrangler deploy`; key: `… secret put TMDB_KEY`. `tmdbReady()` (tmdb.ts): a proxy as `tmdbApi` needs no key on the device. Release builds bake it (`VITE_TMDB_API` in release.mjs); the private gist pins `tmdbApi` to TMDB itself for the user's devices. `tsUrl` defaults to `http://127.0.0.1:8090` (0.29.1, the user's request: TorrServer on the same device); Home asks TorrServer's `/echo` (≤ 4 s) and only when it doesn't answer shows «Щоб дивитися, потрібен TorrServer» (→ Settings · Сервери і ключі) |
| `sync-server/server.mjs` | the sync server: Node, no dependencies, `db.json` + daily copies; CLI `approve <code>` / `devices` |
| `src/update.ts` | updates from GitHub releases: `checkUpdate` / `autoCheck` (start + resume, every 6 h, one toast per version), `installUpdate`; block «Оновлення» at the top of Settings. See «Updates from GitHub» |
| `scripts/release.mjs` | `npm run release -- "нотатки"`: **keyless** APK + Mac zip → GitHub release `vX.Y.Z` (`--android-only` on Windows, `--dry-run`) |
| `src/api/http.ts` | `request()`: hard timeout (own race, Capacitor native POST ignores AbortSignal), `HttpError.status`; Electron goes via `window.lumo.fetch` |
| `src/api/tmdb.ts` | TMDB + row definitions (`homeRows`, `movieRows`, `tvRows()`, `cartoonRows()`; anime rows are in anilist.ts), 10-min cache. **Films that are not out yet (or have no date) are never shown**, at the user's request: `cards()` drops them from all lists, recommendations and search, so always build cards through it (tests: `npm run test:catalog`); no «Скоро» row. «Зараз дивляться» (`watchedNow`: films, series, cartoons, cartoon series — their sections and Home) = `/trending/{movie,tv}/day` filtered client-side, with 2–10 TMDB pages per row page (`merged`). Series: «Онгоінги» = an episode within ±7 days; every popularity list except «Найкращі» is limited to shows started in the last 5 years. Asian series are left out of all of them and of the two series rows on Home, at the user's request (`seriesList` and `watchedNow.series`, by original language). Don't go back to `/tv/popular` / `/tv/on_the_air`: the user disliked them (shows from 1960–2005). Lampa's own «now watching» / «ongoing» come from its private CUB server: not used. Cartoons drop ja/zh/ko results client-side (those belong to «Аніме»); studio rows use `with_companies` (Pixar 3, Disney Animation 6125, DreamWorks 521, Illumination 6704, Sony Animation 2251, LAIKA 11537) |
| `src/api/parser.ts` | parallel search across sources, tracker name normalization, dedupe by infohash |
| `src/api/torrserver.ts` | add / get / `waitFiles` (re-adds on 404) / `streamUrl` (creds in URL userinfo) |
| `src/screens/*` | sections (home/movies/tv/cartoons/anime/library), details, torrents, files, search, settings |
| `src/ui/*` | `h()` element factory, cards/rows (pagination on focus **and** scroll), fields (TV: `window.prompt`; else `askText` modal), layout/menu |
| `desktop/main.cjs` | Electron: CORS-free fetch IPC, players (`players.cjs`; Mac: IINA → VLC → Infuse → mpv; **Windows**: VLC → PotPlayer → MPC-HC → MPC-BE → mpv, found as .exe in Program Files / LocalAppData\\Programs / scoop), ad-hoc sign hook (Mac), **built-in TorrServer** (`lumo:tsLocal`), self-update (Mac: swap Lumo.app; Windows: run the new `Lumo-Setup.exe /S --force-run`). Windows build: `npm run win` (on this Mac too, no Wine needed) → NSIS one-click per-user installer `release/Lumo-Setup-<ver>.exe`, unsigned (SmartScreen «Windows protected your PC» → More info → Run anyway). Releases carry `Lumo-Setup.exe`; its keys are checked in `win-unpacked/resources/app.asar`. Settings → Плеєр lists only the installed players of this computer (`window.lumo.players()`), `isWindows` in platform.ts. **Not yet run on a Windows PC** |
| `build/icon.svg`, `build/icons/*.svg`, `scripts/make-icons.cjs` | the icon «B · монограма L» (0.24.1, the user's choice of 6): amber `#ffb400` L + ▶ on `#12151c`. `npm run icons` renders through Electron (ImageMagick here has no rsvg, its own renderer is poor at text): Mac `build/icon.png`, Android mipmaps (adaptive foreground, legacy, round; background color in `values/ic_launcher_background.xml`) and the TV banner `drawable-xhdpi/banner.png` («L▶ Lumo»). Edit the SVGs, never the PNGs, the splash screens (`drawable*/splash.png`, from `splash-mark.svg`, same 11 sizes as Capacitor's) and, on Android 12+, `windowSplashScreenBackground` in `values/styles.xml` |
| `scripts/fetch-torrserver.sh` | downloads the official TorrServer build into `vendor/torrserver/<target>/` (gitignored); pinned to **MatriX.151** — the newer *Silo* line has no CLI flags (YAML only) |
| `android/.../ExternalPlayerPlugin.java` | `listPlayers()` = installed apps that open a video link (`<queries>` in the manifest); Settings show **only these** + «Вибір системи» (0.21.5, at the user's request; a player chosen earlier and since removed → the system's choice, with a note). `open()`: Intent ACTION_VIEW `video/*`, optional package, VLC component; `startActivityForResult` **without NEW_TASK** (it cancels the result), resolves when the player closes |
| `src/log.ts`, `src/debug.ts` | in-app journal (errors, toasts, failed requests, last 300) + `window.lumoDebug` (info/set/unset/reset/sync/logs/open/reload) |
| `src/deeplink.ts` | `lumo://set?k=v…` / `lumo://sync` / `lumo://reset` — Android intent-filter, Electron `open-url`; always `window.confirm` (any app can open links) |
| `scripts/lumo.mjs` | **debug CLI**: adb → WebView DevTools socket (`webview_devtools_remote_<pid>`) → `lumoDebug`; Mac via `--remote-debugging-port=9333` (`lumo mac start`). Devices in `scripts/devices.local.json` (gitignored). Prefer it over raw adb/CDP for device work |
| `dev/mock.ts` | Vite dev mocks under `/mock/{tmdb,jackett,ts}` (TS returns 404 for unknown hash, add delayed 1.5 s, `/mock/slow` never answers) |

## Updates from GitHub (v0.20.0)

The repository is **public** since 2026-12-03, so are its releases.
- A release `vX.Y.Z` has `Lumo.apk` and `Lumo-mac.zip`; the app reads `api.github.com/repos/istvikoo/lumo-tv/releases/latest`
  (no token; 404 = no releases yet). Nothing is installed without the button.
- **Release builds carry no private values**: `release.mjs` empties every `VITE_*` and searches dist, the APK and the zip for each
  `.env.local` value (short ones only as whole strings) — one hit, nothing is published. Keys come from the gist, which sets
  `configUrl` itself, so a device that synced once keeps it after a keyless update. A fresh install from GitHub needs
  `lumo://set?configUrl=…` (or the field in Settings). Never upload `npm run apk` / `npm run mac` builds anywhere.
- Android: `UpdaterPlugin.java` downloads into the cache (follows GitHub's redirect by hand), opens the system installer
  (FileProvider, `REQUEST_INSTALL_PACKAGES`). First time: Android's "allow installs from Lumo" screen, call rejected with code
  `permission`, the user presses again. Same debug key as installed, or Android refuses (never uninstall).
  **Mi TV 192.168.178.200 has a second Android user (10, `new_user`)**: its "install unknown apps" switch shows «Дозволено» but
  wrote the permission for user 10, while Lumo runs as user 0 (2026-12-06). Check with `cmd appops get --user 0 app.lumo.tv
  REQUEST_INSTALL_PACKAGES`; fixed (with the user's OK) by `appops set --user 0 app.lumo.tv REQUEST_INSTALL_PACKAGES allow`.
- Mac: `lumo:update` in main.cjs (packaged app only, github.com URLs only): zip → `ditto -x -k` → `xattr -cr` → `codesign --verify`,
  then a detached `sh` waits for Lumo to quit, moves `Lumo.app` to `Lumo.app.old`, copies the new one (restores the old on failure),
  opens it. Squirrel/electron-updater would need a Developer ID.
- Versions compare as numbers (`compareVersions`); bump `package.json` + `build.gradle` before a release; the tag must be pushed.

## Sync through Firebase (v0.27.0)

The user's choice after the own server (below): self-service accounts, no VPS. Firebase project `lumo-sync` (Spark, free), the user's Google
account; Authentication e-mail/password, Firestore `eur3`. Config = settings `fbApiKey`, `fbProject` (gist; full builds bake `VITE_FB_*`, and since 0.28.0 the public release
builds too — the user wants strangers to have sync with their own accounts; `release.mjs` lets these two values through its scan). The web key is not a secret, the rules protect the data.
- **Accounts**: everyone signs up themselves in Settings → Синхронізація (e-mail, password twice) or on the TV via «Увійти через телефон (QR)»
  → `docs/tv/` on any phone. «Забули пароль» = Firebase's reset e-mail. Signing in where another account's data is → ask: wipe or merge
  (`sync-uid`) — two buttons, «Об’єднати» first and focused, asked only if favorites / history / progress / ticks / follows are here
  (`localHasData`). «Прибрати» keeps a copy (`sync-backup`) and Settings show «Повернути прибрані при вході дані». On 2026-12-10 the
  user created two accounts in a row and a `confirm()` («OK» = wipe) emptied the Mac; it was restored from the old server's `db.json`.
  Signing out keeps the data and pending edits for the same UID. A different account starts with a fresh queue.
  Only fields in `SYNC_SETTINGS` participate in clearing and restoring settings. Restore does a full pull, imports missing
  entries below the current list, respects deletions and discards the backup only after a successful sync.
- **Data**: `users/{uid}/items/{base64url(c NUL id)}` = { c, id, v (JSON text), del, t, s = server time }. A sync = pull `s >= sync-since`,
  drop pending items the server has newer / equal, apply the rest, push in batches of 400. A rejected batch is checked with
  `batchGet`. Verified conflicts use the server value. Unconfirmed edits stay queued for retry. The first sync in an account
  uploads existing local data with `t = 1` so the account's data wins. Install the write hook before recovering playback
  and start the first sync afterwards. Run `npm run test:persistence` for desktop recovery, player callbacks, search and QR cancellation.
- **TV sign-in**: the TV makes a 32-char random id, shows the QR, polls `pairs/{id}` every 3 s (15 min); the page creates it with
  { uid, token: refresh token, exp ≤ 15 min }; the TV takes it, deletes it, exchanges the token.
- Checked on 2026-12-10 against the emulator with the real rules (`test:fb`, 22 checks) and in the browser (QR, page). Not yet with the
  real project on a device. The old server (below) keeps running for devices that haven't updated; `syncUrl` / `syncKey` stay in the gist
  until then.

## Sync through the own server (v0.23.0–0.26.0, replaced)

One account for all the user's devices (the user wanted one, not profiles). Server on the user's VPS (details in CLAUDE.local.md),
address = setting `syncUrl` from the gist; the device token is in localStorage `sync-token`, never synced.
- **What**: favorites, history, progress, ticks (`watched`), torrent queries, follows, unfollowed, bell «seen», and only the settings in
  `SYNC_SETTINGS` (automatic choice, poster quality). Players, input mode, language, servers stay per device.
- **How**: every `store.write()` of a synced key → `diff()` → items in `sync-pending` (newest per item); sent 4 s after a change, on start,
  resume / focus and every 10 min. Newest `t` wins per item, removals are items too. Lists keep their order by `o` = when an item came
  to the front (`sync-orders`); an item that only shifted up because the one above was removed keeps its `o` (tested).
  A device's first sync uploads everything it has with `t = 1`, so what the account already has wins and nothing is removed.
  Applying others' changes never echoes back (`applying`); a newer pending change here beats the server's.
- **Account key (0.24.0, at the user's request: "automatically through the gist")**: the gist has `syncKey`; a device that has it
  joins by itself (`autoJoin`: on start, resume, when the gist brings the key, after a 401) via `POST /v1/pair/key`, no code.
  The server keeps the key in a file (`ACCOUNT_KEY_FILE`); such devices remember its hash (`via`), so **changing the key throws them
  all out** until they get the new one from the gist (coded devices stay). «Вимкнути тут» sets `sync-off` (no auto-join; «Підключити»
  clears it). «Відв’язати» a device that has the gist is useless — it joins again: change the key. Full builds bake it (`VITE_SYNC_KEY`),
  release builds don't. A dev browser (`vite dev`) never auto-joins (`import.meta.env.DEV`): it joined twice on 2026-12-09 and its first upload overwrote the account's settings on a tie — the server now keeps the existing item when `t` is equal.
- **Pairing by code** (fallback): «Підключити цей пристрій» shows a 6-digit code (10 min). The very first device is let in on the server
  (`docker exec lumo-sync node server.mjs approve <code>`), every next one by «Додати пристрій» on a joined device. «Пристрої» lists
  them, «Відв’язати» kills a token (that device gets 401 → `forget()`), «Вимкнути тут» leaves (data stays).
- Server: tokens stored as SHA-256; `/admin/*` only from 127.0.0.1 without a proxy header; unauthenticated calls per address: start
  10/min, key 10/min, poll 120/min, refused ones don't count (0.23.0 counted them: three waits from pressing «Підключити» again after
  «Скасувати» locked the phone out with 429 — fixed, one wait at a time now);
  CORS `*` (header auth, for the web build). Checked 2026-12-09: two browser "devices" against a local server, then the VPS from outside.
- Another session may use the Android emulator (WebRez): don't take it over without asking.

## Built-in TorrServer — DISABLED (postponed)

User tested it on Mac (v0.9.0): "works poorly" → turned off in v0.9.1. Code kept:
`LOCAL_TS_ENABLED = false` in `src/platform.ts` hides the setting and ignores `tsMode: 'local'`.
To bring back: set it to true, re-add `./scripts/fetch-torrserver.sh darwin-arm64 &&` to `mac`/`mac:dev` scripts and
`build.extraResources` (`vendor/torrserver/darwin-arm64/TorrServer` → `torrserver/TorrServer`, `vendor/torrserver/LICENSE` → `torrserver/LICENSE`).
Find out first what exactly was bad (start time? seeking? stalls?).

Previous design:

`tsMode: 'remote' | 'local'` (+ `tsCacheMB`). Local = official MatriX binary in `Lumo.app/Contents/Resources/torrserver/`,
spawned with `--port 18090.. --ip 127.0.0.1 --path <userData>/torrserver`; no auth; cache applied via `/settings` get→set.
Stopped on `before-quit`; a stale one from a crash is killed on next start via `lumo.pid` (checked with `ps`).
Renderer: `torrserver.isLocal()` / `startLocal()`; `streamUrl` uses the cached local URL. Peer port listens on all interfaces (normal for BitTorrent).
Android plan: ship `android-arm7` (Mi TV is armeabi-v7a, 2 GB RAM; phone runs arm7 too) as `lib*.so` in jniLibs (W^X), run from a foreground service.

## Following new episodes (v0.13.0)

Series and anime (from AniList), each device on its own (stage 3 — server, sync, Telegram — is not approved).
- **Tied to tracker + author; the language is ignored.** Toloka: any author by default (no authors in titles).
- Starts when an episode of a still-airing show is played, or by «🔔 Стежити» (bookmarks don't). After «Не стежити» only the button turns it on again.
- `ready` (green, the only one counted on the bell, and only until «Оновлення» is opened — 0.21.7, at the user's request; localStorage `follows-seen`; the section and the titles still show it as new): same tracker + author, surely has the episode, seeded; other quality is allowed and shown. `alt` (yellow): the episode by another author, or a "maybe" release of the followed author; others' "maybe" = old packs, never offered. Then `choose` (no binding yet), `own` (in the user's torrent, not searched), `wait`, `soon`, `sleep`, `done` (show over and watched → removed).
- Only playing from the **torrents screen** moves the binding (`rebind`), with a toast and undo. «Продовжити» and buttons of found releases never do.
- **Searched from 3 days before TMDB's date** (`comingSoon`, 0.21.6): TMDB gives the TV channel's day, streaming is often earlier (Dexter: Resurrection 4.12 vs 6.12). Then every 6 h; a sure find shows as ready / alt before the date.
- Limits: TMDB 6 h / 24 h; torrents only while an aired episode is missing — every 3 h, daily after 2 weeks, 30 min after an error; one show at a time with a 6 s pause (**jac.red answers 429 to back-to-back searches**). Prowlarr gets `Name S04E05` + `indexerIds`, jac.red gets just the name.
- Tick: ≥ 85 % played; no answer from the player (Mac always) → ticked as before, except Vimu. Holding OK on the title's page sets/removes it (`ticks.ts`). If the app was killed and no answer came back: ticked when ≥ 20 min passed.
- Opened for one episode that is not there → toast, the release goes to `skip` for that episode.
- Debug: `lumo <dev> eval "lumoDebug.follows()"` / `lumoDebug.checkFollows()`. Mock: shows with id ending in 1 are airing, `/mock/scenario?set=ready|720|alt|maybe|none|fail|next`.
- Player answers checked on the XGIMI (Vimu 12.50): `position` / `duration` always come, code 0 = stopped, 1 = to the end, also through the
  system's "open with" window — but then `player` is a stub (`…frameworkpackagestubs`), so don't rely on it. `notStarted()`: that window was
  closed or the player failed → no tick, no history, no progress. Only for the chooser (`player` = stub): **MX Player chosen in the settings
  answers code 0 with nothing else, however long it played** (XGIMI, 2026-12-03), so a named player counts as started; a silent
  player is «watched» only after 20 min (before 0.19.2: always, which ticked episodes watched for a minute).
- **Not tested on an Android device yet:** answers of VLC (extra names are from memory), recovery after a kill. MX ignores `return_result` here.

## Resume from where it was stopped (v0.33.0 Android, v0.34.0 Mac / Windows)

- localStorage `positions` = { watchKey → { p, d (seconds), t } }, by **title + episode, not by torrent**, so another release goes on from the
  same place; 300 newest; synced (collection `pos`), so a device still on < 0.33 skips them. `afterPlay()` decides after the player's answer:
  remembered from 1 minute on; an episode forgets it at 85 % (ticked), a film only at 95 %; no answer / closed at once = left as it was;
  a ticked episode starts over (`getPosition`). Never guessed from the time that has passed.
- «▶ Продовжити · S02E07 · 34:10» starts 5 s earlier, «Спочатку» beside it sends position 0 (so the player doesn't use its own memory);
  episode buttons have a strip. Nothing remembered → the player is told nothing.
- Posters of **films** have a strip wherever they are shown (0.33.2, the user's request; `filmPart`, `paintStrip` in card.ts): amber = the place,
  full green = ticked. Badges (4K / FHD…, «Серіал») are at the top left, also the user's request; «Нова серія» stays along the bottom. `data-strip` on the poster, not `data-film`: that one belongs to the quality badges. Screens are
  not redrawn on Back, so the strips are refreshed on `lumo:nav` / `lumo:synced`. Positions are parsed once per change (`positionsNow`).
- `ExternalPlayerPlugin.putStart`: VLC `position` **long** + `from_start`, MX / Just Player `position` int, Vimu `startfrom` int + `forceresume`
  false. MX answers for http links only when started by its class (its API page) — probably why it was silent on the XGIMI; since 0.33.0
  the class is named (`playerWindow`, only if it exists and is exported).
- Checked 2026-12-14 on the Motorola with VLC 3.7.2 and a test video: start at 5:00, at 0, and through the "open with" window. **Not checked:**
  Vimu's start, MX, Just Player.
- **Mac / Windows** (`desktop/players.cjs`, `desktop/watch.cjs`): IINA and mpv are asked once a second through mpv's JSON socket, VLC through its
  web page on 127.0.0.1 (random port and password per start). `play()` now waits there too until the video is over, so a title is no longer
  ticked the moment it is opened; history and «Продовжити» are written at the first answer. The place goes into `playing.last` every 5 s (not synced);
  if Lumo is closed first, `recoverPlay` uses it. IINA is started by its `iina-cli`: 1.5.2 refuses the socket in `iina://` links (start works);
  a running IINA gets a second copy. `start` / `resume-playback` are put back after loading, so the user's next file is not affected.
  Infuse: neither start nor answer (`canResume()` = false, still ticked at once). PotPlayer, MPC: start only, from their documentation.
  Checked 2026-12-14 with IINA 1.5.2 and VLC 3.0.24 on this Mac (`node dev/watch.mjs <iina|vlc|mpv> <url> [s]`); **Windows and mpv alone not checked**.
- Dev browser: `window.mockPlayer = (url, title, from) => PlayResult` stands in for a player.

## Anime (v0.19.0)

- **Anime is apart from everything else, at the user's request: the section, pages, pictures and names are AniList's, TMDB is not used.**
  Descriptions exist only in English; genres are translated (`GENRES`). `cards()` drops Japanese animation from every TMDB list (tests:
  `test:catalog`). Search has its own row «Аніме». AniList doesn't know Ukrainian names, so for Cyrillic letters TMDB only tells the
  Japanese name (`animeHits`); the cards are AniList's.
- **AniList ids are negative** (`isAni()`), so stored keys (`tv:-154587`) never mix with TMDB's. `aniDetails` looks like TMDB details
  (+ `card`, `anime`, `entry` = the opened season, `related`, `recs`), so following, the automatic choice, siblings and «Продовжити» are
  the **same code** as for series. Everything is stored under the first season (`d.card`), whichever was opened: one page = the show.
- Without TMDB, `rootOf` / `continues` decide which entries are one show: a season / part number, or a name that begins with the show's,
  but not after a show with over 60 episodes (Naruto → Shippuden, Bleach → Thousand-Year Blood War are apart).
- A TMDB anime (old bookmark, history) moves to AniList when it is opened: `toAniList` → `moveTitle` (bookmark, history, progress, ticks;
  labels through `fixLabel`). Old ticks stay, the old progress is kept in localStorage `moved`; ticks are copied only once. AniList
  doesn't answer → TMDB's page with AniList's seasons, if known, as in 0.18 (no following or automatic choice there).
- Release authors: the `[Group]` at the start (`leadingGroup`) or an anime studio. `animeState`: a season of unknown length has no count.
  Extras (season 0) never start or change following. Following searches by the name the followed release uses (it may be romaji).
- AniList limit: about 30 requests a minute. `gql` stops at 25 and for a minute after 429; the section's rows go out 6 per request
  (3 requests), a first opening takes about 2, the search waits 0.9 s after the last letter.
- Checked in a browser with real AniList data on 2026-12-01; releases for the automatic choice and following were stand-ins.

Names and numbers (v0.18.0):

- **Names come from AniList** (English, else romaji; a TMDB title without an answer from AniList → TMDB en-US), at the user's request. "Search in English" is about
  the **name**, never about the audio: no language filters. Saved queries with Japanese letters are ignored.
- The query is the name alone, without S02: trackers write S02, TV-2, ТВ-2, 2nd Season. The season is preselected here (`openTorrents`
  `want: {season, episode}`), releases without the wanted episode go last.
- **Long names find almost nothing** (user's projector, 2026-12-01: the whole name of Frieren → 2 releases, "Frieren" → 163). Probably
  jac.red compares only a part of the title, often romaji; not checked, don't probe it. So `animeQueries`: a series by the beginning of
  its English name (up to ": " or " -"), then romaji if it doesn't contain that; a film by its whole name and year, then the beginning.
  Not cut if a connected show is called just that (`Anime.others`: Naruto: Shippuden).
- `search()` in picks.ts is shared by the automatic choice and the torrents screen (which reuses answers up to 10 min old when it opens;
  a search started by hand always asks again). A source that found too little (`foundEnough`: under 3 releases of the show) is asked
  **once** more by the other name, jac.red-like ones 6 s later; following and siblings: `searchShow`. Never more than 2 requests per
  source. Not anime or typed by hand: the second request only after 0 results and without ":" etc.
- **Seasons are AniList's, not TMDB's** (Frieren: TMDB has 38 episodes in season 1, AniList 28 + 10). The first search hit can't be
  trusted: `pickRoot` compares name, date and kind. Sequels join while TMDB has episodes left or if the name has a season number
  («Naruto: Shippuden» is another show); parts / cours stay in their season.
- `placeEpisode` turns every numbering into the season's own: `[29]` → S02E01, `S2 - 38` → S02E10, and a season only TMDB has
  (`Anime.tmdb`; Naruto S03E05 → S01E109). Labels saved before 0.18 go through `fixLabel` when read; storage is not rewritten.
- Extras live in season 0 with their own numbers (special 1 = S00E01, OVA 1 = S00E101, ONA 1 = S00E201), shown by `epName()`:
  use it wherever a label is shown. They never start before the show itself. `withoutClips` drops NCOP / NCED / PV / CM / menus.
- Checked against the real AniList + TMDB on 2026-12-01: Frieren, One Piece, Attack on Titan, Naruto, Shippuden, Demon Slayer, Re:Zero,
  Your Name. Only in a browser, with jac.red off. The ТВ-1 / ТВ-2 titles in the tests are written by hand, not real ones.

## Quality on posters (v0.16.1)

Setting `posterQuality`, films only (like in Lampa, which takes `release_quality` ready-made from its private CUB server).
- **Badges make no requests of their own. Never add per-film lookups.** On 2026-11-30 about 14 test searches on jac.red within a few
  minutes got the user's whole home network blocked (403 for everything, also in an ordinary browser), so their normal search stopped
  too. Its other API (`/api/v1.0/…`) worked in a browser until the block; whether it accepts the app is unknown. Don't test limits on
  jac.red and don't work around a block. Prowlarr is out as well: nCore is private.
- Source: searches that run anyway — a film's page (`findMovie`; all sources answered → replaces the badge) and the torrents screen (only improves it).
- A real release beats any TC / TS / CAM; an upscaled 2160p is FHD; only seeded releases; whole name + exact year (`sameMovie`).
  localStorage `quality` (800 films); 4K and FHD stay, the rest is hidden after 7 days.

## Automatic choice of a release (v0.14.0)

Settings `autoPick`, `pickQuality`, `pickTracker`, `pickCodec` (default: on, 1080p, any tracker, any codec — 0.28.1, at the user's request for a first start; before: nCore, hevc). Anime too; it is searched by name alone (`searchText`).
- **Opening a title only searches; nothing is added to TorrServer before a button is pressed** (nCore: ratio, hit'n'run).
  Episodes come from release titles + TMDB, so a file may be missing → toast, that release is skipped for that episode.
- Quality is required. Series: preferred tracker (if it has at least half of the season) → how much of the season one source
  (a pack or one author's episodes) covers → tracker → codec → seeders. Films: tracker → codec → seeders; no CAM/TS, 3D or discs.
- Only the opened season is searched, 0.7 s after the page opens (`settled()`). Films without progress get one button that
  is there from the start — results must not move the focus.
- The user's own torrent always wins for the seasons it has. Playing a chosen release never rebinds following.
- `pickTracker` is chosen from a drop-down (`selectField`): Prowlarr's enabled indexers + trackers seen in results of the
  current sources (localStorage `trackers`, per source URL; jac.red has no list, so while fewer than 6 are known — one sample search).
  Mock for it: parser type Prowlarr, address `/mock/prowlarr`.
- Mock: shows whose id does not end in 1 have season packs (S01 H.265 on nCore, S02 only H.264 there).

## Settings priority

user edits on device > remote config (gist) > `src/defaults.ts`.
`store.clean()` keeps **string values only** (gist must use `"src2On": "1"`, not `1`).
`force: true` in the gist also wipes user edits of the keys it sets.

Remote config: a JSON file (secret gist) at `VITE_CONFIG_URL`. Its real URL, the gist id and the
current backend hosts are in **`CLAUDE.local.md`** (gitignored). Keys/passwords: **`.env.local`** (gitignored,
template `.env.example`), read in `src/defaults.ts` via `import.meta.env` — never hard-code them.
**Changing a default that the gist also sets (e.g. `tsUrl`) requires updating the gist too**, otherwise devices keep the gist value.

## Build / run

```bash
npm run dev          # vite on 5173 (preview tool may start it from an OLD folder — run `npx vite --port 5174` manually)
npm run apk          # → android/app/build/outputs/apk/debug/app-debug.apk ; copy to ./LumoTV-debug.apk
npm run mac          # → release/Lumo-<ver>-arm64.dmg ; copy to ./Lumo-mac.dmg
npx tsc --noEmit     # type-check
```

Bump version in **both** `package.json` and `android/app/build.gradle` (`versionCode` +1, `versionName`).
Java 17 (JBR) + Android SDK 34 present; Capacitor 6 (needs Java 17, not 21). Electron 45.

**Windows PC** (no Mac builds): set `JAVA_HOME` to the JDK 17 in `C:\Program Files\Microsoft` for the build only, then
`npm run build`, `npx cap sync android`, and `.\gradlew.bat assembleDebug` in `android/`. `cap sync` changes only line endings in
`capacitor.build.gradle` / `capacitor.settings.gradle`: don't commit them. Updates need the Mac's debug key:
`lumo.debugKeystore=<path>` in `android/local.properties` (gitignored). Never uninstall Lumo to get around a signature error.

Install Mac app: `pkill -x Lumo; rm -rf /Applications/Lumo.app && ditto release/mac-arm64/Lumo.app /Applications/Lumo.app && open /Applications/Lumo.app`
(Electron testing: launch with `--remote-debugging-port=9333` and drive via CDP.)

## Devices (adb)

Use the SDK adb `~/Library/Android/sdk/platform-tools/adb` — Homebrew adb fails wireless pairing ("protocol fault").
`adb connect` can hang: run it in background (`(adb connect X &); sleep 3`).
If `adb connect` says "No route to host" while `nc -z host port` succeeds, the running adb server lacks macOS local-network access: `adb kill-server && adb start-server`, then connect again.

| Device | Address | Notes |
|---|---|---|
| Xiaomi Mi TV (`MiTV_AFKR0`, Android TV) | `192.168.178.200:5555` | classic ADB over network. `100.118.100.30` is its Tailscale IP — ADB not reachable there |
| Motorola Edge 40 Pro (phone) | `192.168.178.58:<port>` | Wireless debugging: port changes each time it is toggled; paired with this Mac. `lumo` tries `lastPort` (saved in devices.local.json) then scans 30000–50000 (~2 min; other open ports like the pairing one are skipped). mDNS discovery does not work here (VPN) |
| XGIMI projector (`XK03H`, Android TV 11, armeabi-v7a) | `192.168.1.181:5555` (its LAN), `100.65.242.123:5555` (Tailscale) | screencap prints log lines before the PNG: `lumo … screenshot` cuts them off. The page does not answer while Lumo is in the background: bring it to the front first |
| Xiaomi Mi TV #2 (`MiTV_AFKR0`, Tailscale «tv-spalyna-ua») | `100.109.15.39:5555` | classic ADB over Tailscale works; `lumo tv2` |
| (Tailscale names) | phone = `100.67.181.17` (motorola-edge-40-pro), Mi TV #1 = `100.118.100.30` (tv-nl) | ADB closed on both via Tailscale |

Launch: TV `monkey -p app.lumo.tv -c android.intent.category.LEANBACK_LAUNCHER 1`, phone `...LAUNCHER 1`.
Screenshot: `adb exec-out screencap -p > x.png`. `192.168.178.1` is the router.
This Mac exits to the internet via NL (VPN); jac.red returns 403 to curl but works through the app.

## Gotchas learned

- TorrServer torrents are added with `save_to_db:false` → after a TS restart hash → 404; `Progress.link` is used to re-add.
- `Card.note` (episode label) is display-only — `store.plain()` strips it before saving.
- The topmost focusable scrolls its page as far up as it can (`ensureVisible`); "up" on it scrolls further (`scrollUp`). "Down" on the last one scrolls to the text below (`scrollDown`, e.g. «Про Lumo» on a TV), the next "up" goes back.
- Details page: the buttons are one row on remote / Mac (long texts go to `.pick-note`), so "down" goes to the seasons;
  `data-enter-active` on a group = up / down enters it at the active chip. The poster must not stretch with the text
  (`align-items: flex-start`), and the episode grid never gets lower: otherwise pictures flicker when seasons change.
- `.overlay` («Готую відео…») must stay `position: fixed`: as `absolute` it was drawn above the screen when the list of torrents was
  scrolled, so for up to 90 s a press seemed to do nothing (4PDA report, fixed in 0.31.1).
- `Screen.onBack()` = Back closes something inside the screen first.
- A screen that redraws itself must restore focus: `redraw()` in updates.ts does it by `data-k` (also after Back, via `Screen.lastFocus`).
- `let` used by a function called earlier in the same scope = TDZ crash (tsc does not catch it). Declare state before the first `run()` call.
- `contentReady()` per loaded row must not steal focus from the menu if `Screen.touched`.
- Sections load **only the rows near the user** (0.32.0, `rowsScreen`): 4 first, then 2 at a time when the focus is within 2 rows of the end or the scroll near the bottom; «Аніме» 6 at a time (one AniList request). «Мультфільми» opened with 30 TMDB requests before, now about 10 (the trending rows take 5 TMDB pages each, not 10); the proxy allows ~120/min per address **and counts cached answers too**. A row whose first page failed keeps its title with «Спробувати ще»; a failed further page is asked again on the next move (≥ 3 s later). A fresh list never replaces a row the user is in or has scrolled (`refresh`).
- Ticks are parsed once per change (`watchedNow()` in store.ts, compared by the stored text, because sync writes past `write()`): with 25 shows and 3000 ticks one `lumo:follows` took 32 ms on the Mac, now 0.2. Its `all` is read only.
- Rows load in parallel but **appear from top to bottom** (`place()` in sections.ts; after 3 s a slow row no longer holds back the rest), and `contentReady()` waits until nothing can appear above: otherwise the first answer (e.g. «Містика», 13th) takes the focus.
- Right from the menu = `besideMenu()` (nav.ts): only what is on the screen, at that height, the first one from the left. The usual geometry doesn't fit: the open menu covers the first cards.
- Home rebuilds on return only when progress changed (keeps TV focus position otherwise).
- «▶ Продовжити · S02E07» = the last episode if it is under 85 %, else the next unwatched one, and it **starts right away** (`playEpisode`: own torrent → found by following → same author → best release → list of torrents). Nothing more has aired → «↺ Ще раз». Anime with TMDB data only: the list of torrents. The torrents screen gets a next-episode quick chip (`wantsNextEpisode()`).
- Home: «Історія» is the second row again (0.19.2, at the user's request; 0.17–0.19.1 had none), last episode of each series, holding OK removes a title. Its own section is in the phone's bottom bar too.
- Home: «Оновлення» = **all** followed shows with their state; a found episode has «Нова серія» on the poster (`Card.mark`, green = ready, yellow = alt; 0.21.8) (the user missed it when it showed only `ready` ones). On the updates screen the whole frame opens the title, buttons are beside it.
- Scrolling with the remote glides (`scrollTo` / `goal` in nav.ts): work with positions inside the content and `goal()`, never with the current `scrollTop` alone. `focusEl(el)` without `smooth` jumps. Measure animations on the XGIMI, not on a PC: a transition on `.poster` alone tripled the slow frames.
- Details (series): `tvInfo()` = last/next aired episode + season chips → torrent search "Show S03"; `resolveNext()` rolls S07E07 → S08E01 by season episode counts and hides «Наступна серія» if not aired yet.
- Search: two rows, «Фільми» and «Серіали» (cartoon series too, at the user's request), each from its own TMDB search (`searchRow`) with its own further pages; hints take turns from both. «🔍 Шукати торренти» with a stand-in card id 0 — nothing (progress/query/watched key) is stored for id 0.
- Watched = the title's key (`ep:tv:1:S01E02`, `ep:movie:5`) alone; `hash:file` counts only for files without a key (parts, extras). `updateProgress()` changes fields in place, `setProgress()` moves the title to the front.
- Torrent season filter: packs/FULL count for every season they include; order = that season, its episodes, packs; chips only up to TMDB's last aired season. Season chip on the details page preselects it.
- Torrent info line `.tinfo` = 3 zones: flag + tracker (first 2 «+N», filtered one first) + tags | size, date (centered, fixed widths) | seeders, peers. The search source («via jac.red») is not shown. `.tmeta` is only for the files screen.
- Torrent flags (CSS-drawn): HU for nCore/HunTorrent; UA for Toloka, or `isUkrainian(title)` on non-Hungarian trackers (whole words only: «Укрытие», country «Украина» don't count). Tests: `npm run test:ukrainian`.
- Prowlarr results for nCore/HunTorrent have no magnet/infoHash — only a Prowlarr `downloadUrl` (contains apikey) that TorrServer fetches.

## Open items / ideas

- Stream auth via URL userinfo may fail in ExoPlayer-based players (Just Player) / MX → could pass `headers` extra for MX. Needs a device test.
- Anime: check the search, the automatic choice and following with real releases (jac.red only in usual use) and on a device.
- Minor: base32 vs hex infohash not deduped; TMDB cache never evicts; Electron has no single-instance lock.
- History = titles that were **played** (`addHistory` in `finish()`, playback.ts, so also after a kill; not if no player opened). Opening a page never adds anything, at the user's request (until v0.14.6 it did, so old entries may be just opened).
- Cartoons follow-ups offered, not done: age split (0–6 / 6–12 / adult by certification), kids mode with PIN, Ukrainian dub first in torrent list, franchise collections.
- Ideas offered to user, not done: genres screen + filter (year/country/rating), "new digital releases", Ukrainian content row, collections, home row config via gist.

## Workflow with the user

- After each change: build APK + Mac, install on TV + phone + Mac, commit (Co-Authored-By trailer). Verify in browser with mocks (`localStorage` `user-settings` pointing to `/mock/*`).
- Never commit `*.apk`, `*.dmg`, `release/`, `.claude/` (see `.gitignore`). The GitHub repo is **public** (since 2026-12-03).
- Credentials live only in `.env.local` and the gist. The repo is **public**: the git history was scrubbed of keys before the first push — keep it that way (check `git grep` before pushing).
