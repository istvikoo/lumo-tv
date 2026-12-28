import base64
import hmac
import json
import os
import re
import socket
import sqlite3
import threading
import time
from contextlib import closing
from html import escape
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl, urlencode, urlsplit

DB = os.getenv("STATS_DB", "/data/stats.db")
DAY = 86400
FIELDS = {"id", "seq", "launches", "platform", "lang", "version", "width", "height", "cores"}


def init(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS installs(
            id TEXT PRIMARY KEY, seq INTEGER, launches INTEGER, platform TEXT, lang TEXT,
            version TEXT, width INTEGER, height INTEGER, cores INTEGER, first INTEGER, last INTEGER);
        CREATE TABLE IF NOT EXISTS daily(
            day INTEGER, id TEXT, version TEXT, platform TEXT, PRIMARY KEY(day,id));
    """)


def save(db, data, now):
    if not isinstance(data, dict) or data.keys() != FIELDS:
        raise ValueError
    if not (re.fullmatch('[0-9A-HJKMNP-TV-Z]{8}|[a-f0-9]{32}', data['id'])
            and re.fullmatch(r'\d{1,4}(?:\.\d{1,4}){2}', data['version'], re.ASCII)
            and data['platform'] in ('android-touch', 'android-tv', 'windows', 'macos')
            and data['lang'] in ('en', 'uk', 'ru')):
        raise ValueError
    for key, low, high in [('seq', 1, 2**53-1), ('launches', 1, 10**9), ('width', 1, 65535),
                           ('height', 1, 65535), ('cores', 0, 1024)]:
        if type(data[key]) is not int or not low <= data[key] <= high:
            raise ValueError
    day = now // DAY
    with db:
        changed = db.execute("""
            INSERT INTO installs VALUES(:id,:seq,:launches,:platform,:lang,:version,:width,:height,:cores,:now,:now)
            ON CONFLICT(id) DO UPDATE SET seq=:seq, launches=:launches, platform=:platform,
                lang=:lang, version=:version, width=:width, height=:height, cores=:cores, last=:now
            WHERE :seq > installs.seq
        """, dict(data, now=now))
        if not changed.rowcount:
            return
        db.execute("INSERT OR REPLACE INTO daily VALUES(?,?,?,?)",
                   (day, data['id'], data['version'], data['platform']))
        db.execute("DELETE FROM daily WHERE day < ?", (day - 29,))
        db.execute("DELETE FROM installs WHERE last < ?", (now - 90 * DAY,))


PLATFORMS = {'android-tv': ('Android TV', '#3987e5'), 'android-touch': ('Android', '#199e70'),
             'windows': ('Windows', '#c98500'), 'macos': ('macOS', '#9085e9')}
# Column: title and default order. A leading minus means descending.
SORTS = {'id': ('ID', 'id'), 'platform': ('Платформа', 'platform'), 'version': ('Версія', '-version'),
         'lang': ('Мова', 'lang'), 'launches': ('Запуски', '-launches'), 'last': ('Останній звіт', '-last')}
LANGS = {'uk': 'Українська', 'ru': 'Російська', 'en': 'Англійська'}
# Drawn once and reused. Emoji flags are not used: Windows shows them as letters.
ICONS = """<svg width="0" height="0" style="position:absolute" aria-hidden="true">
<symbol id="android-touch" viewBox="0 0 24 24"><path fill="currentColor" d="M17.6 9.48l1.84-3.18c.16-.31.04-.69-.26-.85-.29-.15-.65-.06-.83.22l-1.88 3.24c-2.86-1.21-6.08-1.21-8.94 0L5.65 5.67c-.19-.29-.58-.38-.87-.2-.28.18-.37.54-.22.83L6.4 9.48C3.3 11.25 1.28 14.44 1 18h22c-.28-3.56-2.3-6.75-5.4-8.52zM7 15.25c-.69 0-1.25-.56-1.25-1.25s.56-1.25 1.25-1.25 1.25.56 1.25 1.25-.56 1.25-1.25 1.25zm10 0c-.69 0-1.25-.56-1.25-1.25s.56-1.25 1.25-1.25 1.25.56 1.25 1.25-.56 1.25-1.25 1.25z"/></symbol>
<symbol id="android-tv" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" d="M2 4h20v13H2zM8 21h8"/>
<path fill="currentColor" transform="translate(5.5 4) scale(.54)" d="M17.6 9.48l1.84-3.18c.16-.31.04-.69-.26-.85-.29-.15-.65-.06-.83.22l-1.88 3.24c-2.86-1.21-6.08-1.21-8.94 0L5.65 5.67c-.19-.29-.58-.38-.87-.2-.28.18-.37.54-.22.83L6.4 9.48C3.3 11.25 1.28 14.44 1 18h22c-.28-3.56-2.3-6.75-5.4-8.52zM7 15.25c-.69 0-1.25-.56-1.25-1.25s.56-1.25 1.25-1.25 1.25.56 1.25 1.25-.56 1.25-1.25 1.25zm10 0c-.69 0-1.25-.56-1.25-1.25s.56-1.25 1.25-1.25 1.25.56 1.25 1.25-.56 1.25-1.25 1.25z"/></symbol>
<symbol id="windows" viewBox="0 0 24 24"><path fill="currentColor" d="M2 2h9.5v9.5H2zM12.5 2H22v9.5h-9.5zM2 12.5h9.5V22H2zM12.5 12.5H22V22h-9.5z"/></symbol>
<symbol id="macos" viewBox="0 0 384 512"><path fill="currentColor" d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z"/></symbol>
<symbol id="uk" viewBox="0 0 3 2"><path fill="#0057b7" d="M0 0h3v1H0z"/><path fill="#ffd700" d="M0 1h3v1H0z"/></symbol>
<symbol id="ru" viewBox="0 0 9 6"><path fill="#fff" d="M0 0h9v2H0z"/><path fill="#0039a6" d="M0 2h9v2H0z"/><path fill="#d52b1e" d="M0 4h9v2H0z"/></symbol>
<symbol id="en" viewBox="0 0 60 40"><path fill="#012169" d="M0 0h60v40H0z"/><path stroke="#fff" stroke-width="8" d="M0 0l60 40M60 0L0 40"/>
<path stroke="#c8102e" stroke-width="3" d="M0 0l60 40M60 0L0 40"/><path stroke="#fff" stroke-width="12" d="M30 0v40M0 20h60"/>
<path stroke="#c8102e" stroke-width="7" d="M30 0v40M0 20h60"/></symbol></svg>"""
STYLE = """
*{box-sizing:border-box}
body{background:#10141e;color:#edf1fc;font:16px system-ui;margin:32px auto;padding:0 16px;max-width:1160px}
a{color:inherit}p,small,th,dt{color:#a7b6d2}small{font-size:14px}
h1,h2,h3,p,dl,dd{margin:0}h1{font-size:28px;margin-bottom:8px}h2{font-size:19px;margin-bottom:16px}h3{font-size:16px;margin:0 0 8px}
section,article{background:#1a2131;border-radius:14px;padding:16px}section{margin-top:16px}
.cards,.cols{display:grid;gap:16px;margin-top:16px}.cards{grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
.cols{gap:24px 40px;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))}.cols section{margin:0}body>.cols{gap:16px}
article strong{display:block;font-size:32px}
.legend{display:flex;flex-wrap:wrap;gap:4px 16px;margin-bottom:16px}
.dot{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px}
.chart{display:grid;grid-template-columns:repeat(30,1fr);height:200px;border:solid #30394c;border-width:1px 0}
.day{display:flex;align-items:end;justify-content:center;padding:0 1px}.day:hover{background:#30394c}
.stack{display:flex;flex-direction:column;gap:2px;width:100%;max-width:24px;border-radius:4px 4px 0 0;overflow:hidden}
.stack i{min-height:1px}
.axis{display:grid;grid-template-columns:repeat(30,1fr);height:24px;margin-top:4px}
.axis small{display:flex;justify-content:center;width:0;justify-self:center;white-space:nowrap}
.bar{display:grid;grid-template-columns:130px 1fr 90px;gap:12px;align-items:center;margin:8px 0}
.bar b{height:10px;border-radius:0 4px 4px 0;min-width:2px}.bar span:last-child{text-align:right}
.icon{width:22px;height:22px;vertical-align:middle}.flag{width:24px;height:16px;border-radius:3px;vertical-align:middle}
.icon+span,.flag+span{margin-left:8px;vertical-align:middle}
summary{cursor:pointer}.more{padding:12px 0;border-top:1px solid #30394c}#devices p{margin-bottom:12px}.scroll{overflow:auto}
table{width:100%;text-align:left;white-space:nowrap;border-collapse:collapse}
td,th{padding:8px;border-bottom:1px solid #30394c}
nav{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}
nav a{padding:6px 12px;border:1px solid #30394c;border-radius:99px;text-decoration:none}
nav a[aria-current]{background:#edf1fc;color:#10141e}
.device{border-top:1px solid #30394c}
.heads a{color:#a7b6d2;text-decoration:none;display:inline-block;padding:8px 0}.heads a:hover,.heads a[aria-current]{color:#edf1fc}
.device summary,.heads{display:grid;grid-template-columns:1.1fr 1.2fr .8fr 1.1fr 1fr 1.1fr;gap:4px 12px;padding:12px 0}
.device dl{display:flex;flex-wrap:wrap;gap:8px 32px;padding-bottom:12px}
@media(max-width:700px){
body{margin:16px auto;padding:0 12px}h1{font-size:22px;margin-bottom:4px}h2{font-size:18px;margin-bottom:12px}
section,article{padding:14px}section{margin-top:12px}
.cards{grid-template-columns:1fr 1fr;gap:10px}article:first-child{grid-column:1/-1}article strong{font-size:28px}
.chart{height:160px}.bar{grid-template-columns:122px 1fr 80px;gap:8px}
/* One swipeable line each for filters and sorting; the selected chip comes first so it is never off screen. */
nav,.heads{display:flex;flex-wrap:nowrap;gap:8px;overflow-x:auto;margin:0 -14px 8px;padding:0 14px;scrollbar-width:none}
nav a,.heads a{display:flex;align-items:center;min-height:44px;padding:0 14px;white-space:nowrap}
nav a[aria-current],.heads span:has([aria-current]){order:-1}
.heads a{border:1px dashed #30394c;border-radius:99px}.heads a[aria-current]{border:1px solid #a7b6d2}
.device summary{display:flex;flex-wrap:wrap;gap:4px 12px}
.device summary span{order:2;display:flex;align-items:center;color:#a7b6d2;font-size:14px}
.device summary span:first-child{order:0;flex:0 0 calc(100% - 122px);color:#edf1fc;font-size:16px}
.device summary span:last-child{order:1;flex:0 0 110px;justify-content:end}
.device dl{display:grid;grid-template-columns:1fr 1fr}}
"""


def ago(seconds):
    if seconds < 60:
        return 'щойно'
    for size, unit in [(DAY, 'дн'), (3600, 'год'), (60, 'хв')]:
        if seconds >= size:
            return f'{seconds // size} {unit} тому'


def icon(key, text=False):
    if key in LANGS:
        name, look = LANGS[key], 'class="flag"'
    else:
        name, look = PLATFORMS[key][0], f'class="icon" style="color:{PLATFORMS[key][1]}"'
    if text:
        return f'<svg {look} aria-hidden="true"><use href="#{key}"/></svg><span>{name}</span>'
    return f'<svg {look} role="img" aria-label="{name}"><title>{name}</title><use href="#{key}"/></svg>'


def bars(rows, total):
    # Labels are HTML.
    return ''.join(f'<div class="bar"><span>{label}</span><b style="width:{n / total * 100:.1f}%;background:{color}"></b>'
                   f'<span>{n} · {n / total:.0%}</span></div>' for label, n, color in rows)


def activity(db, today):
    days = {today - i: {} for i in range(29, -1, -1)}
    for day, platform, n in db.execute('SELECT day,platform,count(*) FROM daily WHERE day>=? GROUP BY day,platform', (today-29,)):
        if day in days:
            days[day][platform] = n
    top = max(sum(counts.values()) for counts in days.values())
    chart = axis = rows = ''
    for i, (day, counts) in enumerate(days.items()):
        date, total = time.strftime('%d.%m', time.gmtime(day * DAY)), sum(counts.values())
        tip = f'{date}: {total}' + ''.join(f'\n{name}: {counts[key]}' for key, (name, _) in PLATFORMS.items() if key in counts)
        stack = ''.join(f'<i style="flex:{counts[key]};background:{color}"></i>'
                        for key, (_, color) in PLATFORMS.items() if key in counts)
        chart += f'<div class="day" title="{tip}">' + (
            f'<div class="stack" style="height:{total / top * 100:.1f}%">{stack}</div>' if total else '') + '</div>'
        axis += f'<small>{date if i % 7 == 1 else ""}</small>'
        rows = f'<tr><td>{date}<td>{total}' + ''.join(f'<td>{counts.get(key, 0)}' for key in PLATFORMS) + '</tr>' + rows
    legend = ''.join(f'<span><i class="dot" style="background:{color}"></i>{name}</span>' for name, color in PLATFORMS.values())
    heads = ''.join(f'<th>{name}</th>' for name, _ in PLATFORMS.values())
    return f"""<section><h2>Активні пристрої за 30 днів</h2><div class="legend">{legend}</div>
    <small>Максимум за день: {top}</small><div class="chart" aria-hidden="true">{chart}</div><div class="axis" aria-hidden="true">{axis}</div>
    <details><summary>Таблиця за днями</summary><div class="scroll"><table><tr><th>Дата</th><th>Разом</th>{heads}</tr>{rows}</table></div></details></section>"""


def breakdown(db, now):
    platforms, langs = {}, {}
    for platform, version, lang, n in db.execute(
            'SELECT platform,version,lang,count(*) FROM installs WHERE last>=? GROUP BY 1,2,3', (now-30*DAY,)):
        versions = platforms.setdefault(platform, {})
        versions[version] = versions.get(version, 0) + n
        langs[lang] = langs.get(lang, 0) + n
    total = sum(langs.values())
    if not total:
        return ''
    updates, latest = '', 0
    for key, (_, color) in PLATFORMS.items():
        if key not in platforms:
            continue
        versions = sorted(platforms[key].items(), key=lambda x: version_key(x[0]), reverse=True)
        latest += versions[0][1]
        rows = [(escape(version), n, color if i == 0 else '#5b6b8c') for i, (version, n) in enumerate(versions[:5])]
        if versions[5:]:
            rows.append(('Старіші', sum(n for _, n in versions[5:]), '#5b6b8c'))
        updates += f'<div><h3>{icon(key, True)}</h3>{bars(rows, sum(platforms[key].values()))}</div>'
    split = bars([(icon(key, True), sum(platforms[key].values()), color) for key, (_, color) in PLATFORMS.items() if key in platforms], total)
    speech = bars([(icon(key, True), n, '#a7b6d2') for key, n in sorted(langs.items(), key=lambda x: -x[1])], total)
    return f"""<section><h2>Оновлення: {latest / total:.0%} на найновішій версії</h2>
    <p>Найновіша версія визначається окремо для кожної платформи. Пристрої за 30 діб: {total}.</p><div class="cols">{updates}</div></section>
    <div class="cols"><section><h2>Платформи за 30 діб</h2>{split}</section><section><h2>Мови за 30 діб</h2>{speech}</section></div>"""


def version_key(version):
    return ''.join(part.zfill(4) for part in version.split('.'))


def devices(db, now, platform, version, sort):
    known = db.execute('SELECT DISTINCT platform,version FROM installs WHERE last>=?', (now-90*DAY,)).fetchall()
    versions = sorted({v for _, v in known}, key=version_key, reverse=True)
    platform = platform if platform in PLATFORMS else ''
    version = version if version in versions else ''
    column = sort.removeprefix('-')
    if column not in SORTS:
        column, sort = 'last', '-last'
    descending = sort.startswith('-')
    db.create_function('version_key', 1, version_key, deterministic=True)
    order = ('version_key(version)' if column == 'version' else column) + (' DESC' if descending else '')

    def links(title, options, selected, href):
        return f'<nav aria-label="{title}">' + ''.join(
            f'<a href="/stats?{escape(urlencode(href(key)))}#devices"{" aria-current=true" if key == selected else ""}>{icon(key, True) if key in PLATFORMS else escape(name)}</a>'
            for key, name in options) + '</nav>'

    page = '<section id="devices"><h2>Пристрої за 90 діб</h2>'
    page += links('Платформа', [('', 'Усі платформи')] + [(k, name) for k, (name, _) in PLATFORMS.items()], platform,
                  lambda key: {'p': key, 'v': version, 's': sort})
    page += links('Версія', [('', 'Усі версії')] + [(v, v) for v in versions], version, lambda key: {'p': platform, 'v': key, 's': sort})
    where, args = "last>=? AND ? IN ('',platform) AND ? IN ('',version)", (now-90*DAY, platform, version)
    total = db.execute(f'SELECT count(*) FROM installs WHERE {where}', args).fetchone()[0]
    page += f'<p>Показано {min(total, 100)} із {total}. Натисніть на назву колонки, щоб сортувати, або на рядок, щоб побачити деталі.</p><div class="heads">'
    for key, (title, default) in SORTS.items():
        target = (key if descending else '-' + key) if key == column else default
        arrow = (' ↓' if descending else ' ↑') if key == column else ''
        href = escape(urlencode({'p': platform, 'v': version, 's': target}))
        page += f'<span><a href="/stats?{href}#devices"{" aria-current=true" if arrow else ""}>{title}{arrow}</a></span>'
    page += '</div>'
    for i, (id, name, ver, lang, width, height, cores, launches, first, last) in enumerate(db.execute(f"""
            SELECT substr(id,1,4)||'-'||substr(id,5,4),platform,version,lang,width,height,cores,launches,first,last
            FROM installs WHERE {where} ORDER BY {order}, last DESC LIMIT 100""", args)):
        if i == 20:
            page += f'<details><summary class="more">Показати ще {min(total, 100) - 20}</summary>'
        first, seen = (time.strftime('%d.%m.%Y %H:%M', time.gmtime(t)) for t in (first, last))
        page += f"""<details class="device"><summary><span>{escape(id)}</span><span>{icon(name)}</span><span>{escape(ver)}</span>
        <span>{icon(lang)}</span><span>Запуски: {launches}</span><span>{ago(now - last)}</span></summary>
        <dl><div><dt>Платформа</dt><dd>{PLATFORMS[name][0]}</dd></div><div><dt>Мова</dt><dd>{LANGS[lang]}</dd></div>
        <div><dt>Екран, CSS px</dt><dd>{width}×{height}</dd></div><div><dt>Ядра</dt><dd>{cores or 'невідомо'}</dd></div>
        <div><dt>Перший звіт, UTC</dt><dd>{first}</dd></div><div><dt>Останній звіт, UTC</dt><dd>{seen}</dd></div></dl></details>"""
    return page + ('</details>' if total > 20 else '') + '</section>'


def dashboard(db, now, platform='', version='', sort=''):
    today = now // DAY

    def one(sql, *args):
        return db.execute(sql, args).fetchone()[0]

    def unique(start, end):
        return one('SELECT count(DISTINCT id) FROM daily WHERE day>=? AND day<?', start, end)

    # Compare full days only: today is still incomplete.
    history = today - (one('SELECT min(day) FROM daily') or today)
    week, before = unique(today-7, today), unique(today-14, today-7)
    average = one('SELECT count(*) FROM daily WHERE day>=? AND day<?', today-7, today) / (min(history, 7) or 1)
    change = f'{(week - before) / before:+.0%} до попередніх 7' if history >= 14 and before else 'ще немає з чим порівняти'
    page = f"""<!doctype html><html lang="uk"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>Lumo · Статистика</title><style>{STYLE}</style>{ICONS}
    <h1>Lumo · Статистика</h1><p>Унікальні пристрої за часом отримання звітів. Дні за UTC.</p><div class="cards">"""
    for label, count, note in [
            ('Усього', one('SELECT count(*) FROM installs WHERE last>=?', now-90*DAY), 'пристрої за 90 діб'),
            # Active clients report every 30 minutes, so allow for a late report.
            ('Зараз', one('SELECT count(*) FROM installs WHERE last>=?', now-35*60), 'звіт за останні 35 хв'),
            ('Сьогодні', unique(today, today+1), f'у середньому {average:.0f} на день за 7 днів' if history else 'ще немає з чим порівняти'),
            ('7 повних днів', week, change),
            ('Нові за 7 діб', one('SELECT count(*) FROM installs WHERE first>=?', now-7*DAY),
             f"сьогодні: {one('SELECT count(*) FROM installs WHERE first>=?', today*DAY)}")]:
        page += f'<article>{label}<strong>{count}</strong><small>{note}</small></article>'
    return page + '</div>' + activity(db, today) + breakdown(db, now) + devices(db, now, platform, version, sort) + '</html>'


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, body=""):
        self.send_response(status)
        if status == 401:
            self.send_header("WWW-Authenticate", 'Basic realm="Lumo"')
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'")
        if self.path == "/stats/report":
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Methods", "POST")
        self.end_headers()
        self.wfile.write(body.encode())

    def do_OPTIONS(self):
        self.reply(204 if self.path == "/stats/report" else 404)

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path not in ("/stats", "/stats/"):
            return self.reply(404)
        if not hmac.compare_digest(self.headers.get("Authorization", "").encode(), AUTH):
            return self.reply(401)
        query = dict(parse_qsl(url.query))
        with closing(sqlite3.connect(DB)) as db:
            self.reply(200, dashboard(db, int(time.time()), query.get('p', ''), query.get('v', ''), query.get('s', '')))

    def do_POST(self):
        if self.path != "/stats/report":
            return self.reply(404)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 1024 or self.headers.get_content_type() != "application/json":
                return self.reply(400)
            data = json.loads(self.rfile.read(length))
            with closing(sqlite3.connect(DB)) as db:
                save(db, data, int(time.time()))
        except (ValueError, TypeError, RecursionError):
            return self.reply(400)
        self.reply(204)


class Server(ThreadingHTTPServer):
    # Global write budget behind the reverse proxy. No IP addresses required.
    # With the time limit it also bounds the number of threads.
    tokens = 100
    last = time.monotonic()
    limit = 10  # seconds for a whole request, however slowly it arrives

    def process_request(self, request, client_address):
        request.settimeout(5)
        now = time.monotonic()
        self.tokens = min(100, self.tokens + (now - self.last) * 10)
        self.last = now
        if self.tokens < 1:
            request.sendall(b"HTTP/1.0 429 Too Many Requests\r\n\r\n")
            return self.shutdown_request(request)
        self.tokens -= 1
        super().process_request(request, client_address)

    def finish_request(self, request, client_address):
        timer = threading.Timer(self.limit, request.shutdown, [socket.SHUT_RDWR])
        timer.start()
        try:
            super().finish_request(request, client_address)
        finally:
            timer.cancel()


if __name__ == "__main__":
    if not os.getenv("STATS_PASSWORD"):
        raise SystemExit("Set STATS_PASSWORD")
    AUTH = b"Basic " + base64.b64encode(("admin:" + os.environ["STATS_PASSWORD"]).encode())
    with closing(sqlite3.connect(DB)) as db:
        init(db)
    Server(("", 8791), Handler).serve_forever()
