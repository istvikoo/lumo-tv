// Settings, two panes (0.25.0, the user's choice «A · дві панелі»): sections on the left, their rows on the right.
// Every row is «name · value ›»; OK opens a list (askChoice) or the text input, switches a yes / no at once,
// or does what an action row says. Remote: a section is opened by moving onto it, "right" goes into it.
// Phone (touch): the list of sections first, a section opens on its own, Back returns.
import { h, toast } from '../ui/dom';
import { withMenu, menuMoved, resetMenu } from '../ui/layout';
import { settings, saveSettings, sourceOf, resetUserSettings, unsetSetting, type Settings, type ParserType } from '../store';
import { tmdb } from '../api/tmdb';
import { knownTrackers, loadTrackers, testSource } from '../api/parser';
import { echo, isLocal, startLocal } from '../api/torrserver';
import { refreshRemote, remoteUpdatedAt } from '../remote';
import { MAC_PLAYERS, SYSTEM_CHOICE, installedPlayers } from '../player';
import { isDesktop, isAndroid, applyInputMode, canLocalTs, type LocalTsStatus } from '../platform';
import { focusables, focusEl } from '../nav';
import type { Screen } from '../router';
import { openSection } from './sections';
import { deviceLang, LANGS } from '../defaults';
import { syncConfigured, syncOn, syncNow, lastSync, account, otherAccount, signedIn, signOut, backupAt, restoreBackup } from '../sync';
import { fbSignIn, fbSignUp, fbResetPassword, fbMessage, fbSignOut, tvPairing, type FbAuth } from '../fb';
import { qrSvg } from '../ui/qr';
import { askText, askChoice } from '../ui/modal';
import { available, canUpdate, checkUpdate, installUpdate, lastCheck } from '../update';

type Cat = 'general' | 'watch' | 'sync' | 'update' | 'servers';
const CATS: { id: Cat; label: string; icon: string }[] = [
  { id: 'general', label: 'Загальне', icon: '⚙' },
  { id: 'watch', label: 'Перегляд', icon: '▶' },
  { id: 'sync', label: 'Синхронізація', icon: '⇅' },
  { id: 'update', label: 'Оновлення', icon: '⬇' },
  { id: 'servers', label: 'Сервери і ключі', icon: '☰' },
];

const SOURCE_LABEL = { user: 'змінено', remote: 'з конфігу', default: '' } as const;
const LANG_NAMES: Record<string, string> = { 'uk-UA': 'Українська', 'ru-RU': 'Русский', 'en-US': 'English' };
const date = (t: number) => new Date(t).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

let lastCat: Cat = 'general'; // the section stays open when the user comes back

/** Open Settings at a section next time (Home's «вкажи TorrServer» → «Сервери і ключі»). */
export function settingsAt(c: Cat) {
  lastCat = c;
}

export function settingsScreen(): Screen {
  const touch = () => document.documentElement.classList.contains('m-touch');
  const cats = h('div', { class: 'set-cats', 'data-enter-active': 'all', 'data-nav-column': '' });
  const pane = h('div', { class: 'set-pane', 'data-nav-column': '' });
  const split = h('div', { class: 'set-split' }, cats, pane);
  const content = h('div', { class: 'page settings' }, h('h1', null, 'Налаштування'), split);
  const el = withMenu('settings', content);
  let cat: Cat = lastCat;
  let opened = false; // phone: a section is open over the list

  /* ---------------- rows ---------------- */

  const source = (key: keyof Settings) => {
    const s = SOURCE_LABEL[sourceOf(key)];
    return s ? h('span', { class: 'set-src ' + sourceOf(key) }, s) : null;
  };

  /** «name · value ›» */
  const row = (label: string, value: string, onClick: () => void, extra: { key?: keyof Settings; muted?: boolean; action?: boolean } = {}) =>
    h(
      'div',
      { f: true, class: 'set-row' + (extra.action ? ' action' : ''), onclick: onClick },
      h('span', { class: 'set-label' }, label),
      extra.key ? source(extra.key) : null,
      h('span', { class: 'set-val' + (extra.muted ? ' muted' : '') }, value),
      extra.action ? null : h('span', { class: 'set-chev' }, '›'),
    );

  /** Only shows something (state, version): no focus, nothing to press. */
  const infoRow = (label: string, value: string) =>
    h('div', { class: 'set-row info' }, h('span', { class: 'set-label' }, label), h('span', { class: 'set-val' }, value));

  const sub = (text: string) => h('div', { class: 'set-sub' }, text);
  const note = (...text: (string | HTMLElement)[]) => h('p', { class: 'set-note' }, ...text);

  /** A list: the current value marked, OK picks. */
  const choiceRow = <T extends string>(label: string, key: keyof Settings, items: { id: T; label: string }[], after?: () => void) => {
    const cur = settings()[key] as T;
    const shown = items.find((x) => x.id === cur)?.label || cur || '—';
    return row(label, shown, async () => {
      const v = await askChoice(label, items, cur);
      if (v === null || v === cur) return;
      saveSettings({ [key]: v } as Partial<Settings>);
      after?.();
      redraw();
    }, { key });
  };

  /** Так / Ні: OK switches at once. */
  const toggleRow = (label: string, key: keyof Settings, after?: () => void) => {
    const on = settings()[key] === '1';
    return row(label, on ? 'Так' : 'Ні', () => {
      saveSettings({ [key]: on ? '0' : '1' } as Partial<Settings>);
      after?.();
      redraw();
    }, { key });
  };

  /** Text: the TV's own input dialog (Android), our dialog elsewhere. */
  const textRow = (label: string, key: keyof Settings, extra: { placeholder?: string; secret?: boolean } = {}) => {
    const v = String(settings()[key] ?? '');
    const shown = v ? (extra.secret ? '•'.repeat(Math.min(v.length, 10)) : v) : extra.placeholder || '—';
    return row(label, shown, async () => {
      const cur = String(settings()[key] ?? '');
      const nv = isAndroid ? window.prompt(label, cur) : await askText(label, cur, extra.secret);
      if (nv === null) return;
      saveSettings({ [key]: nv.trim() } as Partial<Settings>);
      redraw();
    }, { key, muted: !v });
  };

  /** Does something; shows what is going on in the value place. */
  const actionRow = (label: string, run: (setValue: (s: string) => void) => Promise<void> | void, value = '') => {
    let busy = false;
    const r = row(label, value, async () => {
      if (busy) return;
      busy = true;
      try {
        await run((s) => (val.textContent = s));
      } finally {
        busy = false;
      }
    }, { action: true });
    const val = r.querySelector('.set-val') as HTMLElement;
    return r;
  };

  const testRow = (label: string, fn: () => Promise<string>) =>
    actionRow(label, async (set) => {
      set('Перевіряю…');
      try {
        const msg = await fn();
        set('✓');
        toast('✓ ' + msg, 4000);
      } catch (e: any) {
        set('✗');
        toast('✗ ' + (e?.message || e), 6000);
      }
    });

  /* ---------------- sections ---------------- */

  function general(): HTMLElement[] {
    const out: HTMLElement[] = [];
    if (!isDesktop) {
      out.push(
        choiceRow(
          'Керування',
          'inputMode',
          [
            { id: 'auto', label: 'Авто' },
            { id: 'remote', label: 'Пульт' },
            { id: 'touch', label: 'Сенсор' },
          ],
          applyInputMode,
        ),
      );
    }
    const auto = deviceLang();
    const langCur = sourceOf('lang') === 'default' ? 'auto' : settings().lang;
    out.push(
      row('Мова каталогу', langCur === 'auto' ? `Авто · ${LANG_NAMES[auto]}` : LANG_NAMES[langCur] || langCur, async () => {
        const v = await askChoice('Мова каталогу', [{ id: 'auto', label: `Авто · ${LANG_NAMES[auto]}` }, ...LANGS.map((id) => ({ id, label: LANG_NAMES[id] }))], langCur);
        if (v === null || v === langCur) return;
        if (v === 'auto') unsetSetting('lang');
        else saveSettings({ lang: v });
        redraw();
      }, { key: sourceOf('lang') === 'default' ? undefined : 'lang' }),
    );
    out.push(toggleRow('Якість на постерах фільмів', 'posterQuality'));
    out.push(note('Позначки 4K, FHD, HD, SD — найкраща знайдена роздача; TC, TS, CAM — запис з кінотеатру. Додаткових запитів немає.'));
    out.push(sub('Меню'));
    if (menuMoved())
      out.push(
        actionRow('Повернути стандартний порядок', () => {
          resetMenu();
          lastCat = cat;
          openSection('settings');
          toast('Повернуто стандартний порядок');
        }),
      );
    out.push(note('Щоб перемістити розділ меню, утримуй на ньому OK, переміщуй ↑ ↓ і натисни OK.'));
    return out;
  }

  function watch(): HTMLElement[] {
    const out: HTMLElement[] = [];
    if (isDesktop) {
      out.push(choiceRow('Плеєр', 'desktopPlayer', MAC_PLAYERS.map((p) => ({ id: p.id, label: p.name }))));
      out.push(note('«Авто» бере перший встановлений: IINA → VLC → Infuse → mpv.'));
    } else if (isAndroid) {
      out.push(playerRow());
    }
    out.push(sub('Автопідбір роздачі'));
    out.push(toggleRow('Шукати роздачу одразу', 'autoPick'));
    if (settings().autoPick === '1') {
      out.push(
        choiceRow('Якість (обов’язково)', 'pickQuality', [
          { id: '1080p', label: '1080p' },
          { id: '4K', label: '4K' },
          { id: '720p', label: '720p' },
          { id: 'any', label: 'Будь-яка' },
        ]),
      );
      out.push(trackerRow());
      out.push(
        choiceRow('Бажаний кодек', 'pickCodec', [
          { id: 'hevc', label: 'H.265' },
          { id: 'avc', label: 'H.264' },
          { id: 'any', label: 'Будь-який' },
        ]),
      );
    }
    out.push(note('Відкриваєш тайтл — Lumo сам шукає роздачу: кнопки серій або «Дивитися». Трекер важливіший за кодек. У TorrServer роздача додається лише після натискання.'));
    return out;
  }

  /** Android: only the players installed here, and the system's own choice. */
  function playerRow(): HTMLElement {
    const cur = settings().playerPkg.trim();
    const r = row('Плеєр', '…', async () => {
      const list = await installedPlayers(true);
      const now = settings().playerPkg.trim();
      const gone = !!now && !list.some((p) => p.pkg === now);
      const v = await askChoice('Плеєр', [SYSTEM_CHOICE, ...list].map((p) => ({ id: p.pkg, label: p.name })), gone ? '' : now);
      if (v === null || v === now) return;
      saveSettings({ playerPkg: v });
      redraw();
    }, { key: 'playerPkg' });
    const val = r.querySelector('.set-val') as HTMLElement;
    const n = note('Вибраний відкривається одразу. Vimu каже Lumo, скільки переглянуто (для ✓ і «Продовжити»), інші можуть мовчати.');
    installedPlayers(true).then((list) => {
      const p = list.find((x) => x.pkg === cur);
      if (!cur) val.textContent = SYSTEM_CHOICE.name;
      else if (p) val.textContent = p.name;
      else {
        val.textContent = SYSTEM_CHOICE.name;
        n.textContent = 'Вибраного раніше плеєра тут немає, тому Android пропонує вибір. Вибери один зі списку.';
      }
      if (!list.length) n.textContent = 'Android не знайшов жодного відеоплеєра: встанови, наприклад, Vimu або VLC.';
    });
    const box = h('div', null, r, n);
    return box;
  }

  /** Trackers of the sources that are set up (the list is refreshed when it is opened). */
  function trackerRow(): HTMLElement {
    const items = (names: string[]) => {
      const cur = settings().pickTracker.trim();
      const list = names.slice();
      if (cur && cur !== 'any' && !list.some((x) => x.toLowerCase() === cur.toLowerCase())) list.unshift(cur);
      return [{ id: 'any', label: 'Будь-який' }, ...list.map((x) => ({ id: x, label: x }))];
    };
    const cur = settings().pickTracker.trim() || 'any';
    const shown = cur === 'any' ? 'Будь-який' : knownTrackers().find((x) => x.toLowerCase() === cur.toLowerCase()) || cur;
    const r = row('Бажаний трекер', shown, async () => {
      val.textContent = 'Оновлюю список…';
      let list = items(knownTrackers());
      try {
        const res = await Promise.race([loadTrackers(), new Promise<null>((ok) => setTimeout(() => ok(null), 4000))]);
        if (res) {
          list = items(res.list);
          if (res.failed.length) toast('Не відповіло: ' + res.failed.join(', '), 4000);
        }
      } catch {
        /* the known list is enough */
      }
      val.textContent = shown;
      const now = settings().pickTracker.trim() || 'any';
      const match = list.find((x) => x.id.toLowerCase() === now.toLowerCase())?.id || now;
      const v = await askChoice('Бажаний трекер', list, match);
      if (v === null || v === match) return;
      saveSettings({ pickTracker: v });
      redraw();
    }, { key: 'pickTracker' });
    const val = r.querySelector('.set-val') as HTMLElement;
    return r;
  }

  /* --- sync (Firebase, 0.27.0) --- */
  let pairing: { url: string; code: string } | null = null;
  let stopPairing = false;

  const ask = async (label: string, secret = false) => {
    const v = isAndroid ? window.prompt(label, '') : await askText(label, '', secret);
    return v === null ? null : v.trim();
  };

  /**
   * After a sign-in: data of another account on this device? Two plain buttons, merging first and focused
   * (a confirm() whose OK wiped the Mac on 2026-12-10); a copy of what is removed stays for «Повернути».
   */
  const afterSignIn = async (a: FbAuth) => {
    let wipe = false;
    if (otherAccount(a)) {
      const v = await askChoice(
        'На цьому пристрої вже є закладки й історія іншого акаунта',
        [
          { id: 'merge', label: 'Об’єднати з цим акаунтом' },
          { id: 'wipe', label: 'Прибрати їх з цього пристрою' },
        ],
        'merge',
      );
      if (v === null) {
        fbSignOut();
        toast('Вхід скасовано');
        return;
      }
      wipe = v === 'wipe';
    }
    await signedIn(a, wipe);
    toast(wipe ? `✓ Увійшов: ${a.email}. Прибране можна повернути в Синхронізації` : `✓ Увійшов: ${a.email}`, 5000);
  };

  function sync(): HTMLElement[] {
    const out: HTMLElement[] = [];
    if (!syncConfigured()) {
      out.push(note('Синхронізацію не налаштовано (немає ключа Firebase у віддаленому конфігу).'));
      return out;
    }
    if (pairing) {
      const box = h('div', { class: 'sync-qr' });
      box.innerHTML = qrSvg(pairing.url);
      out.push(box);
      out.push(note('Відскануй телефоном і увійди або створи акаунт на сторінці, що відкриється. Телевізор увійде сам. Код: ' + pairing.code));
      out.push(
        actionRow('Скасувати', () => {
          stopPairing = true;
          pairing = null;
          redraw();
        }),
      );
      return out;
    }
    if (!syncOn()) {
      out.push(infoRow('Акаунт', 'не виконано вхід'));
      out.push(
        actionRow('Увійти через телефон (QR)', async () => {
          const p = tvPairing();
          pairing = { url: p.url, code: p.code };
          stopPairing = false;
          redraw();
          const a = await p.wait(() => stopPairing);
          pairing = null;
          if (a) await afterSignIn(a);
          else if (!stopPairing) toast('QR-код застарів, спробуй ще раз', 5000);
          redraw();
        }),
      );
      out.push(
        actionRow('Увійти поштою і паролем', async (set) => {
          const email = await ask('Пошта');
          if (!email) return;
          const pass = await ask('Пароль', true);
          if (!pass) return;
          set('Входжу…');
          try {
            await afterSignIn(await fbSignIn(email, pass));
            redraw();
          } catch (e) {
            toast('✗ ' + fbMessage(e), 6000);
            set('');
          }
        }),
      );
      out.push(
        actionRow('Створити акаунт', async (set) => {
          const email = await ask('Пошта (для входу і відновлення пароля)');
          if (!email) return;
          const pass = await ask('Пароль (щонайменше 6 символів)', true);
          if (!pass) return;
          const again = await ask('Пароль ще раз', true);
          if (again === null) return;
          if (again !== pass) return void toast('Паролі не збігаються', 5000);
          set('Створюю…');
          try {
            await afterSignIn(await fbSignUp(email, pass));
            redraw();
          } catch (e) {
            toast('✗ ' + fbMessage(e), 6000);
            set('');
          }
        }),
      );
      out.push(
        actionRow('Забули пароль', async () => {
          const email = await ask('Пошта акаунта');
          if (!email) return;
          try {
            await fbResetPassword(email);
            toast('Лист для нового пароля надіслано на ' + email, 6000);
          } catch (e) {
            toast('✗ ' + fbMessage(e), 6000);
          }
        }),
      );
      out.push(note('Закладки, історія, прогрес, галочки і стеження будуть однакові на всіх пристроях твого акаунта. У кожного свій акаунт.'));
      return out;
    }
    const at = lastSync();
    out.push(infoRow('Акаунт', account()));
    out.push(
      actionRow('Синхронізувати зараз', async (set) => {
        set('Синхронізую…');
        try {
          const changed = await syncNow();
          toast(changed.length ? '✓ Отримано зміни з інших пристроїв' : '✓ Усе вже однакове');
          redraw();
        } catch (e) {
          toast('✗ ' + fbMessage(e), 6000);
          set('');
          if (!syncOn()) redraw();
        }
      }, at ? date(at) : ''),
    );
    out.push(
      actionRow('Вийти з акаунта', () => {
        if (!window.confirm('Вийти з акаунта на цьому пристрої? Усе, що тут є, залишиться.')) return;
        signOut();
        toast('Вихід виконано');
        redraw();
      }),
    );
    if (backupAt())
      out.push(
        actionRow('Повернути прибрані при вході дані', async (set) => {
          if (!window.confirm('Повернути закладки, історію й галочки, прибрані при вході? Вони додадуться до цього акаунта.')) return;
          set('Повертаю…');
          await restoreBackup();
          toast('✓ Повернуто');
          redraw();
        }, date(backupAt())),
      );
    out.push(note('Інший пристрій: Налаштування → Синхронізація → увійди тим самим акаунтом. На телевізорі — «Увійти через телефон (QR)».'));
    return out;
  }

  function update(): HTMLElement[] {
    const out: HTMLElement[] = [];
    const rel = available();
    const checked = lastCheck();
    out.push(infoRow('Версія', `Lumo ${__APP_VERSION__}` + (canUpdate ? (rel ? ` · доступна ${rel.version}` : checked ? ' · найновіша' : '') : '')));
    if (!canUpdate) {
      out.push(note('Тут оновлення встановлюється вручну.'));
      return out;
    }
    if (rel) {
      const label = `Оновити до ${rel.version}`;
      out.push(
        actionRow(label, async (set) => {
          set('Завантажую…');
          try {
            await installUpdate(rel, (pct) => set(`Завантажую… ${pct}%`));
            set(isDesktop ? 'Перезапускаю…' : '');
          } catch (e: any) {
            toast('✗ ' + (e?.message || e), 8000);
            set('');
          }
        }),
      );
      if (rel.notes) {
        const lines = rel.notes.split('\n').filter((l) => l.trim()).slice(0, 8);
        out.push(h('div', { class: 'set-note update-notes' }, ...lines.map((l) => h('div', null, l.replace(/^[-*]\s*/, '• ')))));
      }
    }
    out.push(
      actionRow('Перевірити', async (set) => {
        set('Перевіряю…');
        try {
          const r = await checkUpdate();
          toast(r ? `Доступна версія ${r.version}` : '✓ Встановлено найновішу версію');
          redraw();
        } catch (e: any) {
          toast('✗ ' + (e?.message || e), 6000);
          set('');
        }
      }, checked ? date(checked) : ''),
    );
    return out;
  }

  function servers(): HTMLElement[] {
    const out: HTMLElement[] = [];
    out.push(note('Зазвичай усе тут приходить з віддаленого конфігу — змінювати не треба.'));

    out.push(sub('Каталог (TMDB)'));
    out.push(textRow('Ключ TMDB', 'tmdbKey', { secret: true, placeholder: 'не вказано' }));
    out.push(textRow('API адреса (для проксі)', 'tmdbApi'));
    out.push(textRow('Адреса картинок', 'tmdbImg'));
    out.push(testRow('Перевірити TMDB', async () => {
      await tmdb('/configuration');
      return 'TMDB працює';
    }));

    out.push(sub('Парсер торрентів'));
    out.push(
      choiceRow<ParserType>('Тип', 'parserType', [
        { id: 'prowlarr', label: 'Prowlarr' },
        { id: 'jackett', label: 'Jackett' },
      ]),
    );
    out.push(textRow('Адреса', 'parserUrl', { placeholder: 'напр. 192.168.1.10:9696' }));
    out.push(textRow('API ключ', 'parserKey', { secret: true, placeholder: 'не вказано' }));
    out.push(testRow('Перевірити парсер', () => testSource('main')));

    out.push(sub('Додаткове джерело (Jackett API)'));
    out.push(toggleRow('Увімкнено', 'src2On'));
    out.push(textRow('Адреса', 'src2Url', { placeholder: 'напр. https://jac.red' }));
    out.push(textRow('API ключ (якщо треба)', 'src2Key', { secret: true, placeholder: 'без ключа' }));
    out.push(testRow('Перевірити джерело', () => testSource('extra')));

    out.push(sub('TorrServer'));
    if (canLocalTs()) {
      out.push(
        choiceRow(
          'Режим',
          'tsMode',
          [
            { id: 'remote', label: 'Віддалений' },
            { id: 'local', label: 'Вбудований' },
          ],
          () => void (settings().tsMode === 'local' ? startLocal() : window.lumo!.tsLocal('stop')),
        ),
      );
    }
    if (isLocal()) {
      const status = note('Запускаю вбудований TorrServer…');
      const show = (st: LocalTsStatus) => {
        status.textContent = st.running ? `✓ Працює: ${st.version} · 127.0.0.1:${st.port} · лише на цьому Mac` : '✗ ' + (st.error || 'Не запущено');
      };
      startLocal().then(show);
      out.push(status);
      out.push(
        choiceRow(
          'Кеш',
          'tsCacheMB',
          [
            { id: '128', label: '128 МБ' },
            { id: '256', label: '256 МБ' },
            { id: '512', label: '512 МБ' },
            { id: '1024', label: '1 ГБ' },
          ],
          () => void startLocal().then(show),
        ),
      );
      out.push(testRow('Перевірити TorrServer', echo));
      out.push(
        actionRow('Перезапустити', async () => {
          status.textContent = 'Перезапускаю…';
          show(await window.lumo!.tsLocal('restart', { cacheMB: +settings().tsCacheMB || 0 }));
        }),
      );
    } else {
      out.push(textRow('Адреса', 'tsUrl', { placeholder: 'напр. 192.168.1.10:8090' }));
      out.push(textRow('Логін (якщо є)', 'tsUser', { placeholder: 'без авторизації' }));
      out.push(textRow('Пароль', 'tsPass', { secret: true, placeholder: '—' }));
      out.push(testRow('Перевірити TorrServer', echo));
    }

    out.push(sub('Віддалений конфіг'));
    out.push(textRow('Адреса конфігу (JSON)', 'configUrl', { placeholder: 'не вказано' }));
    const at = remoteUpdatedAt();
    out.push(
      actionRow('Оновити зараз', async (set) => {
        set('Завантажую…');
        try {
          const r = await refreshRemote();
          toast(r.changed.length ? `✓ Оновлено: ${r.changed.join(', ')}` : '✓ Конфіг актуальний, змін немає', 5000);
          redraw();
        } catch (e: any) {
          toast('✗ ' + (e?.message || e), 6000);
          set('');
        }
      }, at ? date(at) : 'ще не завантажувався'),
    );
    out.push(
      actionRow('Скинути мої зміни', () => {
        if (!window.confirm('Скинути всі зміни, зроблені на цьому пристрої, і повернути стандартні / віддалені значення?')) return;
        resetUserSettings();
        toast('Зміни скинуто');
        redraw();
      }),
    );
    return out;
  }

  const SECTIONS: Record<Cat, () => HTMLElement[]> = { general, watch, sync, update, servers };

  /* ---------------- drawing ---------------- */

  function drawCats() {
    cats.replaceChildren(
      ...CATS.map((c) =>
        h(
          'div',
          {
            f: true,
            class: 'set-cat' + (c.id === cat ? ' active' : ''),
            'data-cat': c.id,
            onclick: () => open(c.id, true),
          },
          h('span', { class: 'set-cat-icon' }, c.icon),
          h('span', null, c.label),
          h('span', { class: 'set-chev' }, '›'),
        ),
      ),
    );
  }

  function drawPane() {
    const back = touch()
      ? h('div', { f: true, class: 'set-back', onclick: () => closePhone() }, '‹ Усі налаштування')
      : null;
    pane.replaceChildren(...(back ? [back] : []), h('h2', null, CATS.find((c) => c.id === cat)!.label), ...SECTIONS[cat]());
  }

  /** `byUser`: chosen (click / OK) rather than just moved onto with the remote. */
  function open(id: Cat, byUser: boolean) {
    const changed = id !== cat;
    cat = lastCat = id;
    if (changed) {
      cats.querySelectorAll('.set-cat').forEach((e) => e.classList.toggle('active', e.getAttribute('data-cat') === id));
      drawPane();
      pane.scrollTop = 0;
    }
    if (touch() && byUser) {
      opened = true;
      split.classList.add('opened');
      if (!changed) drawPane();
      content.scrollTop = 0;
    } else if (byUser && !touch()) {
      // OK / click on a section: go into it
      const first = focusables(pane)[0];
      if (first) focusEl(first);
    }
  }

  function closePhone() {
    opened = false;
    split.classList.remove('opened');
    const c = cats.querySelector<HTMLElement>(`[data-cat="${cat}"]`);
    if (c) focusEl(c);
  }

  /** Redraw the open section, the focus stays on the same row. */
  function redraw() {
    const list = focusables(pane);
    const idx = list.indexOf(document.activeElement as HTMLElement);
    const top = pane.scrollTop;
    drawPane();
    pane.scrollTop = top;
    keepFocus(idx);
  }
  let wantIdx = -1;
  function keepFocus(idx = wantIdx) {
    wantIdx = idx;
    if (idx < 0) return;
    const after = focusables(pane);
    if (after[idx]) focusEl(after[idx]);
  }

  // remote: moving onto a section shows it at once. Watched through the `focused` mark (nav.ts sets it),
  // not focus events: those don't come while the window itself isn't focused.
  new MutationObserver(() => {
    if (touch()) return;
    const id = cats.querySelector('.set-cat.focused')?.getAttribute('data-cat') as Cat | null;
    if (id && id !== cat) open(id, false);
  }).observe(cats, { subtree: true, attributes: true, attributeFilter: ['class'] });
  pane.addEventListener('focusin', () => (wantIdx = -1));

  drawCats();
  drawPane();
  if (touch() && opened) split.classList.add('opened');

  return {
    el,
    onBack: () => {
      if (touch() && opened) {
        closePhone();
        return true;
      }
      return false;
    },
  };
}
