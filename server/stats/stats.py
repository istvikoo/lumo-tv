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


def table(title, labels, rows):
    headers = ''.join(f'<th>{escape(label)}</th>' for label in labels)
    body = ''.join('<tr>' + ''.join(f'<td>{escape(str(x))}</td>' for x in row) + '</tr>' for row in rows)
    return f'<h2>{title}</h2><section><table><tr>{headers}</tr>{body}</table></section>'


def dashboard(db, now):
    page = """<!doctype html><html lang="uk"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>Lumo · Статистика</title>
    <style>body{background:#10141e;color:#edf1fc;font:16px system-ui;margin:4% auto;width:92%;max-width:1160px}
    main{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:12px}
    section,article{overflow:auto;background:#1a2131;border-radius:14px;padding:16px}
    strong{display:block;color:#83e5cf;font-size:32px}h2{font-size:19px;margin-top:32px}
    table{width:100%;text-align:left;white-space:nowrap;border-collapse:collapse}
    th,p{color:#a7b6d2}td,th{padding:10px;border-bottom:1px solid #30394c}</style>
    <h1>Lumo · Статистика</h1><p>Унікальні пристрої за часом отримання звітів · UTC</p><main>"""
    today = now // DAY * DAY
    for label, field, since in [('30 хв', 'last', now-1800), ('Сьогодні', 'last', today),
                                ('7 діб', 'last', now-7*DAY), ('30 діб', 'last', now-30*DAY),
                                ('Нові сьогодні', 'first', today), ('90 діб', 'last', now-90*DAY)]:
        count = db.execute(f'SELECT count(*) FROM installs WHERE {field} >= ?', (since,)).fetchone()[0]
        page += f'<article>{label}<strong>{count}</strong></article>'
    page += '</main>'
    page += table('Активність за 30 діб', ['Дата', 'Пристрої'], db.execute(
        "SELECT date(day*86400,'unixepoch'),count(*) FROM daily WHERE day>=? GROUP BY day ORDER BY day DESC",
        (today//DAY-29,)))
    page += table('Платформи та версії за 30 діб', ['Платформа', 'Версія', 'Пристрої'], db.execute(
        'SELECT platform,version,count(*) FROM installs WHERE last>=? GROUP BY platform,version ORDER BY 3 DESC',
        (now-30*DAY,)))
    page += table('Останні 100 пристроїв за активністю', ['ID', 'Платформа', 'Версія', 'Мова', 'Екран (CSS px)',
        'Ядра', 'Запуски', 'Перший звіт', 'Останній звіт'], db.execute("""
        SELECT substr(id,1,4)||'-'||substr(id,5,4),platform,version,lang,width||'×'||height,cores,launches,
        datetime(first,'unixepoch'),datetime(last,'unixepoch') FROM installs WHERE last>=? ORDER BY last DESC LIMIT 100
        """, (now-90*DAY,)))
    return page + '</html>'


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
        if self.path not in ("/stats", "/stats/"):
            return self.reply(404)
        if not hmac.compare_digest(self.headers.get("Authorization", "").encode(), AUTH):
            return self.reply(401)
        with closing(sqlite3.connect(DB)) as db:
            self.reply(200, dashboard(db, int(time.time())))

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


class Server(HTTPServer):
    # Global write budget behind the reverse proxy. No IP addresses required.
    tokens = 100
    last = time.monotonic()

    def finish_request(self, request, client_address):
        request.settimeout(5)
        now = time.monotonic()
        self.tokens = min(100, self.tokens + (now - self.last) * 10)
        self.last = now
        if self.tokens < 1:
            request.sendall(b"HTTP/1.0 429 Too Many Requests\r\n\r\n")
            return
        self.tokens -= 1
        super().finish_request(request, client_address)


if __name__ == "__main__":
    if not os.getenv("STATS_PASSWORD"):
        raise SystemExit("Set STATS_PASSWORD")
    AUTH = b"Basic " + base64.b64encode(("admin:" + os.environ["STATS_PASSWORD"]).encode())
    with closing(sqlite3.connect(DB)) as db:
        init(db)
    Server(("", 8791), Handler).serve_forever()
