from contextlib import closing, ExitStack
import json
import re
import socket
import sqlite3
import tempfile
import threading
import time
import unittest
from http.client import HTTPConnection
from unittest.mock import patch

import stats


class StatsTest(unittest.TestCase):
    def test_api(self):
        with tempfile.TemporaryDirectory() as folder:
            stats.DB = folder + '/stats.db'
            stats.AUTH = b'Basic test'
            with closing(sqlite3.connect(stats.DB)) as db, stats.Server(('127.0.0.1', 0), stats.Handler) as server, ExitStack() as stack:
                stats.init(db)
                thread = threading.Thread(target=server.serve_forever)
                thread.start()
                stack.callback(thread.join)
                stack.callback(server.shutdown)

                def request(method, path, body=None, auth=''):
                    with closing(HTTPConnection(*server.server_address, timeout=3)) as conn:
                        conn.request(method, path, json.dumps(body) if body else None, {'Content-Type': 'application/json', 'Authorization': auth})
                        response = conn.getresponse()
                        return response.status, response.read().decode()

                self.assertEqual(request('GET', '/stats')[0], 401)
                path = '/stats/report'
                self.assertEqual(request('OPTIONS', path)[0], 204)
                data = dict(id='AB12CD34', seq=1800000000000, launches=5, width=960, height=540,
                            platform='android-tv', version='0.38.2', lang='uk', cores=4)
                for bad in [dict(url='private'), dict(id='AB12IO34'), dict(seq=True), dict(version='bad'), dict(platform='other')]:
                    self.assertEqual(request('POST', path, dict(data, **bad))[0], 400)
                for report in [data, data, dict(data, seq=1, launches=2)]:
                    self.assertEqual(request('POST', path, report)[0], 204)
                self.assertEqual(db.execute('SELECT launches FROM installs').fetchall(), [(5,)])
                self.assertEqual(db.execute('SELECT count(*) FROM daily').fetchone(), (1,))
                status, page = request('GET', '/stats', auth='Basic test')
                self.assertEqual(status, 200)
                self.assertIn('0.38.2', page)
                self.assertIn('AB12-CD34', page)
                self.assertIn('AB12-CD34', request('GET', '/stats?p=android-tv&v=0.38.2', auth='Basic test')[1])
                self.assertNotIn('AB12-CD34', request('GET', '/stats?p=macos', auth='Basic test')[1])
                self.assertEqual(request('GET', '/stats?p=macos')[0], 401)
                stats.save(db, dict(data, seq=data["seq"]+1, launches=1), int(stats.time.time()) + stats.DAY)
                self.assertEqual(db.execute('SELECT count(*) FROM daily').fetchone(), (2,))
                self.assertEqual(db.execute('SELECT launches FROM installs').fetchall(), [(1,)])

    def test_slow_client(self):
        with patch.object(stats.Server, 'limit', 1), patch.object(stats.Server, 'handle_error'), \
                stats.Server(('127.0.0.1', 0), stats.Handler) as server, ExitStack() as stack:
            thread = threading.Thread(target=server.serve_forever)
            thread.start()
            stack.callback(thread.join)
            stack.callback(server.shutdown)
            with socket.create_connection(server.server_address, timeout=3) as slow:
                slow.sendall(b'POST /stats/report HTTP/1.0\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n')
                time.sleep(0.2)
                with closing(HTTPConnection(*server.server_address, timeout=0.5)) as conn:
                    conn.request('OPTIONS', '/stats/report')
                    self.assertEqual(conn.getresponse().status, 204)  # others don't wait for it
                self.assertEqual(slow.recv(1), b'')  # and it is cut off in the end
            server.tokens, server.last = 0, time.monotonic() + 60
            with closing(HTTPConnection(*server.server_address, timeout=3)) as conn:
                conn.request('OPTIONS', '/stats/report')
                self.assertEqual(conn.getresponse().status, 429)

    def test_dashboard(self):
        with closing(sqlite3.connect(':memory:')) as db:
            stats.init(db)
            now = 1800000000
            self.assertIn('Показано 0 із 0', stats.dashboard(db, now))
            for i, (days, platform, version) in enumerate([
                    (10, 'android-tv', '0.9.0'), (2, 'android-tv', '0.41.1'), (1, 'android-tv', '0.41.1'),
                    (0, 'macos', '0.41.0'), (16, 'windows', '0.40.0')]):
                stats.save(db, dict(id=f'AB12CD3{i}', seq=1, launches=(i + 4) % 5 + 1, width=960, height=540, platform=platform,
                                    version=version, lang='uk', cores=0), now - days * stats.DAY)
            page = stats.dashboard(db, now, '"><script>', '"><script>')
            self.assertNotIn('<script>', page)
            self.assertIn('80% на найновішій версії', page)  # 0.9.0 is older than 0.41.1
            self.assertIn('+100% до попередніх 7', page)
            self.assertIn('Показано 5 із 5', page)
            self.assertIn('Усього<strong>5</strong>', page)
            for key in [*stats.PLATFORMS, *stats.LANGS]:
                self.assertIn(f'<symbol id="{key}"', page)

            def order(sort):
                return re.findall(r'<span>AB12-CD3(\d)</span>', stats.dashboard(db, now, sort=sort))
            self.assertEqual(order('-version'), ['2', '1', '3', '4', '0'])
            self.assertEqual(order('version'), ['0', '4', '3', '2', '1'])
            self.assertEqual(order('launches'), ['1', '2', '3', '4', '0'])
            self.assertEqual(order('seq; DROP TABLE installs'), ['3', '2', '1', '0', '4'])
            self.assertIn('Показано 2 із 2', stats.dashboard(db, now, 'android-tv', '0.41.1'))
