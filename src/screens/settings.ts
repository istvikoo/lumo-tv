import { h, toast } from '../ui/dom';
import { withMenu, menuMoved, resetMenu } from '../ui/layout';
import { textField, selectField, chips, type SelectItem } from '../ui/field';
import { settings, saveSettings, sourceOf, resetUserSettings, unsetSetting, type Settings, type ParserType } from '../store';
import { tmdb } from '../api/tmdb';
import { knownTrackers, loadTrackers, testSource } from '../api/parser';
import { echo, isLocal, startLocal } from '../api/torrserver';
import { refreshRemote, remoteUpdatedAt } from '../remote';
import { MAC_PLAYERS, SYSTEM_CHOICE, installedPlayers, type AndroidPlayer } from '../player';
import { isDesktop, isAndroid, applyInputMode, canLocalTs, type LocalTsStatus } from '../platform';
import { focusables, focusEl } from '../nav';
import type { Screen } from '../router';
import { openSection } from './sections';
import { deviceLang, LANGS } from '../defaults';
import { autoJoin, syncConfigured, syncOn, syncNow, startPairing, approve, devices, removeDevice, forget, lastSync, deviceName } from '../sync';
import { askText } from '../ui/modal';
import { HttpError } from '../api/http';
import { available, canUpdate, checkUpdate, installUpdate, lastCheck } from '../update';

const SOURCE_LABEL = { user: 'змінено вручну', remote: 'віддалено', default: '' } as const;

export function settingsScreen(): Screen {
  const content = h('div', { class: 'page settings' });
  const el = withMenu('settings', content);
  let closeList: (() => void) | null = null; // a list that is open now

  /** Rebuild after a change, keeping focus on the same control. */
  const rerender = () => {
    const list = focusables(el);
    const idx = list.indexOf(document.activeElement as HTMLElement);
    const scroll = content.scrollTop;
    content.innerHTML = '';
    build();
    content.scrollTop = scroll;
    const after = focusables(el);
    if (idx >= 0 && after[idx]) focusEl(after[idx]);
  };

  const source = (key: keyof Settings) => {
    const s = SOURCE_LABEL[sourceOf(key)];
    return s ? h('span', { class: 'src ' + sourceOf(key) }, s) : null;
  };

  const field = (label: string, key: keyof Settings, extra: { placeholder?: string; secret?: boolean } = {}) => {
    const f = textField({
      label,
      value: () => String(settings()[key] ?? ''),
      onChange: (v) => {
        saveSettings({ [key]: v } as Partial<Settings>);
        rerender();
      },
      ...extra,
    });
    const src = source(key);
    if (src) f.appendChild(src);
    return f;
  };

  const choice = <T extends string>(
    label: string,
    key: keyof Settings,
    items: { id: T; label: string }[],
    after?: () => void,
  ) =>
    h(
      'div',
      { class: 'setting-row' },
      h('span', { class: 'field-label' }, label),
      chips<T>(items, () => settings()[key] as T, (v) => {
        saveSettings({ [key]: v } as Partial<Settings>);
        after?.();
        rerender();
      }),
      source(key),
    );

  /** «Мова»: «Авто» = the device's language if Lumo has it, else English (the default; a gist value wins). */
  const langChoice = () => {
    const names: Record<string, string> = { 'uk-UA': 'Українська', 'ru-RU': 'Русский', 'en-US': 'English' };
    const auto = deviceLang();
    return h(
      'div',
      { class: 'setting-row' },
      h('span', { class: 'field-label' }, 'Мова'),
      chips<string>(
        [{ id: 'auto', label: `Авто · ${names[auto]}` }, ...LANGS.map((id) => ({ id, label: names[id] }))],
        () => (sourceOf('lang') === 'default' ? 'auto' : settings().lang),
        (v) => {
          if (v === 'auto') unsetSetting('lang');
          else saveSettings({ lang: v });
          rerender();
        },
      ),
      sourceOf('lang') === 'default' ? null : source('lang'),
    );
  };

  /** Trackers of the sources that are set up, like the filter in the torrent search. */
  const trackerSelect = () => {
    const items = (names: string[]): SelectItem[] => {
      const cur = settings().pickTracker.trim();
      const list = names.slice();
      // set by hand (gist, lumo) or not in the list yet
      if (cur && cur !== 'any' && !list.some((x) => x.toLowerCase() === cur.toLowerCase())) list.unshift(cur);
      return [{ id: 'any', label: 'Будь-який' }, ...list.map((x) => ({ id: x, label: x }))];
    };
    const { el: box, field: f } = selectField({
      label: 'Бажаний трекер',
      value: () => {
        const cur = settings().pickTracker.trim() || 'any';
        return knownTrackers().find((x) => x.toLowerCase() === cur.toLowerCase()) || cur;
      },
      items: () => items(knownTrackers()),
      load: async () => {
        const r = await loadTrackers();
        return { items: items(r.list), note: r.failed.length ? 'Не відповіло: ' + r.failed.join(', ') : '' };
      },
      onSelect: (id) => {
        saveSettings({ pickTracker: id });
        rerender();
      },
      onOpen: (close) => (closeList = close),
    });
    const src = source('pickTracker');
    if (src) f.appendChild(src);
    return box;
  };

  const testBtn = (label: string, fn: () => Promise<string>) => {
    const btn = h('button', { f: true, class: 'btn small' }, label);
    btn.onclick = async () => {
      btn.textContent = 'Перевіряю…';
      try {
        toast('✓ ' + (await fn()), 4000);
      } catch (e: any) {
        toast('✗ ' + (e?.message || e), 6000);
      }
      btn.textContent = label;
    };
    return btn;
  };

  /** «Оновлення»: version, a newer GitHub release with its notes, check / install buttons. */
  function updateBlock() {
    content.appendChild(h('h2', null, 'Оновлення'));
    const rel = available();
    const checked = lastCheck();
    content.appendChild(
      h(
        'p',
        { class: 'muted' },
        `Lumo ${__APP_VERSION__}`,
        canUpdate
          ? rel
            ? ` · доступна ${rel.version}`
            : checked
              ? ` · найновіша (перевірено ${new Date(checked).toLocaleString('uk-UA')})`
              : ''
          : ' · оновлення встановлюється вручну',
      ),
    );
    if (!canUpdate) return;
    if (rel?.notes) {
      const lines = rel.notes.split('\n').filter((l) => l.trim()).slice(0, 8);
      content.appendChild(h('div', { class: 'muted update-notes' }, ...lines.map((l) => h('div', null, l.replace(/^[-*]\s*/, '• ')))));
    }
    const checkBtn = h('button', { f: true, class: 'btn small' }, 'Перевірити');
    checkBtn.onclick = async () => {
      checkBtn.textContent = 'Перевіряю…';
      try {
        const r = await checkUpdate();
        toast(r ? `Доступна версія ${r.version}` : '✓ Встановлено найновішу версію');
        rerender();
      } catch (e: any) {
        toast('✗ ' + (e?.message || e), 6000);
        checkBtn.textContent = 'Перевірити';
      }
    };
    const buttons: HTMLElement[] = [];
    if (rel) {
      const label = `⬇ Оновити до ${rel.version}`;
      const goBtn = h('button', { f: true, class: 'btn small' }, label);
      let busy = false;
      goBtn.onclick = async () => {
        if (busy) return;
        busy = true;
        goBtn.textContent = 'Завантажую…';
        try {
          await installUpdate(rel, (pct) => (goBtn.textContent = `Завантажую… ${pct}%`));
          goBtn.textContent = isDesktop ? 'Перезапускаю…' : label;
        } catch (e: any) {
          toast('✗ ' + (e?.message || e), 8000);
          goBtn.textContent = label;
        }
        busy = false;
      };
      buttons.push(goBtn);
    }
    buttons.push(checkBtn);
    content.appendChild(h('div', { class: 'buttons' }, ...buttons));
  }

  /** Only the players installed on this device, and the system's own choice. */
  function playersBlock(): HTMLElement {
    const box = h('div', { class: 'setting-row' }, h('p', { class: 'muted' }, 'Шукаю встановлені плеєри…'));
    const draw = (list: AndroidPlayer[]) => {
      const cur = settings().playerPkg.trim();
      const gone = !!cur && !list.some((p) => p.pkg === cur);
      const all = [SYSTEM_CHOICE, ...list];
      box.innerHTML = '';
      box.appendChild(
        chips(
          all.map((p) => ({ id: p.pkg, label: p.name })),
          () => (gone ? '' : cur),
          (pkg) => {
            saveSettings({ playerPkg: pkg });
            rerender();
          },
        ),
      );
      box.appendChild(
        h(
          'p',
          { class: 'muted' },
          gone
            ? 'Вибраного раніше плеєра на цьому пристрої немає, тому Android пропонує вибір. Вибери один зі списку.'
            : list.length
              ? 'Лише ті, що встановлені тут; вибраний відкривається одразу. Vimu каже Lumo, скільки переглянуто (для ✓ і «Продовжити»), інші можуть мовчати.'
              : 'Android не знайшов жодного відеоплеєра: встанови, наприклад, Vimu або VLC.',
        ),
      );
    };
    installedPlayers(true).then(draw);
    return box;
  }

  /** «Синхронізація»: one account for all the user's devices (sync.ts). */
  let pairing: { code: string; first: boolean } | null = null;
  let stopPairing = false;
  function syncBlock() {
    content.appendChild(h('h2', null, 'Синхронізація'));
    if (!syncConfigured()) {
      content.appendChild(h('p', { class: 'muted' }, 'Сервер синхронізації не вказано.'));
      content.appendChild(field('Адреса сервера', 'syncUrl', { placeholder: 'https://…' }));
      return;
    }
    if (pairing) {
      content.appendChild(h('div', { class: 'sync-code' }, pairing.code.replace(/(\d{3})(\d{3})/, '$1 $2')));
      content.appendChild(
        h(
          'p',
          { class: 'muted' },
          pairing.first
            ? 'Це перший пристрій: код підтверджується на сервері. Чекаю…'
            : 'Введи цей код на пристрої, де синхронізація вже увімкнена: Налаштування → Синхронізація → «Додати пристрій». Чекаю…',
        ),
      );
      const cancel = h('button', { f: true, class: 'btn small' }, 'Скасувати');
      cancel.onclick = () => {
        stopPairing = true;
        pairing = null;
        rerender();
      };
      content.appendChild(h('div', { class: 'buttons' }, cancel));
      return;
    }
    if (!syncOn()) {
      content.appendChild(
        h('p', { class: 'muted' }, 'Закладки, історія, прогрес, галочки і стеження будуть однакові на всіх твоїх пристроях.'),
      );
      const go = h('button', { f: true, class: 'btn small' }, 'Підключити цей пристрій');
      go.onclick = async () => {
        go.textContent = 'Зачекай…';
        localStorage.removeItem('sync-off');
        // the gist has the account key: no code needed
        if (await autoJoin()) {
          toast('✓ Синхронізацію увімкнено');
          rerender();
          return;
        }
        try {
          const p = await startPairing();
          pairing = { code: p.code, first: p.first };
          stopPairing = false;
          rerender();
          const ok = await p.wait(() => stopPairing);
          pairing = null;
          if (ok) toast('✓ Синхронізацію увімкнено');
          else if (!stopPairing) toast('Код більше не дійсний, спробуй ще раз', 5000);
          rerender();
        } catch (e: any) {
          toast('✗ ' + (e?.message || e), 6000);
          go.textContent = 'Підключити цей пристрій';
        }
      };
      content.appendChild(h('div', { class: 'buttons' }, go));
      return;
    }
    const at = lastSync();
    content.appendChild(
      h(
        'p',
        { class: 'muted' },
        `Увімкнено · ${deviceName() || 'цей пристрій'}`,
        at ? ` · синхронізовано ${new Date(at).toLocaleString('uk-UA')}` : '',
      ),
    );
    const now = h('button', { f: true, class: 'btn small' }, 'Синхронізувати');
    now.onclick = async () => {
      now.textContent = 'Синхронізую…';
      try {
        const changed = await syncNow();
        toast(changed.length ? '✓ Отримано зміни з інших пристроїв' : '✓ Усе вже однакове');
        rerender();
      } catch (e: any) {
        toast('✗ ' + (e?.message || e), 6000);
        now.textContent = 'Синхронізувати';
        if (!syncOn()) rerender();
      }
    };
    const add = h('button', { f: true, class: 'btn small' }, 'Додати пристрій');
    add.onclick = async () => {
      const code = isAndroid ? window.prompt('Код з нового пристрою', '') : await askText('Код з нового пристрою', '');
      if (!code || !code.trim()) return;
      try {
        const r = await approve(code);
        toast(`✓ Додано: ${r.name}`);
        listOpen = true;
        rerender();
      } catch (e: any) {
        toast(e instanceof HttpError && e.status === 404 ? 'Такого коду немає або він застарів' : '✗ ' + (e?.message || e), 6000);
      }
    };
    const list = h('button', { f: true, class: 'btn small' }, listOpen ? 'Сховати пристрої' : 'Пристрої');
    list.onclick = () => {
      listOpen = !listOpen;
      rerender();
    };
    const off = h('button', { f: true, class: 'btn small' }, 'Вимкнути тут');
    off.onclick = () => {
      if (!window.confirm('Вимкнути синхронізацію на цьому пристрої? Усе, що тут є, залишиться.')) return;
      forget(true);
      toast('Синхронізацію вимкнено на цьому пристрої');
      rerender();
    };
    content.appendChild(h('div', { class: 'buttons' }, now, add, list, off));
    if (listOpen) {
      const box = h('div', { class: 'sync-devices' }, h('p', { class: 'muted' }, 'Завантажую…'));
      content.appendChild(box);
      devices()
        .then((ds) => {
          box.replaceChildren(
            ...ds.map((d) => {
              const seen = d.seen ? new Date(d.seen).toLocaleString('uk-UA') : 'ще не заходив';
              const row = h('div', { class: 'sync-device' }, h('span', null, d.name + (d.me ? ' (цей)' : '')), h('span', { class: 'muted' }, seen));
              if (!d.me) {
                const rm = h('button', { f: true, class: 'btn small' }, 'Відв’язати');
                rm.onclick = async () => {
                  if (!window.confirm(`Відв’язати «${d.name}»? Він більше не синхронізуватиметься.`)) return;
                  try {
                    await removeDevice(d.id);
                    toast('Відв’язано: ' + d.name);
                    rerender();
                  } catch (e: any) {
                    toast('✗ ' + (e?.message || e), 6000);
                  }
                };
                row.appendChild(rm);
              }
              return row;
            }),
          );
        })
        .catch((e) => box.replaceChildren(h('p', { class: 'muted' }, '✗ ' + (e?.message || e))));
    }
  }
  let listOpen = false;

  function build() {
    const at = remoteUpdatedAt();

    content.appendChild(h('h1', null, 'Налаштування'));
    updateBlock();
    syncBlock();

    if (!isDesktop) {
      content.appendChild(h('h2', null, 'Керування'));
      content.appendChild(
        choice(
          'Режим',
          'inputMode',
          [
            { id: 'auto', label: 'Авто' },
            { id: 'remote', label: 'Пульт' },
            { id: 'touch', label: 'Сенсор' },
          ],
          applyInputMode,
        ),
      );
      content.appendChild(
        h('p', { class: 'muted' }, '«Авто»: на телевізорі пульт, на телефоні й планшеті сенсор.'),
      );
    }

    content.appendChild(h('h2', null, 'Меню'));
    content.appendChild(
      h('p', { class: 'muted' }, 'Щоб перемістити розділ, утримуй на ньому OK, переміщуй кнопками ↑ ↓ і натисни OK.'),
    );
    if (menuMoved())
      content.appendChild(
        h(
          'div',
          { class: 'buttons' },
          h(
            'button',
            {
              f: true,
              class: 'btn small',
              onclick: () => {
                resetMenu();
                openSection('settings');
                toast('Повернуто стандартний порядок');
              },
            },
            'Повернути стандартний порядок',
          ),
        ),
      );

    content.appendChild(h('h2', null, 'Каталог (TMDB)'));
    content.appendChild(field('Ключ TMDB (v3 або токен v4)', 'tmdbKey', { secret: true, placeholder: 'не вказано' }));
    content.appendChild(field('API адреса (для проксі)', 'tmdbApi'));
    content.appendChild(field('Адреса картинок', 'tmdbImg'));
    content.appendChild(langChoice());
    content.appendChild(
      h('div', { class: 'buttons' }, testBtn('Перевірити TMDB', async () => {
        await tmdb('/configuration');
        return 'TMDB працює';
      })),
    );

    content.appendChild(h('h2', null, 'Парсер торрентів'));
    content.appendChild(
      choice<ParserType>('Тип', 'parserType', [
        { id: 'prowlarr', label: 'Prowlarr' },
        { id: 'jackett', label: 'Jackett' },
      ]),
    );
    content.appendChild(field('Адреса', 'parserUrl', { placeholder: 'напр. 192.168.1.10:9696' }));
    content.appendChild(field('API ключ', 'parserKey', { secret: true, placeholder: 'не вказано' }));
    content.appendChild(h('div', { class: 'buttons' }, testBtn('Перевірити парсер', () => testSource('main'))));

    content.appendChild(h('h2', null, 'Додаткове джерело (Jackett API)'));
    content.appendChild(
      choice('Увімкнено', 'src2On', [
        { id: '1', label: 'Так' },
        { id: '0', label: 'Ні' },
      ]),
    );
    content.appendChild(field('Адреса', 'src2Url', { placeholder: 'напр. https://jac.red' }));
    content.appendChild(field('API ключ (якщо треба)', 'src2Key', { secret: true, placeholder: 'без ключа' }));
    content.appendChild(h('div', { class: 'buttons' }, testBtn('Перевірити джерело', () => testSource('extra'))));

    content.appendChild(h('h2', null, 'Якість на постерах'));
    content.appendChild(
      choice('Показувати для фільмів', 'posterQuality', [
        { id: '1', label: 'Так' },
        { id: '0', label: 'Ні' },
      ]),
    );
    content.appendChild(
      h(
        'p',
        { class: 'muted' },
        'Найкраща знайдена якість: 4K, FHD, HD або SD. TC, TS і CAM — записи з кінотеатру. ' +
          'Позначка з’являється після відкриття фільму або пошуку його торрентів. Додаткових запитів немає.',
      ),
    );

    content.appendChild(h('h2', null, 'Автопідбір роздачі'));
    content.appendChild(
      choice('Шукати одразу', 'autoPick', [
        { id: '1', label: 'Так' },
        { id: '0', label: 'Ні' },
      ]),
    );
    if (settings().autoPick === '1') {
      content.appendChild(
        choice('Якість (обов’язково)', 'pickQuality', [
          { id: '1080p', label: '1080p' },
          { id: '4K', label: '4K' },
          { id: '720p', label: '720p' },
          { id: 'any', label: 'Будь-яка' },
        ]),
      );
      content.appendChild(trackerSelect());
      content.appendChild(
        choice('Бажаний кодек', 'pickCodec', [
          { id: 'hevc', label: 'H.265' },
          { id: 'avc', label: 'H.264' },
          { id: 'any', label: 'Будь-який' },
        ]),
      );
    }
    content.appendChild(
      h(
        'p',
        { class: 'muted' },
        'Коли відкриваєш тайтл, Lumo сам шукає роздачу: з’являються кнопки серій, а для фільму — «Дивитися». ' +
          'Інша якість не підходить; трекер важливіший за кодек. У TorrServer роздача додається лише після натискання.',
      ),
    );

    content.appendChild(h('h2', null, 'TorrServer'));
    if (canLocalTs()) {
      content.appendChild(
        choice(
          'Режим',
          'tsMode',
          [
            { id: 'remote', label: 'Віддалений' },
            { id: 'local', label: 'Вбудований' },
          ],
          // switching: start the built-in one right away, or stop it
          () => void (settings().tsMode === 'local' ? startLocal() : window.lumo!.tsLocal('stop')),
        ),
      );
    }
    if (isLocal()) {
      const status = h('p', { class: 'muted ts-status' }, 'Запускаю вбудований TorrServer…');
      const show = (st: LocalTsStatus) => {
        status.textContent = st.running
          ? `✓ Працює: ${st.version} · 127.0.0.1:${st.port} · лише на цьому Mac`
          : '✗ ' + (st.error || 'Не запущено');
        status.classList.toggle('ok', st.running);
      };
      startLocal().then(show);
      content.appendChild(status);
      content.appendChild(
        choice(
          'Кеш',
          'tsCacheMB',
          [
            { id: '128', label: '128 МБ' },
            { id: '256', label: '256 МБ' },
            { id: '512', label: '512 МБ' },
            { id: '1024', label: '1 ГБ' },
          ],
          () => void startLocal().then(show), // applied to the running server
        ),
      );
      const restart = h('button', { f: true, class: 'btn small' }, 'Перезапустити');
      restart.onclick = async () => {
        status.textContent = 'Перезапускаю…';
        show(await window.lumo!.tsLocal('restart', { cacheMB: +settings().tsCacheMB || 0 }));
      };
      content.appendChild(h('div', { class: 'buttons' }, testBtn('Перевірити TorrServer', echo), restart));
      content.appendChild(
        h(
          'p',
          { class: 'muted' },
          'Торренти качаються напряму на цей комп’ютер (без VPS). Сервер працює, поки відкритий Lumo. TorrServer MatriX — github.com/YouROK/TorrServer (GPL-3.0).',
        ),
      );
    } else {
      content.appendChild(field('Адреса', 'tsUrl', { placeholder: 'напр. 192.168.1.10:8090' }));
      content.appendChild(field('Логін (якщо є)', 'tsUser', { placeholder: 'без авторизації' }));
      content.appendChild(field('Пароль', 'tsPass', { secret: true, placeholder: '—' }));
      content.appendChild(h('div', { class: 'buttons' }, testBtn('Перевірити TorrServer', echo)));
    }

    content.appendChild(h('h2', null, 'Зовнішній плеєр'));
    if (isDesktop) {
      content.appendChild(
        choice(
          'Плеєр на Mac',
          'desktopPlayer',
          MAC_PLAYERS.map((p) => ({ id: p.id, label: p.name })),
        ),
      );
      content.appendChild(
        h('p', { class: 'muted' }, '«Авто» бере перший встановлений: IINA → VLC → Infuse → mpv.'),
      );
    } else if (isAndroid) {
      content.appendChild(playersBlock());
    }

    content.appendChild(h('h2', null, 'Віддалений конфіг'));
    content.appendChild(field('Адреса конфігу (JSON)', 'configUrl', { placeholder: 'не вказано' }));
    content.appendChild(
      h(
        'p',
        { class: 'muted' },
        at ? 'Останнє оновлення: ' + new Date(at).toLocaleString('uk-UA') : 'Ще не завантажувався.',
        ' Оновлюється при кожному запуску.',
      ),
    );
    const refreshBtn = h('button', { f: true, class: 'btn small' }, 'Оновити зараз');
    refreshBtn.onclick = async () => {
      refreshBtn.textContent = 'Завантажую…';
      try {
        const r = await refreshRemote();
        toast(r.changed.length ? `✓ Оновлено: ${r.changed.join(', ')}` : '✓ Конфіг актуальний, змін немає', 5000);
        rerender();
      } catch (e: any) {
        toast('✗ ' + (e?.message || e), 6000);
        refreshBtn.textContent = 'Оновити зараз';
      }
    };
    const resetBtn = h('button', { f: true, class: 'btn small' }, 'Скинути мої зміни');
    resetBtn.onclick = () => {
      if (!window.confirm('Скинути всі зміни, зроблені на ТВ, і повернути стандартні / віддалені значення?')) return;
      resetUserSettings();
      toast('Зміни скинуто');
      rerender();
    };
    content.appendChild(h('div', { class: 'buttons' }, refreshBtn, resetBtn));
  }

  build();
  return {
    el,
    onBack: () => {
      if (!closeList) return false;
      closeList();
      return true;
    },
  };
}
