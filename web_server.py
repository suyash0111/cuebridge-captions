"""Private browser UI for the local caption engine."""
import hmac
import json
import mimetypes
import os
import re
import secrets
import tempfile
import threading
import time
import webbrowser
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from library_store import save_job, overview, job_rows, profile_name, select_cards
from engine import CaptionEngine, subtitle_rows
from live import devices, listen

SITE = Path(__file__).with_name("website")
ASSETS = {p.name: p for p in SITE.iterdir() if p.is_file()}


class Session:
    def __init__(self):
        self.engine = CaptionEngine()
        self.lock = threading.Lock()
        self.status = "Ready"
        self.running = False
        self.rows = []
        self.current = []
        self.stop = threading.Event()
        self.last_visit = time.monotonic()
        self.generation = 0
        self.job_id = None

    def start(self, action):
        with self.lock:
            if self.running:
                return False
            self.running = True
            self.generation += 1
            generation = self.generation
            self.rows = []
            self.current = []
            self.status = "Preparing local models…"
            self.stop.clear()
        def work():
            try:
                action()
                self.status = "Stopped" if self.stop.is_set() else "Complete"
            except Exception as exc:
                self.status = f"Captioning stopped: {exc}"
            finally:
                with self.lock:
                    self.running = False
        threading.Thread(target=work, daemon=True).start()
        return generation

    def process(self, path, language, title, kind, level, limit, target, focus, clip_type):
        self.job_id = None
        try:
            subs = Path(path).suffix in {".srt", ".vtt"}
            rows = subtitle_rows(path, self.engine, language) if subs else self.engine.captions(path, language)
            self.status = "Generating bilingual subtitles…"
            for row in rows:
                if self.stop.is_set():
                    break
                with self.lock:
                    self.rows.append(row)
            if not self.rows and not self.stop.is_set():
                raise ValueError("No speech or subtitle cues found.")
            if self.rows and not self.stop.is_set():
                identifier = secrets.token_hex(16)
                count = 0
                if kind == "Anki":
                    from anki_export import make_deck
                    self.status = "Building the Anki deck…"
                    count = make_deck(identifier,title,self.rows,level,limit,target,focus,clip_type,None if subs else path)
                save_job(identifier, title, kind, self.rows, count)
                self.job_id = identifier
        finally:
            Path(path).unlink(missing_ok=True)

    def streaming(self, device, language):
        def publish(kind, value):
            if kind == "caption":
                self.current = value
            else:
                self.status = value
        listen(self.engine, device, language, self.stop, publish)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def respond(self, status, data, mime="application/json", cookie=None, headers=None):
        if not isinstance(data, bytes):
            data = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; connect-src 'self' https:; media-src 'self' blob:; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    def authorized(self):
        cookie = SimpleCookie()
        cookie.load(self.headers.get("Cookie", ""))
        item = cookie.get(self.server.cookie_name)
        return bool(item and hmac.compare_digest(item.value, self.server.key))

    def handle_request(self, post):
        srv = self.server
        if self.headers.get("Host") != srv.authority or (post and self.headers.get("Origin") != srv.origin):
            return self.respond(403, {"error": "Local website access required."})
        url = urlsplit(self.path)
        path = url.path
        if post and path == "/api/unlock":
            size = int(self.headers.get("Content-Length", "0"))
            ticket = self.rfile.read(size) if size == len(srv.ticket) else b""
            with srv.session.lock:
                shared = srv.browser_tickets.pop(ticket, 0) > time.monotonic()
            if shared or hmac.compare_digest(ticket, srv.ticket.encode()):
                return self.respond(200, {}, cookie=f"{srv.cookie_name}={srv.key}; Path=/; HttpOnly; SameSite=Strict")
            return self.respond(403, {"error": "Open the website from your Windows launcher."})
        if not post and (path == "/" or path.lstrip("/") in ASSETS):
            asset = ASSETS["index.html" if path == "/" else path.lstrip("/")]
            if asset.suffix == ".mp4":
                size = asset.stat().st_size
                headers = {"Accept-Ranges": "bytes"}
                requested = self.headers.get("Range")
                if requested:
                    match = re.fullmatch(r"bytes=(\d*)-(\d*)", requested)
                    if not match or not any(match.groups()):
                        return self.respond(416,b"","video/mp4",headers={"Content-Range": f"bytes */{size}"})
                    first, last = match.groups()
                    start = int(first) if first else max(0, size-int(last))
                    end = min(size-1,int(last)) if first and last else size-1
                    if start > end:
                        return self.respond(416,b"","video/mp4",headers={"Content-Range": f"bytes */{size}"})
                    headers["Content-Range"] = f"bytes {start}-{end}/{size}"
                    with asset.open("rb") as source:
                        source.seek(start)
                        return self.respond(206,source.read(end-start+1),"video/mp4",headers=headers)
                return self.respond(200,asset.read_bytes(),"video/mp4",headers=headers)
            return self.respond(200, asset.read_bytes(), mimetypes.guess_type(asset.name)[0] or "application/octet-stream")
        if not self.authorized():
            return self.respond(403, {"error": "Open the website from your Windows launcher."})
        session = srv.session
        session.last_visit = time.monotonic()
        query = parse_qs(url.query)
        lang = query.get("lang", ["auto"])[0]
        if lang not in {"auto", "en", "de"}:
            return self.respond(400, {"error": "Unknown language."})
        language = None if lang == "auto" else lang
        if not post and path == "/api/deck":
            from anki_export import deck_path
            deck = deck_path(query.get("id", [""])[0])
            return self.respond(200,deck.read_bytes(),"application/octet-stream",headers={"Content-Disposition":"attachment; filename=CueBridge.apkg"})
        if not post and path == "/api/library":
            return self.respond(200, overview())
        if not post and path in ("/api/job", "/api/cards"):
            rows = job_rows(query.get("id", [""])[0])
            if path.endswith("cards"):
                rows = select_cards(rows, query.get("level", ["B1"])[0], int(query.get("limit", [50])[0]), query.get("target", ["en"])[0])
            return self.respond(200, rows)
        if post and path == "/api/profile":
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 320:
                raise ValueError("Enter a display name.")
            profile_name(self.rfile.read(size).decode())
            return self.respond(200, {})
        if post and path == "/api/browser-link":
            ticket = secrets.token_urlsafe(32)
            now = time.monotonic()
            with session.lock:
                srv.browser_tickets = {k:v for k,v in srv.browser_tickets.items() if v > now}
                srv.browser_tickets[ticket.encode()] = now + 120
            return self.respond(200, {"url": srv.origin + "/#key=" + ticket})
        if post and path == "/api/extension-folder":
            os.startfile(str(SITE.parent / "Player Extension"))
            return self.respond(200, {})
        if not post and path == "/api/state":
            offset = max(0, int(query.get("after", [0])[0]))
            with session.lock:
                result = dict(status=session.status, active=session.running, current=session.current,
                              generation=session.generation, job_id=session.job_id, rows=[] if "ping" in query else session.rows[offset:])
            return self.respond(200, result)
        if not post and path == "/api/devices":
            return self.respond(200, list(devices()))
        if post and path == "/api/stop":
            session.stop.set()
            return self.respond(200, {})
        if post and path == "/api/lookup":
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 512 or language is None:
                return self.respond(400, {"error": "Choose a subtitle word."})
            word = self.rfile.read(size).decode().strip()
            return self.respond(200, session.engine.bilingual(word, language))
        if post and path == "/api/live":
            device = devices().get(query.get("device", [""])[0])
            if device is None:
                return self.respond(400, {"error": "Select an available audio output."})
            accepted = session.start(lambda: session.streaming(device, language))
        elif post and path == "/api/file":
            if session.running:
                return self.respond(409, {"error": "Stop the current session first."})
            ext = query.get("ext", [""])[0].lower()
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size or not ext.isalnum() or len(ext) > 12:
                return self.respond(400, {"error": "Choose a nonempty media or subtitle file."})
            with tempfile.NamedTemporaryFile(suffix="."+ext, delete=False) as f:
                path_on_disk = f.name
                try:
                    left = size
                    while left:
                        block = self.rfile.read(min(left, 1024 * 1024))
                        if not block:
                            raise ValueError("File transfer interrupted.")
                        f.write(block)
                        left -= len(block)
                except BaseException:
                    f.close()
                    os.unlink(path_on_disk)
                    raise
            title = query.get("title", ["Local media"])[0]
            kind = "Anki" if query.get("kind") == ["Anki"] else "Player"
            level = query.get("level", ["B1"])[0]
            limit = min(100, max(1, int(query.get("limit", [50])[0])))
            target = query.get("target", ["en"])[0]
            focus = query.get("focus", [""])[0][:180]
            clip_type = query.get("clip", ["audio"])[0]
            accepted = session.start(lambda: session.process(path_on_disk, language, title, kind, level, limit, target, focus, clip_type))
            if not accepted:
                os.unlink(path_on_disk)
        else:
            return self.respond(404, {"error": "Page unavailable."})
        return self.respond(202 if accepted else 409, {"generation": accepted} if accepted else {"error": "A session is already active."})

    def dispatch(self, post):
        try:
            self.handle_request(post)
        except (ConnectionError, BrokenPipeError):
            pass
        except Exception as exc:
            self.respond(400, {"error": str(exc)})

    def do_GET(self):
        self.dispatch(False)

    def do_POST(self):
        self.dispatch(True)


def create_server():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.authority = f"127.0.0.1:{server.server_port}"
    server.origin = "http://" + server.authority
    server.ticket = secrets.token_urlsafe(32)
    server.key = secrets.token_urlsafe(32)
    server.cookie_name = f"studio_{server.server_port}"
    server.session = Session()
    server.browser_tickets = {}
    return server


if __name__ == "__main__":
    with create_server() as server:
        webbrowser.open(server.origin + "/#key=" + server.ticket)
        server.timeout = 1
        while time.monotonic() - server.session.last_visit < 300:
            server.handle_request()
            if time.monotonic() - server.session.last_visit > 60:
                server.session.stop.set()
