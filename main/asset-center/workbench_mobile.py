"""Research Workbench's public loopback gateway and local asset archive."""

import argparse
import base64
from contextlib import closing
from datetime import datetime, timezone
from email.message import Message
import hashlib
import hmac
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import secrets
import shutil
import sqlite3
import sys
import time
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore, Lock
from types import SimpleNamespace
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

from cryptography.exceptions import InvalidTag
import asset_archive as archive

# The previous secure asset exchange shares the same archive during upgrade.
sys.modules.setdefault("sync_config", SimpleNamespace(FUND_HOME=Path(".")))
import asset_sync

REQUEST = b"research-workbench-sync-v1:request"
RESPONSE = b"research-workbench-sync-v1:response"
REQUEST_V2 = b"research-workbench-sync-v2:request"
RESPONSE_V2 = b"research-workbench-sync-v2:response"
PROTOCOL = 2
MAX_SIZE = asset_sync.MAX_PACKET
MAX_EDITS = 20

from functools import lru_cache
from datetime import timedelta

_RESEARCH = set("code antigravity researchworkbench zotero origin64 origin matlab winword excel powerpnt wps et wpp pycharm64 idea64 obsidian windowsterminal powershell pwsh cmd python pythonw jupyter rstudio solidworks materialsstudio chemdraw endnote cajviewer cursor windsurf claude codex cherrystudio notepad notepad++".split()) | {"lm studio"}

@lru_cache(maxsize=96)
def _monitor_day(file, modified, size, usage):
    last = 0
    prev = None
    active = idle = focus = 0
    apps = {}
    wh = [0., 0.]
    peaks = [None, None]
    duration = 0
    with file.open(encoding="utf-8-sig", errors="replace") as stream:
        for line in stream:
            cols = line.strip().split(",", 3)
            if len(cols)<3 or not re.fullmatch(r"[0-9]{10}",cols[0]):
                continue
            t = int(cols[0])
            if t < 1700000000: continue
            dt = t-last
            if usage:
                if prev and 0<dt<=15:
                    app,away = prev
                    if away: idle += dt
                    else:
                        apps[app] = apps.get(app,0)+dt
                        active += dt
                        if app.lower().removesuffix(".exe") in _RESEARCH: focus += dt
                app = cols[1].strip()[:64] or "unknown"
                prev = (app,cols[2].strip()=="1" or app=="idle")
            else:
                if len(cols)!=3 or not all(re.fullmatch(r"[0-9]{0,10}",v) for v in cols[1:]): continue
                watts = [int(v)/1000 if v else None for v in cols[1:]]
                if prev and 0<dt<=15:
                    duration += dt
                    for i,v in enumerate(watts):
                        if v is not None:
                            if i==1 and prev[i] is not None: v=(v+prev[i])/2
                            wh[i]+=v*dt/3600
                for i,v in enumerate(watts):
                    if v is not None: peaks[i]=max(peaks[i] or 0,v)
                prev = watts
            last = t
    if not last: return None
    if usage:
        return dict(at=last,active=active,idle=idle,focus=focus,apps=sorted(apps.items(),key=lambda p:-p[1])[:12])
    return dict(at=last,w=prev,peak=peaks,sec=duration,wh=[round(v,3) for v in wh])

def _mobile_monitor(root):
    base = Path(root).parent
    now = datetime.now(timezone(timedelta(hours=8)))
    result = dict(at=int(now.timestamp()),days=[],papers=[],errors=[])
    for offset in range(30):
        date=(now.date()-timedelta(days=offset)).isoformat()
        item={"date":date}
        for key,prefix in (("power",""),("usage","usage-")):
            file=base/"power-monitor"/(prefix+date+".csv")
            try:
                st=file.stat()
                row=_monitor_day(file,st.st_mtime_ns,st.st_size,bool(prefix))
                if row: item[key]=row
            except FileNotFoundError: pass
            except (OSError,ValueError):
                if key not in result["errors"]: result["errors"].append(key)
        if len(item)>1: result["days"].append(item)
    try:
        file=base/"submissions.json"
        papers=json.loads(file.read_text(encoding="utf-8-sig")) if file.exists() else []
        if not isinstance(papers,list): raise ValueError()
        for it in papers:
            if not isinstance(it,dict): continue
            ed=it.get("elsevierData") or {}
            rs=ed.get("ReviewSummary") or {}
            comments=[c for c in it.get("comments") or [] if isinstance(c,dict)]
            p={k:str(it.get(k) or "")[:n] for k,n in (("title",300),("journal",140),("stage",30),("deadline",10),("elsevierSyncedAt",32))}
            p.update(done=sum(bool(c.get("done")) for c in comments),total=len(comments))
            for source,key,name in [(ed,"Status","status"),(ed,"LatestRevisionNumber","round"),(rs,"ReviewInvitationsSent","sent"),(rs,"ReviewInvitationsAccepted","accepted"),(rs,"ReviewsCompleted","completed")]:
                val=str(source.get(key,""))
                if re.fullmatch(r"[0-9]{1,7}\+?",val): p[name]=val
            result["papers"].append(p)
        result["papers"].sort(key=lambda p:(p["stage"] in ("accepted","rejected"),p["deadline"] or "9999"))
        result["count"]=len(result["papers"])
        result["papers"]=result["papers"][:200]
    except (OSError,ValueError,TypeError,AttributeError):
        result["errors"].append("papers")
    return result

def _attach_monitor(response, root):
    try:
        response["monitor"]=_mobile_monitor(root)
    except Exception:
        # An unreadable optional dashboard must not interrupt queued phone edits.
        pass


DEVICES_FILE = "sync-devices.json"
DEVICE_LIMIT = 20
DEVICE_TTL_MS = 90 * 24 * 3600 * 1000
SLOTS = BoundedSemaphore(3)
DEVICE_LOCK = Lock()
BOOTSTRAPPED_CACHE_DEVICES = set()
LOCAL = build_opener(ProxyHandler({}))
EMPTY = b""


# ---------------------------------------------------------------- device registry
# The registry only stores sync metadata (no balances, no titles), so it is safe
# to keep next to the archive and to include in folder copies/backups.

def device_label(raw):
    """Validate the optional device block; malformed blocks degrade to None."""
    if not isinstance(raw, dict):
        return None
    ident = raw.get("id")
    if not isinstance(ident, str) or not re.fullmatch(r"[A-Za-z0-9-]{8,64}", ident):
        return None

    def clean(value, fallback, limit):
        text = value if isinstance(value, str) else ""
        text = re.sub(r"[\x00-\x1f\x7f]+", " ", text).strip()
        return (text or fallback)[:limit]

    return {
        "id": ident,
        "name": clean(raw.get("name"), "手机", 40),
        "appVersion": clean(raw.get("appVersion"), "", 24),
    }


def read_devices(root):
    try:
        data = json.loads((Path(root) / DEVICES_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def write_devices(root, devices):
    target = Path(root) / DEVICES_FILE
    temporary = target.with_name(DEVICES_FILE + "." + secrets.token_hex(6) + ".tmp")
    try:
        temporary.write_text(json.dumps(devices, ensure_ascii=False, separators=(",", ":")),
                              encoding="utf-8")
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)


def record_device(root, device, ok, error="", pending=0, protocol=PROTOCOL):
    """Best-effort write; a registry failure must never fail a phone sync."""
    if not device:
        return
    with DEVICE_LOCK:
        try:
            now = int(time.time() * 1000)
            devices = read_devices(root)
            entry = devices.get(device["id"]) or {"firstSeenMs": now}
            entry.update({
                "name": device["name"],
                "appVersion": device["appVersion"],
                "lastSeenMs": now,
                "protocol": protocol,
                "pendingEdits": max(0, int(pending)),
            })
            if ok:
                entry["lastOkMs"] = now
                entry["lastError"] = ""
            else:
                entry["lastError"] = str(error or "")[:200]
            devices[device["id"]] = entry
            recent = sorted(devices.items(), key=lambda item: item[1].get("lastSeenMs", 0), reverse=True)
            kept = {key: value for key, value in recent[:DEVICE_LIMIT]
                    if now - value.get("lastSeenMs", 0) <= DEVICE_TTL_MS}
            write_devices(root, kept)
        except (OSError, ValueError, TypeError):
            pass


def agenda_digest(snapshot):
    body = {"firstDay": snapshot.get("firstDay"), "lastDay": snapshot.get("lastDay"),
            "events": snapshot.get("events") or [], "editable": bool(snapshot.get("editable"))}
    return hashlib.sha256(asset_sync.compact_json(body)).hexdigest()


def current_agenda(cfg):
    """Return (snapshot, digest) or (None, "") when the desktop agenda is unreachable."""
    try:
        status, body = send_agenda(cfg.agenda, "snapshot", port=cfg.agenda_port)
    except OSError:
        return None, ""
    if status != 200:
        return None, ""
    try:
        snapshot = json.loads(body)
        snapshot["events"]
    except (ValueError, KeyError, TypeError):
        return None, ""
    return snapshot, agenda_digest(snapshot)


def apply_edit(cfg, edit, omit_snapshot=False):
    """Forward one idempotent edit/delete to the desktop agenda service."""
    if not isinstance(edit, dict):
        return {"status": 400, "error": "修改内容格式不正确"}
    operation = edit.get("operationId")
    if not isinstance(operation, str) or not re.fullmatch(r"[a-zA-Z0-9-]{16,80}", operation):
        return {"status": 400, "error": "缺少保存编号"}
    try:
        body = asset_sync.compact_json(edit)
    except (TypeError, ValueError):
        return {"status": 400, "error": "修改内容格式不正确"}
    if len(body) > 16384:
        return {"status": 413, "error": "修改内容过长"}
    try:
        op = "edit?noSnapshot=1" if omit_snapshot else "edit"
        status, result = send_agenda(cfg.agenda, op, body, cfg.agenda_port)
    except OSError:
        return {"operationId": operation, "status": 503, "error": "电脑端编辑服务暂不可用"}
    answer = {"operationId": operation, "status": status}
    try:
        document = json.loads(result)
    except (ValueError, TypeError):
        document = {}
    if status == 200:
        if not omit_snapshot and isinstance(document.get("events"), list):
            answer["agenda"] = document
    else:
        answer["error"] = document.get("error") or "保存失败，请重试"
        if isinstance(document.get("conflict"), dict):
            answer["conflict"] = document["conflict"]
    return answer


def merge_previous(root, previous_db):
    stamp = previous_db.stat().st_mtime_ns
    with closing(archive.open_archive(root)) as target, target:
        copied = target.execute("SELECT value FROM metadata WHERE key='workbench_previous_stamp'").fetchone()
        if copied and copied[0] == stamp:
            return
        with closing(sqlite3.connect(previous_db.as_uri() + "?mode=ro", uri=True)) as previous:
            target.executemany(
                """INSERT INTO daily_amount VALUES (?,?,?,?,?) ON CONFLICT(day,metric,source) DO UPDATE
                   SET amount=excluded.amount, observed_ms=excluded.observed_ms
                   WHERE excluded.observed_ms > daily_amount.observed_ms""",
                previous.execute("SELECT day,metric,source,amount,observed_ms FROM daily_amount"),
            )
            target.executemany(
                """INSERT INTO daily_bank VALUES (?,?,?,?,?,?,?) ON CONFLICT(day,account) DO UPDATE
                   SET bank=excluded.bank, amount=excluded.amount, effective_ms=excluded.effective_ms,
                       observed_ms=excluded.observed_ms WHERE excluded.observed_ms > daily_bank.observed_ms""",
                previous.execute("SELECT day,account,bank,tail,amount,effective_ms,observed_ms FROM daily_bank"),
            )
            old_tags = previous.execute("SELECT value FROM metadata WHERE key='fund_tags_exported'").fetchone()
            new_tags = target.execute("SELECT value FROM metadata WHERE key='fund_tags_exported'").fetchone()
            if old_tags and (not new_tags or old_tags[0] > new_tags[0]):
                target.execute("DELETE FROM fund_tag")
                target.executemany("INSERT INTO fund_tag VALUES (?,?)", previous.execute("SELECT code,tag FROM fund_tag"))
                target.execute("INSERT OR REPLACE INTO metadata VALUES ('fund_tags_exported',?)", old_tags)
        target.execute("INSERT OR REPLACE INTO metadata VALUES ('workbench_previous_stamp',?)", (stamp,))


def copy_assets(source, destination):
    """Create a consistent database copy while the gateway may be serving phones."""
    source = source.resolve()
    destination = destination.resolve()
    if source == destination or destination.is_relative_to(source) or source.is_relative_to(destination):
        raise ValueError("Invalid asset copy path")
    database = source / "asset-history.sqlite"
    names = ("snapshot.json", "workbench-sync.key", "asset-sync-pairing.key", "tunnel.json",
             "settings.json", "asset-trends-config.json", DEVICES_FILE)
    destination.parent.mkdir(parents=True, exist_ok=True)
    if not database.is_file() and not any((source / name).is_file() for name in names):
        return
    with TemporaryDirectory(dir=destination.parent, prefix=".asset-copy-") as scratch:
        folder = Path(scratch).resolve()
        if folder.parent != destination.parent:
            raise ValueError("Invalid asset staging path")
        stage = folder / "copy"
        stage.mkdir()
        if database.is_file():
            with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True, timeout=10)) as db:
                with closing(sqlite3.connect(stage / database.name)) as output:
                    db.backup(output)
                    if output.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                        raise ValueError("Asset database integrity check failed")
        for name in names:
            current = source / name
            if current.is_file():
                shutil.copyfile(current, stage / name)
        old = folder / "old"
        if destination.exists():
            os.replace(destination, old)
        try:
            os.replace(stage, destination)
        except OSError:
            if old.exists():
                os.replace(old, destination)
            raise



def seed(root, previous):
    root.mkdir(parents=True, exist_ok=True)
    old_db = previous / "asset-history.sqlite"
    new_db = root / old_db.name
    if old_db.is_file() and not new_db.exists():
        temporary = root / ("migration-" + secrets.token_hex(12) + ".sqlite")
        try:
            with closing(sqlite3.connect(old_db.as_uri() + "?mode=ro", uri=True)) as source:
                with closing(sqlite3.connect(temporary)) as target:
                    source.backup(target)
            temporary.replace(new_db)
        finally:
            temporary.unlink(missing_ok=True)
    if old_db.is_file():
        merge_previous(root, old_db)
    for name in ("snapshot.json", "asset-sync-pairing.key"):
        if not (root / name).exists() and (previous / name).is_file():
            shutil.copy2(previous / name, root / name)
    secret = root / "workbench-sync.key"
    try:
        with secret.open("x", encoding="ascii") as output:
            output.write(secrets.token_urlsafe(32))
    except FileExistsError:
        pass
    with closing(archive.open_archive(root)) as db, db:
        if (snapshot := root / "snapshot.json").is_file():
            try:
                archive.capture_snapshot(db, archive.read_json(snapshot))
            except (ValueError, OSError):
                pass


def cache_info(root):
    with closing(archive.open_archive(root)) as db:
        count = db.execute("SELECT COUNT(*) FROM (SELECT day FROM daily_amount UNION SELECT day FROM daily_bank)").fetchone()[0]
    return {"days": count}


def authorized(req, user, secret):
    expected = b"Basic " + base64.b64encode(user.encode("ascii") + b":" + secret)
    return hmac.compare_digest(req.headers.get("Authorization", "").encode("utf-8"), expected)


def send_agenda(home, operation, body=None, port=39852):
    secret = (home / "edit-password.txt").read_text(encoding="ascii").strip()
    request = Request(f"http://127.0.0.1:{port}/{operation}", data=body,
                      headers={"Authorization": "Bearer " + secret, "Content-Type": "application/json"})
    try:
        with LOCAL.open(request, timeout=7) as response:
            return response.status, response.read(4 * 1024 * 1024 + 1)
    except HTTPError as error:
        return error.code, error.read(16384)


def safe_fund(root):
    path = root / "snapshot.json"
    if not path.is_file():
        return None
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    if data.get("currency") != "CNY" or not data.get("fetchedAtUtc"):
        return None
    data.pop("bankFundFlows", None)
    data.pop("bankFundFlowsComplete", None)
    return data


def safe_trends_config(root):
    default_cfg = {
        "dcaRules": {"growth": [], "stable": []},
        "goals": [20000, 30000, 50000],
        "monthlyIncome": 3000,
        "monthlyExpense": 1500,
        "cashReserve": 0,
        "targetStablePct": 70,
        "rateStable": 3.0,
        "rateGrowth": 6.0,
    }
    path = Path(root) / "asset-trends-config.json"
    if not path.is_file():
        return default_cfg
    try:
        raw = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(raw, dict):
            return default_cfg
        out = dict(default_cfg)
        for key in ("dcaRules", "goals", "monthlyIncome", "monthlyExpense",
                    "cashReserve", "targetStablePct", "rateStable", "rateGrowth"):
            if key in raw:
                out[key] = raw[key]
        return out
    except (OSError, ValueError, TypeError):
        return default_cfg


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, status, body=EMPTY, content_type="application/json; charset=utf-8"):
        self.send_response(status)
        if status == 401:
            self.send_header("WWW-Authenticate", 'Basic realm="Research Workbench"')
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if self.path == "/__workbench_ready" and self.server.cfg.instance:
            self.send_header("X-Workbench-Instance", self.server.cfg.instance)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if body:
            self.wfile.write(body)

    def json_reply(self, status, data):
        return self.reply(status, asset_sync.compact_json(data))

    def do_GET(self):
        cfg = self.server.cfg
        try:
            if self.path == "/__workbench_ready":
                return self.reply(204)
            if self.path == "/agenda.json":
                if not authorized(self, "agenda", (cfg.agenda / "read-password.txt").read_bytes().strip()):
                    return self.reply(401)
                status, body = send_agenda(cfg.agenda, "snapshot", port=cfg.agenda_port)
                return self.reply(status, body)
            if self.path in ("/", "/snapshot.json"):
                if not authorized(self, "widget", (cfg.previous / "web-read-password.txt").read_bytes().strip()):
                    return self.reply(401)
                data = safe_fund(cfg.root)
                return self.json_reply(200, data) if data is not None else self.reply(503)
            return self.reply(404)
        except (OSError, ValueError):
            return self.reply(503)

    def body(self, ceiling, media):
        headers: Message = self.headers
        values = headers.get_all("Content-Length", [])
        if headers.get("Transfer-Encoding") or len(values) != 1 or not values[0].isdigit() or len(values[0]) > 8:
            return 400, EMPTY
        size = int(values[0])
        if not 0 < size <= ceiling:
            return 413, EMPTY
        if headers.get_content_type() != media:
            return 415, EMPTY
        self.connection.settimeout(10)
        body = self.rfile.read(size)
        return (200, body) if len(body) == size else (400, EMPTY)

    def do_POST(self):
        if not SLOTS.acquire(blocking=False):
            return self.reply(503)
        try:
            if self.path == "/workbench-sync":
                return self.secure(False)
            if self.path == "/asset-history-sync":
                return self.secure(True)
            if self.path == "/agenda-edit":
                return self.legacy_edit()
            return self.reply(404)
        except (OSError, sqlite3.Error):
            return self.reply(503)
        finally:
            SLOTS.release()

    def legacy_edit(self):
        cfg = self.server.cfg
        if not authorized(self, "agenda", (cfg.agenda / "read-password.txt").read_bytes().strip()):
            return self.reply(401)
        key = (cfg.agenda / "edit-password.txt").read_bytes().strip()
        provided = self.headers.get("X-Agenda-Edit-Key", "").encode("utf-8")
        if not hmac.compare_digest(provided, key):
            return self.reply(403)
        status, body = self.body(16384, "application/json")
        if status != 200:
            return self.reply(status)
        status, result = send_agenda(cfg.agenda, "edit", body, cfg.agenda_port)
        return self.reply(status, result)

    def secure(self, legacy):
        cfg = self.server.cfg
        key_file = cfg.root / ("asset-sync-pairing.key" if legacy else "workbench-sync.key")
        if not key_file.is_file():
            return self.reply(404)
        code = key_file.read_text(encoding="ascii").strip()
        status, packet = self.body(MAX_SIZE, "application/octet-stream")
        if status != 200:
            return self.reply(status)
        # v1 (installed APK 3.8.0) and v2 (this upgrade) share the endpoint and the
        # key, but use different AEAD labels so a packet can never be replayed
        # across protocol versions. Try v1 first to keep old clients byte-identical.
        request_label, response_label, data, plaintext = REQUEST, RESPONSE, None, None
        if legacy:
            try:
                plaintext = asset_sync.unseal(packet, code, request_label)
            except (InvalidTag, ValueError):
                return self.reply(403)
        else:
            for candidate in (REQUEST, REQUEST_V2):
                try:
                    plaintext = asset_sync.unseal(packet, code, candidate)
                except (InvalidTag, ValueError):
                    continue
                request_label = candidate
                response_label = RESPONSE if candidate == REQUEST else RESPONSE_V2
                break
            if plaintext is None:
                return self.reply(403)
        try:
            data = json.loads(plaintext)
        except (ValueError, TypeError):
            return self.reply(400)
        try:
            if legacy:
                plain = asset_sync.exchange(data, cfg.root, archive)
            else:
                plain = asset_sync.compact_json(self.workbench(data))
            if len(plain) + 29 > MAX_SIZE:
                return self.reply(413)
        except (ValueError, KeyError, TypeError, AttributeError):
            return self.reply(400)
        return self.reply(200, asset_sync.seal(plain, code, response_label, packet[1:13]),
                          "application/octet-stream")

    def workbench(self, request):
        if not isinstance(request, dict):
            raise ValueError("Invalid request")
        if request.get("format") == "workbench-sync-request-v2":
            return self.workbench_v2(request)
        if request.get("format") != "workbench-sync-request-v1":
            raise ValueError("Invalid request")
        sent = archive.timestamp(request["sentAt"])
        if abs((datetime.now(timezone.utc) - sent).total_seconds()) > 900:
            raise ValueError("Clock outside sync window")
        cfg = self.server.cfg
        if request["operation"] == "ping":
            # Capability probe used by app 3.9.0: old desktops answer 400 here,
            # so the phone can pick v2 without guessing from an auth failure.
            return {"format": "workbench-sync-response-v1", "protocol": PROTOCOL}
        if request["operation"] == "edit":
            body = asset_sync.compact_json(request["edit"])
            if len(body) > 16384:
                raise ValueError("Edit too large")
            status, result = send_agenda(cfg.agenda, "edit", body, cfg.agenda_port)
            return {"format": "workbench-sync-response-v1", "editStatus": status,
                    "agenda" if status == 200 else "error": json.loads(result)}
        if request["operation"] != "sync":
            raise ValueError("Invalid operation")
        data = dict(request, format="asset-sync-request-v1")
        asset = json.loads(asset_sync.exchange(data, cfg.root, archive))
        response = dict(asset, format="workbench-sync-response-v1")
        try:
            status, agenda = send_agenda(cfg.agenda, "snapshot", port=cfg.agenda_port)
            if status == 200:
                response["agenda"] = json.loads(agenda)
        except (OSError, ValueError):
            pass
        try:
            fund = safe_fund(cfg.root)
            if fund is not None:
                response["fund"] = fund
        except (OSError, ValueError):
            pass
        response["assetTrendsConfig"] = safe_trends_config(cfg.root)
        _attach_monitor(response, cfg.root)
        try:
            f_status, f_body = send_agenda(cfg.agenda, "finances", port=cfg.agenda_port)
            if f_status == 200:
                fin_doc = json.loads(f_body)
                if isinstance(fin_doc, dict) and isinstance(fin_doc.get("records"), list):
                    fin_hash = hashlib.sha256(asset_sync.compact_json(fin_doc)).hexdigest()
                    response["financesHash"] = fin_hash
                    if request.get("financesHash") != fin_hash:
                        response["dailyFinances"] = fin_doc
        except (OSError, ValueError, TypeError):
            pass
        return response

    def workbench_v2(self, request):
        """Incremental, batched, idempotent sync used by app 3.9.0 and later.

        Compared with v1 this adds: device identity, agenda hash negotiation,
        a batch of queued edits (one round trip), structured conflicts, delete
        operations, and a `ping` probe. Every field is optional on the wire so a
        failed capability probe can fall back to v1 without state loss.
        """
        cfg = self.server.cfg
        if request.get("format") != "workbench-sync-request-v2":
            raise ValueError("Invalid request")
        if request.get("protocol") not in (PROTOCOL, str(PROTOCOL)):
            raise ValueError("Unsupported protocol")
        sent = archive.timestamp(request["sentAt"])
        if abs((datetime.now(timezone.utc) - sent).total_seconds()) > 900:
            raise ValueError("Clock outside sync window")
        device = device_label(request.get("device"))
        operation = request.get("operation")
        if operation not in ("sync", "edit", "delete", "ping"):
            raise ValueError("Invalid operation")
        pending = request.get("pendingEdits")
        pending = pending if type(pending) is int and 0 <= pending <= 10000 else 0
        edits = request.get("edits") or []
        if not isinstance(edits, list) or len(edits) > MAX_EDITS:
            raise ValueError("Invalid edits")
        try:
            response = self.apply_v2(operation, request, edits, cfg)
        except Exception as error:
            record_device(cfg.root, device, False, type(error).__name__, pending)
            raise
        # The console should show what is still queued, not what the phone had
        # queued before this batch.
        applied = sum(1 for item in response.get("edits") or [] if item.get("status") == 200)
        record_device(cfg.root, device, True, "", max(0, pending - applied))
        return response

    def apply_v2(self, operation, request, edits, cfg):
        now = datetime.now(timezone.utc)
        response = {"format": "workbench-sync-response-v2", "protocol": PROTOCOL,
                    "serverTimeUtc": now.isoformat().replace("+00:00", "Z")}
        if operation == "ping":
            snapshot, digest = current_agenda(cfg)
            response.update({"agendaHash": digest, "agendaUnchanged": True,
                             "agendaEvents": len(snapshot["events"]) if snapshot else 0})
            return response
        if operation in ("edit", "delete"):
            single = request.get("edit")
            if not isinstance(single, dict):
                raise ValueError("Invalid edit")
            result = apply_edit(cfg, single)
            response["edits"] = [result]
            if result.get("status") == 200:
                response["agenda"] = result.get("agenda")
                response["agendaHash"] = agenda_digest(result["agenda"])
            return response
        # ---- sync: assets first, then queued edits, then one agenda snapshot ----
        # 首次连接新版 4.1.15+ 时强制下发一次完整资产历史缓存，避免旧 cacheHash 导致手机走势图为空
        dev = request.get("device") if isinstance(request.get("device"), dict) else {}
        dev_key = f"{dev.get('id', '')}:{dev.get('appVersion', '')}"
        force_cache = dev.get("appVersion", "") >= "4.1.15" and dev_key not in BOOTSTRAPPED_CACHE_DEVICES
        data = {"format": "asset-sync-request-v1", "sentAt": request["sentAt"],
                "cacheHash": "" if force_cache else request.get("cacheHash", "")}
        if "history" in request:
            data["history"] = request["history"]
        asset = json.loads(asset_sync.exchange(data, cfg.root, archive))
        if force_cache and "cache" in asset:
            BOOTSTRAPPED_CACHE_DEVICES.add(dev_key)
        asset.pop("format", None)  # keep the v2 envelope, not the legacy asset label
        response.update(asset)
        results = []
        snapshot = None
        batch = edits[:MAX_EDITS]
        for idx, edit in enumerate(batch):
            omit = idx < len(batch) - 1
            result = apply_edit(cfg, edit, omit_snapshot=omit)
            results.append(result)
            if result.get("status") == 200 and isinstance(result.get("agenda"), dict):
                snapshot = result["agenda"]
        if edits:
            response["edits"] = results
        wanted = request.get("agendaHash")
        if snapshot is None:
            snapshot, digest = current_agenda(cfg)
        else:
            digest = agenda_digest(snapshot)
        if snapshot is not None:
            response["agendaHash"] = digest
            if wanted != digest:
                response["agenda"] = snapshot
            else:
                response["agendaUnchanged"] = True
        try:
            fund = safe_fund(cfg.root)
            if fund is not None:
                response["fund"] = fund
        except (OSError, ValueError):
            pass
        response["assetTrendsConfig"] = safe_trends_config(cfg.root)
        _attach_monitor(response, cfg.root)
        try:
            f_status, f_body = send_agenda(cfg.agenda, "finances", port=cfg.agenda_port)
            if f_status == 200:
                fin_doc = json.loads(f_body)
                if isinstance(fin_doc, dict) and isinstance(fin_doc.get("records"), list):
                    fin_hash = hashlib.sha256(asset_sync.compact_json(fin_doc)).hexdigest()
                    response["financesHash"] = fin_hash
                    if request.get("financesHash") != fin_hash:
                        response["dailyFinances"] = fin_doc
        except (OSError, ValueError, TypeError):
            pass
        return response


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("serve", "status", "capture", "csv", "copy"))
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--previous", type=Path)
    parser.add_argument("--agenda", type=Path)
    parser.add_argument("--agenda-port", type=int, default=39852)
    parser.add_argument("--port", type=int, default=39851)
    parser.add_argument("--target", type=Path)
    parser.add_argument("--instance", default="")
    parser.add_argument("--skip-legacy-import", action="store_true")
    args = parser.parse_args()
    if args.action == "copy":
        if args.target is None:
            parser.error("--target is required")
        copy_assets(args.root, args.target)
        return
    if args.previous is None or args.agenda is None:
        parser.error("--previous and --agenda are required")
    seed(args.root, args.root / ".no-legacy-import" if args.skip_legacy_import else args.previous)
    if args.action == "serve":
        with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
            server.cfg = args
            server.serve_forever()
    elif args.action == "status":
        print(json.dumps(cache_info(args.root)))
    elif args.action == "csv":
        with closing(archive.open_archive(args.root)) as db:
            archive.export_csv(db, args.target)
    else:
        with closing(archive.open_archive(args.root)) as db, db:
            archive.capture_snapshot(db, archive.read_json(args.root / "snapshot.json"))


if __name__ == "__main__":
    main()
