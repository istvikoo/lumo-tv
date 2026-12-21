import { statsAvailable, statsEnabled, setStats } from '../telemetry';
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
import { SYSTEM_CHOICE, installedPlayers } from '../player';
import { isDesktop, isAndroid, isWindows, applyInputMode, canLocalTs, type LocalTsStatus } from '../platform';
import { focusables, focusEl } from '../nav';
import type { Screen } from '../router';
import { openSection } from './sections';
import { deviceLang, LANGS } from '../defaults';
import { syncConfigured, syncOn, syncNow, lastSync, account, otherAccount, signedIn, signOut, backupAt, restoreBackup } from '../sync';
import { fbSignIn, fbSignUp, fbResetPassword, fbMessage, fbSignOut, tvPairing, type FbAuth } from '../fb';
import { qrSvg } from '../ui/qr';
import { links, refreshLinks, walletUri, copyText } from '../links';
import { askText, askChoice } from '../ui/modal';
import { available, canUpdate, checkUpdate, installUpdate, lastCheck } from '../update';
import { t, locale, refreshLang } from '../i18n';

import { layout, catalogIds } from '../homeconfig';
import { homeRows } from '../api/tmdb';
import { applyPerformance, economy } from '../performance';

import { parseProxyUrl, proxyConfig, saveProxy, sealPassword, validateProxy, type ProxyConfig } from '../proxy';
import { checkAniList } from '../api/anilist';

type Cat = 'proxy' | 'home' | 'general' | 'watch' | 'sync' | 'update' | 'servers' | 'about';
const CATS: { id: Cat; label: string; icon: string }[] = [
  { id: 'general', label: t('Загальне'), icon: '⚙' },
  { id: 'home', label: t('Головна сторінка'), icon: '⌂' },
  { id: 'watch', label: t('Перегляд'), icon: '▶' },
  { id: 'sync', label: t('Синхронізація'), icon: '⇅' },
  { id: 'update', label: t('Оновлення'), icon: '⬇' },
  { id: 'servers', label: t('Сервери і ключі'), icon: '☰' },
  { id: 'proxy', label: t('Проксі'), icon: '⇄' },
  { id: 'about', label: t('Про Lumo'), icon: '♥' },
];

const SOURCE_LABEL = { user: t('змінено'), remote: t('з конфігу'), default: '' } as const;
const LANG_NAMES: Record<string, string> = { 'uk-UA': t('Українська'), 'ru-RU': t('Русский'), 'en-US': 'English' };
const date = (t: number) => new Date(t).toLocaleString(locale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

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
  const content = h('div', { class: 'page settings' }, h('h1', null, t('Налаштування')), split);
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

  /** `line`: a thin line above, to part the blocks (Про Lumo) */
  const sub = (text: string, line = false) => h('div', { class: 'set-sub' + (line ? ' line' : '') }, text);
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
    return row(label, on ? t('Так') : t('Ні'), () => {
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

  let checks = new AbortController();
  const testRow = (label: string, fn: (signal: AbortSignal) => Promise<string>) =>
    actionRow(label, async (set) => {
      const { signal } = checks;
      set(t('Перевіряю…'));
      try {
        const msg = await fn(signal);
        if (signal.aborted) return;
        set('✓');
        toast('✓ ' + msg, 4000);
      } catch (e: any) {
        if (signal.aborted) return;
        set('✗');
        toast('✗ ' + (e?.message || e), 6000);
      }
    });

  /* ---------------- sections ---------------- */

  function home(): HTMLElement[] {
    const { ids, off } = layout(settings().homeLayout);
    const labels: Record<string, string> = { updates: t('Оновлення'), history: t('Історія'), similar: t('Рекомендації') };
    catalogIds.forEach((key, i) => labels[key] = homeRows[i].title);
    return [
      choiceRow(t('Постерів у ряді'), 'homeLimit', [
        { id: '0', label: t('Авто') }, ...['5', '10', '15', '20'].map(id => ({ id, label: id })),
      ]),
      note(t('Вибери ряд, щоб перемістити або приховати його. Залиш видимим хоча б один ряд каталогу.')),
      ...ids.map((key, i) => row(labels[key], off.has(key) ? t('Приховано') : String(i + 1), async () => {
        const choices = [];
        if (off.has(key) || !catalogIds.includes(key) || catalogIds.some(x => x !== key && !off.has(x)))
          choices.push({ id: 'toggle', label: off.has(key) ? t('Показати') : t('Приховати') });
        if (i) choices.push({ id: 'up', label: t('↑ Вище') });
        if (i < ids.length - 1) choices.push({ id: 'down', label: t('↓ Нижче') });
        const action = await askChoice(labels[key], choices);
        if (!action) return;
        if (action === 'toggle') off.has(key) ? off.delete(key) : off.add(key);
        else ids.splice(i + (action === 'up' ? -1 : 1), 0, ...ids.splice(i, 1));
        saveSettings({ homeLayout: ids.join(',') + '|' + [...off].join(',') });
        redraw();
        keepFocus(1 + ids.indexOf(key));
      })),
      row(t('Відновити стандартні ряди'), '', () => {
        saveSettings({ homeLayout: '', homeLimit: '0' });
        redraw();
      }, { action: true }),
    ];
  }

  function general(): HTMLElement[] {
    const out: HTMLElement[] = [];
    if (!isDesktop) {
      out.push(
        choiceRow(
          t('Керування'),
          'inputMode',
          [
            { id: 'auto', label: t('Авто') },
            { id: 'remote', label: t('Пульт') },
            { id: 'touch', label: t('Сенсор') },
          ],
          applyInputMode,
        ),
      );
    }
    const auto = deviceLang();
    const langCur = sourceOf('lang') === 'default' ? 'auto' : settings().lang;
    out.push(
      row(t('Мова'), langCur === 'auto' ? t('Авто · {0}', LANG_NAMES[auto]) : LANG_NAMES[langCur] || langCur, async () => {
        const v = await askChoice(t('Мова'), [{ id: 'auto', label: t('Авто · {0}', LANG_NAMES[auto]) }, ...LANGS.map((id) => ({ id, label: LANG_NAMES[id] }))], langCur);
        if (v === null || v === langCur) return;
        if (v === 'auto') unsetSetting('lang');
        else saveSettings({ lang: v });
        // the interface too (0.29.0): its texts are made when modules load, so Lumo starts again, back here
        refreshLang();
        sessionStorage.setItem('lumo-open', 'settings');
        location.reload();
      }, { key: sourceOf('lang') === 'default' ? undefined : 'lang' }),
    );
    out.push(note(t('Мова інтерфейсу й каталогу. «Авто» — мова пристрою (українська, російська або англійська, інакше англійська). Lumo перезапуститься.')));
    out.push(choiceRow(t('Продуктивність'), 'performanceMode', [
      { id: 'auto', label: t('Авто') }, { id: 'quality', label: t('Максимальна якість') },
      { id: 'eco', label: t('Економний режим') },
    ], applyPerformance));
    out.push(note(economy() ? t('Менші постери, без анімацій, кольорового фону й попереднього завантаження.') :
      t('Повна якість постерів. «Авто» зменшує навантаження на слабких пристроях.')));
    out.push(toggleRow(t('Якість на постерах фільмів'), 'posterQuality'));
    out.push(note(t('Позначки 4K, FHD, HD, SD — найкраща знайдена роздача; TC, TS, CAM — запис з кінотеатру. Додаткових запитів немає.')));
    if (!economy() && !document.documentElement.classList.contains('m-touch')) {
      out.push(toggleRow(t('Фон у колір постера'), 'posterTint'));
      out.push(note(t('Зупинись на постері — за секунду фон набуде його кольору.')));
    }
    out.push(sub(t('Меню')));
    if (menuMoved())
      out.push(
        actionRow(t('Повернути стандартний порядок'), () => {
          resetMenu();
          lastCat = cat;
          openSection('settings');
          toast(t('Повернуто стандартний порядок'));
        }),
      );
    out.push(note(t('Щоб перемістити розділ меню, утримуй на ньому OK, переміщуй ↑ ↓ і натисни OK.')));
    if (statsAvailable) {
      out.push(sub(t('Приватність')));
      out.push(row(t('Надсилати статистику'), statsEnabled() ? t('Так') : t('Ні'), () => {
        setStats(!statsEnabled());
        redraw();
      }));
      out.push(note(t('Lumo надсилає стабільний код пристрою, кількість запусків, версію, платформу, мову, розмір екрана та кількість ядер. Історія переглядів і пошук залишаються поза звітом. Вимкнення зупиняє звіти й скидає лічильники. Код зберігається при повторному ввімкненні.')));
    }
    return out;
  }

  function watch(): HTMLElement[] {
    const out: HTMLElement[] = [];
    if (isDesktop) {
      out.push(desktopPlayerRow());
      out.push(
        note(
          isWindows
            ? t('«Авто» бере перший встановлений: VLC → PotPlayer → MPC-HC → MPC-BE → mpv.')
            : t('«Авто» бере перший встановлений: IINA → VLC → Infuse → mpv.'),
        ),
      );
    } else if (isAndroid) {
      out.push(playerRow());
    }
    out.push(
      choiceRow(t('Вважати переглянутим після'), 'watchedPercent',
        [50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100].map((n) => ({ id: String(n), label: `${n} %` })),
      ),
    );
    out.push(sub(t('Автопідбір роздачі')));
    out.push(toggleRow(t('Шукати роздачу одразу'), 'autoPick'));
    if (settings().autoPick === '1') {
      out.push(
        choiceRow(t('Якість (обов’язково)'), 'pickQuality', [
          { id: '1080p', label: '1080p' },
          { id: '4K', label: '4K' },
          { id: '720p', label: '720p' },
          { id: 'any', label: t('Будь-яка') },
        ]),
      );
      out.push(trackerRow());
      out.push(
        choiceRow(t('Бажаний кодек'), 'pickCodec', [
          { id: 'hevc', label: 'H.265' },
          { id: 'avc', label: 'H.264' },
          { id: 'any', label: t('Будь-який') },
        ]),
      );
    }
    out.push(note(t('Відкриваєш тайтл — Lumo сам шукає роздачу: кнопки серій або «Дивитися». Трекер важливіший за кодек. У TorrServer роздача додається лише після натискання.')));
    return out;
  }

  /** Mac / Windows: the players this computer has (the main process looks for them), and «Авто». */
  function desktopPlayerRow(): HTMLElement {
    const cur = settings().desktopPlayer.trim();
    const r = row(t('Плеєр'), cur ? '…' : t('Авто'), async () => {
      const list = (await window.lumo!.players()).filter((p) => p.installed);
      const now = settings().desktopPlayer.trim();
      const v = await askChoice(t('Плеєр'), [{ id: '', label: t('Авто') }, ...list.map((p) => ({ id: p.id, label: p.name }))], now);
      if (v === null || v === now) return;
      saveSettings({ desktopPlayer: v });
      redraw();
    }, { key: 'desktopPlayer' });
    const val = r.querySelector('.set-val') as HTMLElement;
    if (cur)
      window.lumo!.players().then((all) => {
        const p = all.find((x) => x.id === cur);
        val.textContent = p ? (p.installed ? p.name : t('{0} — не встановлено', p.name)) : t('Авто');
      });
    return r;
  }

  /** Android: only the players installed here, and the system's own choice. */
  function playerRow(): HTMLElement {
    const cur = settings().playerPkg.trim();
    const r = row(t('Плеєр'), '…', async () => {
      const list = await installedPlayers(true);
      const now = settings().playerPkg.trim();
      const gone = !!now && !list.some((p) => p.pkg === now);
      const v = await askChoice(t('Плеєр'), [SYSTEM_CHOICE, ...list].map((p) => ({ id: p.pkg, label: p.name })), gone ? '' : now);
      if (v === null || v === now) return;
      saveSettings({ playerPkg: v });
      redraw();
    }, { key: 'playerPkg' });
    const val = r.querySelector('.set-val') as HTMLElement;
    const n = note(t('Вибраний відкривається одразу. Lumo Player і Vimu повідомляють, скільки переглянуто (для ✓ і «Продовжити»), інші можуть мовчати.'));
    installedPlayers(true).then((list) => {
      const p = list.find((x) => x.pkg === cur);
      if (!cur) val.textContent = SYSTEM_CHOICE.name;
      else if (p) val.textContent = p.name;
      else {
        val.textContent = SYSTEM_CHOICE.name;
        n.textContent = t('Вибраного раніше плеєра тут немає, тому Android пропонує вибір. Вибери один зі списку.');
      }
      if (!list.length) n.textContent = t('Android не знайшов жодного відеоплеєра: встанови, наприклад, Vimu або VLC.');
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
      return [{ id: 'any', label: t('Будь-який') }, ...list.map((x) => ({ id: x, label: x }))];
    };
    const cur = settings().pickTracker.trim() || 'any';
    const shown = cur === 'any' ? t('Будь-який') : knownTrackers().find((x) => x.toLowerCase() === cur.toLowerCase()) || cur;
    const r = row(t('Бажаний трекер'), shown, async () => {
      val.textContent = t('Оновлюю список…');
      const ctrl = new AbortController();
      const { signal } = checks;
      const cancel = () => ctrl.abort();
      signal.addEventListener('abort', cancel);
      let timer: ReturnType<typeof setTimeout>;
      const expired = new Promise<null>(resolve => {
        timer = setTimeout(() => { cancel(); resolve(null); }, 4000);
      });
      let list = items(knownTrackers());
      try {
        const res = await Promise.race([loadTrackers(ctrl.signal), expired]);
        if (res && !ctrl.signal.aborted) {
          list = items(res.list);
          if (res.failed.length) toast(t('Не відповіло: ') + res.failed.join(', '), 4000);
        }
      } catch {
        /* the known list is enough */
      } finally {
        clearTimeout(timer!);
        signal.removeEventListener('abort', cancel);
      }
      if (signal.aborted) return;
      val.textContent = shown;
      const now = settings().pickTracker.trim() || 'any';
      const match = list.find((x) => x.id.toLowerCase() === now.toLowerCase())?.id || now;
      const v = await askChoice(t('Бажаний трекер'), list, match);
      if (v === null || v === match) return;
      saveSettings({ pickTracker: v });
      redraw();
    }, { key: 'pickTracker' });
    const val = r.querySelector('.set-val') as HTMLElement;
    return r;
  }

  /* --- sync (Firebase, 0.27.0) --- */
  let pairing: { url: string; code: string } | null = null;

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
        t('На цьому пристрої вже є закладки й історія іншого акаунта'),
        [
          { id: 'merge', label: t('Об’єднати з цим акаунтом') },
          { id: 'wipe', label: t('Прибрати їх з цього пристрою') },
        ],
        'merge',
      );
      if (v === null) {
        fbSignOut();
        toast(t('Вхід скасовано'));
        return;
      }
      wipe = v === 'wipe';
    }
    try {
      await signedIn(a, wipe);
    } catch (e) {
      // Sign-in may have succeeded even if the first sync failed.
      redraw();
      throw e;
    }
    toast(wipe ? t('✓ Увійшов: {0}. Прибране можна повернути в Синхронізації', a.email) : t('✓ Увійшов: {0}', a.email), 5000);
  };

  function sync(): HTMLElement[] {
    const out: HTMLElement[] = [];
    if (!syncConfigured()) {
      out.push(note(t('Синхронізацію не налаштовано (немає ключа Firebase у віддаленому конфігу).')));
      return out;
    }
    if (pairing) {
      const box = h('div', { class: 'sync-qr' });
      box.innerHTML = qrSvg(pairing.url);
      out.push(box);
      out.push(note(t('Відскануй телефоном і увійди або створи акаунт на сторінці, що відкриється. Телевізор увійде сам. Код: ') + pairing.code));
      out.push(
        actionRow(t('Скасувати'), () => {
          pairing = null;
          redraw();
        }),
      );
      return out;
    }
    if (!syncOn()) {
      out.push(infoRow(t('Акаунт'), t('не виконано вхід')));
      out.push(
        actionRow(t('Увійти через телефон (QR)'), async () => {
          const p = tvPairing();
          pairing = p;
          redraw();
          const a = await p.wait(() => pairing !== p);
          if (pairing !== p) return;
          pairing = null;
          try {
            if (a) await afterSignIn(a);
            else toast(t('QR-код застарів, спробуй ще раз'), 5000);
          } catch (e) {
            toast('✗ ' + fbMessage(e), 6000);
          }
          redraw();
        }),
      );
      out.push(
        actionRow(t('Увійти поштою і паролем'), async (set) => {
          const email = await ask(t('Пошта'));
          if (!email) return;
          const pass = await ask(t('Пароль'), true);
          if (!pass) return;
          set(t('Входжу…'));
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
        actionRow(t('Створити акаунт'), async (set) => {
          const email = await ask(t('Пошта (для входу і відновлення пароля)'));
          if (!email) return;
          const pass = await ask(t('Пароль (щонайменше 6 символів)'), true);
          if (!pass) return;
          const again = await ask(t('Пароль ще раз'), true);
          if (again === null) return;
          if (again !== pass) return void toast(t('Паролі не збігаються'), 5000);
          set(t('Створюю…'));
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
        actionRow(t('Забули пароль'), async () => {
          const email = await ask(t('Пошта акаунта'));
          if (!email) return;
          try {
            await fbResetPassword(email);
            toast(t('Лист для нового пароля надіслано на ') + email, 6000);
          } catch (e) {
            toast('✗ ' + fbMessage(e), 6000);
          }
        }),
      );
      out.push(note(t('Закладки, історія, прогрес, галочки і стеження будуть однакові на всіх пристроях твого акаунта. У кожного свій акаунт.')));
      return out;
    }
    const at = lastSync();
    out.push(infoRow(t('Акаунт'), account()));
    out.push(
      actionRow(t('Синхронізувати зараз'), async (set) => {
        set(t('Синхронізую…'));
        try {
          const changed = await syncNow();
          toast(changed.length ? t('✓ Отримано зміни з інших пристроїв') : t('✓ Усе вже однакове'));
          redraw();
        } catch (e) {
          toast('✗ ' + fbMessage(e), 6000);
          set('');
          if (!syncOn()) redraw();
        }
      }, at ? date(at) : ''),
    );
    out.push(
      actionRow(t('Вийти з акаунта'), () => {
        if (!window.confirm(t('Вийти з акаунта на цьому пристрої? Усе, що тут є, залишиться.'))) return;
        signOut();
        toast(t('Вихід виконано'));
        redraw();
      }),
    );
    if (backupAt())
      out.push(
        actionRow(t('Повернути прибрані при вході дані'), async (set) => {
          if (!window.confirm(t('Повернути закладки, історію й галочки, прибрані при вході? Вони додадуться до цього акаунта.'))) return;
          set(t('Повертаю…'));
          try {
            if (await restoreBackup()) toast(t('✓ Повернуто'));
            redraw();
          } catch (e) {
            toast('✗ ' + fbMessage(e), 6000);
            set('');
            if (!syncOn()) redraw();
          }
        }, date(backupAt())),
      );
    out.push(note(t('Інший пристрій: Налаштування → Синхронізація → увійди тим самим акаунтом. На телевізорі — «Увійти через телефон (QR)».')));
    return out;
  }

  function update(): HTMLElement[] {
    const out: HTMLElement[] = [];
    const rel = available();
    const checked = lastCheck();
    out.push(infoRow(t('Версія'), `Lumo ${__APP_VERSION__}` + (canUpdate ? (rel ? t(' · доступна {0}', rel.version) : checked ? t(' · найновіша') : '') : '')));
    if (!canUpdate) {
      out.push(note(t('Тут оновлення встановлюється вручну.')));
      return out;
    }
    if (rel) {
      const label = t('Оновити до {0}', rel.version);
      out.push(
        actionRow(label, async (set) => {
          set(t('Завантажую…'));
          try {
            await installUpdate(rel, (pct) => set(t('Завантажую… {0}%', pct)));
            set(isDesktop ? t('Перезапускаю…') : '');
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
      actionRow(t('Перевірити'), async (set) => {
        set(t('Перевіряю…'));
        try {
          const r = await checkUpdate();
          toast(r ? t('Доступна версія {0}', r.version) : t('✓ Встановлено найновішу версію'));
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
    out.push(note(t('Зазвичай усе тут приходить з віддаленого конфігу — змінювати не треба.')));

    out.push(sub('TorrServer'));
    if (canLocalTs()) {
      out.push(
        choiceRow(
          t('Режим'),
          'tsMode',
          [
            { id: 'remote', label: t('Віддалений') },
            { id: 'local', label: t('Вбудований') },
          ],
          () => void (settings().tsMode === 'local' ? startLocal() : window.lumo!.tsLocal('stop')),
        ),
      );
    }
    if (isLocal()) {
      const status = note(t('Запускаю вбудований TorrServer…'));
      const show = (st: LocalTsStatus) => {
        status.textContent = st.running ? t('✓ Працює: {0} · 127.0.0.1:{1} · лише на цьому Mac', st.version, st.port) : '✗ ' + (st.error || t('Не запущено'));
      };
      startLocal().then(show);
      out.push(status);
      out.push(
        choiceRow(
          t('Кеш'),
          'tsCacheMB',
          [
            { id: '128', label: t('128 МБ') },
            { id: '256', label: t('256 МБ') },
            { id: '512', label: t('512 МБ') },
            { id: '1024', label: t('1 ГБ') },
          ],
          () => void startLocal().then(show),
        ),
      );
      out.push(testRow(t('Перевірити TorrServer'), echo));
      out.push(
        actionRow(t('Перезапустити'), async () => {
          status.textContent = t('Перезапускаю…');
          show(await window.lumo!.tsLocal('restart', { cacheMB: +settings().tsCacheMB || 0 }));
        }),
      );
    } else {
      out.push(textRow(t('Адреса'), 'tsUrl', { placeholder: t('напр. 192.168.1.10:8090') }));
      out.push(textRow(t('Логін (якщо є)'), 'tsUser', { placeholder: t('без авторизації') }));
      out.push(textRow(t('Пароль'), 'tsPass', { secret: true, placeholder: '—' }));
      out.push(testRow(t('Перевірити TorrServer'), echo));
    }

    out.push(sub(t('Парсер торрентів')));
    out.push(
      choiceRow<ParserType>(t('Тип'), 'parserType', [
        { id: 'prowlarr', label: 'Prowlarr' },
        { id: 'jackett', label: 'Jackett' },
      ]),
    );
    out.push(textRow(t('Адреса'), 'parserUrl', { placeholder: t('напр. 192.168.1.10:9696') }));
    out.push(textRow(t('API ключ'), 'parserKey', { secret: true, placeholder: t('не вказано') }));
    out.push(testRow(t('Перевірити парсер'), signal => testSource('main', signal)));

    out.push(sub(t('Додаткове джерело (Jackett API)')));
    out.push(toggleRow(t('Увімкнено'), 'src2On'));
    out.push(textRow(t('Адреса'), 'src2Url', { placeholder: t('напр. https://jac.red') }));
    out.push(textRow(t('API ключ (якщо треба)'), 'src2Key', { secret: true, placeholder: t('без ключа') }));
    out.push(testRow(t('Перевірити джерело'), signal => testSource('extra', signal)));

    out.push(sub(t('Віддалений конфіг')));
    out.push(textRow(t('Адреса конфігу (JSON)'), 'configUrl', { placeholder: t('не вказано') }));
    const at = remoteUpdatedAt();
    out.push(
      actionRow(t('Оновити зараз'), async (set) => {
        set(t('Завантажую…'));
        try {
          const r = await refreshRemote();
          toast(r.changed.length ? t('✓ Оновлено: {0}', r.changed.join(', ')) : t('✓ Конфіг актуальний, змін немає'), 5000);
          redraw();
        } catch (e: any) {
          toast('✗ ' + (e?.message || e), 6000);
          set('');
        }
      }, at ? date(at) : t('ще не завантажувався')),
    );
    out.push(
      actionRow(t('Скинути мої зміни'), () => {
        if (!window.confirm(t('Скинути всі зміни, зроблені на цьому пристрої, і повернути стандартні / віддалені значення?'))) return;
        resetUserSettings();
        applyPerformance();
        toast(t('Зміни скинуто'));
        redraw();
      }),
    );

    out.push(sub(t('Каталог (TMDB)')));
    out.push(textRow(t('Ключ TMDB'), 'tmdbKey', { secret: true, placeholder: t('не вказано') }));
    out.push(textRow(t('API адреса (для проксі)'), 'tmdbApi'));
    out.push(textRow(t('Адреса картинок'), 'tmdbImg'));
    out.push(testRow(t('Перевірити TMDB'), async () => {
      await tmdb('/configuration');
      return t('TMDB працює');
    }));
    return out;
  }

  /* --- about (0.31.0): version, support by crypto (QR + address, copy), project links, TMDB / AniList --- */
  let linksAsked = false;
  let coinOpen = '';
  function about(): HTMLElement[] {
    const out: HTMLElement[] = [];
    if (!linksAsked) {
      linksAsked = true;
      refreshLinks().then(() => cat === 'about' && redraw());
    }
    const L = links();
    const remote = document.documentElement.classList.contains('m-remote');
    out.push(note(t('Я роблю Lumo у вільний час — безкоштовно і без реклами. Якщо він став тобі корисним, підтримка допоможе розвивати його далі. Дякую!')));
    if (L.support.length) {
      out.push(sub(t('Підтримати розробника'), true));
      const icon: Record<string, string> = { btc: '₿', eth: 'Ξ' };
      // phone: two coin buttons side by side, a tap shows that coin's QR (0.31.0, the user's choice)
      const touch = document.documentElement.classList.contains('m-touch');
      if (touch)
        out.push(
          h(
            'div',
            { class: 'coin-pick' },
            L.support.map((w) =>
              h(
                'button',
                {
                  f: true,
                  class: 'coin-btn' + (w.id === coinOpen ? ' on' : ''),
                  onclick: () => {
                    coinOpen = coinOpen === w.id ? '' : w.id;
                    redraw();
                  },
                },
                h('span', { class: 'coin-icon' }, icon[w.id] || '●'),
                h('span', null, w.name),
              ),
            ),
          ),
        );
      out.push(
        h(
          'div',
          { class: 'support-grid' },
          L.support.filter((w) => !touch || w.id === coinOpen).map((w) =>
            h(
              'div',
              { class: 'support-card' },
              h('b', null, (icon[w.id] ? icon[w.id] + ' ' : '') + w.name),
              h('div', { class: 'sync-qr support-qr', html: qrSvg(walletUri(w)) }),
              h('code', { class: 'support-addr' }, w.address),
              w.id === 'eth' ? h('span', { class: 'muted' }, t('Ця адреса однакова в Ethereum та інших EVM-мережах.')) : null,
              remote
                ? null
                : h(
                    'button',
                    {
                      f: true,
                      class: 'btn small',
                      onclick: async () =>
                        toast((await copyText(w.address)) ? t('✓ Адресу скопійовано') : t('Не вдалося скопіювати — перепиши з екрана'), 4000),
                    },
                    t('Копіювати'),
                  ),
            ),
          ),
        ),
      );
      out.push(note((remote ? t('Відскануй гаманцем на телефоні.') : t('Відскануй гаманцем або скопіюй адресу.')) + ' ' + t('Перевір перші й останні символи адреси перед надсиланням.')));
    }
    out.push(sub(t('Проєкт'), true));
    out.push(infoRow(t('Версія'), `Lumo ${__APP_VERSION__}`));
    const link = (label: string, url: string) =>
      isDesktop ? actionRow(label, () => void window.open(url, '_blank'), url.replace(/^https?:\/\//, '')) : infoRow(label, url.replace(/^https?:\/\//, ''));
    if (L.github) out.push(link(t('Код і всі версії (GitHub)'), L.github));
    if (L.forum) out.push(link(t('Тема на 4PDA'), L.forum));
    out.push(note(t('Дані каталогу — TMDB і AniList.') + ' This product uses the TMDB API but is not endorsed or certified by TMDB.'));
    return out;
  }

  function proxy(): HTMLElement[] {
    const p = proxyConfig();
    const update = (patch: Partial<ProxyConfig>) => {
      const next = { ...p, ...patch };
      if (patch.enabled) {
        try { validateProxy(next); }
        catch (e) { return toast((e as Error).message); }
      }
      if (p.secret && ['host', 'port', 'type', 'user'].some(k => p[k as keyof ProxyConfig] !== next[k as keyof ProxyConfig])
          && patch.secret === undefined) {
        next.secret = '';
        toast(t('Введи пароль повторно після зміни сервера або логіна.'));
      }
      saveProxy(next);
      redraw();
    };
    const toggle = (label: string, key: 'enabled' | 'parser' | 'catalog') =>
      row(label, p[key] ? t('Так') : t('Ні'), () => update({ [key]: !p[key] }));
    const field = (label: string, key: 'host' | 'port' | 'user') =>
      row(label, p[key] || '—', async () => {
        const input = isAndroid ? window.prompt(label, p[key]) : await askText(label, p[key]);
        if (input === null) return;
        const value = input.trim();
        if (key === 'host' && value.includes('://')) {
          try { update(await parseProxyUrl(value)); }
          catch (e) { toast((e as Error).message); }
          return;
        }
        try {
          validateProxy({ ...p, host: p.host || 'localhost', secret: '', [key]: value });
          update({ [key]: value });
        } catch (e) { toast((e as Error).message); }
      });
    const check = (label: string, fn: (signal: AbortSignal) => Promise<unknown>) => testRow(label, async signal => {
      const start = Date.now();
      await fn(signal);
      return label + ' · ' + t('{0} мс', Date.now() - start);
    });
    const out = [
      toggle(t('Використовувати проксі'), 'enabled'),
      row(t('Тип проксі'), p.type.toUpperCase(), async () => {
        const type = await askChoice(t('Тип проксі'), (['socks5', 'socks4', 'http'] as const)
          .map(id => ({ id, label: id.toUpperCase() })), p.type);
        if (type) update({ type });
      }),
      field(t('Адреса проксі'), 'host'),
      note(t('Введи домен або IPv4. Можна вставити повну адресу, наприклад socks5://host:1080.')),
      field(t('Порт'), 'port'),
      field(p.type === 'socks4' ? 'User ID' : t('Логін'), 'user'),
    ];
    if (p.type !== 'socks4') out.push(row(t('Пароль'), p.secret ? '••••••' : '—', async () => {
      const password = await askText(t('Пароль'), '', true);
      if (password === null) return;
      if (password && !p.user) return toast(t('Вкажи логін проксі'));
      try {
        validateProxy(p);
        update({ secret: await sealPassword(password, p) });
      } catch (e) { toast((e as Error).message); }
    }));
    out.push(sub(t('Через проксі')), toggle(t('Парсери'), 'parser'), toggle('TMDB / AniList', 'catalog'),
      note(t('Каталог включає постери й фон, навіть із власним ключем TMDB. Проксі діє лише на цьому пристрої.')));
    if (p.enabled && !p.catalog && !p.parser) out.push(note(t('Вибери хоча б одну категорію трафіку.')));
    if (p.enabled && p.parser) out.push(note(t('Усі парсери, включно з локальними, мають бути доступні з проксі.')));
    if (p.enabled && (p.parser || p.catalog)) {
      out.push(sub(t('Перевірити підключення')));
      if (p.catalog) out.push(
        check(t('Перевірити TMDB'), () => tmdb('/configuration', {}, undefined, true)),
        check(t('Перевірити AniList'), checkAniList),
      );
      if (p.parser) {
        if (settings().parserUrl) out.push(check(t('Перевірити парсер'), signal => testSource('main', signal)));
        if (settings().src2On === '1' && settings().src2Url)
          out.push(check(t('Перевірити джерело'), signal => testSource('extra', signal)));
      }
    }
    return out;
  }

  const SECTIONS: Record<Cat, () => HTMLElement[]> = { general, home, watch, sync, update, servers, proxy, about };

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
    checks.abort();
    checks = new AbortController();
    const back = touch()
      ? h('div', { f: true, class: 'set-back', onclick: () => closePhone() }, t('‹ Усі налаштування'))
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
    checks.abort();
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
    destroy: () => { checks.abort(); pairing = null; },
    onBack: () => {
      if (touch() && opened) {
        closePhone();
        return true;
      }
      return false;
    },
  };
}
