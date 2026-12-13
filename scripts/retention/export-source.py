"""Fixed read-only exports. Run on each source, stream directly to the retention host."""
import base64
import datetime as dt
import gzip
import json
import os
from pathlib import Path
import re
import subprocess as sp
import sys

HERE = Path(__file__).resolve().parent
VOLUME = 'tcm-cdss-prod_tcm-cdss-runtime'


def containers(include_stopped=False):
    cmd = ['docker', 'ps', *(['-a'] if include_stopped else []),
           '--filter', 'volume=' + VOLUME, '--format', '{{.ID}}']
    ids = sp.check_output(cmd, text=True, timeout=30).splitlines()
    if not ids or any(not re.fullmatch('[0-9a-f]{12,64}', cid) for cid in ids):
        raise RuntimeError('container discovery failed')
    return ids


def clinical(kind, start, stream):
    ids = containers()
    if len(ids) != 1:
        raise RuntimeError('ambiguous clinical source')
    requests = kind == 'requests'
    script = HERE / ('request-archive-export.mjs' if requests else 'stage-export.mjs')
    with script.open('rb') as source:
        cmd = ['docker', 'exec', '-i', ids[0], 'node', '--input-type=module', '-',
               ('--since=' if requests else '') + start]
        with sp.Popen(cmd, stdin=source, stdout=sp.PIPE, stderr=sp.PIPE) as p:
            lines = 0
            for line in p.stdout:
                lines += 1
                stream.write(line)
            summary = p.stderr.read()
            if p.wait() != 0:
                raise RuntimeError('clinical source failed')
    report = json.loads(summary)
    if (report.get('exported') != lines or report.get('failed') != 0
            or report.get('otherKey') != 0 or 'files' not in report):
        raise RuntimeError('incomplete clinical source')


def log_chunks(stream):
    # Keep stdout and stderr together, with docker timestamps like the original snapshot job.
    for cid in containers(True):
        with sp.Popen(['docker', 'logs', '--timestamps', cid], stdout=sp.PIPE, stderr=sp.STDOUT) as p:
            stream.write((cid + '\n').encode())
            while data := p.stdout.read(65536):
                stream.write(base64.b64encode(data) + b'\n')
            if p.wait():
                raise RuntimeError('incomplete container log')
            stream.write(b'.\n')


def nginx(stream):
    for item in sorted(Path('/var/log/nginx').glob('*.log.*.gz')):
        match = re.fullmatch(r'(access|error)\.log\.\d+\.gz', item.name)
        if not match or item.is_symlink():
            continue
        stamp = dt.datetime.fromtimestamp(item.stat().st_mtime, dt.timezone.utc).strftime('%Y%m%d%H%M%S')
        stream.write((match[1] + '-' + stamp + '\n').encode())
        with gzip.open(item, 'rb') as source:
            for line in source:
                if b'/tcm-cdss' in line:
                    stream.write(base64.b64encode(line) + b'\n')
        stream.write(b'.\n')


if __name__ == '__main__':
    os.umask(0o077)
    kind, since = sys.argv[1:]
    if not re.fullmatch('[0-9]{10}', since):
        raise SystemExit(2)
    start = dt.datetime.fromtimestamp(int(since), dt.timezone.utc).isoformat().replace('+00:00', 'Z')
    with gzip.GzipFile(fileobj=sys.stdout.buffer, mode='wb', compresslevel=3) as out:
        if kind in ('requests', 'stages'):
            clinical(kind, start, out)
        elif kind == 'logs':
            log_chunks(out)
        elif kind == 'nginx':
            nginx(out)
        else:
            raise SystemExit(2)
