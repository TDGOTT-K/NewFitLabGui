"""Intended fixture-harness functionality only: synthetic public files, no old app/account/engine.

Fixtures are retained under internal GUI scratch. This test never removes files or links.
"""
import hashlib
import http.client
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('populated_reference', Path(__file__).with_name('populated-reference-server.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class FixtureHarness(unittest.TestCase):
    def setUp(self):
        parent = Path('D:/AO-Scratch-NewFitLabGui') if os.name == 'nt' else Path(__file__).resolve().parents[1] / 'output'
        parent.mkdir(parents=True, exist_ok=True)
        self.directory = Path(tempfile.mkdtemp(prefix='reference-unit-', dir=str(parent)))
        self.root = self.directory / 'public'
        self.root.mkdir()
        files = {'index.html': '<html>synthetic unit control only</html>',
                 'app.js': "import {value} from './unit.js?v=1';", 'unit.js': 'export const value=1;',
                 'sandbox-preview-entry.js': '', 'style.css': '', 'fighter-ui.css': '', 'data/market-icons.json': '{}',
                 'data/full-catalog.json': json.dumps([
                     {'id': 587, 'kind': 'ship', 'attrs': {'1': 7}, 'effects': [10]},
                     {'id': 3300, 'kind': 'skill', 'attrs': {}, 'effects': []}]),
                 'data/item-metadata.json': json.dumps({'attributes': {'1': {'name': 'unit-control'}}, 'units': {},
                     'effects': {'10': {'name': 'unit-effect'}}, 'descriptions': {'587': {'en': 'synthetic'}}})}
        for locale in ('source', 'en', 'zh-TW', 'ja', 'de', 'ru', 'fr', 'legacy-aliases'):
            files['locales/' + locale + '.json'] = '{}'
        (self.root / 'assets').mkdir()
        for name, text in files.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open('x', encoding='utf-8') as stream:
                stream.write(text)
        self.fit = {'id': 'synthetic-fit', 'revision': 1, 'shipId': 587, 'name': 'synthetic', 'notes': '',
                    'slots': [], 'drones': [], 'cargo': [], 'skills': [], 'updatedAt': module.STAMP}
        self.document = {'fits': [{'id': 'untouched-base'}], 'characters': [], 'populatedReference': {
            'version': 1, 'library': {'fits': [self.fit], 'characters': []}, 'scenarios': []}}
        self.fixture = self.directory / 'fixture.json'
        with self.fixture.open('x', encoding='utf-8') as stream:
            json.dump(self.document, stream)
        self.app = module.FixtureApp(self.root, self.fixture, self.directory / 'state')

    def test_fixture_selection_and_retained_exact_input(self):
        self.assertEqual(self.app.get('/api/library'), [self.fit])
        self.assertEqual((self.directory / 'state/synthetic-input.json').read_bytes(), self.fixture.read_bytes())
        self.assertEqual(self.app.provenance['fixtureSha256'], hashlib.sha256(self.fixture.read_bytes()).hexdigest())
        self.assertEqual(self.app.get('/api/storage'), {'directory': module.STORAGE_LABEL, 'mode': 'synthetic-fixture-display-only'})
        self.assertFalse(self.app.provenance['calculation']['available'])
        self.assertEqual(len(self.app.provenance['sourceFiles']), len(self.app.files))
        self.assertNotIn('server', sys.modules)
        self.assertNotIn('storage_location', sys.modules)

    def test_public_metadata_projection_and_builtin_skills(self):
        item = self.app.get('/api/items/587')
        self.assertEqual(item, {'attributes': [{'name': 'unit-control', 'value': 7}], 'units': {},
                               'effects': [{'name': 'unit-effect'}], 'description': {'en': 'synthetic'}})
        self.assertEqual(self.app.get('/api/characters')[1]['skills'], [{'skillTypeId': 3300, 'level': 5}])
        self.assertEqual(self.app.get('/api/catalog-source'), {'buildNumber': 3248221, 'scope': 'legacy_catalog'})

    def test_required_metadata_is_explicitly_unavailable_not_legacy_or_synthetic_success(self):
        before = json.loads(json.dumps(self.app.state))
        for route, prerequisite in (('/api/loadout-catalog', 'loadoutCatalog'),
                                    ('/api/capabilities/587', 'typeCapabilities'),
                                    ('/api/capabilities/3300', 'typeCapabilities')):
            with self.assertRaises(module.MetadataUnavailable) as failure:
                self.app.get(route)
            self.assertEqual(failure.exception.prerequisite, prerequisite)
            self.assertEqual(str(failure.exception), module.METADATA_LIMITS[prerequisite])
            availability = self.app.get('/api/reference-context')['metadata'][prerequisite]
            self.assertEqual(availability, {'available': False, 'reason': str(failure.exception)})
        self.assertEqual(self.app.state, before)
        # Unknown type IDs are not an invitation to discover or synthesize metadata.
        with self.assertRaises(KeyError):
            self.app.get('/api/capabilities/999999')

    def test_loadout_catalog_requires_pinned_bytes_and_matching_consumer(self):
        # Only the verifier pins are substituted in this synthetic control.
        response = b'{"implants":[{"id":1}],"boosters":[{"id":2}],"source":{"control":true}}'
        artifact = self.directory / 'loadout-catalog.json'
        artifact.write_bytes(response)
        consumer = b'export const control = "synthetic consumer";'
        (self.root / 'loadout-catalog.js').write_bytes(consumer)
        with (self.root / 'app.js').open('ab') as stream:
            stream.write(b"\nimport './loadout-catalog.js';")
        pins = {
            'responseSha256': hashlib.sha256(response).hexdigest(),
            'consumerSha256': hashlib.sha256(consumer).hexdigest(),
        }
        state = self.directory / 'catalog-state'
        with patch.dict(module.LOADOUT_CATALOG_PROVENANCE, pins), patch.object(module, 'LOADOUT_CATALOG_SIZE', len(response)):
            app = module.FixtureApp(self.root, self.fixture, state, artifact)
            self.assertEqual(app.get('/api/loadout-catalog'), response)
            metadata = app.get('/api/reference-context')['metadata']
            self.assertEqual(metadata['loadoutCatalog'], {'available': True, **module.LOADOUT_CATALOG_PROVENANCE})
            self.assertFalse(metadata['typeCapabilities']['available'])
            self.assertFalse(app.provenance['calculation']['available'])

            altered = self.directory / 'different-catalog.json'
            altered.write_bytes(response.replace(b'true', b'null'))
            with self.assertRaisesRegex(ValueError, 'does not match the verified old response'):
                module.FixtureApp(self.root, self.fixture, self.directory / 'invalid-catalog', altered)
            with patch.dict(module.LOADOUT_CATALOG_PROVENANCE, {'consumerSha256': 'mismatched'}):
                with self.assertRaisesRegex(ValueError, 'does not match the verified response consumer'):
                    module.FixtureApp(self.root, self.fixture, self.directory / 'unmatched-consumer', artifact)
            self.assertFalse((self.directory / 'invalid-catalog').exists())
            self.assertFalse((self.directory / 'unmatched-consumer').exists())

    def test_presentation_ack_revision_order_and_input_ownership(self):
        self.app.state['fits'].append(dict(self.fit, id='second'))
        request = dict(self.fit, name=' renamed ', notes='retained fixture notes')
        saved = self.app.post('/api/save', request)
        self.assertEqual(saved['name'], 'renamed')
        self.assertEqual(saved['revision'], 2)
        self.assertEqual([f['id'] for f in self.app.get('/api/library')], ['synthetic-fit', 'second'])
        self.assertEqual(request['revision'], 1)
        self.assertEqual(self.app.seed['fits'], [self.fit])
        with self.assertRaisesRegex(ValueError, 'revision'):
            self.app.post('/api/save', request)
        with self.assertRaisesRegex(ValueError, 'genuine calculator'):
            self.app.post('/api/save', dict(saved, shipId=3300))
        with self.assertRaisesRegex(ValueError, 'Only existing'):
            self.app.post('/api/save', dict(self.fit, id='unowned'))

    def test_fresh_state_no_reuse_and_no_persistent_mutation(self):
        with self.assertRaises(FileExistsError):
            module.FixtureApp(self.root, self.fixture, self.directory / 'state')
        other = module.FixtureApp(self.root, self.fixture, self.directory / 'second-state')
        self.app.post('/api/fit/delete', {'id': self.fit['id'], 'revision': 1})
        self.assertEqual(self.app.get('/api/library'), [])
        self.assertEqual(other.get('/api/library'), [self.fit])
        self.assertEqual(self.app.get('/api/storage'), other.get('/api/storage'))
        self.assertEqual(json.loads(self.fixture.read_bytes()), self.document)
        self.assertEqual([f.name for f in (self.directory / 'state').iterdir()], ['synthetic-input.json'])

    def test_synthetic_character_validation_and_no_external_sources(self):
        saved = self.app.post('/api/character', {'name': 'unit', 'skills': [{'skillTypeId': 3300, 'level': 3}]})
        self.assertEqual(saved['source'], '自定义角色')
        self.assertEqual(saved['revision'], 1)
        self.assertEqual(self.app.get('/api/characters')[-1], saved)
        for skills in ([{'skillTypeId': 3300, 'level': True}], [{'skillTypeId': 587, 'level': 1}],
                       [{'skillTypeId': 3300, 'level': 1}] * 2):
            with self.assertRaises(ValueError):
                self.app.post('/api/character', {'name': 'unit', 'skills': skills})
        with self.assertRaisesRegex(ValueError, 'absent'):
            self.app.post('/api/character', {'id': 'all5', 'name': 'unit', 'skills': []})

    def test_explicit_http_routes_queries_and_rejected_operations(self):
        server = module.ThreadingHTTPServer(('127.0.0.1', 0), module.make_handler(self.app))
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        try:
            def request(method, path, body=None, origin=True):
                connection = http.client.HTTPConnection('127.0.0.1', server.server_port)
                headers = {'Content-Type': 'application/json'}
                if origin:
                    headers['Origin'] = 'http://127.0.0.1:' + str(server.server_port)
                connection.request(method, path, json.dumps(body).encode() if body is not None else None, headers)
                response = connection.getresponse()
                result = response.status, response.read()
                connection.close()
                return result
            self.assertEqual(request('GET', '/api/library')[0], 200)
            self.assertEqual(request('GET', '/app.js?v=1')[0], 200)
            for route, prerequisite in (('/api/loadout-catalog', 'loadoutCatalog'),
                                        ('/api/capabilities/587', 'typeCapabilities')):
                status, raw = request('GET', route)
                self.assertEqual(status, 503, route)
                self.assertEqual(json.loads(raw), {'error': module.METADATA_LIMITS[prerequisite],
                                                  'unavailable': True, 'prerequisite': prerequisite})
            status, raw = request('GET', '/api/reference-context')
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(raw)['metadata'], self.app.provenance['metadata'])
            for route in ('/api/prices', '/api/engine-status', '/api/eve/config', '/api/eve/callback',
                          '/api/unknown', '/server.py', '/state/library.json', '/data/item-metadata.json',
                          '/api/capabilities/999999', '/api/capabilities/0'):
                self.assertEqual(request('GET', route)[0], 404, route)
            self.assertEqual(request('GET', '/api/library?extra=1')[0], 400)
            for route in ('/api/loadout-catalog?extra=1', '/api/capabilities/587?extra=1'):
                self.assertEqual(request('GET', route)[0], 400, route)
            self.assertEqual(request('POST', '/api/save', self.fit, origin=False)[0], 400)
            for route in ('/api/analyze-static', '/api/preview', '/api/workbench-edit', '/api/storage', '/api/eve/login'):
                status, raw = request('POST', route, {})
                self.assertEqual(status, 503)
                self.assertTrue(json.loads(raw)['unavailable'])
            self.assertEqual(request('POST', '/api/save', dict(self.fit, notes='new'))[0], 200)
        finally:
            server.shutdown()
            thread.join()
            server.server_close()

    def test_no_egress_or_old_dynamic_imports_and_no_delete_implementation(self):
        import ast
        source = Path(__file__).with_name('populated-reference-server.py').read_text(encoding='utf-8')
        tree = ast.parse(source)
        imports = {alias.name for node in ast.walk(tree) if isinstance(node, ast.Import) for alias in node.names}
        imports |= {node.module for node in ast.walk(tree) if isinstance(node, ast.ImportFrom)}
        self.assertTrue(imports <= {'argparse', 'copy', 'hashlib', 'json', 'mimetypes', 're', 'stat', 'sys', 'threading',
                                    'http.server', 'pathlib', 'urllib.parse'})
        calls = {node.func.attr for node in ast.walk(tree) if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)}
        self.assertTrue(calls.isdisjoint({'unlink', 'rmdir', 'remove', 'rmtree', 'urlopen', 'connect', 'Popen'}))
        self.assertNotIn('import server', source)
        self.assertNotIn('Path.home', source)


if __name__ == '__main__':
    unittest.main()
