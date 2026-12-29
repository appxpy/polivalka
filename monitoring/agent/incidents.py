"""Merge matching reports before Telegram delivery. Committed receipts tolerate retried POSTs."""

import json
import math
import re
import secrets
import sqlite3
import time

from cards import WINDOW


def group(name):
    if name in ("peer", "upload"):
        return "link"
    if name == "external":
        return "site"
    return name.removeprefix("silent-")


def validate(e):
    # Both peers run a fixed set of rules. Remote input cannot pick the chat,
    # read a file, supply markup, run a query or change the muted set.
    if not isinstance(e, dict) or set(e) != {
        "name",
        "title",
        "detail",
        "start",
        "when",
        "kind",
        "src",
        "quiet",
        "points",
        "binary",
    }:
        raise ValueError()
    if e["src"] != "ru" or e["kind"] not in ("open", "close", "repeat"):
        raise ValueError()
    if not re.fullmatch("[A-Za-z0-9-]{1,30}", e["name"]) or not all(
        isinstance(e[k], str) and len(e[k]) <= 210 for k in ("title", "detail")
    ):
        raise ValueError()
    if (
        not (0 < e["start"] <= e["when"] <= time.time() + 60)
        or not isinstance(e["quiet"], bool)
        or not isinstance(e["binary"], bool)
    ):
        raise ValueError()
    if not isinstance(e["points"], list) or not 1 <= len(e["points"]) <= 200:
        raise ValueError()
    for t, v in e["points"]:
        if not (
            e["when"] - WINDOW - 1 <= t <= e["when"]
            and math.isfinite(v)
            and 0 <= v < 1e15
        ):
            raise ValueError()


def setup(db):
    db.executescript("""
    CREATE TABLE IF NOT EXISTS trend(t INTEGER PRIMARY KEY,data TEXT);
    CREATE TABLE IF NOT EXISTS cases(k TEXT PRIMARY KEY,uid TEXT,started REAL,notified REAL);
    CREATE TABLE IF NOT EXISTS observers(k TEXT,source TEXT,since REAL,PRIMARY KEY(k,source));
    CREATE TABLE IF NOT EXISTS receipts(token TEXT PRIMARY KEY,ts REAL,uid TEXT);
    CREATE TABLE IF NOT EXISTS notices(id INTEGER PRIMARY KEY AUTOINCREMENT,k TEXT,body TEXT);
    CREATE TABLE IF NOT EXISTS muted(k TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS state(k TEXT PRIMARY KEY,v TEXT);
    CREATE TABLE IF NOT EXISTS sent_cards(mid INTEGER PRIMARY KEY,k TEXT);
    """)


def muted(db):
    return {r[0] for r in db.execute("SELECT k FROM muted")}


def set_mutes(db, names):
    with db:
        db.execute("DELETE FROM muted")
        db.executemany("INSERT OR IGNORE INTO muted VALUES(?)", [(k,) for k in names])


def accept(db, e):
    """Serialize local, remote and repeated deliveries, including overlapping recoveries."""
    key = group(e["name"])
    source = e["src"] + "." + e["name"]
    token = json.dumps([source, e["start"], e["kind"], e["when"]])
    with db:
        db.execute("BEGIN IMMEDIATE")
        old = db.execute("select uid from receipts where token=?", (token,)).fetchone()
        if old:
            return old[0]
        current = db.execute(
            "select uid,started,notified from cases where k=?", (key,)
        ).fetchone()
        uid, start, notified = current or (
            "PV-" + secrets.token_hex(5).upper(),
            e["start"],
            0,
        )
        when = e["when"]
        closing = e["kind"] == "close"
        if closing:
            removed = db.execute(
                "delete from observers where k=? and source=? and since=?",
                (key, source, e["start"]),
            ).rowcount
            last = not db.execute(
                "select 1 from observers where k=?", (key,)
            ).fetchone()
            publish = bool(removed and last and notified)
            if removed and last:
                db.execute("delete from cases where k=?", (key,))
        else:
            db.execute(
                "insert or replace into observers values(?,?,?)",
                (key, source, e["start"]),
            )
            start = min(start, e["start"])
            publish = not notified or when - notified >= 21600
            db.execute(
                "insert or replace into cases values(?,?,?,?)",
                (key, uid, start, notified),
            )
        silent = muted(db)
        if publish and not {key, "*"} & silent:
            msg = dict(
                e,
                uid=uid,
                start=start,
                kind="close" if closing else ("repeat" if notified else "open"),
            )
            db.execute(
                "insert into notices(k,body) values(?,?)", (key, json.dumps(msg))
            )
            if not closing:
                db.execute("update cases set notified=? where k=?", (when, key))
        db.execute("insert into receipts values(?,?,?)", (token, time.time(), uid))
        db.execute("delete from receipts where ts<?", (time.time() - 30 * 86400,))
        return uid


def connect(path):
    db = sqlite3.connect(path, timeout=4)
    db.execute("PRAGMA synchronous=NORMAL")
    return db
