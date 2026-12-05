"""Opt-in public-source/fixture server. No old Python imports, calculator, or user state.

Numeric reference capture is deliberately unavailable until a compatible isolated
calculator is independently admitted. This server never discovers a running one.
"""
import argparse
import copy
import hashlib
import json
import mimetypes
import re
import stat
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

sys.dont_write_bytecode = True
STAMP = '2026-10-01T00:00:00Z'
STORAGE_LABEL = 'D:/AO-Scratch-NewFitLabGui/populated-reference-fixture'
CALCULATION_LIMIT = 'No verified isolated old-workbench/legacy calculator transport is provisioned (#319).'
METADATA_LIMITS = {
    'loadoutCatalog': 'Pass the verified old loadout-catalog response with --loadout-catalog (#321).',
    'typeCapabilities': 'No verified immutable old catalog_item result bundle is provisioned (#321); '
                        'require per-type capabilities and producer/schema/input/output provenance matching the old consumer.',
}
LOADOUT_CATALOG_SIZE = 5_085_671
LOADOUT_CATALOG_PROVENANCE = {
    'responseSha256': '6c8f9eb1405060a23b070181f22d9fd65e5ef36fdb28f033daad7e5c8532cd4a',
    'consumerSha256': '099f3828154cd0d1afd2a7a644eccdf18235af857edbd0acdb859efc2a4d2276',
    'baselineSha256': 'd10cc6a3fb2dbc3736e27d37ed2f8caf4e04c4c5baac8c32e07e0fb371597543',
    'indexManifestSha256': '053663989f5c02917327b96825fbeb0b7610fd8a63b982b5716b0b027afb1519',
    'indexSha256': 'a73672fa5526f05d04095674b75d0d06b8763c1b0c542713b834daefee3d71da',
    'buildNumber': 3503375,
    'projectionSourceSha256': {
        'nengine_catalog.py': 'fd4a1689f3556e1ca3ff375432a80132fc63ff22b8b1a7047e94e4485c5f2692',
        'nengine_loadout_catalog.py': 'b1c48d02c0f0998c42a1c91ebad976fd0ca94ca5222239499339ad1a8894d165',
        'loadout_taxonomy.py': 'c79c5fd832b5aeeefe98314983656663ac5b7ec765c8607623a5981f01565800',
    },
}


class MetadataUnavailable(LookupError):
    """An identified public route needs real producer data, not an empty success."""
    def __init__(self, prerequisite):
        self.prerequisite = prerequisite
        super().__init__(METADATA_LIMITS[prerequisite])


def plain_file(root, relative, limit=-1):
    """Read only a named public file; reject links and paths outside the public root."""
    target = root / relative
    if root not in target.resolve().parents or any(p.is_symlink() or
            getattr(p.lstat(), 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            for p in [target, *target.parents]) or not target.is_file():
        raise ValueError('Public file must be an ordinary confined file')
    with target.open('rb') as stream:
        return stream.read(limit)


def admitted_loadout_catalog(path, allowed_roots, source_files):
    target = path.absolute()
    root = next((root for root in allowed_roots if root in target.parents), None)
    if root is None:
        raise ValueError('Loadout catalog must be under internal GUI scratch or repository output')
    raw = plain_file(root, target.relative_to(root), LOADOUT_CATALOG_SIZE + 1)
    if (len(raw) != LOADOUT_CATALOG_SIZE or
            hashlib.sha256(raw).hexdigest() != LOADOUT_CATALOG_PROVENANCE['responseSha256']):
        raise ValueError('Loadout catalog does not match the verified old response')
    consumer = source_files.get('/loadout-catalog.js', b'')
    if hashlib.sha256(consumer).hexdigest() != LOADOUT_CATALOG_PROVENANCE['consumerSha256']:
        raise ValueError('Old loadout-catalog.js does not match the verified response consumer')
    return raw


def public_files(root):
    # Resolve only the public entry's static module graph, never state/config directories.
    names = {'index.html', 'style.css', 'fighter-ui.css', 'data/market-icons.json'}
    pending = ['app.js', 'sandbox-preview-entry.js']
    while pending:
        name = pending.pop()
        if name in names:
            continue
        text = plain_file(root, name).decode('utf-8')
        names.add(name)
        pending.extend(re.findall(r"(?:from\s*|import\s*)['\"]\./([a-zA-Z0-9-]+\.js)(?:\?[^'\"]*)?['\"]", text))
    for language in ('source', 'en', 'zh-TW', 'ja', 'de', 'ru', 'fr', 'legacy-aliases'):
        names.add('locales/' + language + '.json')
    # This is the public image directory only; never recursively enumerate the old root.
    names.update('assets/' + p.name for p in (root / 'assets').glob('*.png'))
    return {'/' + name: plain_file(root, name) for name in sorted(names)}


class FixtureApp:
    def __init__(self, root, fixture, run_directory, loadout_catalog=None):
        self.root = root.resolve(strict=True)
        allowed = [Path(__file__).resolve().parents[1] / 'output', Path('D:/AO-Scratch-NewFitLabGui').absolute()]
        self.run_directory = run_directory.resolve()
        if not any(parent in self.run_directory.parents for parent in allowed) or self.root in self.run_directory.parents:
            raise ValueError('Fresh run directory must be under internal GUI scratch or repository output, outside old source')
        # Resolve must not silently redirect a test-owned output through a link.
        for parent in run_directory.absolute().parents:
            if parent.exists() and (parent.is_symlink() or getattr(parent.lstat(), 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
                raise ValueError('Run directory ancestors must not be links')
        self.catalog = json.loads(plain_file(self.root, 'data/full-catalog.json'))
        self.metadata = json.loads(plain_file(self.root, 'data/item-metadata.json'))
        self.types = {t['id']: t for t in self.catalog}
        self.files = public_files(self.root)
        self.loadout_catalog = (admitted_loadout_catalog(loadout_catalog, allowed, self.files)
                                if loadout_catalog is not None else None)
        fixture_bytes = fixture.read_bytes()
        self.fixture_hash = hashlib.sha256(fixture_bytes).hexdigest()
        data = json.loads(fixture_bytes)
        populated = data.get('populatedReference')
        if not isinstance(populated, dict) or populated.get('version') != 1:
            raise ValueError('Explicit populatedReference version1 fixture required; base scenarios are not substituted')
        self.seed = copy.deepcopy(populated['library'])
        if not isinstance(self.seed.get('fits'), list) or not isinstance(self.seed.get('characters'), list):
            raise ValueError('Synthetic library fits/characters required')
        self.state = copy.deepcopy(self.seed)
        self.lock = threading.RLock()
        self.next_id = 0
        self.provenance = {
            'mode': 'isolated-populated-reference', 'fixtureSha256': self.fixture_hash,
            'sourceFiles': {name: hashlib.sha256(value).hexdigest() for name, value in self.files.items()},
            'catalogSha256': hashlib.sha256(plain_file(self.root, 'data/full-catalog.json')).hexdigest(),
            'metadataSha256': hashlib.sha256(plain_file(self.root, 'data/item-metadata.json')).hexdigest(),
            'storage': {'mode': 'synthetic-memory-only', 'displayDirectory': STORAGE_LABEL},
            'calculation': {'available': False, 'reason': CALCULATION_LIMIT},
            'metadata': {key: {'available': False, 'reason': reason} for key, reason in METADATA_LIMITS.items()},
        }
        if self.loadout_catalog is not None:
            self.provenance['metadata']['loadoutCatalog'] = {'available': True, **LOADOUT_CATALOG_PROVENANCE}
        # Retain the exact synthetic input, exclusively. No cleanup or user-state writes.
        self.run_directory.mkdir()  # Existing state is an error, not a process/storage reuse signal.
        with (self.run_directory / 'synthetic-input.json').open('xb') as stream:
            stream.write(fixture_bytes)

    def get(self, path):
        if path == '/api/health':
            return {'ready': True, 'mode': 'isolated-populated-reference'}
        if path == '/api/reference-context':
            return self.provenance
        if path == '/api/catalog':
            return self.catalog
        if path == '/api/catalog-source':
            return {'buildNumber': 3248221, 'scope': 'legacy_catalog'}
        if path == '/api/loadout-catalog':
            if self.loadout_catalog is None:
                raise MetadataUnavailable('loadoutCatalog')
            return self.loadout_catalog
        match = re.fullmatch(r'/api/capabilities/([1-9][0-9]*)', path)
        if match:
            if int(match[1]) not in self.types:
                raise KeyError('Item absent from public catalog')
            # Do not infer active/overheated/charge policies from legacy attrs.
            raise MetadataUnavailable('typeCapabilities')
        match = re.fullmatch(r'/api/items/([1-9][0-9]*)', path)
        if match:
            item = self.types.get(int(match[1]))
            if item is None:
                raise KeyError('Item absent from public catalog')
            # Exact legacy projection from public server.py:246-256; no computed attributes.
            return {'attributes': [dict(self.metadata['attributes'].get(str(k), {}), value=v)
                                   for k, v in item['attrs'].items()],
                    'units': self.metadata['units'],
                    'effects': [self.metadata['effects'].get(str(i), {}) for i in item['effects']],
                    'description': self.metadata['descriptions'].get(str(item['id']), {})}
        if path == '/api/library':
            return self.state['fits']
        if path == '/api/characters':
            return [{'id': 'none', 'name': '无技能 · 基础对照', 'skills': [], 'source': '内置'},
                    {'id': 'all5', 'name': '全技能 V · 模拟角色', 'source': '内置',
                     'skills': [{'skillTypeId': t['id'], 'level': 5} for t in self.catalog if t['kind'] == 'skill']}
                    ] + self.state['characters']
        if path == '/api/loadout-plans':
            return self.state.get('loadoutPlans', [])
        if path == '/api/loadout-layout':
            return self.state.get('loadoutLayout', {'revision': 0, 'folders': [], 'order': []})
        if path == '/api/storage':
            # Deterministic fixture presentation, NOT a real/user storage location or migration claim.
            # All mutations remain in memory; storage/open and migration are explicitly unavailable.
            return {'directory': STORAGE_LABEL, 'mode': 'synthetic-fixture-display-only'}
        raise KeyError('Route not admitted in isolated reference server')

    def post(self, path, body):
        if not isinstance(body, dict):
            raise ValueError('Object body required')
        # Only fixture-owned record presentation edits. Do not pretend native edits/saves succeeded.
        if path == '/api/save':
            previous = next((f for f in self.state['fits'] if f.get('id') == body.get('id')), None)
            if previous is None:
                raise ValueError('Only existing synthetic fitting name/notes edits are admitted')
            if body.get('revision') != previous.get('revision'):
                raise ValueError('Synthetic fitting revision conflict')
            for key in set(body) | set(previous):
                if key not in {'name', 'notes', '_workingDraft'} and body.get(key) != previous.get(key):
                    raise ValueError('Fitting computation/content edits require a genuine calculator')
            name, notes = body.get('name'), body.get('notes', '')
            if not isinstance(name, str) or not 1 <= len(name.strip()) <= 120:
                raise ValueError('Fitting name must contain1-120 characters')
            if not isinstance(notes, str) or len(notes) > 4000:
                raise ValueError('Notes must be text up to4000 characters')
            saved = dict(previous, name=name.strip(), notes=notes, revision=previous['revision'] + 1, updatedAt=STAMP)
            self.state['fits'] = [saved if f['id'] == saved['id'] else f for f in self.state['fits']]
            return saved
        if path == '/api/fit/delete':
            previous = next((f for f in self.state['fits'] if f.get('id') == body.get('id')), None)
            if previous is None or body.get('revision') != previous.get('revision'):
                raise ValueError('Synthetic fitting absent or revision conflict')
            self.state['fits'] = [f for f in self.state['fits'] if f['id'] != previous['id']]
            return {'deleted': True}  # In-memory synthetic record only; never a filesystem delete.
        if path == '/api/character':
            previous = next((c for c in self.state['characters'] if c.get('id') == body.get('id')), None)
            if body.get('id') and (not previous or body.get('revision') != previous.get('revision', 0)):
                raise ValueError('Synthetic character absent or revision conflict')
            name, skills = body.get('name'), body.get('skills')
            if not isinstance(name, str) or not 1 <= len(name.strip()) <= 80:
                raise ValueError('Character name must contain1-80 characters')
            if not isinstance(skills, list) or len(skills) > 2000:
                raise ValueError('Explicit skill list required')
            seen = set()
            for skill in skills:
                if not isinstance(skill, dict):
                    raise ValueError('Skill record required')
                key, level = skill.get('skillTypeId'), skill.get('level')
                if type(key) is not int or key in seen or self.types.get(key, {}).get('kind') != 'skill' or type(level) is not int or not 0 <= level <= 5:
                    raise ValueError('Invalid or duplicate public skill/level')
                seen.add(key)
            self.next_id += 1
            saved = {'id': previous['id'] if previous else 'reference-character-' + str(self.next_id),
                     'name': name.strip(), 'skills': [dict(s) for s in skills if s['level'] > 0],
                     'source': '自定义角色', 'updatedAt': STAMP, 'revision': previous.get('revision', 0) + 1 if previous else 1}
            self.state['characters'] = [c for c in self.state['characters'] if c['id'] != saved['id']] + [saved]
            return saved
        raise LookupError(CALCULATION_LIMIT if path in {'/api/analyze', '/api/analyze-static', '/api/preview', '/api/analyze-capacitor', '/api/workbench-edit'}
                          else 'Operation not admitted in isolated reference server')


def make_handler(app):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def reply(self, value, status=200, mime='application/json; charset=utf-8'):
            data = value if isinstance(value, bytes) else json.dumps(value, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header('Content-Type', mime)
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.end_headers()
            self.wfile.write(data)

        def admitted_path(self):
            origin = 'http://127.0.0.1:' + str(self.server.server_port)
            if self.headers.get('Host') != origin.removeprefix('http://'):
                raise ValueError('Exact test-owned loopback Host required')
            parsed = urlsplit(self.path)
            if parsed.scheme or parsed.netloc or '%' in parsed.path or '\\' in parsed.path or '..' in parsed.path.split('/'):
                raise ValueError('Only canonical local paths are admitted')
            if parsed.query and (parsed.path.startswith('/api/') or
                                 not re.fullmatch(r'v=[a-zA-Z0-9._-]+', parsed.query)):
                raise ValueError('Query not admitted')
            return parsed.path

        def do_GET(self):
            try:
                path = self.admitted_path()
                if path == '/':
                    path = '/index.html'
                if path in app.files:
                    return self.reply(app.files[path], mime=mimetypes.guess_type(path)[0] or 'application/octet-stream')
                with app.lock:
                    self.reply(copy.deepcopy(app.get(path)))
            except MetadataUnavailable as error:
                self.reply({'error': str(error), 'unavailable': True, 'prerequisite': error.prerequisite}, 503)
            except KeyError as error:
                self.reply({'error': str(error)}, 404)
            except ValueError as error:
                self.reply({'error': str(error)}, 400)

        def do_POST(self):
            try:
                path = self.admitted_path()
                if self.headers.get('Origin') != 'http://127.0.0.1:' + str(self.server.server_port):
                    raise ValueError('Exact isolated reference Origin required')
                size = int(self.headers.get('Content-Length', 0))
                if not 0 < size <= 2_000_000 or self.headers.get('Content-Type') != 'application/json':
                    raise ValueError('Bounded JSON request required')
                body = json.loads(self.rfile.read(size))
                with app.lock:
                    self.reply(copy.deepcopy(app.post(path, body)))
            except ValueError as error:
                self.reply({'error': str(error)}, 400)
            except LookupError as error:
                self.reply({'error': str(error), 'unavailable': True}, 503)
    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--old-root', required=True, type=Path)
    parser.add_argument('--fixture', required=True, type=Path)
    parser.add_argument('--run-directory', required=True, type=Path)
    parser.add_argument('--loadout-catalog', type=Path)
    parser.add_argument('--port', type=int, default=5328)
    args = parser.parse_args()
    if not 1024 <= args.port <= 65535:
        parser.error('Dedicated unprivileged loopback port required')
    app = FixtureApp(args.old_root, args.fixture, args.run_directory, args.loadout_catalog)
    # Bind failure is final: no connecting to/reusing another listener.
    server = ThreadingHTTPServer(('127.0.0.1', args.port), make_handler(app))
    threading.Thread(target=lambda: (sys.stdin.buffer.read(), server.shutdown()), daemon=True).start()
    print(json.dumps({'url': 'http://127.0.0.1:' + str(args.port), 'pid': __import__('os').getpid(),
                      'fixtureSha256': app.fixture_hash, 'calculation': app.provenance['calculation'],
                      'metadata': app.provenance['metadata']}), flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
