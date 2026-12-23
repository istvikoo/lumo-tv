import base64
import hmac
import json
import os
import re
import sqlite3
import time
from contextlib import closing
from html import escape
from http.server import BaseHTTPRequestHandler, HTTPServer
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
.bar{display:grid;grid-template-columns:110px 1fr 90px;gap:12px;align-items:center;margin:8px 0}
.bar b{height:10px;border-radius:0 4px 4px 0;min-width:2px}.bar span:last-child{text-align:right}
summary{cursor:pointer}.more{padding:12px 0;border-top:1px solid #30394c}#devices p{margin-bottom:12px}.scroll{overflow:auto}
table{width:100%;text-align:left;white-space:nowrap;border-collapse:collapse}
td,th{padding:8px;border-bottom:1px solid #30394c}
nav{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}
nav a{padding:6px 12px;border:1px solid #30394c;border-radius:99px;text-decoration:none}
nav a[aria-current]{background:#edf1fc;color:#10141e}
.device{border-top:1px solid #30394c}
.heads a{color:#a7b6d2;text-decoration:none;display:inline-block;padding:8px 0}.heads a:hover,.heads a[aria-current]{color:#edf1fc}
.locked{display:grid;overflow:hidden}.locked>*{grid-area:1/1}.blur{filter:blur(6px);user-select:none}
.locked a{place-self:center;z-index:1;padding:12px 20px;border-radius:99px;background:#edf1fc;color:#10141e;text-decoration:none;text-align:center}
.device summary,.heads,.row{display:grid;grid-template-columns:1.1fr 1.2fr .8fr 1.1fr 1fr 1.1fr;gap:4px 12px;padding:12px 0}
.device dl{display:flex;flex-wrap:wrap;gap:8px 32px;padding-bottom:12px}
@media(max-width:700px){.device summary,.heads,.row{grid-template-columns:1fr 1fr}.device summary span:nth-child(even),.heads span:nth-child(even){text-align:right}}
"""


def ago(seconds):
    if seconds < 60:
        return 'щойно'
    for size, unit in [(DAY, 'дн'), (3600, 'год'), (60, 'хв')]:
        if seconds >= size:
            return f'{seconds // size} {unit} тому'


def bars(rows, total):
    return ''.join(f'<div class="bar"><span>{escape(label)}</span><b style="width:{n / total * 100:.1f}%;background:{color}"></b>'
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
    for key, (name, color) in PLATFORMS.items():
        if key not in platforms:
            continue
        versions = sorted(platforms[key].items(), key=lambda x: version_key(x[0]), reverse=True)
        latest += versions[0][1]
        rows = [(version, n, color if i == 0 else '#5b6b8c') for i, (version, n) in enumerate(versions[:5])]
        if versions[5:]:
            rows.append(('Старіші', sum(n for _, n in versions[5:]), '#5b6b8c'))
        updates += f'<div><h3>{name}</h3>{bars(rows, sum(platforms[key].values()))}</div>'
    split = bars([(name, sum(platforms[key].values()), color) for key, (name, color) in PLATFORMS.items() if key in platforms], total)
    speech = bars([(LANGS[key], n, '#a7b6d2') for key, n in sorted(langs.items(), key=lambda x: -x[1])], total)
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
            f'<a href="/stats/devices?{escape(urlencode(href(key)))}#devices"{" aria-current=true" if key == selected else ""}>{escape(name)}</a>'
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
        page += f'<span><a href="/stats/devices?{href}#devices"{" aria-current=true" if arrow else ""}>{title}{arrow}</a></span>'
    page += '</div>'
    for i, (id, name, ver, lang, width, height, cores, launches, first, last) in enumerate(db.execute(f"""
            SELECT substr(id,1,4)||'-'||substr(id,5,4),platform,version,lang,width,height,cores,launches,first,last
            FROM installs WHERE {where} ORDER BY {order}, last DESC LIMIT 100""", args)):
        if i == 20:
            page += f'<details><summary class="more">Показати ще {min(total, 100) - 20}</summary>'
        first, seen = (time.strftime('%d.%m.%Y %H:%M', time.gmtime(t)) for t in (first, last))
        page += f"""<details class="device"><summary><span>{escape(id)}</span><span>{PLATFORMS[name][0]}</span><span>{escape(ver)}</span>
        <span>{LANGS[lang]}</span><span>Запуски: {launches}</span><span>{ago(now - last)}</span></summary>
        <dl><div><dt>Екран, CSS px</dt><dd>{width}×{height}</dd></div><div><dt>Ядра</dt><dd>{cores or 'невідомо'}</dd></div>
        <div><dt>Перший звіт, UTC</dt><dd>{first}</dd></div><div><dt>Останній звіт, UTC</dt><dd>{seen}</dd></div></dl></details>"""
    return page + ('</details>' if total > 20 else '') + '</section>'


def locked():
    # Placeholder rows only: guests must never receive device data, even blurred.
    row = '<div class="device"><div class="row">' + '<span>0000-0000</span>' * 6 + '</div></div>'
    return f"""<section id="devices"><h2>Пристрої</h2><div class="locked"><div class="blur" aria-hidden="true">{row * 5}</div>
    <a href="/stats/devices#devices">Показати пристрої (потрібен пароль)</a></div></section>"""


def dashboard(db, now, platform='', version='', sort='', guest=False):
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
    <meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Lumo · Статистика</title><style>{STYLE}</style>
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
    return page + '</div>' + activity(db, today) + breakdown(db, now) + (locked() if guest else devices(db, now, platform, version, sort)) + '</html>'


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
        guest = url.path in ("/stats", "/stats/")
        if not guest and url.path != "/stats/devices":
            return self.reply(404)
        if not self.server.allow("page"):
            return self.reply(429)
        if not guest and not hmac.compare_digest(self.headers.get("Authorization", "").encode(), AUTH):
            return self.reply(401)
        query = dict(parse_qsl(url.query))
        with closing(sqlite3.connect(DB)) as db:
            self.reply(200, dashboard(db, int(time.time()), query.get('p', ''), query.get('v', ''), query.get('s', ''), guest))

    def do_POST(self):
        if self.path != "/stats/report":
            return self.reply(404)
        if not self.server.allow("report"):
            return self.reply(429)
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


class Server(HTTPServer):
    # Global budgets behind the reverse proxy. No IP addresses required. Page views must not use up the budget for reports.
    def __init__(self, *args):
        super().__init__(*args)
        self.budgets = {kind: (100, time.monotonic()) for kind in ("page", "report")}

    def allow(self, kind):
        tokens, last = self.budgets[kind]
        now = time.monotonic()
        tokens = min(100, tokens + (now - last) * 10)
        self.budgets[kind] = (tokens - (tokens >= 1), now)
        return tokens >= 1

    def finish_request(self, request, client_address):
        request.settimeout(5)
        super().finish_request(request, client_address)


if __name__ == "__main__":
    if not os.getenv("STATS_PASSWORD"):
        raise SystemExit("Set STATS_PASSWORD")
    AUTH = b"Basic " + base64.b64encode(("admin:" + os.environ["STATS_PASSWORD"]).encode())
    with closing(sqlite3.connect(DB)) as db:
        init(db)
    Server(("", 8791), Handler).serve_forever()
