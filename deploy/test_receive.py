import io
from pathlib import Path
import tarfile
import tempfile
import unittest

import receive


class ArchiveTest(unittest.TestCase):
    def test_release(self):
        path = Path("release.tar.gz")
        if not path.exists():
            path = Path("build/release.tar.gz")
        with tempfile.TemporaryDirectory() as dest, path.open("rb") as data:
            receive.unpack(data, Path(dest))
            self.assertEqual((Path(dest) / "polivalka").stat().st_mode & 0o777, 0o555)

    def test_invalid_paths(self):
        for name, kind in [("dist/../bad", tarfile.REGTYPE), ("dist/link", tarfile.SYMTYPE),
                           ("/outside", tarfile.REGTYPE), ("dist/file", tarfile.LNKTYPE)]:
            stream = io.BytesIO()
            with tarfile.open(fileobj=stream, mode="w:gz") as tar:
                info = tarfile.TarInfo(name)
                info.type = kind
                tar.addfile(info)
            stream.seek(0)
            with tempfile.TemporaryDirectory() as dest, self.assertRaisesRegex(ValueError, "member"):
                receive.unpack(stream, Path(dest))
