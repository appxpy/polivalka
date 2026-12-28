"""Exercise the independent monitoring package in the existing release checks."""

import subprocess
import sys
import unittest
from pathlib import Path


class MonitoringTest(unittest.TestCase):
    def test_watchers(self):
        root = Path(__file__).resolve().parents[1]
        subprocess.run(
            [sys.executable, "-m", "unittest", "discover", "-s", "monitoring/agent"],
            cwd=root,
            check=True,
        )
