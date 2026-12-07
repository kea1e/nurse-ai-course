#!/usr/bin/env python3
"""Validate and upsert a private Nurse AI Course content tree into Supabase."""
import argparse
import json
import re
from datetime import date
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import yaml

ROOT = Path(__file__).resolve().parents[1]
SECRETS = Path('~/.hermes/secrets/nurse-course-supabase.env').expanduser()
SLUG = re.compile(r'[a-z0-9]+(?:-[a-z0-9]+)*')
STEP = re.compile(r'^ {0,3}- \[ \] \{#([a-z0-9]+(?:-[a-z0-9]+)*)\}[ \t]+\S', re.MULTILINE)


def string(value, name):
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f'{name} must be nonempty text')
    return value.strip()


def read_module(path):
    text = path.read_text(encoding='utf-8-sig')
    match = re.match(r'\A---[ \t]*\n(.*?)\n---[ \t]*(?:\n|\Z)(.*)\Z', text, re.DOTALL)
    if not match:
        raise ValueError(f'{path.name}: missing YAML front matter')
    raw, body = match.groups()
    try:
        meta = yaml.safe_load(raw)
    except yaml.YAMLError:
        raise ValueError(f'{path.name}: invalid YAML front matter') from None
    if not isinstance(meta, dict):
        raise ValueError(f'{path.name}: expected a YAML mapping')
    mid = string(meta.get('id'), 'id')
    if not SLUG.fullmatch(mid) or mid != path.stem:
        raise ValueError(f'{path.name}: id must match its kebab-case filename')
    order, minutes, walkaways = (meta.get(key) for key in ('order', 'minutes', 'walkaways'))
    if type(order) is not int or order < 0 or type(minutes) is not int or minutes < 1:
        raise ValueError(f'{path.name}: expected nonnegative order and positive minutes')
    if not isinstance(walkaways, list) or not walkaways or any(type(x) is not int or x not in (1, 2, 3) for x in walkaways) or len(set(walkaways)) != len(walkaways):
        raise ValueError(f'{path.name}: expected distinct walkaways numbered 1 to 3')
    if not body.strip():
        raise ValueError(f'{path.name}: missing module body')
    steps = STEP.findall(body)
    if len(steps) != len(set(steps)):
        raise ValueError(f'{path.name}: duplicate checklist step id')
    return dict(id=mid, ord=order, title=string(meta.get('title'), 'title'), minutes=minutes,
                summary=string(meta.get('summary'), 'summary'), walkaways=walkaways, body_md=body)


def collect(root):
    if not root.is_dir():
        raise ValueError('Private content directory not found; provide --content-dir')
    modules = [read_module(path) for path in sorted((root / 'modules').glob('*.md'))]
    if len({row['ord'] for row in modules}) != len(modules):
        raise ValueError('Module order numbers must be unique')
    datasets = []
    for path in sorted((root / 'datasets').glob('*.csv')):
        with path.open(encoding='utf-8-sig', newline='') as stream:
            datasets.append(dict(id=path.stem, filename=path.name, csv_text=stream.read()))
    source_path = root / 'sources.json'
    sources = json.loads(source_path.read_text(encoding='utf-8-sig')) if source_path.exists() else []
    if not isinstance(sources, list) or any(not isinstance(row, dict) for row in sources):
        raise ValueError('sources.json must be an array of objects')
    clean_sources = []
    for row in sources:
        data = {name: string(row.get(name), name) for name in ('id', 'title', 'publisher', 'url', 'verified_on')}
        if not data['url'].startswith(('https://', 'http://')):
            raise ValueError('Source URLs must be HTTP(S)')
        if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', data['verified_on']):
            raise ValueError('Source verified_on must use YYYY-MM-DD')
        data['verified_on'] = date.fromisoformat(data['verified_on']).isoformat()
        points = row.get('key_points')
        if not isinstance(points, list) or row.get('covers') is None:
            raise ValueError('Every source needs covers and a key_points list')
        clean_sources.append({**data, 'covers': row['covers'], 'key_points': [string(p, 'key point') for p in points]})
    if len({row['id'] for row in clean_sources}) != len(clean_sources):
        raise ValueError('Source ids must be unique')
    glossary = root / 'glossary.md'
    pages = [dict(id='glossary', body_md=glossary.read_text(encoding='utf-8-sig'))] if glossary.exists() else []
    return dict(modules=modules, datasets=datasets, sources=clean_sources, course_pages=pages)


def load_env(path):
    values = {}
    for line in path.read_text(encoding='utf-8').splitlines():
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        name, sep, value = line.removeprefix('export ').partition('=')
        if not sep:
            raise ValueError('Expected KEY=VALUE entries in secrets file')
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        values[name.strip()] = value
    return values


def upsert(url, key, table, rows):
    headers = {'apikey': key, 'Content-Type': 'application/json',
               'Prefer': 'resolution=merge-duplicates,return=minimal'}
    if not key.startswith('sb_secret_'):
        headers['Authorization'] = f'Bearer {key}'
    for offset in range(0, len(rows), 50):
        request = Request(f'{url}/rest/v1/{table}?on_conflict=id',
                          data=json.dumps(rows[offset:offset + 50], ensure_ascii=False).encode('utf-8'),
                          headers=headers, method='POST')
        try:
            with urlopen(request, timeout=30):
                pass
        except HTTPError as error:
            raise RuntimeError(f'{table}: Supabase returned HTTP {error.code}') from None
        except URLError:
            raise RuntimeError(f'{table}: could not reach Supabase') from None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--content-dir', type=Path, default=ROOT / 'content')
    parser.add_argument('--secrets', type=Path, default=SECRETS)
    parser.add_argument('--dry-run', action='store_true', help='Validate without loading credentials or uploading')
    args = parser.parse_args()
    try:
        rows = collect(args.content_dir)
        if not args.dry_run:
            env = load_env(args.secrets.expanduser())
            url, key = env['SUPABASE_URL'].rstrip('/'), env['SUPABASE_SERVICE_ROLE_KEY']
            if not url.startswith(('https://', 'http://127.0.0.1:', 'http://localhost:')) or not key:
                raise ValueError('Expected a Supabase HTTPS URL or local loopback and a service-role key')
            for table, batch in rows.items():
                upsert(url, key, table, batch)
    except (ValueError, OSError, RuntimeError, KeyError) as error:
        parser.exit(1, f'Sync failed: {error}\n')
    prefix = 'Validated' if args.dry_run else 'Upserted'
    print(prefix + ': ' + ', '.join(f'{name}={len(batch)}' for name, batch in rows.items()))


if __name__ == '__main__':
    main()
