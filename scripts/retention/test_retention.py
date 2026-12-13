"""Synthetic offline controls. Never invoke SSH, service containers, or production paths."""
from collections import Counter
import base64
import gzip
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess as sp
import tempfile
import unittest

HERE = Path(__file__).resolve().parent


def module(name):
    spec = importlib.util.spec_from_file_location(name, HERE / (name + '.py'))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


retain = module('retain')
review = module('review')


def rows(*events):
    return io.BytesIO(b''.join(json.dumps(r).encode() + b'\n' for r in events))


def event(ex, response=False, tenant='demo'):
    row = dict(ts='2026-12-11T15:59:59Z', customerIdHeader=tenant, route='/diagnose', exchangeId=ex)
    if response:
        content = '<!-- DIAGNOSIS_JSON_START -->{"stage":"diagnose"}<!-- DIAGNOSIS_JSON_END -->'
        frames = [{'content': 'discarded'}, {'content': review.FINAL + content}, {'content': '[END]'}]
        row.update(kind='response', body='\n'.join(map(json.dumps, frames)), status=200)
    else:
        row['body'] = {'caseState': {'id': 'test-case'}}
    return row


class Tests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.work = self.root / 'work'
        self.work.mkdir()

    def add(self, host, *values):
        folder = self.root / 'live' / host / 'requests'
        folder.mkdir(exist_ok=True, parents=True)
        return retain.import_rows(rows(*values), folder, host, 'requests', self.work)

    def test_merge_and_scope(self):
        value = event('abc', tenant='hospital-a')
        self.assertEqual(self.add('old', value), 0)
        self.assertEqual(self.add('official', value, value), 1)
        self.assertEqual(self.add('official', value), 0)
        self.assertEqual(self.add('old', event('abc', True)), 1)
        stats = Counter()
        self.assertEqual(list(review.pairs(self.root, 'official', '20261211', stats)), [])
        self.assertEqual(stats['unpaired'], 1)
        self.assertEqual(self.add('official', event('abc', True)), 1)
        self.assertEqual(list(review.pairs(self.root, 'official', '20261211', stats)), [])
        self.assertEqual(stats['mismatched'], 1)

    def test_midnight_and_final(self):
        self.add('old', event('q'), dict(event('q', True), ts='2026-12-11T16:00:01Z'))
        stats = Counter()
        review.write_chains(self.root, 'old', '20261211', self.work, stats)
        self.assertEqual(stats['chains'], 1)
        self.assertEqual(stats['diagnoses'], 1)
        data = json.loads(next(self.work.glob('*.r1.json')).read_text())
        self.assertNotIn('discarded', data['diagnose']['content'])
        self.assertNotIn('[END]', data['diagnose']['content'])

    def test_no_success_for_partial_response(self):
        self.add('official', event('z'), dict(event('z', True), truncated=True))
        stats = Counter()
        review.write_chains(self.root, 'official', '20261211', self.work, stats)
        self.assertEqual(stats['incomplete'], 1)
        self.assertEqual(stats['chains'], 0)

    def test_rotated_logs(self):
        target = self.root / 'logs'
        target.mkdir()
        def put(body):
            stream = io.BytesIO(b'0123456789ab\n' + base64.b64encode(body) + b'\n.\n')
            return retain.import_logs(stream, target, 'logs', self.work)
        self.assertEqual([put(x) for x in [b'a', b'a', b'ab', b'b']], [1, 0, 1, 1])
        self.assertEqual(sorted(gzip.decompress(p.read_bytes()) for p in target.iterdir()), [b'ab', b'b'])
        for bad in [b'../out\n.\n', b'0123456789ab\nYQ==\n']:
            with self.assertRaises(ValueError):
                retain.import_logs(io.BytesIO(bad), target, 'logs', self.work)

    def test_failed_scanner_cannot_publish(self):
        old = review.SCANNERS
        self.addCleanup(setattr, review, 'SCANNERS', old)
        folder = self.root / 'bin'
        folder.mkdir()
        script = folder / 'ledger-scan.py'
        def install(body):
            script.write_text(body)
            review.SCANNERS = {script.name: hashlib.sha256(script.read_bytes()).hexdigest()}
        install('print("cases 0")')
        review.review(self.root, '20261211')
        current = self.root / 'review' / '20261211' / 'current'
        before = current.resolve(strict=True)
        script.write_text('print("cases 1")')
        with self.assertRaisesRegex(RuntimeError, 'checksum'):
            review.review(self.root, '20261211')
        install('print("cases 1")')
        with self.assertRaisesRegex(RuntimeError, 'coverage'):
            review.review(self.root, '20261211')
        install('raise SystemExit(7)')
        with self.assertRaises(sp.CalledProcessError):
            review.review(self.root, '20261211')
        self.assertEqual(current.resolve(strict=True), before)

    def test_stage_counter_and_corrupt_ciphertext(self):
        code = """
const c=require('node:crypto'),fs=require('node:fs'),z=require('node:zlib');
const key=c.createHmac('sha256',c.createHash('sha256').update('synthetic').digest())
  .update('tcm-cdss-stage-result-v1').digest();
const iv=c.randomBytes(12), d=c.createCipheriv('aes-256-gcm',key,iv);
d.setAAD(Buffer.from('diagnose|test'));
const body=Buffer.concat([d.update(z.gzipSync(Buffer.from('{"lines":["ok"]}'))),d.final()]);
fs.writeFileSync(process.argv[1],Buffer.concat([iv,d.getAuthTag(),body]));
"""
        path = self.root / 'diagnose' / 'te' / 'test.bin'
        path.parent.mkdir(parents=True)
        sp.run(['node', '-e', code, str(path)], check=True)
        env = dict(PATH=os.environ['PATH'], CDSS_STAGE_RESULT_STORE_PATH=str(self.root),
                   CASE_SNAPSHOT_ENCRYPTION_KEY='synthetic')
        def run():
            return sp.run(['node', str(HERE / 'stage-export.mjs'), '2026-01-01T00:00:00Z'],
                          env=env, text=True, capture_output=True)
        ok = run()
        self.assertEqual(ok.returncode, 0)
        self.assertEqual(len(ok.stdout.splitlines()), 1)
        self.assertEqual(json.loads(ok.stderr)['exported'], 1)
        path.write_bytes(b'bad')
        failed = run()
        self.assertNotEqual(failed.returncode, 0)
        self.assertEqual(json.loads(failed.stderr)['failed'], 1)


if __name__ == '__main__':
    unittest.main()
