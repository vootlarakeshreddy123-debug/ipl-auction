#!/usr/bin/env python3
"""
Import batting / bowling style from the player CSV (or XLSX) sheets into the Supabase `players` table.

WHAT IT TOUCHES
  Only players.batting_style and players.bowling_style. Never names, roles, base prices, overseas flag, images,
  previous team or anything else. Never inserts or deletes players.

DEFAULT BEHAVIOUR (safe)
  * Dry run: nothing is written unless you pass --apply.
  * Fills a field only when the database value is empty. Pass --overwrite to also replace values that already exist.
  * A player is matched only when the name matches exactly (ignoring case, accents, punctuation and word order)
    and the sheets give one unambiguous answer. Everything else is listed in the report, never guessed.
    Close-but-not-exact names are only *suggested*; --include-fuzzy applies them too, but review the report first:
    similar names can be different people (e.g. "Raghu Sharma" vs "Rahul Sharma").

CONFIG
  Reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from .env.maintenance (the same file the other scripts use).
  The key is only sent to your own Supabase project as a request header. It is never printed, logged or written to the report.
  Python 3.9+, standard library only (openpyxl is needed only if you pass .xlsx files).

USAGE (PowerShell, from the project root)
  python scripts/import_player_styles.py                    # dry run, writes a report
  python scripts/import_player_styles.py --apply            # writes to Supabase
  python scripts/import_player_styles.py --apply --overwrite
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import difflib
import json
import os
import re
import sys
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DIR = ROOT / "scripts" / "player-data"
PRIMARY_DEFAULT = ["players-data-updated.csv"]
SECONDARY_DEFAULT = ["Cleaned_IPL_Player_Summary_With_Img.csv"]
EMPTY = {"", "null", "none", "nan", "n/a", "na", "-", "dnb", "does not bowl"}


# ----------------------------------------------------------------------------- text helpers
def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def name_key(s: str) -> str:
    return " ".join(sorted(norm(s).split()))  # word order does not matter: "Kartikeya Kumar" == "Kumar Kartikeya"


def blank(v) -> bool:
    return v is None or str(v).strip().lower() in EMPTY


def clean_bat(v) -> str | None:
    if blank(v):
        return None
    t = norm(str(v))
    if t.startswith("right"):
        return "Right-hand bat"
    if t.startswith("left"):
        return "Left-hand bat"
    return str(v).strip()


def _one_bowl(part: str) -> str | None:
    t = norm(part)
    if not t or t in EMPTY:
        return None
    t = re.sub(r"\bright arm\b", "right-arm", t)
    t = re.sub(r"\bleft arm\b", "left-arm", t)
    t = re.sub(r"\boffbreak\b", "off break", t)
    t = re.sub(r"\blegbreak\b", "leg break", t)
    t = re.sub(r"\bfast medium\b", "fast-medium", t)
    t = re.sub(r"\bmedium fast\b", "medium-fast", t)
    return t[0].upper() + t[1:]


def clean_bowl(v) -> str | None:
    if blank(v):
        return None
    parts = [p for p in (_one_bowl(x) for x in str(v).split(",")) if p]
    seen: list[str] = []
    for p in parts:
        if p not in seen:
            seen.append(p)
    return " / ".join(seen) or None


# ----------------------------------------------------------------------------- file readers
def read_rows(path: Path) -> list[dict]:
    if path.suffix.lower() in (".xlsx", ".xlsm"):
        try:
            import openpyxl  # type: ignore
        except ImportError:
            sys.exit(f"{path.name} is an Excel file. Install openpyxl (pip install openpyxl) or save it as CSV.")
        ws = openpyxl.load_workbook(path, read_only=True, data_only=True).active
        it = ws.iter_rows(values_only=True)
        head = [str(h or "").strip() for h in next(it)]
        return [dict(zip(head, ["" if c is None else str(c) for c in r])) for r in it]
    raw = path.read_bytes()
    # Some sheets mix UTF-8 and Windows-1252 text; decode line by line so names never turn into "Â" noise.
    lines = []
    for ln in raw.split(b"\n"):
        try:
            lines.append(ln.decode("utf-8"))
        except UnicodeDecodeError:
            lines.append(ln.decode("cp1252", "replace"))
    text = "\n".join(lines).lstrip("\ufeff")
    text = text.replace("\u00c2\u00a0", " ").replace("\u00a0", " ")   # double-encoded / non-breaking spaces
    return [{(k or "").strip(): (v or "") for k, v in r.items()} for r in csv.DictReader(text.splitlines())]


def pick(row: dict, *names: str) -> str:
    low = {k.lower(): v for k, v in row.items()}
    for n in names:
        if n.lower() in low:
            return low[n.lower()]
    return ""


def load_sources(primary: list[Path], secondary: list[Path]):
    """Returns {name_key: [ {bat, bowl, source, label} ]}. Primary sheets are consulted before secondary ones."""
    idx: dict[str, list[dict]] = {}
    notes: list[str] = []
    for tier, files in (("primary", primary), ("secondary", secondary)):
        for f in files:
            if not f.exists():
                notes.append(f"missing file (skipped): {f}")
                continue
            rows = read_rows(f)
            notes.append(f"{f.name}: {len(rows)} rows ({tier})")
            for r in rows:
                bat = clean_bat(pick(r, "bat_style", "batting_style", "batting"))
                bowl = clean_bowl(pick(r, "bowl_style", "bowling_style", "bowling"))
                names = {pick(r, c) for c in ("player_name", "player_full_name", "player_name2", "player", "name")}
                for nm in filter(None, (n.strip() for n in names)):
                    idx.setdefault(name_key(nm), []).append(
                        {"bat": bat, "bowl": bowl, "tier": tier, "file": f.name, "label": nm}
                    )
    return idx, notes


def resolve(cands: list[dict]):
    """One answer per player from the candidate rows, primary sheets first. Returns (bat, bowl, status)."""
    for tier in ("primary", "secondary"):
        rows = [c for c in cands if c["tier"] == tier]
        if not rows:
            continue
        combos = {(c["bat"], c["bowl"]) for c in rows}
        if len(combos) > 1:
            # two different people (or conflicting rows) share this name: do not guess
            return None, None, "ambiguous: sheets disagree (" + "; ".join(f"{b or '-'} | {w or '-'}" for b, w in sorted(combos, key=str)) + ")"
        b, w = next(iter(combos))
        return b, w, "ok"
    return None, None, "no source"


# ----------------------------------------------------------------------------- env + HTTP
def load_env() -> dict:
    env: dict[str, str] = {}
    for p in (ROOT / ".env.maintenance", Path.cwd() / ".env.maintenance"):
        if p.exists():
            for line in p.read_text(encoding="utf-8-sig").splitlines():
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    env[k.strip()] = v.strip().strip('"').strip("'")
            break
    for k in ("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"):
        env.setdefault(k, os.environ.get(k, ""))
    return env


class Api:
    def __init__(self, url: str, key: str):
        self.base = url.rstrip("/") + "/rest/v1"
        self._key = key

    def _req(self, method: str, path: str, body=None, headers=None):
        h = {"apikey": self._key, "Authorization": f"Bearer {self._key}", "Content-Type": "application/json"}
        h.update(headers or {})
        req = urllib.request.Request(self.base + path, method=method, headers=h,
                                     data=None if body is None else json.dumps(body).encode())
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
                return json.loads(data) if data else None
        except urllib.error.HTTPError as e:
            msg = e.read().decode("utf-8", "replace").replace(self._key, "***")[:300]
            raise RuntimeError(f"HTTP {e.code} on {method} {path.split('?')[0]}: {msg}") from None
        except urllib.error.URLError as e:
            raise RuntimeError(f"Cannot reach Supabase: {e.reason}") from None

    def players(self) -> list[dict]:
        out, step = [], 1000
        while True:
            q = "/players?select=id,full_name,batting_style,bowling_style&order=id&limit=%d&offset=%d" % (step, len(out))
            page = self._req("GET", q) or []
            out += page
            if len(page) < step:
                return out

    def patch(self, pid: str, fields: dict):
        self._req("PATCH", "/players?id=eq." + urllib.parse.quote(pid), fields, {"Prefer": "return=minimal"})


# ----------------------------------------------------------------------------- main
def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true", help="write to Supabase (default is a dry run)")
    ap.add_argument("--overwrite", action="store_true", help="also replace batting/bowling values that already exist")
    ap.add_argument("--include-fuzzy", action="store_true", help="also apply close-but-not-exact name matches")
    ap.add_argument("--data-dir", type=Path, default=DEFAULT_DIR, help="folder holding the sheets (default scripts/player-data)")
    ap.add_argument("--primary", nargs="*", default=PRIMARY_DEFAULT, help="main sheet(s), checked first")
    ap.add_argument("--secondary", nargs="*", default=SECONDARY_DEFAULT, help="fallback sheet(s)")
    ap.add_argument("--report-dir", type=Path, default=ROOT / "scripts" / "reports")
    ap.add_argument("--offline-players", type=Path, help="dry-run only: read players from a JSON file ([{id,name|full_name}]) instead of Supabase")
    a = ap.parse_args()

    idx, notes = load_sources([a.data_dir / f for f in a.primary], [a.data_dir / f for f in a.secondary])
    if not idx:
        print("No usable rows found in the sheets.\n  " + "\n  ".join(notes))
        return 1

    api = None
    if a.offline_players:
        if a.apply:
            sys.exit("--offline-players is for dry runs only; it cannot be combined with --apply.")
        raw = json.loads(a.offline_players.read_text(encoding="utf-8"))
        players = [{"id": str(p.get("id") or p.get("playerId") or i), "full_name": p.get("full_name") or p.get("name"),
                    "batting_style": p.get("batting_style") or p.get("battingStyle"),
                    "bowling_style": p.get("bowling_style") or p.get("bowlingStyle")} for i, p in enumerate(raw)]
    else:
        env = load_env()
        if not env["SUPABASE_URL"] or not env["SUPABASE_SERVICE_ROLE_KEY"]:
            sys.exit("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not found. Create .env.maintenance from .env.maintenance.example.")
        api = Api(env["SUPABASE_URL"], env["SUPABASE_SERVICE_ROLE_KEY"])
        try:
            players = api.players()
        except RuntimeError as e:
            sys.exit(str(e))

    keys = list(idx.keys())
    rows, counts = [], {}
    for p in players:
        name = p["full_name"] or ""
        k = name_key(name)
        status, bat, bowl, via, suggestion = "", None, None, "exact", ""
        if k in idx:
            bat, bowl, st = resolve(idx[k])
            status = "matched" if st == "ok" else "ambiguous"
            suggestion = "" if st == "ok" else st
        else:
            close = difflib.get_close_matches(k, keys, n=1, cutoff=0.88)
            if close:
                c_bat, c_bowl, st = resolve(idx[close[0]])
                suggestion = f"closest sheet name: {idx[close[0]][0]['label']}"
                if a.include_fuzzy and st == "ok":
                    bat, bowl, status, via = c_bat, c_bowl, "matched", "fuzzy"
                else:
                    status = "unmatched (suggestion only)"
            else:
                status = "unmatched"
        change = {}
        if status == "matched":
            for col, new in (("batting_style", bat), ("bowling_style", bowl)):
                old = p.get(col)
                if new and (blank(old) or (a.overwrite and old != new)):
                    change[col] = new
            if not change:
                status = "matched, nothing to change"
        counts[status] = counts.get(status, 0) + 1
        rows.append({"player_id": p["id"], "full_name": name, "status": status, "match": via if status.startswith("matched") else "",
                     "old_batting": p.get("batting_style") or "", "old_bowling": p.get("bowling_style") or "",
                     "new_batting": change.get("batting_style", ""), "new_bowling": change.get("bowling_style", ""), "note": suggestion})

    todo = [r for r in rows if r["new_batting"] or r["new_bowling"]]
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    a.report_dir.mkdir(parents=True, exist_ok=True)
    report = a.report_dir / f"player-styles-{'apply' if a.apply else 'dryrun'}-{stamp}.csv"
    with report.open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)

    print("\nSources:\n  " + "\n  ".join(notes))
    print(f"\nPlayers in database: {len(players)}")
    for k_, v in sorted(counts.items()):
        print(f"  {k_:<34}{v}")
    print(f"  {'rows that would change':<34}{len(todo)}")
    print(f"\nReport: {report}")

    if not a.apply:
        print("\nDRY RUN: nothing was written. Re-run with --apply to write these changes.")
        return 0
    done = failed = 0
    for r in todo:
        fields = {}
        if r["new_batting"]:
            fields["batting_style"] = r["new_batting"]
        if r["new_bowling"]:
            fields["bowling_style"] = r["new_bowling"]
        try:
            api.patch(r["player_id"], fields)  # type: ignore[union-attr]
            done += 1
        except RuntimeError as e:
            failed += 1
            print(f"  FAILED {r['full_name']}: {e}")
    print(f"\nApplied: {done} updated, {failed} failed. The report lists old and new values for every row.")
    return 0 if not failed else 2


if __name__ == "__main__":
    raise SystemExit(main())
