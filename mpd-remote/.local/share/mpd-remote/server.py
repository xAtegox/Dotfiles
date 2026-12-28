#!/usr/bin/env python3
"""
mpd-remote - a dependency-free remote control + web UI for MPD.

Runs on the machine that runs MPD (this PC). Serves a stylish, installable
Progressive Web App (PWA) to any phone / laptop on the same network, plus a
small JSON API that talks to MPD over its native protocol.

No third-party Python packages required (stdlib only).
"""

import gzip
import hashlib
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

# --------------------------------------------------------------------------- #
# Configuration
# --------------------------------------------------------------------------- #

HOME = os.path.expanduser("~")
HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "web")

MPD_HOST = os.environ.get("MPD_HOST", "127.0.0.1")
MPD_PORT = int(os.environ.get("MPD_PORT", "6600"))
BIND = os.environ.get("BIND", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8080"))
CACHE = os.environ.get("CACHE_DIR", os.path.join(HOME, ".cache", "mpd-remote"))
COVERS = os.path.join(CACHE, "covers")
LIB_CACHE = os.path.join(CACHE, "library.json")


def guess_music_dir():
    """Best-effort detection of MPD's music_directory."""
    env = os.environ.get("MUSIC_DIR")
    if env and os.path.isdir(env):
        return env
    for conf in (
        os.path.join(HOME, ".config", "mpd", "mpd.conf"),
        os.path.join(HOME, ".mpdconf"),
        "/etc/mpd.conf",
    ):
        try:
            with open(conf, "r", errors="replace") as fh:
                for line in fh:
                    m = re.match(r'\s*music_directory\s+"?([^"\n]+)"?', line)
                    if m:
                        path = os.path.expanduser(m.group(1).strip())
                        if os.path.isdir(path):
                            return path
        except OSError:
            pass
    return os.path.join(HOME, "Music")


MUSIC_DIR = guess_music_dir()

HAVE_MAGICK = shutil.which("magick") or shutil.which("convert")
HAS_FFMPEG = shutil.which("ffmpeg")

os.makedirs(COVERS, exist_ok=True)

# --------------------------------------------------------------------------- #
# Minimal MPD client (stdlib sockets, native text protocol)
# --------------------------------------------------------------------------- #


class MPDError(Exception):
    pass


def _mpd_quote(value):
    return '"' + str(value).replace("\\", "\\\\").replace('"', '\\"') + '"'


class MPD:
    def __init__(self, host=MPD_HOST, port=MPD_PORT, timeout=10.0):
        self.sock = socket.create_connection((host, port), timeout)
        self.sock.settimeout(timeout)
        self.fh = self.sock.makefile("rb")
        greeting = self.fh.readline()
        if not greeting.startswith(b"OK MPD"):
            raise MPDError("not an MPD server: %r" % greeting)

    def command(self, *args):
        line = " ".join(_mpd_quote(a) if i else a for i, a in enumerate(args))
        self.sock.sendall((line + "\n").encode("utf-8"))
        pairs = []
        while True:
            raw = self.fh.readline()
            if not raw:
                raise MPDError("connection closed")
            text = raw.decode("utf-8", "replace").rstrip("\n")
            if text == "OK":
                return pairs
            if text.startswith("ACK"):
                raise MPDError(text)
            if text.startswith("binary:"):
                n = int(text.split(":", 1)[1])
                data = self.fh.read(n)
                self.fh.read(1)  # trailing newline
                pairs.append(("binary", data))
                continue
            key, _, val = text.partition(": ")
            pairs.append((key, val))

    def close(self):
        try:
            self.fh.close()
            self.sock.close()
        except OSError:
            pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


def pairs_to_dict(pairs, multi=False):
    out = {}
    for k, v in pairs:
        if k == "binary":
            out.setdefault("_binaries", []).append(v)
        elif multi:
            out.setdefault(k, []).append(v)
        else:
            out[k] = v
    return out


# --------------------------------------------------------------------------- #
# Library: scan MPD database once, group into albums, cache to disk
# --------------------------------------------------------------------------- #

_lib_lock = threading.Lock()
_lib = {"albums": [], "by_id": {}, "tracks": 0, "built": False}
_lib_ready = threading.Event()


def _norm_int(value, default=0):
    try:
        return int(str(value).split("/")[0])
    except (TypeError, ValueError):
        return default


def _album_id(albumartist, album, directory):
    key = "%s\x00%s\x00%s" % (albumartist or "", album or "", directory or "")
    return hashlib.sha1(key.encode("utf-8", "replace")).hexdigest()[:12]


def _album_id_for_song(song):
    return _album_id(
        song.get("albumartist") or song.get("artist") or "Unknown Artist",
        song.get("album") or os.path.basename(os.path.dirname(song.get("file", ""))),
        os.path.dirname(song.get("file", "")),
    )


def build_library():
    """Query MPD for the full database and build the album index.
    Retries until MPD is reachable, so starting at boot before MPD is fine."""
    pairs = None
    for attempt in range(90):  # up to ~7.5 minutes
        try:
            with MPD() as con:
                pairs = con.command("listallinfo")
            break
        except (OSError, MPDError) as exc:
            if attempt == 0:
                log("library scan: waiting for MPD (%s)..." % exc)
            time.sleep(5)
    if pairs is None:
        log("library scan: gave up (MPD unreachable)")
        return

    tracks = []
    cur = None
    for key, val in pairs:
        if key == "file":
            if cur and cur.get("file"):
                tracks.append(cur)
            cur = {"file": val}
        elif cur is None:
            continue
        elif key == "directory" or key == "playlist":
            continue
        else:
            cur[key] = val
    if cur and cur.get("file"):
        tracks.append(cur)

    groups = {}
    for t in tracks:
        album = t.get("Album") or ""
        if not album:
            album = os.path.basename(os.path.dirname(t["file"])) or "Unknown Album"
        albumartist = t.get("AlbumArtist") or t.get("Artist") or "Unknown Artist"
        directory = os.path.dirname(t["file"])
        key = (albumartist.lower(), album.lower(), directory)
        groups.setdefault(key, []).append(t)

    albums = []
    for (aa, al, directory), items in groups.items():
        artists = {i.get("Artist", "") for i in items if i.get("Artist")}
        albumartist = items[0].get("AlbumArtist") or items[0].get("Artist") or "Unknown Artist"
        if len(artists) > 1 and not items[0].get("AlbumArtist"):
            albumartist = "Various Artists"
        album_name = items[0].get("Album") or os.path.basename(directory) or "Unknown Album"
        date = items[0].get("Date") or items[0].get("OriginalDate") or ""
        year = date[:4] if re.match(r"^\d{4}", date) else ""
        items.sort(key=lambda i: (_norm_int(i.get("Disc"), 1), _norm_int(i.get("Track")), i["file"]))
        aid = _album_id(albumartist, album_name, directory)
        albums.append({
            "id": aid,
            "album": album_name,
            "artist": albumartist,
            "year": year,
            "dir": directory,
            "cover_file": items[0]["file"],
            "track_count": len(items),
            "tracks": [{
                "file": i["file"],
                "title": i.get("Title") or os.path.splitext(os.path.basename(i["file"]))[0],
                "artist": i.get("Artist") or albumartist,
                "track": _norm_int(i.get("Track")),
                "disc": _norm_int(i.get("Disc"), 1),
                "time": _norm_int(i.get("Time") or i.get("Duration")),
            } for i in items],
        })

    albums.sort(key=lambda a: (a["artist"].lower(), a["album"].lower()))

    # Folder/file tree that mirrors the real directory structure on disk.
    tree = {"dirs": {}, "songs": []}
    for t in tracks:
        node = tree
        for comp in t["file"].split("/")[:-1]:
            node = node["dirs"].setdefault(comp, {"dirs": {}, "songs": []})
        node["songs"].append(t)

    with _lib_lock:
        _lib["albums"] = albums
        _lib["by_id"] = {a["id"]: a for a in albums}
        _lib["tree"] = tree
        _lib["tracks"] = len(tracks)
        _lib["built"] = True
        _lib["built_at"] = int(time.time())
    try:
        with open(LIB_CACHE, "w") as fh:
            json.dump({k: _lib[k] for k in ("albums", "tracks", "built_at", "tree")}, fh)
    except OSError:
        pass
    _lib_ready.set()
    log("library ready: %d albums, %d tracks" % (len(albums), len(tracks)))


def load_cached_library():
    try:
        with open(LIB_CACHE) as fh:
            data = json.load(fh)
        if data.get("albums"):
            with _lib_lock:
                _lib["albums"] = data["albums"]
                _lib["by_id"] = {a["id"]: a for a in data["albums"]}
                _lib["tracks"] = data.get("tracks", 0)
                _lib["tree"] = data.get("tree", {"dirs": {}, "songs": []})
                _lib["built"] = True
                _lib["built_at"] = data.get("built_at", 0)
            _lib_ready.set()
            log("loaded cached library (%d albums)" % len(data["albums"]))
            return True
    except (OSError, ValueError):
        pass
    return False


# --------------------------------------------------------------------------- #
# Folder browsing (mirrors the on-disk directory structure)
# --------------------------------------------------------------------------- #


def _node_count(node):
    return len(node["songs"]) + sum(_node_count(c) for c in node["dirs"].values())


def _node_cover(node):
    for s in node["songs"]:
        return _album_id_for_song({
            "albumartist": s.get("AlbumArtist"), "artist": s.get("Artist"),
            "album": s.get("Album"), "file": s["file"],
        })
    for _, child in sorted(node["dirs"].items()):
        cov = _node_cover(child)
        if cov:
            return cov
    return None


def _song_summary(s):
    return {
        "name": os.path.basename(s["file"]),
        "file": s["file"],
        "title": s.get("Title") or os.path.splitext(os.path.basename(s["file"]))[0],
        "artist": s.get("Artist") or s.get("AlbumArtist") or "",
        "time": _norm_int(s.get("Time") or s.get("Duration")),
        "album_id": _album_id_for_song({
            "albumartist": s.get("AlbumArtist"), "artist": s.get("Artist"),
            "album": s.get("Album"), "file": s["file"],
        }),
    }


def browse(path):
    """List the immediate sub-folders and tracks of a folder path ('' = root)."""
    path = (path or "").strip("/")
    tree = _lib.get("tree")
    if tree is None:
        raise MPDError("library not ready")
    node = tree
    for comp in [c for c in path.split("/") if c]:
        node = node["dirs"].get(comp)
        if node is None:
            raise MPDError("no such folder: %s" % path)
    dirs = []
    for name, child in sorted(node["dirs"].items(), key=lambda kv: kv[0].lower()):
        dirs.append({
            "name": name,
            "path": (path + "/" + name) if path else name,
            "count": _node_count(child),
            "cover": _node_cover(child),
        })
    songs = sorted(node["songs"],
                   key=lambda s: (_norm_int(s.get("Disc"), 1), _norm_int(s.get("Track")), s["file"]))
    return {"path": path, "dirs": dirs, "files": [_song_summary(s) for s in songs]}


def folder_files(path):
    """Every track file under a folder (recursively), in playback order."""
    path = (path or "").strip("/")
    tree = _lib.get("tree")
    if tree is None:
        raise MPDError("library not ready")
    node = tree
    for comp in [c for c in path.split("/") if c]:
        node = node["dirs"].get(comp)
        if node is None:
            raise MPDError("no such folder: %s" % path)
    out = []

    def walk(n):
        for s in sorted(n["songs"], key=lambda s: (_norm_int(s.get("Disc"), 1), _norm_int(s.get("Track")), s["file"])):
            out.append(s["file"])
        for _, child in sorted(n["dirs"].items()):
            walk(child)

    walk(node)
    return out


# --------------------------------------------------------------------------- #
# Cover art
# --------------------------------------------------------------------------- #

_sem = threading.Semaphore(4)
_IMAGE_NAMES = ("cover", "folder", "front", "album", "albumart", "artwork")
_IMAGE_EXTS = (".jpg", ".jpeg", ".png", ".webp", ".gif")


def _read_picture(con, cmd, file):
    """Read a full binary picture, honouring MPD's chunked binary responses."""
    pairs = con.command(cmd, file, "0")
    size = None
    data = b""
    for k, v in pairs:
        if k == "size":
            try:
                size = int(v)
            except ValueError:
                pass
        elif k == "binary":
            data += v
    # MPD may split the payload; keep fetching from the current offset.
    while size and len(data) < size:
        pairs = con.command(cmd, file, str(len(data)))
        chunk = b"".join(v for k, v in pairs if k == "binary")
        if not chunk:
            break
        data += chunk
    return data or None


def _find_embedded_cover(file):
    try:
        with MPD() as con:
            try:  # allow large payloads instead of the default 8 KiB chunks
                con.command("binarylimit", "25000000")
            except MPDError:
                pass
            for cmd in ("readpicture", "albumart"):
                try:
                    data = _read_picture(con, cmd, file)
                    if data:
                        return data
                except MPDError:
                    continue
    except (OSError, MPDError):
        pass
    return None


def _find_file_cover(directory):
    base = os.path.join(MUSIC_DIR, directory)
    try:
        entries = os.listdir(base)
    except OSError:
        return None
    low = {e.lower(): e for e in entries}
    for name in _IMAGE_NAMES:
        for ext in _IMAGE_EXTS:
            if name + ext in low:
                path = os.path.join(base, low[name + ext])
                try:
                    with open(path, "rb") as fh:
                        return fh.read()
                except OSError:
                    pass
    for e in entries:
        if e.lower().endswith(_IMAGE_EXTS):
            try:
                with open(os.path.join(base, e), "rb") as fh:
                    return fh.read()
            except OSError:
                pass
    return None


def _resize(data, size):
    if not HAVE_MAGICK or not data:
        return data
    try:
        proc = subprocess.run(
            [HAVE_MAGICK, "-", "-thumbnail", "%dx%d" % (size, size), "-strip",
             "-quality", "82", "-colorspace", "sRGB", "jpg:-"],
            input=data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30,
        )
        if proc.returncode == 0 and proc.stdout:
            return proc.stdout
    except (OSError, subprocess.SubprocessError):
        pass
    return data


def get_cover(album_id, size):
    path = os.path.join(COVERS, "%s_%d.jpg" % (album_id, size))
    if os.path.exists(path):
        with open(path, "rb") as fh:
            return fh.read()
    with _lib_lock:
        album = _lib["by_id"].get(album_id)
    if not album:
        return None
    with _sem:
        data = _find_embedded_cover(album["cover_file"])
        if not data:
            data = _find_file_cover(album["dir"])
        if not data:
            return None
        data = _resize(data, size)
        try:
            with open(path, "wb") as fh:
                fh.write(data)
        except OSError:
            pass
        return data


def cover_time(path_in_music):
    try:
        return int(os.path.getmtime(os.path.join(MUSIC_DIR, path_in_music)))
    except OSError:
        return 0


# --------------------------------------------------------------------------- #
# State / actions
# --------------------------------------------------------------------------- #


def _song_view(info, include_cover=True):
    if not info or not info.get("file"):
        return None
    song = {
        "file": info.get("file"),
        "title": info.get("Title") or os.path.splitext(os.path.basename(info["file"]))[0],
        "artist": info.get("Artist") or info.get("AlbumArtist") or "",
        "album": info.get("Album") or "",
        "time": _norm_int(info.get("Time") or info.get("Duration")),
    }
    if info.get("Pos") is not None:
        song["pos"] = _norm_int(info.get("Pos"))
    if info.get("Id") is not None:
        song["id"] = _norm_int(info.get("Id"))
    if include_cover:
        song["album_id"] = _album_id_for_song({
            "albumartist": info.get("AlbumArtist"),
            "artist": info.get("Artist"),
            "album": info.get("Album"),
            "file": info["file"],
        })
    return song


def get_state():
    with MPD() as con:
        status = pairs_to_dict(con.command("status"))
        song = _song_view(pairs_to_dict(con.command("currentsong")))
    return {
        "state": status.get("state", "stop"),
        "elapsed": float(status.get("elapsed") or status.get("time", "0:0").split(":")[0] or 0),
        "duration": float((status.get("duration") or (status.get("time", "0:0").split(":")[-1])) or 0),
        "volume": _norm_int(status.get("volume"), -1),
        "repeat": status.get("repeat") == "1",
        "random": status.get("random") == "1",
        "single": status.get("single") == "1",
        "consume": status.get("consume") == "1",
        "playlistlength": _norm_int(status.get("playlistlength")),
        "song": song,
        "db_updated": _lib.get("built_at", 0),
    }


ACTIONS = {}


def action(name):
    def deco(fn):
        ACTIONS[name] = fn
        return fn
    return deco


@action("play")
def _a_play(c, p=None):
    c.command("play")


@action("pause")
def _a_pause(c, p=None):
    c.command("pause", "1")


@action("toggle")
def _a_toggle(c, p=None):
    c.command("pause")


@action("stop")
def _a_stop(c, p=None):
    c.command("stop")


@action("next")
def _a_next(c, p=None):
    c.command("next")


@action("prev")
def _a_prev(c, p=None):
    c.command("previous")


@action("playid")
def _a_playid(c, p):
    c.command("playid", str(p["id"]))


@action("playpos")
def _a_playpos(c, p):
    c.command("play", str(p["pos"]))


@action("seek")
def _a_seek(c, p):
    c.command("seekcur", str(round(float(p["pos"]), 2)))


@action("volume")
def _a_volume(c, p):
    c.command("setvol", str(max(0, min(100, int(p["value"])))))


@action("repeat")
def _a_repeat(c, p):
    c.command("repeat", "1" if p["value"] else "0")


@action("random")
def _a_random(c, p):
    c.command("random", "1" if p["value"] else "0")


@action("single")
def _a_single(c, p):
    c.command("single", "1" if p["value"] else "0")


@action("consume")
def _a_consume(c, p):
    c.command("consume", "1" if p["value"] else "0")


@action("clear")
def _a_clear(c, p=None):
    c.command("clear")


@action("remove")
def _a_remove(c, p):
    c.command("delete", str(p["pos"]))


@action("add_album")
def _a_add_album(c, p):
    c.command("add", _album_dir(p["id"]))


@action("queue_album")
def _a_queue_album(c, p):
    c.command("add", _album_dir(p["id"]))


@action("play_album")
def _a_play_album(c, p):
    d = _album_dir(p["id"])
    c.command("clear")
    c.command("add", d)
    c.command("play", "0")


@action("play_dir")
def _a_play_dir(c, p):
    c.command("clear")
    c.command("add", p["path"].strip("/"))
    c.command("play", "0")


@action("play_paths")
def _a_play_paths(c, p):
    """Play a specific list of files, starting at index 'start'."""
    files = p["files"]
    c.command("clear")
    for f in files:
        c.command("add", f)
    c.command("play", str(int(p.get("start", 0))))


@action("play_next_album")
def _a_play_next_album(c, p):
    # append the album right after the current song
    c.command("add", _album_dir(p["id"]))


def _album_dir(album_id):
    with _lib_lock:
        album = _lib["by_id"].get(album_id)
    if not album:
        raise MPDError("unknown album %s" % album_id)
    return album["dir"]


def run_action(name, params):
    fn = ACTIONS.get(name)
    if not fn:
        raise MPDError("unknown action %r" % name)
    with MPD() as con:
        fn(con, params)


def get_outputs():
    with MPD() as con:
        pairs = con.command("outputs")
    out, cur = [], {}
    for k, v in pairs:
        if k == "outputid":
            cur = {"id": _norm_int(v)}
            out.append(cur)
        elif k == "outputname":
            cur["name"] = v
        elif k == "outputenabled":
            cur["enabled"] = v == "1"
    return out


def set_output(output_id, enabled):
    with MPD() as con:
        con.command("enableoutput" if enabled else "disableoutput", str(output_id))


def get_queue():
    with MPD() as con:
        pairs = con.command("playlistinfo")
    items, cur = [], None
    for k, v in pairs:
        if k == "file":
            cur = {"file": v}
            items.append(cur)
        elif cur is not None:
            cur[k] = v
    result = []
    for i, item in enumerate(items):
        result.append({
            "pos": i,
            "id": _norm_int(item.get("Id")),
            "title": item.get("Title") or os.path.splitext(os.path.basename(item["file"]))[0],
            "artist": item.get("Artist") or item.get("AlbumArtist") or "",
            "time": _norm_int(item.get("Time") or item.get("Duration")),
        })
    return result


# --------------------------------------------------------------------------- #
# HTTP layer
# --------------------------------------------------------------------------- #

_CTYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".json": "application/json",
    ".webmanifest": "application/manifest+json",
    ".ico": "image/x-icon",
    ".txt": "text/plain; charset=utf-8",
}


def log(msg):
    sys.stderr.write("[mpd-remote] %s\n" % msg)
    sys.stderr.flush()


class Handler(BaseHTTPRequestHandler):
    server_version = "mpd-remote/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    # -- helpers ---------------------------------------------------------- #
    def _send(self, body, code=200, ctype="application/octet-stream", cache=None, extra=None):
        if body is None:
            return self._error(500, "internal error")
        headers = {"Content-Type": ctype}
        if cache:
            headers["Cache-Control"] = cache
        if body and len(body) > 1024 and "gzip" in self.headers.get("Accept-Encoding", ""):
            body = gzip.compress(body, 6)
            headers["Content-Encoding"] = "gzip"
        if extra:
            headers.update(extra)
        self.send_response(code)
        headers["Content-Length"] = str(len(body))
        for k, v in headers.items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, obj, code=200, cache="no-store"):
        self._send(json.dumps(obj, separators=(",", ":")).encode(), code,
                   "application/json", cache)

    def _error(self, code, msg):
        try:
            self._json({"error": msg}, code)
        except (BrokenPipeError, OSError):
            pass

    def _body(self):
        length = int(self.headers.get("Content-Length", 0) or 0)
        if not length:
            return {}
        try:
            return json.loads(self.rfile.read(length) or b"{}")
        except ValueError:
            return {}

    # -- routing ---------------------------------------------------------- #
    def do_GET(self):
        self._route("GET")

    def do_HEAD(self):
        self._route("GET")

    def do_POST(self):
        self._route("POST")

    def _route(self, method):
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)
        try:
            if path.startswith("/api/"):
                return self._api(method, path, query)
            if path.startswith("/cover"):
                return self._cover(query)
            if path in ("/app.apk", "/app", "/download"):
                return self._download_apk()
            return self._static(path)
        except MPDError as exc:
            self._error(502, "MPD: %s" % exc)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:  # noqa: BLE001 - keep the server alive
            log("error on %s %s: %r" % (method, path, exc))
            self._error(500, "server error")

    def _api(self, method, path, query):
        if path == "/api/state":
            return self._json(get_state(), cache="no-store")
        if path == "/api/library":
            with _lib_lock:
                albums = list(_lib["albums"])
                ready = _lib["built"]
                tracks = _lib["tracks"]
            slim = [{
                "id": a["id"], "album": a["album"], "artist": a["artist"],
                "year": a["year"], "track_count": a["track_count"],
            } for a in albums]
            return self._json({"ready": ready, "tracks": tracks, "albums": slim},
                              cache="no-store" if not ready else "max-age=300")
        if path == "/api/album":
            aid = query.get("id", [""])[0]
            with _lib_lock:
                album = _lib["by_id"].get(aid)
            if not album:
                return self._error(404, "no such album")
            return self._json(album, cache="max-age=300")
        if path == "/api/queue":
            return self._json(get_queue(), cache="no-store")
        if path == "/api/browse":
            p = query.get("path", [""])[0]
            return self._json(browse(p), cache="no-store")
        if path == "/api/info":
            return self._json({
                "name": "MPD Remote",
                "host": socket.gethostname(),
                "version": 1,
                "port": PORT,
            }, cache="max-age=60")
        if path == "/api/outputs":
            return self._json(get_outputs(), cache="no-store")
        if path == "/api/config":
            return self._json({"host": socket.gethostname(), "music_dir": MUSIC_DIR},
                              cache="max-age=3600")
        if path == "/api/refresh":
            threading.Thread(target=build_library, daemon=True).start()
            return self._json({"ok": True})
        if method == "POST" and path == "/api/action":
            body = self._body()
            run_action(body.get("type"), body.get("params", {}))
            return self._json(get_state(), cache="no-store")
        if method == "POST" and path == "/api/output":
            body = self._body()
            set_output(int(body["id"]), bool(body["enabled"]))
            return self._json({"ok": True})
        return self._error(404, "unknown endpoint")

    def _download_apk(self):
        for candidate in (os.environ.get("APK_PATH"),
                          os.path.join(HERE, "dist", "MPD-Remote.apk"),
                          os.path.join(HERE, "MPD-Remote.apk")):
            if candidate and os.path.isfile(candidate):
                with open(candidate, "rb") as fh:
                    data = fh.read()
                self._send(data, 200, "application/vnd.android.package-archive",
                           cache="no-store",
                           extra={"Content-Disposition": 'attachment; filename="MPD-Remote.apk"'})
                return
        self._error(404, "Android app not bundled with this server")

    def _cover(self, query):
        aid = query.get("id", [""])[0]
        try:
            size = max(64, min(1200, int(query.get("size", ["300"])[0])))
        except ValueError:
            size = 300
        data = get_cover(aid, size)
        if not data:
            return self._error(404, "no cover")
        self._send(data, 200, "image/jpeg",
                   cache="public, max-age=604800, immutable")

    def _static(self, path):
        if path in ("/", "/index.html"):
            rel = "index.html"
        else:
            rel = path.lstrip("/")
        target = os.path.normpath(os.path.join(WEB, rel))
        if not target.startswith(WEB + os.sep) and target != WEB:
            return self._error(403, "forbidden")
        if not os.path.isfile(target):
            # SPA fallback
            target = os.path.join(WEB, "index.html")
            if not os.path.isfile(target):
                return self._error(404, "not found")
            rel = "index.html"
        ctype = _CTYPES.get(os.path.splitext(target)[1].lower(), "application/octet-stream")
        cache = "no-cache" if rel in ("index.html", "sw.js") else "public, max-age=86400"
        with open(target, "rb") as fh:
            self._send(fh.read(), 200, ctype, cache=cache)


def local_ips():
    ips = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ips.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    except OSError:
        pass
    return sorted(i for i in ips if not i.startswith("127."))


def start_discovery(port):
    """Advertise the remote over mDNS/DNS-SD so the app can find it automatically."""
    if os.environ.get("MPDREMOTE_MDNS", "1") == "0":
        return None
    svc_type = "_mpdremote._tcp"
    name = "MPD Remote"
    ips = local_ips()
    # Clean up any advertisement left behind by a previous run.
    try:
        subprocess.run(["pkill", "-x", "avahi-publish-service"],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except OSError:
        pass
    txt = ["ip=%s" % ip for ip in ips] or ["ip=127.0.0.1"]
    # 1) avahi (most reliable on Linux desktops)
    for exe in ("avahi-publish-service", "avahi-publish"):
        path = shutil.which(exe)
        if path:
            try:
                proc = subprocess.Popen(
                    [path, name, svc_type, str(port)] + txt,
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                log("discovery: advertising '%s' (%s) on port %d via avahi" % (name, svc_type, port))
                return proc
            except OSError:
                pass
    # 2) python-zeroconf if available
    try:
        from zeroconf import Zeroconf, ServiceInfo  # type: ignore
        info = ServiceInfo(
            svc_type + ".local.",
            "%s.%s.local." % (name, svc_type),
            addresses=[socket.inet_aton(ip) for ip in (ips or ["127.0.0.1"])],
            port=port,
            properties={"ip": ips[0] if ips else "127.0.0.1"},
            server="mpdremote.local.",
        )
        zc = Zeroconf()
        zc.register_service(info)
        log("discovery: advertising via zeroconf on %s:%d" % (ips, port))
        return zc
    except Exception:  # noqa: BLE001
        log("discovery: no mDNS backend available (install avahi or python-zeroconf)")
        return None


def main():
    os.makedirs(CACHE, exist_ok=True)
    if not load_cached_library():
        log("scanning library in background...")
    # Always refresh the library shortly after start (and MPD auto_update picks up changes).
    threading.Thread(target=build_library, daemon=True).start()

    server = ThreadingHTTPServer((BIND, PORT), Handler)
    server.daemon_threads = True
    log("MPD at %s:%d | music: %s" % (MPD_HOST, MPD_PORT, MUSIC_DIR))
    log("serving on %s:%d" % (BIND, PORT))
    for ip in local_ips():
        log("  -> http://%s:%d" % (ip, PORT))
    start_discovery(PORT)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log("bye")


if __name__ == "__main__":
    main()
