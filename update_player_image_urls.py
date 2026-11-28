
#!/usr/bin/env python3
"""Update ONLY public.players.image_path with direct image URLs from Excel.

Default is dry-run. Add --apply to write updates.
Run from the IPL project root so .env.maintenance is read there.
"""

import argparse
import json
import os
import sys
import time
import unicodedata
from pathlib import Path
from urllib.parse import quote
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

from openpyxl import load_workbook


EXCEL = Path(__file__).with_name('ipl_players_names_urls_final.xlsx')
REPORT_DIR = Path('scripts/reports')


def load_env(path=Path('.env.maintenance')):
    if not path.exists():
        return

    for raw in path.read_text(encoding='utf-8').splitlines():
        line = raw.strip()

        if not line or line.startswith('#') or '=' not in line:
            continue

        k, v = line.split('=', 1)
        os.environ.setdefault(
            k.strip(),
            v.strip().strip('"').strip("'")
        )


def norm(value):
    value = unicodedata.normalize(
        'NFKC', str(value or '')
    ).casefold()

    return ' '.join(value.split())


# Alternative Excel names mapped to existing Supabase player names.
PLAYER_ALIASES = {
    norm('Ramakrishna Ghosh'): norm('Ramakrishnan Ghosh'),
}


def api(method, url, key, payload=None, prefer=None, extra_headers=None):
    body = None if payload is None else json.dumps(payload).encode('utf-8')

    headers = {
        'apikey': key,
        'Authorization': f'Bearer {key}',
        'Content-Type': 'application/json'
    }

    if prefer:
        headers['Prefer'] = prefer

    if extra_headers:
        headers.update(extra_headers)

    req = Request(
        url,
        data=body,
        headers=headers,
        method=method
    )

    with urlopen(req, timeout=45) as response:
        raw = response.read()
        return json.loads(raw.decode('utf-8')) if raw else None


def main():

    parser = argparse.ArgumentParser(
        description='Match Excel player names and update only players.image_path with image URLs.'
    )

    parser.add_argument(
        '--apply',
        action='store_true',
        help='Actually write updates. Without this, performs a dry run.'
    )

    args = parser.parse_args()

    load_env()

    base = os.getenv('SUPABASE_URL', '').rstrip('/')
    key = os.getenv('SUPABASE_SERVICE_ROLE_KEY', '')

    if not base or not key:
        sys.exit(
            'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY. '
            'Configure them in the IPL project root .env.maintenance file.'
        )

    if key.startswith('sb_publishable_'):
        sys.exit(
            'The key in SUPABASE_SERVICE_ROLE_KEY is a publishable key. '
            'Use the service-role/secret key only in local .env.maintenance.'
        )

    if not EXCEL.exists():
        sys.exit(f'Excel file not found: {EXCEL}')

    wb = load_workbook(
        EXCEL,
        read_only=True,
        data_only=True
    )

    ws = wb['Players'] if 'Players' in wb.sheetnames else wb.active

    rows = list(ws.iter_rows(values_only=True))

    if not rows or len(rows[0]) < 2:
        sys.exit('Excel sheet must have Player Name and Image URL columns.')

    headers = [
        str(x or '').strip().casefold()
        for x in rows[0]
    ]

    try:
        name_col = headers.index('player name')
        url_col = headers.index('image url')

    except ValueError:
        sys.exit(
            'Excel headers must be exactly: Player Name, Image URL'
        )

    sheet = []
    seen = set()

    for line_no, row in enumerate(rows[1:], start=2):

        name = str(row[name_col] or '').strip()
        image_url = str(row[url_col] or '').strip()

        if not name and not image_url:
            continue

        if not name or not image_url:
            print(
                f'SKIP Excel row {line_no}: missing player name or image URL'
            )
            continue

        if not image_url.startswith(('https://', 'http://')):
            print(f'SKIP {name}: URL is not HTTP(S)')
            continue

        key_name = norm(name)

        if key_name in seen:
            print(f'SKIP {name}: duplicate name in Excel')
            continue

        seen.add(key_name)

        sheet.append({
            'name': name,
            'norm': key_name,
            'url': image_url,
            'row': line_no
        })

    # Read existing players from Supabase.
    players = []
    offset = 0

    while True:

        batch = api(
            'GET',
            f'{base}/rest/v1/players?select=id,full_name,image_path&order=id&limit=1000&offset={offset}',
            key
        )

        players.extend(batch or [])

        if not batch or len(batch) < 1000:
            break

        offset += len(batch)

    # Build database name lookup.
    by_name = {}

    for player in players:

        by_name.setdefault(
            norm(player.get('full_name')),
            []
        ).append(player)

    updates = []
    skipped = []

    # Match Excel names, including aliases.
    for item in sheet:

        match_name = PLAYER_ALIASES.get(
            item['norm'],
            item['norm']
        )

        matches = by_name.get(match_name, [])

        if len(matches) != 1:

            skipped.append({
                'name': item['name'],
                'reason': (
                    'no matching database player'
                    if not matches
                    else 'ambiguous duplicate database names'
                )
            })

            continue

        player = matches[0]

        updates.append({
            'name': item['name'],
            'id': player['id'],
            'old_image_path': player.get('image_path'),
            'new_image_path': item['url'],
            'url': item['url']
        })

    # Display matching results.
    print(f'Excel URL rows: {len(sheet)}')
    print(f'Existing database players read: {len(players)}')
    print(f'Exact name matches ready: {len(updates)}')
    print(f'Unmatched/ambiguous: {len(skipped)}')

    for item in skipped:
        print(f"  - {item['name']}: {item['reason']}")

    for item in updates:
        print(f"  MATCH: {item['name']} -> {item['id']}")

    changed = 0
    failures = []

    # Update ONLY image_path for existing players.
    if args.apply:

        for item in updates:

            try:

                target = (
                    f"{base}/rest/v1/players"
                    f"?id=eq.{quote(item['id'], safe='')}"
                )

                api(
                    'PATCH',
                    target,
                    key,
                    {'image_path': item['new_image_path']},
                    prefer='return=minimal'
                )

                changed += 1

                print(f"UPDATED: {item['name']}")

            except Exception as exc:

                failures.append({
                    'name': item['name'],
                    'error': str(exc)
                })

                print(f"FAILED: {item['name']}: {exc}")

    # Save import report.
    REPORT_DIR.mkdir(
        parents=True,
        exist_ok=True
    )

    report_path = REPORT_DIR / (
        f"image-url-import-{time.strftime('%Y%m%d-%H%M%S')}.json"
    )

    report = {
        'mode': 'apply' if args.apply else 'dry-run',
        'excel_rows': len(sheet),
        'database_players': len(players),
        'matched': len(updates),
        'updated': changed,
        'skipped': skipped,
        'failures': failures,
        'matches': updates
    }

    report_path.write_text(
        json.dumps(report, indent=2, ensure_ascii=False),
        encoding='utf-8'
    )

    print(f'\nReport: {report_path}')

    if args.apply:

        print(
            f'Finished. Updated image_path for {changed} '
            'existing player records. No player rows were inserted or deleted.'
        )

        if failures:
            sys.exit(1)

    else:

        print(
            '\nDRY RUN ONLY: database unchanged. '
            'Review the matches, then run again with --apply to write URLs.'
        )


if __name__ == '__main__':

    try:
        main()

    except HTTPError as e:

        detail = e.read().decode('utf-8', 'replace')

        sys.exit(
            f'Supabase HTTP error {e.code}: {detail}'
        )

    except URLError as e:

        sys.exit(f'Network error: {e}')
