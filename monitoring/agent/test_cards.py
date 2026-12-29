"""Offline checks for the charts sent by both watchers."""

import io
import sqlite3
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import cards
import incidents

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:
    Image = None


class ChartData(unittest.TestCase):
    def test_bundled_fonts_and_licenses_without_pillow(self):
        root = Path(cards.__file__).with_name("fonts")
        for name, family in (
            ("Manrope", "Manrope"),
            ("IBMPlexMono-Medium", "IBMPlexMono"),
        ):
            with (root / (name + ".ttf")).open("rb") as font:
                self.assertEqual(font.read(4), b"\x00\x01\x00\x00")
            license_text = (root / (family + "-OFL.txt")).read_text(encoding="utf-8")
            self.assertIn("SIL OPEN FONT LICENSE Version 1.1", license_text)

    def test_limits_match_rule_and_units(self):
        self.assertEqual(cards.threshold("path-loss", "open"), ("≥", 30))
        self.assertEqual(cards.threshold("path-loss", "close"), ("≤", 10))
        self.assertEqual(cards.threshold("ram", "repeat"), ("<", 75))
        for name in ("controller", "disk", "api-errors", "cert-site", None):
            self.assertIsNone(cards.threshold(name, "open"))

    def test_count_scale_and_decimal_comma(self):
        self.assertEqual(cards.fmt(37.5), "37,5")
        self.assertEqual(cards.scale(37.5, False), (10, 4))
        for count in (0, 1, 2, 3, 7, 9, 40, 169):
            step, divisions = cards.scale(count, True)
            self.assertIsInstance(step, int)
            self.assertGreaterEqual(step * divisions, count)
            self.assertGreater(step * divisions, 0)

    def test_missing_samples_and_infrequent_tls(self):
        data = [(0, 0), (10, 14), (30, 1), (330, 2)]
        self.assertEqual(list(cards.segments(data)), [data[:2], data[2:3], data[3:]])

    def test_no_measurements_use_condition_not_zero(self):
        with closing(sqlite3.connect(":memory:")) as db:
            incidents.setup(db)
            event = {"name": "path-loss", "when": 1000, "kind": "open"}
            self.assertEqual(cards.history(db, event), ([[1000, 1]], True))
            db.execute(
                """INSERT INTO trend VALUES (990, '{"condition.path-loss":1}')"""
            )
            self.assertEqual(cards.history(db, event), ([[990, 1]], True))


@unittest.skipIf(Image is None, "Pillow unavailable")
class CardRendering(unittest.TestCase):
    def test_panel_fonts_and_tabular_digits(self):
        face = cards.card_font(36, 650)
        self.assertEqual(face.getname()[0], "Manrope")
        mono = cards.card_font(36, 550, mono=True)
        self.assertEqual(mono.getname()[0], "IBM Plex Mono")
        self.assertEqual(mono.getlength("11:11"), mono.getlength("20:55"))
        self.assertEqual(cards.fmt(1257), "1 257")

    def test_fonts_can_fall_back_independently(self):
        for weight, mono, expected in [
            (680, False, "DejaVuSans-Bold.ttf"),
            (550, True, "DejaVuSans.ttf"),
        ]:
            with patch.object(
                ImageFont, "truetype", side_effect=[OSError, "fallback"]
            ) as load:
                self.assertEqual(cards.card_font(30, weight, mono), "fallback")
                self.assertEqual(Path(load.call_args.args[0]).name, expected)

    def render(self, name, points, **kw):
        event = {
            "name": name,
            "points": points,
            "kind": "open",
            "start": 940,
            "when": 1000,
            "uid": "PV-EXAMPLE",
        }
        event.update(kw)
        labels = []
        draw_text = ImageDraw.ImageDraw.text

        def record(draw, position, text, **options):
            labels.append(text)
            return draw_text(draw, position, text, **options)

        with patch.object(ImageDraw.ImageDraw, "text", record):
            jpeg = cards.render(event)
        with Image.open(io.BytesIO(jpeg)) as picture:
            self.assertEqual(picture.format, "JPEG")
            self.assertEqual(picture.size, (1200, 750))
            picture.load()
        return labels

    def test_rule_and_binary_fallback(self):
        labels = self.render("path-loss", [[990, 35], [1000, 37.5]])
        self.assertIn("37,5", labels)
        self.assertIn("Порог", labels)
        self.assertIn("≥ 30 %", labels)
        labels = self.render("path-loss", [[1000, 1]], binary=True)
        self.assertEqual(labels[2], "Отказ")
        self.assertNotIn("Порог", labels)
        self.assertNotIn("≥ 30 %", labels)
        self.assertNotIn("%", labels)

    def test_states_have_different_polarity(self):
        samples = [[990, 0], [1000, 1]]
        self.assertEqual(self.render("site", samples, kind="close")[2], "Норма")
        self.assertEqual(self.render("tank", samples)[2], "Активна")

    def test_counter_and_stale_value(self):
        labels = self.render("api-errors", [[980, 3], [990, 0], [1000, 2]])
        self.assertEqual(labels[2:4], ["5", "за 15 мин"])
        labels = self.render("cert-site", [[600, 7]], kind="repeat", start=1)
        self.assertIn("Замер", labels)
        self.assertIn("03:10:00", labels)

    def test_curve_and_fill_do_not_cross_gap(self):
        image = Image.new("RGB", (200, 150))
        data = [(10, 50), (20, 55), (130, 60), (140, 75)]
        cards.curve(image, data, int, int, 30, 120)
        self.assertIsNotNone(image.getbbox())
        self.assertIsNone(image.crop((65, 0, 95, 150)).getbbox())
