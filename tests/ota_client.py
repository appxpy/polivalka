import unittest
from unittest.mock import Mock, patch

from firmware import ota


class TransferTests(unittest.TestCase):
    def test_bounded_writes_preserve_image_and_size(self):
        conn = Mock()
        data = bytes(range(256)) * 52 + b"end"
        with patch.object(ota.select, "select", return_value=([], [], [])) as wait:
            ota.send_image(conn, data, {"X-Signature": "test"})
        conn.putrequest.assert_called_once_with("POST", "/ota")
        conn.putheader.assert_any_call("Content-Length", str(len(data)))
        conn.putheader.assert_any_call("X-Signature", "test")
        chunks = [call.args[0] for call in conn.send.call_args_list]
        self.assertEqual(b"".join(chunks), data)
        self.assertLessEqual(max(map(len, chunks)), 1024)
        self.assertEqual(len(chunks), wait.call_count)
        self.assertTrue(all(call.args[-1] > 0 for call in wait.call_args_list))

    def test_early_response_stops_upload(self):
        conn = Mock()
        replies = [([], [], []), ([conn.sock], [], [])]
        with patch.object(ota.select, "select", side_effect=replies):
            ota.send_image(conn, b"x" * 3000, {})
        conn.send.assert_called_once_with(b"x" * 1024)

    def test_tls13_tickets_do_not_truncate_image(self):
        conn = Mock()
        conn.sock.version.return_value = "TLSv1.3"
        with patch.object(ota.time, "sleep") as sleep:
            ota.send_image(conn, b"x" * 3000, {})
        self.assertEqual(sleep.call_count, 3)
        self.assertEqual(sum(len(c.args[0]) for c in conn.send.call_args_list), 3000)
