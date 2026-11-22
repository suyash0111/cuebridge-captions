"""Personal caption library shared by the Windows launcher and browser extension."""
import json
import os
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path


@contextmanager
def database():
    folder = Path(os.environ.get("CUEBRIDGE_LIBRARY_DIR", Path(__file__).parent / "library"))
    folder.mkdir(exist_ok=True, parents=True)
    connection = sqlite3.connect(folder / "library.sqlite", timeout=10)
    connection.row_factory = sqlite3.Row
    try:
        with connection:
            connection.execute("""CREATE TABLE IF NOT EXISTS jobs
                (id TEXT PRIMARY KEY, title TEXT, kind TEXT, created REAL, seconds REAL, cards INTEGER, cues TEXT, url TEXT)""")
            connection.execute("CREATE TABLE IF NOT EXISTS preferences (id INTEGER PRIMARY KEY, name TEXT)")
            connection.execute("""CREATE TABLE IF NOT EXISTS stream_cues
                (job TEXT, a INTEGER, b INTEGER, en TEXT, de TEXT, rank INTEGER, PRIMARY KEY(job,a,b))""")
            yield connection
    finally:
        connection.close()


def save_job(identifier, title, kind, rows, cards=0, url=""):
    if not rows:
        return
    with database() as db:
        db.execute("INSERT OR REPLACE INTO jobs VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                   (identifier, title[:350], kind, time.time(), max(r[1] for r in rows), cards,
                    json.dumps(rows, ensure_ascii=False), url))


def overview():
    with database() as db:
        jobs = db.execute("SELECT id,title,kind,created,seconds,cards,url FROM jobs ORDER BY created DESC").fetchall()
        profile = db.execute("SELECT name FROM preferences WHERE id=1").fetchone()
        return {"name": profile[0] if profile else "Local viewer", "jobs": [dict(j) for j in jobs]}


def job_rows(identifier):
    with database() as db:
        record = db.execute("SELECT cues FROM jobs WHERE id=?", (identifier,)).fetchone()
        if not record:
            raise ValueError("This job is unavailable.")
        if record[0] is None:
            return [[r[0]/1000, r[1]/1000, r[2], r[3]] for r in db.execute(
                "SELECT a,b,en,de FROM stream_cues WHERE job=? ORDER BY a,b", (identifier,))]
        return json.loads(record[0])


def profile_name(name):
    if not 1 <= len(name.strip()) <= 80:
        raise ValueError("Use a display name between 1 and 80 characters.")
    with database() as db:
        db.execute("INSERT OR REPLACE INTO preferences VALUES (1,?)", (name.strip(),))



def select_cards(rows, level, limit, target, focus=""):
    """Pick distinct sentence pairs near the chosen level's target sentence length."""
    length = {"A1": 4, "A2": 7, "B1": 11, "B2": 15, "C1": 20, "C2": 26}.get(level, 11)
    pairs = dict.fromkeys((de, en) if target == "en" else (en, de) for _, _, en, de in rows if en and de)
    terms = [x.casefold() for x in focus.split() if x.strip()]
    def priority(pair):
        text = " ".join(pair).casefold()
        return -sum(term in text for term in terms), abs(len(pair[0].split()) - length)
    return sorted(pairs, key=priority)[:max(1, min(100, limit))]
