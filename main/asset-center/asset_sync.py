"""Encrypted asset exchange over the existing desktop agenda gateway."""

import base64
import binascii
from contextlib import closing
from datetime import datetime, timezone
from functools import lru_cache
import hashlib
import hmac
import importlib.util
import json
import re
import secrets
import sqlite3
from threading import BoundedSemaphore

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from sync_config import FUND_HOME


ROUTE = "/asset-history-sync"
VERSION = b"\x01"
REQUEST = b"asset-history-sync-v1:request"
RESPONSE = b"asset-history-sync-v1:response"
MAX_PACKET = 8 * 1024 * 1024
KEY_PATH = FUND_HOME / "asset-sync-pairing.key"
SLOTS = BoundedSemaphore(2)


def pairing_code():
    try:
        with KEY_PATH.open("x", encoding="ascii") as output:
            output.write(secrets.token_urlsafe(32))
    except FileExistsError:
        pass
    value = KEY_PATH.read_text(encoding="ascii").strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", value):
        raise ValueError("Invalid pair")
    return value


def cipher(code, label):
    pair = base64.b64decode(code + "=", altchars=b"-_", validate=True)
    return AESGCM(hashlib.sha256(label + b"\0" + pair).digest())


def seal(value, code, label, binding=b""):
    nonce = secrets.token_bytes(12)
    return VERSION + nonce + cipher(code, label).encrypt(nonce, value, label + binding)


def unseal(packet, code, label, binding=b""):
    if len(packet) < 29 or packet[:1] != VERSION:
        raise ValueError("Invalid envelope")
    nonce = packet[1:13]
    return cipher(code, label).decrypt(nonce, packet[13:], label + binding)


@lru_cache(maxsize=1)
def archive_module(root):
    spec = importlib.util.spec_from_file_location("local_pc_asset_archive", root / "asset_archive.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def compact_json(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def exchange(request, root, archive):
    if not isinstance(request, dict) or request.get("format") != "asset-sync-request-v1":
        raise ValueError("Invalid request")
    sent_at = archive.timestamp(request.get("sentAt"))
    if abs((datetime.now(timezone.utc) - sent_at).total_seconds()) > 900:
        raise ValueError("Clock outside sync window")
    with closing(archive.open_archive(root)) as db, db:
        if "history" in request:
            phone = request["history"]
            if not isinstance(phone, dict) or phone.get("exportedAt") != request["sentAt"]:
                raise ValueError("Invalid history")
            archive.load_phone_document(root, db, phone)
        source = archive.merged_amounts(db)
        rows = [{"date": day, "metric": metric, "amount": amount}
                for (day, metric), amount in sorted(source.items())]
        cache = {"format": "asset-history-pc-v1", "amounts": rows}
        cache_hash = hashlib.sha256(compact_json(cache)).hexdigest()
        response = {"format": "asset-sync-response-v1", "cacheHash": cache_hash}
        known = request.get("cacheHash")
        if not isinstance(known, str) or not hmac.compare_digest(known.encode("utf-8"), cache_hash.encode("ascii")):
            response["cache"] = cache
        data = compact_json(response)
        if len(data) + 29 > MAX_PACKET:
            raise ValueError("Archive is too large")
        return data


def handle(handler):
    """This route shares the agenda host, with independent credentials and no plaintext balances."""
    if not SLOTS.acquire(blocking=False):
        return handler.reply(503)
    try:
        return handle_packet(handler)
    finally:
        SLOTS.release()


def handle_packet(handler):
    try:
        enabled = json.loads(handler.server.state_path.read_text(encoding="utf-8"))
        if "agenda" not in enabled or not KEY_PATH.is_file():
            return handler.reply(404)
    except (OSError, ValueError, TypeError):
        return handler.reply(503)
    lengths = handler.headers.get_all("Content-Length", [])
    if len(lengths) != 1 or handler.headers.get("Transfer-Encoding") or not re.fullmatch(r"[0-9]{1,8}", lengths[0]):
        return handler.reply(400)
    size = int(lengths[0])
    if size < 29 or size > MAX_PACKET:
        return handler.reply(413)
    if handler.headers.get_content_type() != "application/octet-stream":
        return handler.reply(415)
    try:
        handler.connection.settimeout(10)
        packet = handler.rfile.read(size)
        if len(packet) != size:
            return handler.reply(400)
        code = pairing_code()
        plaintext = unseal(packet, code, REQUEST)
    except (InvalidTag, ValueError, binascii.Error):
        return handler.reply(403)
    except OSError:
        return handler.reply(503)
    try:
        request = json.loads(plaintext)
        archive = archive_module(FUND_HOME)
        response = seal(exchange(request, FUND_HOME, archive), code, RESPONSE, packet[1:13])
    except (ValueError, KeyError, TypeError, AttributeError):
        return handler.reply(400)
    except (OSError, sqlite3.Error):
        return handler.reply(503)
    return handler.reply(200, response, "application/octet-stream")


def show_pairing(window):
    import tkinter as tk
    from tkinter import messagebox, ttk

    try:
        code = pairing_code()
    except (OSError, ValueError):
        messagebox.showerror("资产同步", "无法读取配对码。", parent=window)
        return
    dialog = tk.Toplevel(window)
    dialog.title("资产同步配对码")
    dialog.transient(window)
    panel = ttk.Frame(dialog, padding=18)
    panel.grid()
    ttk.Label(panel, text="在手机的「电脑资产主档」中输入此配对码。").grid(sticky="w")
    box = ttk.Entry(panel, width=52)
    box.insert(0, code)
    box.configure(state="readonly")
    box.grid(sticky="ew", pady=10)

    def copy():
        dialog.clipboard_clear()
        dialog.clipboard_append(code)

    ttk.Button(panel, text="复制配对码", command=copy).grid(sticky="w")
