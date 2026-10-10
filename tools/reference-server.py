"""Serve the frozen UI with isolated storage; never touch the user's running UI or saves."""
import os
import json
from pathlib import Path
import sys
from http.server import ThreadingHTTPServer

old = Path(os.environ.get('FITLAB_OLD_ROOT', r'D:\AI\GPT6\EVE-FitLab'))
output = Path(__file__).resolve().parents[1] / 'output' / 'reference-state'
os.environ.update(FITLAB_CALCULATOR='legacy', FITLAB_WEB_ROOT=str(old),
                  FITLAB_DEFAULT_STATE=str(output), FITLAB_STORAGE_CONFIG=str(output / 'storage.json'))
sys.dont_write_bytecode = True
sys.path.insert(0, str(old))
import server  # noqa: E402

fixture = Path(__file__).resolve().parents[1] / 'reference' / 'fixture.json'
server.read_library = lambda: json.loads(fixture.read_text(encoding='utf-8'))


class ReferenceHandler(server.Handler):
    def do_POST(self):
        self.reply({'error': '参考环境不连接计算引擎，也不修改存档'}, 503)

    def do_GET(self):
        if self.path == '/api/storage':
            return self.reply({'directory': r'D:\FitLab\Data'})
        super().do_GET()

if __name__ == '__main__':
    print('Isolated reference UI: http://127.0.0.1:5327', flush=True)
    ThreadingHTTPServer(('127.0.0.1', 5327), ReferenceHandler).serve_forever()
