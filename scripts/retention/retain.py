"""Daily collection on the official /data volume. Never run on a workstation."""
import base64
from contextlib import contextmanager, ExitStack
from datetime import datetime, timezone, timedelta
import fcntl
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess as sp
import sys
import tempfile
import time

ROOT = Path('/data/tcm-cdss/retention/daily-review')
BIN = ROOT / 'bin'
BJ = timezone(timedelta(hours=8))
# The old host has had no customer traffic since 2026-12-14 and its export key was removed on 2026-12-16.
# Its collected days stay in live/old and are still reviewed; nothing is pulled from it any more.
KINDS = ('requests', 'stages', 'nginx')


def validate_root():
    if Path(__file__).resolve().parent != BIN or ROOT.is_symlink() or ROOT.stat().st_mode & 0o077:
        raise RuntimeError('protected daily-review directory required')
    if shutil.disk_usage(ROOT).free < 10 * 1024**3:
        raise RuntimeError('insufficient space')
    os.umask(0o077)


@contextmanager
def fetch(kind, since):
    args = ['/usr/bin/python3', '-I', str(BIN / 'export-source.py'), kind, str(since)]
    with tempfile.TemporaryFile(dir=ROOT / 'work') as buf:
        result = sp.run(args, stdout=buf, stderr=sp.DEVNULL, timeout=1500)
        if result.returncode:
            raise RuntimeError(f'{kind} export exit {result.returncode}')
        if buf.tell() < 20:
            raise RuntimeError('missing gzip stream')
        buf.seek(0)
        with gzip.GzipFile(fileobj=buf) as data:
            yield data
            if data.read(1):
                raise RuntimeError('stream not consumed')


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def import_logs(data, folder, work):
    pattern = r'(access|error)-[0-9]{14}'
    count = 0
    for header in data:
        name = header.decode().strip()
        if not re.fullmatch(pattern, name):
            raise ValueError('bad log name')
        tmp = work / 'log.gz'
        with tmp.open('wb') as raw, gzip.GzipFile(filename='', fileobj=raw, mode='wb', mtime=0) as dest:
            for line in data:
                if line == b'.\n':
                    break
                dest.write(base64.b64decode(line.rstrip(), validate=True))
            else:
                raise ValueError('incomplete log')
        target = folder / (name + '.gz')
        if target.exists():
            prev = digest(target)
            if digest(tmp) == prev:
                tmp.unlink()
                continue
            # The same rotated file name with other content: keep the previous copy next to it.
            backup = folder / (name + '-' + prev + '.gz')
            if not backup.exists():
                os.link(target, backup)
        os.replace(tmp, target)
        count += 1
    return count


def day_of(row, kind):
    if kind == 'requests':
        stamp = datetime.fromisoformat(row['ts'])
    elif row.get('finishedAt'):
        stamp = datetime.fromtimestamp(row['finishedAt'] / 1000, timezone.utc)
    else:
        stamp = datetime.fromisoformat(row['mtime'])
    if not stamp.tzinfo:
        raise ValueError('missing timezone')
    return stamp.astimezone(BJ).strftime('%Y%m%d')


def import_rows(data, folder, kind, work):
    # Split the overlapping window by Beijing date. Never advance the cursor on partial exports.
    days = {}
    with ExitStack() as stack:
        for line in data:
            row = json.loads(line)
            day = day_of(row, kind)
            if day not in days:
                days[day] = stack.enter_context(gzip.open(work / day, 'wb', compresslevel=3))
            days[day].write(line)
    new = 0
    for day in sorted(days):
        target = folder / (day + '.ndjson.gz')
        temp = work / 'merged.gz'
        seen = set()
        added = 0
        with gzip.open(temp, 'wb', compresslevel=4) as out:
            for path in [target, work / day]:
                if not path.exists():
                    continue
                with gzip.open(path) as rows:
                    for line in rows:
                        key = hashlib.sha256(line).digest()
                        if key in seen:
                            continue
                        seen.add(key)
                        out.write(line)
                        added += int(path != target)
        if added:
            os.replace(temp, target)
            new += added
    return new


def collect(kind, now):
    folder = ROOT / 'live' / 'official' / kind
    folder.mkdir(parents=True, exist_ok=True)
    checkpoint = folder / 'last-success'
    # Initial import spans two complete Beijing days before the handover.
    since = (int(checkpoint.read_text()) - 1800 if checkpoint.exists()
             else int(datetime(2026, 12, 11, tzinfo=BJ).timestamp()))
    if not 0 < since < now:
        raise RuntimeError('invalid checkpoint')
    with tempfile.TemporaryDirectory(dir=ROOT / 'work') as work, fetch(kind, since) as stream:
        if kind == 'nginx':
            added = import_logs(stream, folder, Path(work))
        else:
            added = import_rows(stream, folder, kind, Path(work))
        tmp = Path(work) / 'cursor'
        tmp.write_text(str(now) + '\n')
        os.replace(tmp, checkpoint)
    print(kind, 'added', added, flush=True)


def run(mode):
    if mode != 'daily':
        raise ValueError('unsupported job')
    validate_root()
    errors = 0
    with (ROOT / 'work' / 'operation.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        now = int(time.time())
        for kind in KINDS:
            try:
                collect(kind, now)
            except Exception as exc:
                errors += 1
                print('FAILED', kind, type(exc).__name__, file=sys.stderr)
        if not errors:
            # Catch up missed dates after downtime. A failed scan never advances the review checkpoint.
            mark = ROOT / 'live' / 'review-through'
            yesterday = datetime.fromtimestamp(now, BJ).date() - timedelta(days=1)
            first = datetime.strptime(mark.read_text().strip(), '%Y%m%d').date() if mark.exists() else datetime(2026,12,11).date()
            cursor = min(first, yesterday)
            days = []
            while cursor <= yesterday:
                day = cursor.strftime('%Y%m%d')
                sp.run(['/usr/bin/python3', '-I', str(BIN / 'review.py'), day], check=True, timeout=1500)
                tmp = mark.with_suffix('.next')
                tmp.write_text(day + '\n')
                os.replace(tmp, mark)
                days.append(day)
                cursor += timedelta(days=1)
            # The aggregate table comes after the review; its failure is reported but does not hold the checkpoint back.
            table = sp.run(['/usr/bin/python3', '-I', str(BIN / 'metrics.py'), *days], timeout=1500)
            errors += table.returncode != 0
    return int(bool(errors))


if __name__ == '__main__':
    sys.exit(run(*sys.argv[1:]))
