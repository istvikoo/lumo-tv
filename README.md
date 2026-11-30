# Lumo (Android TV + macOS)

Медіацентр для Android TV і Mac: каталог TMDB → пошук торрентів через Jackett/Prowlarr →
TorrServer → відтворення у зовнішньому плеєрі (VLC, MX Player, Vimu, Kodi…).

## Встановлення на ТВ

```bash
adb connect <IP-телевізора>:5555
adb install -r LumoTV-debug.apk
```

## macOS

Збірка: `npm run mac` → `release/Lumo-<версія>-arm64.dmg` (Apple Silicon).
Відкрий .dmg і перетягни Lumo у «Програми».

- Плеєр: **Авто** (IINA → VLC → Infuse → mpv) або конкретний, у Налаштуваннях.
- Керування: миша/трекпад або клавіатура (стрілки, Enter, Esc = назад, ⌘[ = назад, ⌘F = пошук).
- Налаштування, віддалений конфіг і закладки ті самі, що й на ТВ (зберігаються окремо на кожному пристрої).
- Застосунок підписаний ad-hoc, без сертифіката Apple. Якщо скопіюєш .dmg на інший Mac і він скаже
  «пошкоджено», виконай: `xattr -cr /Applications/Lumo.app`.

## Перший запуск: Налаштування

| Поле | Приклад |
|---|---|
| Ключ TMDB | themoviedb.org → Settings → API (v3 key або v4 token) |
| API адреса TMDB | `https://api.themoviedb.org/3`, або свій проксі, якщо TMDB заблокований |
| Парсер | Jackett `192.168.1.10:9117` + API key (або Prowlarr `:9696`) |
| TorrServer | `192.168.1.10:8090` (логін і пароль, якщо ввімкнена авторизація) |
| Автопідбір роздачі | якість (обов’язково), бажані трекер і кодек; типово 1080p · nCore · H.265 |
| Плеєр | Вибір системи / VLC / MX Player / … |

## Налаштування за замовчуванням і віддалений конфіг

Стандартні значення вшиті в [src/defaults.ts](src/defaults.ts). Пріоритет:
**зміни на ТВ > віддалений конфіг > вшиті значення**.

Віддалений конфіг: JSON-файл (наприклад секретний gist), його raw-адреса задається в `VITE_CONFIG_URL`.
Застосунок завантажує його при кожному запуску і коли повертається на екран.

```json
{
  "force": false,
  "settings": { "tsUrl": "https://ts.example.com", "tsUser": "user", "tsPass": "password" }
}
```

- Можна вказати будь-які ключі: `tmdbKey`, `tmdbApi`, `tmdbImg`, `lang`, `parserType`
  (`prowlarr`/`jackett`), `parserUrl`, `parserKey`, `src2On` (`"1"`/`"0"`), `src2Url`, `src2Key`, `tsUrl`, `tsUser`, `tsPass`, `playerPkg`, `configUrl`,
  `posterQuality` (`"1"`/`"0"`), `autoPick` (`"1"`/`"0"`), `pickQuality` (`1080p`/`4K`/`720p`/`any`), `pickTracker` (напр. `nCore` або `any`),
  `pickCodec` (`hevc`/`avc`/`any`).
- `"force": true` перезаписує навіть те, що змінили вручну на ТВ.
- `configUrl` переносить конфіг на іншу адресу.
- GitHub кешує raw-файл до ~5 хв, тож зміни доходять не миттєво.

## Приватні дані

Ключі, адреси серверів і паролі не зберігаються в коді. Скопіюй `.env.example` у `.env.local`, заповни —
і вони вшиються в збірку (`npm run apk` / `npm run mac`). `.env.local` у git не потрапляє.

## Керування пристроями з Mac: `lumo`

Утиліта `scripts/lumo.mjs` змінює налаштування, показує стан і журнал Lumo на пристроях через `adb`
(Android, debug-збірка) або порт налагодження (Mac). Пристрої описуються в `scripts/devices.local.json`
(шаблон — `scripts/devices.example.json`).

```bash
alias lumo="$PWD/scripts/lumo.mjs"     # один раз, у ~/.zshrc
lumo devices                           # хто онлайн і яка версія
lumo tv info                           # налаштування і звідки кожне (вручну / gist / типове)
lumo tv set tsUrl=https://ts.example.com tsPass=secret
lumo all set parserKey=abc             # на всіх пристроях
lumo tv unset tsUrl                    # прибрати ручну зміну
lumo tv sync | reset | reload | logs -f | open settings
lumo tv install                        # поставити ./LumoTV-debug.apk
lumo mac start                         # Mac: перезапуск з портом налагодження
```

### Посилання `lumo://`

```bash
adb shell am start -a android.intent.action.VIEW -d "'lumo://set?tsUrl=https://ts.example.com&tsUser=me'" app.lumo.tv
open "lumo://set?tsUrl=https://ts.example.com"     # на Mac
lumo tv link "lumo://set?tsUrl=https://ts.example.com"
```
`lumo://set?ключ=значення&…`, `lumo://sync`, `lumo://reset`. Кожну зміну потрібно підтвердити на екрані.

## Розробка

```bash
npm install
npm run dev     # http://localhost:5173, стрілки = пульт, Esc = Назад
npm run apk     # збірка APK → android/app/build/outputs/apk/debug/
npm run mac:dev # запуск Mac-версії без пакування
npm run mac     # .dmg / .zip для macOS → release/
```

Тестові дані для браузера (без справжніх серверів):
TMDB API = `http://localhost:5173/mock/tmdb`, ключ `demo`;
парсер = `http://localhost:5173/mock/jackett`; TorrServer = `http://localhost:5173/mock/ts`.

## Структура

- `src/nav.ts`: просторова навігація пультом
- `src/router.ts`: стек екранів, кнопка «Назад»
- `src/api/`: TMDB, парсер (Jackett/Prowlarr), TorrServer
- `src/screens/`: головна, картка, торренти, файли, пошук, закладки, налаштування
- `android/.../ExternalPlayerPlugin.java`: запуск зовнішнього плеєра (Intent ACTION_VIEW)
- `desktop/main.cjs`: оболонка для Mac (Electron): HTTP без CORS, запуск IINA/VLC/Infuse/mpv
- `src/platform.ts`: визначення платформи (TV / Mac / браузер)
