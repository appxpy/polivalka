"""Offline checks. No Telegram credentials, networks or hardware are needed."""

import json
import os
import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, call, patch

import bot
import cards
import checks
import incidents
import measure

with patch.dict(
    os.environ, REGION="ru", SINK_ADDRESS="127.0.0.1", PEER_KEY="unit-test"
):
    import watch


class PersistenceTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.out = checks.Delivery(self.db)
        self.alarms = checks.Alarms(self.db, "ru", self.out.enqueue)

    def test_debounce_recovery_and_repeat(self):
        def tick(bad, t):
            self.alarms.check("api", bad, 60, "A < B", now=t)

        tick(True, 10)
        tick(False, 69)
        tick(True, 70)
        tick(True, 129)
        self.assertEqual(self.alarms.count(), 0)
        tick(True, 130)
        tick(True, 131)
        tick(True, 130 + 21600)
        tick(False, 22000)
        tick(True, 22012)
        tick(False, 22022)
        self.assertEqual(self.alarms.count(), 1)
        tick(False, 22042)
        self.assertEqual(self.alarms.count(), 0)
        notifications = [
            v[0] for v in self.db.execute("select text from outbox order by id")
        ]
        self.assertEqual(len(notifications), 3)
        self.assertEqual(
            [json.loads(m)["kind"] for m in notifications], ["open", "repeat", "close"]
        )
        self.assertIn(
            "A &lt; B", cards.caption(dict(json.loads(notifications[0]), uid="PV-X"))
        )

    @patch("bot.publish", side_effect=[None, {"message_id": 10}, {"message_id": 11}])
    def test_failed_delivery_and_recovery_are_durable_and_ordered(self, publish):
        with TemporaryDirectory() as d:
            path = Path(d) / "state"
            db = sqlite3.connect(path)
            out = checks.Delivery(db)
            checks.Alarms(db, "us", out.enqueue).check("x", True, 0, "test", now=10)
            out.flush()
            self.assertEqual(bot.dispatch_one(db), 25)
            db.close()
            db = sqlite3.connect(path)
            try:
                out = checks.Delivery(db)
                checks.Alarms(db, "us", out.enqueue).check(
                    "x", False, 0, "test", now=40, clear=0
                )
                out.flush()
                bot.dispatch_one(db)
                bot.dispatch_one(db)
                self.assertEqual(
                    db.execute("select count(*) from notices").fetchone()[0], 0
                )
                self.assertEqual(publish.call_args_list[0], publish.call_args_list[1])
                self.assertEqual(publish.call_args.args[0]["kind"], "close")
                self.assertEqual(
                    publish.call_args.args[0]["uid"],
                    publish.call_args_list[0].args[0]["uid"],
                )
            finally:
                db.close()

    @patch("checks.relay", return_value=False)
    def test_independent_delivery_when_coordinator_down(self, relay):
        self.alarms.check("controller", True, 0, "test", now=20)
        for _ in range(3):
            self.out.flush()
        self.alarms.check("controller", False, 0, "test", now=50, clear=0)
        self.out.flush()
        self.assertEqual(relay.call_count, 3)
        rows = [
            json.loads(row[0])
            for row in self.db.execute("select body from notices order by id")
        ]
        self.assertEqual([row["kind"] for row in rows], ["open", "close"])
        self.assertEqual(rows[0]["uid"], rows[1]["uid"])

    @patch("watch.fetch", side_effect=[OSError(), b"unexpected", b"ready"])
    def test_spool_survives_failure(self, fetch):
        self.db.execute("create table spool(id integer primary key, payload blob)")
        self.db.executemany("insert into spool(payload) values(?)", [(b"a",), (b"b",)])
        for error in (OSError, ValueError):
            with self.assertRaises(error):
                watch.push(self.db)
            self.assertEqual(
                self.db.execute("select count(*) from spool").fetchone()[0], 2
            )
        watch.push(self.db)
        self.assertEqual(self.db.execute("select count(*) from spool").fetchone()[0], 0)
        self.assertEqual(
            fetch.call_args_list, [call(watch.PEER_URL, b"ab", watch.PEER, 5)] * 3
        )


class TelemetryTest(unittest.TestCase):
    def setUp(self):
        self.now = 1700000000000
        self.sample = {
            "at": self.now,
            "humidity": 41.2,
            "temperature": 20.1,
            "soil": [2001, 1809, None, None, None],
            "step_s": 10,
        }
        db = dict.fromkeys(
            [
                "dbBytes",
                "soilBytes",
                "connections",
                "commits",
                "rollbacks",
                "deadlocks",
                "cacheHits",
                "diskReads",
                "waiting",
                "expired",
                "schedules",
                "outages24h",
            ],
            0,
        )
        db.update(
            seen=self.now,
            readings=[self.sample],
            doses=[],
            device={"phase": "idle", "empty": False, "pump": False, "clock": True},
            channels=[{"id": 1, "available": False, "openUs": 1500, "closedUs": 1875}],
        )
        self.data = dict.fromkeys(
            [
                "dbMs",
                "uptime",
                "heap",
                "gc",
                "goroutines",
                "requests",
                "http4xx",
                "http5xx",
                "httpSeconds",
                "connections",
                "frames",
                "invalid",
                "dbErrors",
                "ackErrors",
            ],
            0,
        )
        self.data.update(db=db, pings=[], socket=True)
        self.device = measure.Device()

    def collect(self, elapsed=0):
        b = measure.Batch("ru", self.now + elapsed)
        alarm = Mock()
        with patch.dict(os.environ, SOIL_CHANNELS="AB"):
            self.device.collect(b, self.data, alarm)
        return b.encode().decode(), {
            c.args[0] for c in alarm.call_args_list if c.args[1]
        }

    def test_probe_is_independent_of_valve(self):
        lines, alarms = self.collect()
        self.assertFalse(alarms)
        self.assertIn('pv_valve_enabled{zone="ru",channel="B"} 0', lines)
        self.assertIn('pv_probe_ok{zone="ru",channel="B"} 1', lines)
        self.assertIn('pv_soil_observed_adc{zone="ru",channel="B"} 1809', lines)
        lines, _ = self.collect(1000)
        self.assertNotIn("pv_soil_adc", lines)

    def test_rails_and_disconnected_values_never_enter_trend(self):
        self.sample["soil"] = [0, None, 4095, 1500, None]
        self.sample["temperature"] = None
        b = measure.Batch("ru", self.now)
        measure.sample(b.put, self.sample, ["D"])
        self.assertNotIn(b"pv_soil_observed_adc", b.encode())
        self.assertEqual(b.encode().count(b"pv_soil_adc"), 3)
        self.assertEqual(self.collect()[1], {"probeA", "probeB", "air"})

    def test_lost_heartbeat_invalidates_live_state(self):
        lines, alarms = self.collect(60000)
        self.assertEqual(alarms, {"controller"})
        self.assertIn('pv_heartbeat_present{zone="ru"} 0', lines)
        self.assertNotIn("pv_pump", lines)
        self.assertNotIn("pv_probe_ok", lines)

    def test_error_burst_and_counter_reset(self):
        self.data["http5xx"] = 500
        self.assertFalse(self.collect()[1])
        self.data["http5xx"] = 0
        self.assertFalse(self.collect()[1])
        self.data["http5xx"] = 2
        self.assertFalse(self.collect()[1])
        self.data["http5xx"] = 3
        self.assertIn("api-errors", self.collect()[1])
        self.assertNotIn("api-errors", self.collect(120000)[1])

    def test_not_a_label_or_measurement(self):
        b = measure.Batch("us", self.now)
        for v in (None, float("nan"), float("inf")):
            b.put("voltage", v)
        b.put("test", 42, channel='A"}\npv_other{')
        self.assertEqual(b.encode(), b"")


class DashboardTest(unittest.TestCase):
    def test_dashboard_grid_and_datasources(self):
        base = Path(__file__).resolve().parents[1]
        for uid in ("pv-live", "pv-ops"):
            board = json.loads((base / "boards" / (uid + ".json")).read_text())
            self.assertEqual(board["uid"], uid)
            self.assertGreater(len(board["panels"]), 40)
            occupied = set()
            for panel in board["panels"]:
                g = panel["gridPos"]
                self.assertLessEqual(g["x"] + g["w"], 24)
                for x in range(g["x"], g["x"] + g["w"]):
                    for y in range(g["y"], g["y"] + g["h"]):
                        self.assertNotIn((x, y), occupied)
                        occupied.add((x, y))
                if panel["type"] == "row":
                    continue
                self.assertTrue(panel["targets"])
                for query in panel["targets"]:
                    self.assertEqual(query["datasource"]["uid"], "pv-metrics")
                    self.assertIn("pv_", query["expr"])
                    self.assertNotEqual(query["instant"], query["range"])


class PublicCheckTest(unittest.TestCase):
    def setUp(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        self.send = Mock(return_value=True)
        self.alarms = checks.Alarms(db, "us", self.send)
        self.public = checks.PublicChecks(self.alarms)
        self.ok = {
            "site": (True, 200),
            "api": (True, 401),
            "mcp": (True, 401),
            "grafana": (True, 200),
        }
        self.now = 10000

    def tick(self, n=1, lost=None, **changes):
        results = {**self.ok, **changes}
        if lost is None:
            lost = sum(x is None for x in results.values())
        for _ in range(n):
            self.public.observe(self.now, results, lost, lambda *args: None)
            self.now += 10

    def test_correlated_loss_is_one_incident(self):
        # Even when a few targets repeatedly time out, no one service is broken.
        for i in range(120):
            self.tick(
                **(
                    {"site": None, "grafana": None}
                    if i // 8 % 2
                    else {"api": None, "mcp": None}
                )
            )
        self.assertTrue(self.alarms.firing("path-loss"))
        self.assertEqual(self.send.call_count, 1)
        self.tick(15, lost=1)
        self.assertEqual(self.send.call_count, 1)
        self.tick(50)
        self.assertEqual(self.send.call_count, 2)
        self.assertEqual(self.alarms.count(), 0)

    def test_complete_outage_and_recovery(self):
        self.tick(30)
        self.tick(40, **dict.fromkeys(self.ok))
        self.assertTrue(self.alarms.firing("external"))
        self.assertEqual(self.send.call_count, 1)
        self.tick(45)
        self.assertEqual(self.send.call_count, 2)
        self.assertEqual(self.alarms.count(), 0)

    def test_real_http_failure_is_not_suppressed(self):
        self.tick(6, api=(False, 503))
        self.assertTrue(self.alarms.firing("api"))
        self.assertIn("503", self.send.call_args.args[0]["detail"])
        self.tick(8)
        self.assertEqual(self.alarms.count(), 0)

    def test_only_one_silent_target(self):
        self.tick(20, grafana=None)
        self.assertTrue(self.alarms.firing("silent-grafana"))
        self.assertEqual(self.send.call_count, 1)

    def test_timeout_does_not_corrupt_certificate(self):
        put = Mock()
        future = Mock()
        future.result.side_effect = TimeoutError()
        for _ in range(3):
            self.assertEqual(
                checks.check_certificate("site", future, put, self.alarms.check), 6
            )
        self.assertFalse(self.alarms.firing("cert-site"))
        self.assertFalse(any(c.args[0] == "tls_days" for c in put.call_args_list))
        future.result.side_effect = checks.ssl.SSLCertVerificationError()
        for t in [10000, 10060]:
            with patch("checks.time.time", return_value=t):
                checks.check_certificate("site", future, put, self.alarms.check)
        self.assertTrue(self.alarms.firing("cert-site"))
        future.result.side_effect = None
        future.result.return_value = 80
        self.assertEqual(
            checks.check_certificate("site", future, put, self.alarms.check), 30
        )
        self.assertFalse(self.alarms.firing("cert-site"))

    def test_first_miss_then_success_and_no_retry_of_real_http_errors(self):
        ok = (True, 200, 125, 75, 100)
        with (
            patch.object(watch, "ZONE", "us"),
            patch("watch.probe", side_effect=[TimeoutError(), ok]),
        ):
            self.assertEqual(watch.measure_endpoint(), (False, ok))
        bad = (False, 500, 125, 75, 100)
        with patch.object(watch, "ZONE", "us"), patch("watch.probe", side_effect=[bad]):
            self.assertEqual(watch.measure_endpoint(), (True, bad))


class IncidentTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        incidents.setup(self.db)
        self.event = {
            "src": "ru",
            "name": "site",
            "title": "Сайт",
            "detail": "",
            "when": 1700000000,
            "start": 1699999930,
            "kind": "open",
            "points": [[1700000000, 0]],
            "binary": False,
            "quiet": False,
        }
        self.settings = patch.dict(
            os.environ, TG_OWNER="21", TG_CONTROL="7", TG_CHAT="-12"
        )
        self.settings.start()
        self.addCleanup(self.settings.stop)

    def notices(self):
        return [
            json.loads(r[0])
            for r in self.db.execute("select body from notices order by id")
        ]

    def test_two_sites_one_id_and_one_recovery(self):
        incidents.validate(self.event)
        uid = incidents.accept(self.db, self.event)
        other = dict(
            self.event, src="us", name="external", start=1699999931, when=1700000004
        )
        self.assertEqual(incidents.accept(self.db, other), uid)
        self.assertEqual(incidents.accept(self.db, self.event), uid)
        incidents.accept(self.db, dict(self.event, kind="close", when=1700000080))
        self.assertEqual(len(self.notices()), 1)
        incidents.accept(self.db, dict(other, kind="close", when=1700000090))
        messages = self.notices()
        self.assertEqual([e["uid"] for e in messages], [uid, uid])
        self.assertEqual([e["kind"] for e in messages], ["open", "close"])
        for msg in messages:
            self.assertIn(uid, cards.caption(msg))
            self.assertNotRegex(cards.caption(msg), "Россия|США|0 с\\n")
        self.assertNotEqual(
            incidents.accept(
                self.db, dict(self.event, start=1700000100, when=1700000180)
            ),
            uid,
        )

    def test_repeat_is_deduped(self):
        uid = incidents.accept(self.db, self.event)
        for src in ("us", "ru"):
            self.assertEqual(
                incidents.accept(
                    self.db, dict(self.event, src=src, kind="repeat", when=1700021600)
                ),
                uid,
            )
        self.assertEqual([m["kind"] for m in self.notices()], ["open", "repeat"])

    @patch("bot.api", return_value=True)
    def test_buttons_require_owner_channel_and_bound_message(self, api):
        def q(data, mid=7, owner=21, chat=-12):
            return {
                "id": "test",
                "from": {"id": owner},
                "message": {"chat": {"id": chat}, "message_id": mid},
                "data": data,
            }

        self.assertFalse(bot.callback(self.db, q("pv:off:*", owner=8)))
        self.assertFalse(bot.callback(self.db, q("pv:off:*", chat=42)))
        self.assertFalse(bot.callback(self.db, q("pv:off:*", mid=40)))
        self.assertFalse(bot.callback(self.db, q("pv:off:site")))
        self.assertFalse(incidents.muted(self.db))
        self.assertTrue(bot.callback(self.db, q("pv:off:*")))
        incidents.accept(self.db, self.event)
        self.assertFalse(self.notices())
        self.assertTrue(bot.callback(self.db, q("pv:on:*")))
        incidents.accept(self.db, dict(self.event, kind="close", when=1700000030))
        self.assertFalse(self.notices())
        self.db.execute("insert into sent_cards values(8,'site')")
        self.assertTrue(bot.callback(self.db, q("pv:off:site", mid=8)))
        incidents.accept(self.db, dict(self.event, start=1700000045, when=1700000050))
        incidents.accept(self.db, dict(self.event, name="api"))
        self.assertEqual([x["name"] for x in self.notices()], ["api"])
        self.assertTrue(bot.callback(self.db, q("pv:on:site", mid=8)))
        self.assertFalse(incidents.muted(self.db))

    def test_counter_reset_and_gap(self):
        for t, n in [(0, 10), (10, 12), (20, 0), (70, 4), (80, 5)]:
            b = measure.Batch("ru", (1699999920 + t) * 1000)
            b.put("socket_errors_total", n)
            cards.keep(self.db, b, {})
        points, binary = cards.history(self.db, dict(self.event, name="dbErrors"))
        self.assertFalse(binary)
        self.assertEqual([v for _, v in points], [2, 0, 1])
        with self.assertRaises(ValueError):
            incidents.validate(dict(self.event, points=[[0, 1]]))

    @patch("bot.api", return_value={"message_id": 11})
    @patch("cards.render", return_value=b"sample")
    def test_photo_and_callback(self, render, api):
        incidents.accept(self.db, self.event)
        bot.dispatch_one(self.db)
        method, params, data = api.call_args.args
        self.assertEqual((method, data), ("sendPhoto", b"sample"))
        self.assertIn("PV-", params["caption"])
        self.assertEqual(
            params["reply_markup"]["inline_keyboard"][0][0]["callback_data"],
            "pv:off:site",
        )

    @patch.dict(os.environ, REGION="ru")
    @patch("bot.api")
    @patch("bot.publish")
    def test_split_link_skips_report_and_recovery_if_primary_reported(
        self, publish, api
    ):
        api.return_value = {
            "pinned_message": {
                "reply_markup": bot.keyboard("*", set(), [("link", "PV-TEST")])
            }
        }
        e = dict(self.event, name="upload")
        incidents.accept(self.db, e)
        bot.dispatch_one(self.db)
        incidents.accept(self.db, dict(e, kind="close", when=e["when"] + 90))
        bot.dispatch_one(self.db)
        publish.assert_not_called()
        self.assertFalse(self.notices())

    @patch("bot.api", return_value=True)
    def test_muted_list_can_restore_from_controls(self, api):
        incidents.accept(self.db, self.event)
        q = {
            "id": "test",
            "from": {"id": 21},
            "message": {"chat": {"id": -12}, "message_id": 7},
            "data": "pv:off:site",
        }
        self.assertTrue(bot.callback(self.db, q))
        self.assertIn("site", incidents.muted(self.db))
        q["data"] = "pv:on:site"
        self.assertTrue(bot.callback(self.db, q))
        self.assertFalse(incidents.muted(self.db))
