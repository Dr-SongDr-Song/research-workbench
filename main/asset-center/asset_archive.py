"""Local SQLite archive for the TTFund bridge and Android asset history."""

import argparse
import csv
import json
import os
import re
import sqlite3
import sys
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, localcontext
from pathlib import Path


SHANGHAI = timezone(timedelta(hours=8))
METRICS = ("total", "fund", "growth", "stable", "cash")
HEADINGS = ("总资产", "天天基金总资产", "进取定投", "稳健理财", "活期宝")
TREND_METRICS = ("fund", "cash", "growth", "stable")
TAGS = {"growth", "stable", "excluded"}
LIMIT = 8 * 1024 * 1024
SCHEMA = """
CREATE TABLE IF NOT EXISTS daily_amount (
    day TEXT NOT NULL, metric TEXT NOT NULL, source TEXT NOT NULL,
    amount TEXT NOT NULL, observed_ms INTEGER NOT NULL,
    PRIMARY KEY (day, metric, source)
);
CREATE TABLE IF NOT EXISTS daily_bank (
    day TEXT NOT NULL, account TEXT NOT NULL, bank TEXT NOT NULL, tail TEXT NOT NULL,
    amount TEXT NOT NULL, effective_ms INTEGER NOT NULL, observed_ms INTEGER NOT NULL,
    PRIMARY KEY (day, account)
);
CREATE TABLE IF NOT EXISTS fund_tag (code TEXT PRIMARY KEY, tag TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
"""


def open_archive(root):
    db = sqlite3.connect(root / "asset-history.sqlite", timeout=10)
    db.executescript(SCHEMA)
    return db


def read_json(path):
    with path.open("rb") as source:
        data = source.read(LIMIT + 1)
    if len(data) > LIMIT:
        raise ValueError("文件超过 8 MB")
    document = json.loads(data.decode("utf-8-sig"), parse_float=Decimal)
    if not isinstance(document, dict):
        raise ValueError("文件格式不正确")
    return document


def amount(raw):
    if not isinstance(raw, (str, int, Decimal)) or isinstance(raw, bool):
        raise ValueError("金额格式不正确")
    text = str(raw)
    if len(text) > 64 or not re.fullmatch(r"[+-]?[0-9]+(?:\.[0-9]+)?", text):
        raise ValueError("金额格式不正确")
    return format(Decimal(text), "f")


def optional_amount(raw):
    try:
        return amount(raw)
    except ValueError:
        return None


def day_string(raw):
    if not isinstance(raw, str) or date.fromisoformat(raw).isoformat() != raw:
        raise ValueError("日期格式不正确")
    return raw


def timestamp(raw):
    if not isinstance(raw, str):
        raise ValueError("缺少采集时间")
    observed = datetime.fromisoformat(raw)
    if observed.utcoffset() is None:
        raise ValueError("采集时间缺少时区")
    return observed


def milliseconds(observed):
    return int(observed.timestamp() * 1000)


def sms_milliseconds(raw):
    if type(raw) is not int or not 0 < raw <= 253402300799999:
        raise ValueError("银行卡记录时间不正确")
    return raw


def put_amounts(db, rows):
    db.executemany(
        """INSERT INTO daily_amount VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(day,metric,source) DO UPDATE
           SET amount=excluded.amount, observed_ms=excluded.observed_ms
           WHERE excluded.observed_ms >= daily_amount.observed_ms""",
        rows,
    )


def classify(name):
    if any(hint in name for hint in ("广发成长领航", "广发成长一年")):
        return "excluded"
    if any(hint in name for hint in ("西部利得", "中银添利", "东方红稳健")):
        return "stable"
    return "growth"


def capture_snapshot(db, document):
    observed = timestamp(document.get("fetchedAtUtc"))
    day = observed.astimezone(SHANGHAI).date().isoformat()
    stamp = milliseconds(observed)
    values = {"fund": amount(document.get("totalAssetsExcludingAccumulatedGold"))}
    cash = optional_amount(document.get("cashAssets"))
    if cash is not None:
        values["cash"] = cash
    holdings = document.get("fundHoldings")
    if isinstance(holdings, list):
        tags = dict(db.execute("SELECT code,tag FROM fund_tag"))
        groups = {"growth": Decimal(0), "stable": Decimal(0)}
        with localcontext() as ctx:
            ctx.prec = 80
            for holding in holdings:
                if not isinstance(holding, dict):
                    continue
                value = optional_amount(holding.get("value"))
                if value is None:
                    continue
                group = tags.get(str(holding.get("code")), classify(str(holding.get("name", ""))))
                if group in groups:
                    groups[group] += Decimal(value)
        if not holdings or any(isinstance(h, dict) and optional_amount(h.get("value")) is not None for h in holdings):
            values.update({group: format(value, "f") for group, value in groups.items()})
    put_amounts(db, ((day, metric, "pc", value, stamp) for metric, value in values.items()))
    return day, len(values)


def bank_account(bank, tail):
    if not isinstance(bank, str) or not bank.strip() or len(bank) > 100:
        raise ValueError("银行名称不正确")
    if not isinstance(tail, str) or not re.fullmatch(r"[0-9]{4}", tail):
        raise ValueError("银行卡尾号不正确")
    if "中国银行" in bank or "中行" in bank or bank.upper() == "BOC":
        bank_key = "1"
    elif "建设银行" in bank or "建行" in bank or bank.upper() == "CCB":
        bank_key = "2"
    else:
        bank_key = bank
    return bank_key + "#" + tail


def import_phone(db, document):
    if document.get("format") != "asset-history-phone-v1":
        raise ValueError("请选择手机导出的资产历史文件")
    exported = timestamp(document.get("exportedAt"))
    stamp = milliseconds(exported)
    amounts = document["amounts"]
    balances = document["banks"]
    tags = document["fundTags"]
    if not isinstance(amounts, list) or not isinstance(balances, list) or not isinstance(tags, dict):
        raise ValueError("资产历史格式不正确")
    rows = []
    bank_rows = []
    for row in amounts:
        metric = row["metric"]
        if metric not in METRICS:
            raise ValueError("资产历史含未知项目")
        rows.append((day_string(row["date"]), metric, "phone", amount(row["amount"]), stamp))
    for row in balances:
        bank, tail = row["bank"], row["tail"]
        account = bank_account(bank, tail)
        bank_rows.append((day_string(row["date"]), account, bank, tail, amount(row["amount"]),
                          sms_milliseconds(row["effectiveAt"]), sms_milliseconds(row["recordedAt"])))
    for code, tag in tags.items():
        if not code or len(code) > 64 or tag not in TAGS:
            raise ValueError("基金分组格式不正确")
    put_amounts(db, rows)
    db.executemany(
        """INSERT INTO daily_bank VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(day,account) DO UPDATE
           SET bank=excluded.bank, amount=excluded.amount, effective_ms=excluded.effective_ms,
               observed_ms=excluded.observed_ms
           WHERE excluded.observed_ms >= daily_bank.observed_ms""",
        bank_rows,
    )
    previous = db.execute("SELECT value FROM metadata WHERE key='fund_tags_exported'").fetchone()
    if previous is None or stamp >= previous[0]:
        db.execute("DELETE FROM fund_tag")
        db.executemany("INSERT INTO fund_tag VALUES (?,?)", tags.items())
        db.execute("INSERT OR REPLACE INTO metadata VALUES ('fund_tags_exported',?)", (stamp,))
    return len(rows), len(bank_rows)


def merged_amounts(db):
    merged = {}
    rows = db.execute("SELECT day,metric,source,amount FROM daily_amount ORDER BY day,metric,source")
    for day, metric, source, value in rows:
        key = day, metric
        if key not in merged or metric not in ("fund", "cash") or source == "pc":
            merged[key] = value
    return merged


def trend_rows(root):
    path = root / "asset-history.sqlite"
    if not path.is_file():
        return []
    uri = path.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True, timeout=10)) as db:
        return [{"date": day, "metric": metric, "amount": value}
                for (day, metric), value in merged_amounts(db).items()
                if metric in TREND_METRICS]


def export_cache(db, path):
    rows = [{"date": day, "metric": metric, "amount": value}
            for (day, metric), value in merged_amounts(db).items()]
    path.write_text(json.dumps({"format": "asset-history-pc-v1", "amounts": rows},
                               ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return len(rows)


def export_csv(db, path):
    amounts = merged_amounts(db)
    balances = {(day, account): value for day, account, value
                in db.execute("SELECT day,account,amount FROM daily_bank")}
    accounts = dict(db.execute("SELECT account,bank || ' ' || tail FROM daily_bank ORDER BY day, account"))
    days = sorted({day for day, _ in amounts} | {day for day, _ in balances})
    headings = [name if name[:1] not in "=+-@\t\r\n" else "'" + name for name in accounts.values()]
    with path.open("w", newline="", encoding="utf-8-sig") as output:
        writer = csv.writer(output)
        writer.writerow(("日期", *HEADINGS, *headings))
        for day in days:
            writer.writerow((day, *(amounts.get((day, metric), "") for metric in METRICS),
                             *(balances.get((day, account), "") for account in accounts)))
    return len(days)


def load_phone(root, db, path):
    return load_phone_document(root, db, read_json(path))


def load_phone_document(root, db, document):
    counts = import_phone(db, document)
    if (snapshot := root / "snapshot.json").is_file():
        try:
            capture_snapshot(db, read_json(snapshot))
        except (ValueError, OSError):
            pass
    return counts


def gui(root):
    import tkinter as tk
    from tkinter import filedialog, messagebox, ttk

    window = tk.Tk()
    window.title("电脑资产主档")
    window.resizable(False, False)
    panel = ttk.Frame(window, padding=20)
    panel.grid()
    status = tk.StringVar()

    def refresh():
        with closing(open_archive(root)) as db:
            count = db.execute("SELECT COUNT(DISTINCT day) FROM "
                               "(SELECT day FROM daily_amount UNION SELECT day FROM daily_bank)").fetchone()[0]
        status.set(f"已归档 {count} 天")

    def run(action):
        try:
            with closing(open_archive(root)) as db, db:
                if action == "import":
                    path = filedialog.askopenfilename(parent=window, filetypes=[("资产历史", "*.json")])
                    if not path:
                        return
                    records, banks = load_phone(root, db, Path(path))
                    message = f"已读取 {records} 项每日金额、{banks} 条余额记录。"
                else:
                    extension, name = ((".json", "电脑资产历史缓存") if action == "cache"
                                       else (".csv", "每日资产历史"))
                    path = filedialog.asksaveasfilename(parent=window, defaultextension=extension,
                        initialfile=name + extension, filetypes=[(name, "*" + extension)])
                    if not path:
                        return
                    target = Path(path)
                    if target.resolve() in {(root / "snapshot.json").resolve(), (root / "asset-history.sqlite").resolve()}:
                        raise ValueError("请选择其他文件名")
                    if action == "cache":
                        export_cache(db, target)
                    else:
                        export_csv(db, target)
                    message = "已保存 " + target.name
            refresh()
            messagebox.showinfo("电脑资产主档", message, parent=window)
        except (ValueError, KeyError, TypeError, OSError, sqlite3.Error):
            messagebox.showerror("电脑资产主档", "操作未完成，请检查文件和保存位置。", parent=window)

    ttk.Label(panel, text="电脑资产主档", font=("Microsoft YaHei UI", 16, "bold")).grid(sticky="w")
    ttk.Label(panel, textvariable=status).grid(sticky="w", pady=(4, 12))
    for title, action in (("导入手机资产历史", "import"), ("导出电脑历史缓存", "cache"), ("导出每日资产 CSV", "csv")):
        ttk.Button(panel, text=title, command=lambda selected=action: run(selected)).grid(sticky="ew", pady=3)
    ttk.Button(panel, text="打开主档文件夹", command=lambda: os.startfile(root)).grid(sticky="ew", pady=(9, 0))
    refresh()
    window.mainloop()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent)
    parser.add_argument("action", choices=("capture", "import", "cache", "csv", "gui", "trends"))
    parser.add_argument("file", type=Path, nargs="?")
    args = parser.parse_args()
    try:
        if args.action == "gui":
            gui(args.root)
            return 0
        if args.action == "trends":
            print(json.dumps(trend_rows(args.root), separators=(",", ":")))
            return 0
        if args.action not in ("capture", "gui") and args.file is None:
            parser.error("请提供文件路径")
        with closing(open_archive(args.root)) as db, db:
            if args.action == "capture":
                capture_snapshot(db, read_json(args.file or args.root / "snapshot.json"))
            elif args.action == "import":
                load_phone(args.root, db, args.file)
            else:
                if args.file.resolve() in {(args.root / "snapshot.json").resolve(),
                                           (args.root / "asset-history.sqlite").resolve()}:
                    raise ValueError("请选择其他文件名")
                (export_cache if args.action == "cache" else export_csv)(db, args.file)
        return 0
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error):
        print("资产主档操作失败，请检查快照/导入文件与数据库。", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
