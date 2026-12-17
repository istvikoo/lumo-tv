from contextlib import closing, ExitStack
import json
import sqlite3
import tempfile
import threading
import unittest
from http.client import HTTPConnection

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
                        conn.request(method, path, json.dumps(body), {'Content-Type': 'application/json', 'Authorization': auth})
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
                stats.save(db, dict(data, seq=data["seq"]+1, launches=1), int(stats.time.time()) + stats.DAY)
                self.assertEqual(db.execute('SELECT count(*) FROM daily').fetchone(), (2,))
                self.assertEqual(db.execute('SELECT launches FROM installs').fetchall(), [(1,)])
