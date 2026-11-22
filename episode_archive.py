"""Store timed bilingual cues observed by the personal player extension."""
import math
import time
from urllib.parse import urlsplit
from library_store import database, overview


def library_command(message):
    action = message.get("operation")
    if action == "overview":
        data = overview()
        return {"name": data["name"], "jobs": [j for j in data["jobs"] if j["kind"] == "Streaming"][:100]}
    key = message.get("id", "")
    if not isinstance(key, str) or not key.startswith("stream-") or len(key) != 71:
        raise ValueError("Invalid episode identity.")
    if action == "read":
        offset = max(0, int(message.get("offset", 0)))
        # Page below the native messaging reply-size limit.
        with database() as db:
            rows = db.execute("SELECT a,b,en,de FROM stream_cues WHERE job=? ORDER BY a,b LIMIT 40 OFFSET ?", (key,offset))
            return [[a/1000,b/1000,en,de] for a,b,en,de in rows]
    if action != "append":
        raise ValueError("Unknown library operation.")
    title = str(message["title"])[:350]
    address = str(message.get("url", ""))[:1500]
    if urlsplit(address).scheme not in {"http", "https"}:
        address = ""
    rank = int(message["rank"])
    if rank not in {1,2,3}:
        raise ValueError("Invalid caption source.")
    with database() as db:
        last = 0
        for start, end, en, de in message["rows"][:200]:
            if not all(isinstance(x,(int,float)) and math.isfinite(x) for x in (start,end)):
                continue
            a,b = round(start*1000),round(end*1000)
            if not 0 <= a < b or not all(isinstance(t,str) and 0 < len(t) <= 1600 for t in (en,de)):
                continue
            if db.execute("SELECT 1 FROM stream_cues WHERE job=? AND a<? AND b>? AND rank>? LIMIT 1",(key,b,a,rank)).fetchone():
                continue
            db.execute("DELETE FROM stream_cues WHERE job=? AND a<? AND b>? AND rank<?",(key,b,a,rank))
            db.execute("INSERT OR REPLACE INTO stream_cues VALUES (?,?,?,?,?,?)",(key,a,b,en,de,rank))
            last=max(last,end)
        if last:
            db.execute("""INSERT INTO jobs VALUES (?,?, 'Streaming',?,?,0,NULL,?)
                ON CONFLICT(id) DO UPDATE SET seconds=MAX(seconds,excluded.seconds),created=excluded.created,title=excluded.title""",
                       (key,title,time.time(),last,address))
    return True
