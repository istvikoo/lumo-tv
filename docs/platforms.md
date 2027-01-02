# Модулі Lumo

Один TypeScript-застосунок і спільна версія для Android, macOS та Windows.
Усі платформи збираються з одного дерева коду. Універсальна вебзбірка вибирає адаптер
під час запуску. Браузер залишається доступним для розробки.

## Де змінювати код

| Завдання | Модуль |
| --- | --- |
| Визначення середовища | `src/platforms/index.ts`, `detect.ts` |
| CSS-класи і вибір режиму введення | `src/platform.ts` |
| Позиція відтворення і типи сеансу | `src/core/playback/` |
| Історія, позначки перегляду і збереження сеансу | `src/playback.ts` |
| Вибір реалізації PlayerAdapter | `src/player.ts` |
| Capacitor, події прогресу, відновлення Android | `src/platforms/android/player.ts` |
| Electron, події плеєра, скасування і статистика | `src/platforms/desktop/player.ts` |
| Особливості Windows та macOS | `src/platforms/desktop/windows.ts`, `macos.ts` |
| Перегляд у браузері | `src/platforms/web/player.ts` |
| Рядки вибору плеєра | `src/ui/playerSettings.ts` |
| Стрілки, перетягування і Shift + колесо в рядах постерів і серій (Windows, macOS) | `src/ui/desktopRow.ts` |
| Порівняння версій і пошук релізу | `src/core/updates.ts` |
| Завантаження списку релізів і кеш | `src/update.ts` |
| Підписи Ed25519 | [Правила випуску](release-signing.md), `scripts/sign-release.mjs`, `desktop/release-signature.cjs` і `android/app/src/main/java/app/lumo/tv/ReleaseSignature.java`. Спільний відкритий ключ — `desktop/release-key.hex`. |
| Перевірка оновлень | `desktop/release-check.cjs` звіряє SHA-256 з GitHub до розпакування або запуску. `android/app/src/main/java/app/lumo/tv/UpdaterPlugin.java` перевіряє пакет, версію та підписанта APK. |
| Вибір пакета та встановлення | `src/platforms/update.ts`, адаптери Android і Electron |
| Системні події, мережа та інформація про пристрій | `src/platforms/lifecycle.ts`, `network.ts`, `device.ts` |

## Як простежити виклик

- **Запуск.** `src/platforms/index.ts` викликає `detectPlatform`. Спочатку перевіряється міст Electron, далі Capacitor, решта — браузер. `src/platform.ts` застосовує класи інтерфейсу. Телефон і TV мають спільний адаптер Android. Режим введення залежить від налаштування та типу вказівника. На десктопі немає класів `m-touch` і `m-remote`.
- **Плеєр.** `src/playback.ts` керує сеансами. `src/player.ts` вибирає реалізацію `PlayerAdapter` з `src/core/playback/types.ts`. При одночасних запусках лише останній володіє записом для відновлення після збою. Перевір, що пізня відповідь попереднього сеансу не стирає новий запис. Правила позиції — `src/core/playback/resume.ts`, `src/resume.ts` реекспортує їх.
- **Electron.** Типи моста — `src/platforms/desktop/bridge.ts`. Вибір профілю — `src/platforms/desktop/profile.ts` (старі мости без OS отримують macOS). Локальний TorrServer вимкнений прапорцем `LOCAL_TS_ENABLED` у `src/platforms/desktop/torrserver.ts`.
- **Вбудований плеєр Windows x64.** `desktop/win-player.cjs` керує сеансом і вікнами, `desktop/win-mpv.cjs` підключає mpv через іменований канал Windows. Відео Direct3D 11 відображається в межах вікна Lumo. Прозора панель `desktop/win-controls.*` надсилає команди через ізольований `desktop/win-preload.cjs`. Системні медіакнопки й назву відео підключає `desktop/win-media.js` через Media Session. Оскільки звук відтворює окремий процес mpv, для активації сеансу Chromium панель циклічно відтворює тишу. `desktop/win-preferences.cjs` зберігає гучність і вигляд субтитрів для всіх відео, озвучення й субтитри для кожного серіалу. Швидкість зберігається лише під час переходу між серіями. Обидві десктопні версії використовують `desktop/replay.cjs` для повторного читання завантажених частин потоку та `filmScreen` для повноекранного режиму від початку завантаження. Обрані зовнішні плеєри зберігаються. Для розробки виконай `npm run win:player`, для збірки інсталятора — `npm run win`. Перевірка на Windows із FFmpeg — `node_modules/.bin/electron dev/win-player.test.cjs`. Версію та джерела описано в [ліцензіях Windows](../licenses/windows/README.md).
- **Буфер Windows.** `desktop/win-player.cjs` підбирає обсяг читання наперед за бітрейтом та швидкістю відтворення. `desktop/replay.cjs` залишає додатковий запас для зміни озвучення й субтитрів. Поки mpv перечитує попередній фрагмент, проксі може до 5 секунд тримати з’єднання з джерелом. Перевірка з FFmpeg — `node_modules/.bin/electron dev/win-switch.test.cjs`. Параметр `--large` перевіряє частково завантажений файл, `--delayed` затримує наступну частину до завершення перемикань.
- **Оновлення.** Простежуй отримання даних у `src/update.ts`, правила вибору релізу в `src/core/updates.ts` і встановлення через `src/platforms/update.ts`. Адаптери — `src/platforms/android/update.ts` і `src/platforms/desktop/update.ts`.

## Перевірка Windows

На Windows `npm test` також запускає `npm run test:win-player` та `npm run test:win-update`. Для плеєра потрібен FFmpeg у PATH. Скрипт перевіряє локальний mpv і за потреби завантажує зафіксовану версію. Для перевірки із затримкою потоку окремо запусти `node_modules/.bin/electron dev/win-switch.test.cjs --delayed`.

Панель Windows отримує повний стан після завантаження сторінки, далі лише змінені властивості mpv. Оновлення списку серій передаються окремо від звичайного перебігу відтворення. Тест перемикання доріжок порівнює обсяг повідомлень у JSON з повними знімками стану.

Модуль `desktop/win-update.cjs` чекає запуску NSIS перед виходом із Lumo. Під час наступного запуску встановлена програма прибирає власні інсталятори з `userData/win-update`. Якщо файл ще зайнятий, очищення повториться при наступному запуску. Тест імітує запуск інсталятора.

Вибір доріжок (`desktop/win-preferences.cjs`) той самий, що на Android і Mac: вибір для серіалу → мова з налаштувань → вибір mpv, із субтитрів самі вмикаються лише forced. Його перевіряє `npm run test:tracks` без mpv, тому й на Mac.

Перше відео на Windows з’являється з темряви: екран завантаження гасне (`dim` у `src/ui/buffering.ts`), одночасно відкривається ще темна панель, через 280 мс під нею з’являється вікно з відео, а темний шар у `desktop/win-controls.css` зникає за 0,3 с. Панель відкривається першою, бо Windows показує нове вікно з власною анімацією: поверх відео це давало спалах. Вікно з відео напівпрозорим не робимо: з Direct3D це не перевірено. Без анімацій (`smooth` у `PlayerLoading`) відео показується одразу.

## Як додати платформну функцію

1. Опиши дані й правила, які однакові для всіх пристроїв, у спільному модулі.
   У `src/core/` уникай залежностей від DOM, Electron і Capacitor.
2. Додай нативний виклик у `src/platforms/`. Для плеєра онови контракт
   `PlayerAdapter` і перевір кожну реалізацію. Спільну логіку Electron залишай у
   `desktop/` усередині `src/platforms/`. Основний процес Electron живе у кореневому `desktop/`.
3. Використай функцію через точку входу відповідного модуля. Екрани не повинні
   звертатися до `window.lumo` або реєструвати плагіни Capacitor.
4. Перевір `npm run test:platforms`, `npm run test:resume`, `npm run test:i18n`
   і `npm run build`. Тести адаптерів імітують системні виклики в окремих процесах.
   Перевір на пристрої старт із нуля і з позиції, Back, скасування, повторне відкриття
   та збереження вибору. Для Android перевір пульт і сенсорний режим окремо.

Нативні реалізації описано в [ANDROID_PLAYER.md](../ANDROID_PLAYER.md) і
[MAC_PLAYER.md](../MAC_PLAYER.md). Спільні каталог, пошук, сховище, синхронізація
й навігація залишаються у своїх поточних модулях.
