"""Check binary STL files before publishing the print set."""

from collections import Counter
from math import isfinite
from pathlib import Path
from struct import Struct, unpack_from

ROOT = Path(__file__).parent / "print"
TRIANGLE = Struct("<12fH")


def check(path: Path) -> int:
    mesh = path.read_bytes()
    if len(mesh) < 84:
        raise ValueError(f"{path}: missing STL header")
    count = unpack_from("<I", mesh, 80)[0]
    if not count or len(mesh) != 84 + count * TRIANGLE.size:
        raise ValueError(f"{path}: invalid triangle count")

    edges = Counter()
    for triangle in TRIANGLE.iter_unpack(mesh[84:]):
        if not all(map(isfinite, triangle)):
            raise ValueError(f"{path}: non-finite coordinate")
        a, b, c = triangle[3:6], triangle[6:9], triangle[9:12]
        edges.update(((a, b), (b, c), (c, a)))

    # Each shared edge must occur once in each direction.
    for (a, b), n in edges.items():
        if a == b or n != 1 or edges[b, a] != 1:
            raise ValueError(f"{path}: invalid edge {a} -> {b}")
    return count


if __name__ == "__main__":
    files = sorted(ROOT.rglob("*.stl"))
    if not files:
        raise SystemExit("No STL files found")
    total = sum(map(check, files))
    print(f"{len(files)} meshes checked, {total:,} triangles")
