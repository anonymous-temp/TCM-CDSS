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
metrics = module('metrics')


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
        return retain.import_rows(rows(*values), folder, 'requests', self.work)

    def test_merge_and_scope(self):
        value = event('abc', tenant='hospital-a')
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
            stream = io.BytesIO(b'access-20261211000000\n' + base64.b64encode(body) + b'\n.\n')
            return retain.import_logs(stream, target, self.work)
        self.assertEqual([put(x) for x in [b'a', b'a', b'b']], [1, 0, 1])
        self.assertEqual(sorted(gzip.decompress(p.read_bytes()) for p in target.iterdir()), [b'a', b'b'])
        for bad in [b'../out\n.\n', b'access-20261211000000\nYQ==\n']:
            with self.assertRaises(ValueError):
                retain.import_logs(io.BytesIO(bad), target, self.work)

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

    def test_retired_host_is_never_contacted_and_only_reviewed_where_it_has_data(self):
        """2026-12-16..21: the old host's export key was gone, its failed pull stopped the whole review for six days."""
        self.assertEqual(retain.KINDS, ('requests', 'stages', 'nginx'))
        self.assertNotIn('ssh', (HERE / 'retain.py').read_text().replace('no-ssh', ''))
        with self.assertRaises(ValueError):
            retain.run('logs')
        folder = self.root / 'bin'
        folder.mkdir()
        script = folder / 'ledger-scan.py'
        script.write_text('import sys,pathlib; print("cases", len(list(pathlib.Path(sys.argv[1]).glob("*.r1.json"))))')
        old = review.SCANNERS
        self.addCleanup(setattr, review, 'SCANNERS', old)
        review.SCANNERS = {script.name: hashlib.sha256(script.read_bytes()).hexdigest()}
        self.add('official', event('a'), event('a', True))
        def hosts():
            review.review(self.root, '20261211')
            return sorted(json.loads((self.root / 'review' / '20261211' / 'current' / 'counts.json').read_text()))
        self.assertEqual(hosts(), ['official'])
        self.add('old', event('b'), event('b', True))
        self.assertEqual(hosts(), ['official', 'old'])

    def test_metrics_counts_customer_cases_only(self):
        final = lambda body: '\n'.join(map(json.dumps, [{'content': review.FINAL + '<!-- DIAGNOSIS_JSON_START -->' + json.dumps(body) + '<!-- DIAGNOSIS_JSON_END -->'}, {'content': '[END]'}]))
        def call(ex, stage, body, case='100000000000000001', minute=0, ms=2000, status=200, reuse=None, conversation=None, second=1):
            ts = f'2026-12-20T02:{minute:02d}:{second:02d}Z'
            state = {'id': case, 'customerId': 'c1', 'conversation': conversation or []}
            return [dict(ts=ts, customerIdHeader='c1', route='/api/diagnosis/' + stage, exchangeId=ex, body={'caseState': state}),
                    dict(ts=ts, customerIdHeader='c1', route='/api/diagnosis/' + stage, exchangeId=ex, kind='response', status=status, ms=ms, stageResult=reuse, body=body)]
        gate = lambda status: json.dumps({'safetyGate': {'status': status, 'missingItemCodes': []}})
        dx = lambda name, items: final({'overview': {'primarySyndrome': name, 'recommendedFormulaNames': []}, 'westernDiagnosis': {'primary': {'name': '咳嗽待查'}},
                                       'pathogenesis': {'natureDifferentiation': {'items': items}}})
        rx = lambda name, rows: final({'formula': {'candidates': [{'name': name, 'herbs': [{'name': '甘草'}] * 8}], 'modifications': rows}})
        skip = [{'role': 'assistant', 'content': '问'}, {'role': 'user', 'content': '本次未能确认，请继续现场评估'}]
        self.add('official', *call('q', 'question', '{}'), *call('r', 'red-flags', gate('red_flag'), minute=1), *call('d', 'diagnose', dx('肺气上逆证', []), minute=2, reuse='joined'),
                 *call('p', 'prescribe', rx('自拟方', [{'trigger': '咳嗽'}] * 2), minute=3, conversation=skip), *call('a', 'assess', '{}', minute=4),
                 *call('x', 'question', '{}', case='probe-case-1'), *call('y', 'question', '{}', case='100000000000000002', status=429))
        day = metrics.day_metrics(self.root, '20261220', frozenset(['肺气上逆证']))
        self.assertEqual(day['traffic'], {'cases': 2, 'clinics': 1, 'requests': 6, 'selfTest': 1, 'notOk': {'429': 1}})
        self.assertEqual((day['paths']['跳过'], day['paths']['未走完'], day['paths']['重跑']), (1, 1, 0))
        self.assertEqual(day['waitSeconds']['跳过'], [10.0, 10.0, 10.0])
        self.assertEqual(day['readyPercent'], {'diagnose': 100.0, 'prescribe': 0.0})
        self.assertEqual((day['gate']['red_flag'], day['diagnosis']['中性证名'], day['diagnosis']['病性栏空'], day['diagnosis']['西医待查']), (1, 1, 1, 1))
        self.assertEqual([day['prescription'][k] for k in ('自拟方', '加减为零', '加减两条以上', '药味合计')], [1, 0, 1, 8])
        metrics.neutral_names = lambda *_: frozenset(['肺气上逆证'])
        metrics.write(self.root, ['20261220'])
        text = (self.root / 'metrics' / 'table.md').read_text()
        self.assertIn('| 20261220 | 2/1 |', text)
        self.assertNotIn('100000000000000001', text + (self.root / 'metrics' / '20261220.json').read_text())
        self.assertNotIn('c1', (self.root / 'metrics' / '20261220.json').read_text())

    def test_metrics_reads_container_logs_once(self):
        folder = self.root / 'container-logs'
        folder.mkdir()
        block = ("2026-12-20T01:00:00.000Z [tcm-cdss:telemetry] model_task {\n2026-12-20T01:00:00.000Z   task: 'm03',\n2026-12-20T01:00:00.000Z   model: 'deepseek-flash',\n"
                 "2026-12-20T01:00:00.000Z   outcome: 'timeout',\n2026-12-20T01:00:00.000Z   durationMs: 4000\n2026-12-20T01:00:00.000Z }\n"
                 "2026-12-20T01:00:01.000Z [tcm-cdss:telemetry] structured_strict_fallback { stage: 'diagnose' }\n"
                 "2026-12-19T15:59:59.000Z [tcm-cdss:telemetry] structured_strict_fallback { stage: 'diagnose' }\n")
        for name in ('logs-a.log.gz', 'logs-b.log.gz'):  # overlapping snapshots of one container
            with gzip.open(folder / name, 'wt') as f:
                f.write(block)
        seen = metrics.log_metrics('20261220', folder)
        self.assertEqual(seen['calls'], {'deepseek-flash': [1, 1, 4.0]})
        self.assertEqual(seen['events']['严格兜底'], 1)

    def test_metrics_shows_when_an_outside_search_is_down(self):
        folder = self.root / 'container-logs'
        folder.mkdir()
        at = '2026-12-20T01:00:0%d.000Z'
        down = ''.join(f"{at % i} [tcm-cdss:timing] evidence_fetch {{\n{at % i}   kind: 'literature',\n{at % i}   durationMs: 9000,\n{at % i}   reason: 'upstream_error',\n"
                       f"{at % i}   source: 'network'\n{at % i} }}\n" for i in (1, 2))
        fine = (f"{at % 3} [tcm-cdss:timing] evidence_fetch {{ kind: 'guide', durationMs: 2000, reason: 'ok', source: 'network' }}\n"
                f"{at % 4} [tcm-cdss:timing] evidence_fetch {{ kind: 'guide', durationMs: 3000, reason: 'no_hits', source: 'network' }}\n"
                f"{at % 5} [tcm-cdss:timing] evidence_fetch {{ kind: 'literature', durationMs: 0, reason: 'ok', source: 'cache' }}\n"
                f"{at % 6} [tcm-cdss:timing] evidence_fetch {{ kind: 'literature', durationMs: 0, reason: 'source_down', source: 'skipped' }}\n")
        with gzip.open(folder / 'logs-a.log.gz', 'wt') as f:
            f.write(down + fine)
        seen = metrics.log_metrics('20261220', folder)
        self.assertEqual(seen['evidence'], {'文献': [3, 3, 9.0], '指南': [2, 0, 3.0]})
        record = dict(day='20261220', traffic={'cases': 1, 'clinics': 1, 'requests': 1, 'selfTest': 0, 'notOk': {}}, paths={}, waitSeconds={}, stageSeconds={},
                      readyPercent={}, gate={}, diagnosis={}, prescription={}, model=seen)
        self.assertIn('| 0.0%/100.0%/－ |', metrics.table([record]))
        self.assertIn('| －/－/－ |', metrics.table([dict(record, model={'calls': {}, 'events': {}})]))  # days written before this column existed

    def test_metrics_counts_inventory_reads_apart(self):
        folder = self.root / 'container-logs'
        folder.mkdir()
        rows = [('loaded', 3), ('loaded', 5), ('absent', 2), ('timeout', 1308)]
        text = ''.join(f"2026-12-20T01:00:0{i}.000Z [tcm-cdss:inventory] clinical_read {{\n2026-12-20T01:00:0{i}.000Z   result: '{state}',\n"
                       f"2026-12-20T01:00:0{i}.000Z   durationMs: {ms},\n2026-12-20T01:00:0{i}.000Z   customerHash: '0123456789abcdef0123456789abcdef'\n"
                       f"2026-12-20T01:00:0{i}.000Z }}\n" for i, (state, ms) in enumerate(rows))
        text += "2026-12-20T01:00:08.000Z [tcm-cdss:inventory] clinical_read { result: 'absent', durationMs: 4 }\n"
        with gzip.open(folder / 'logs-a.log.gz', 'wt') as f:
            f.write(text)
        seen = metrics.log_metrics('20261220', folder)
        self.assertEqual({k: v[0] for k, v in seen['inventory'].items()}, {'loaded': 2, 'absent': 2, 'timeout': 1})
        record = dict(day='20261220', traffic={'cases': 1, 'clinics': 1, 'requests': 1, 'selfTest': 0, 'notOk': {}}, paths={}, waitSeconds={}, stageSeconds={},
                      readyPercent={}, gate={}, diagnosis={}, prescription={}, model=seen)
        self.assertIn('| 2/2/1 |', metrics.table([record]))
        self.assertIn('| －/－/－ |', metrics.table([dict(record, model={'calls': {}, 'events': {}})]))  # days written before this column existed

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
