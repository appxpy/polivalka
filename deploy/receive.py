#!/usr/bin/python3 -I
"""Fixed SSH command installed by the operator. Never execute CI shell scripts on the host."""
import fcntl
import hashlib
import signal
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
from urllib.request import Request, urlopen

ROOT = Path("/opt/polivalka")
RELEASES = ROOT / "releases"
CURRENT = "polivalka-app"
PREVIOUS = "polivalka-previous"
PROBE = "polivalka-probe"
LEGACY = ("polivalka_api_1", "polivalka_web_1")
LIMIT = 96 * 1024 * 1024


def docker(*args, env=None):
    return subprocess.check_output(
        ["/usr/bin/docker", *args], env=env, text=True, timeout=45
    ).strip()


def unpack(stream, dest):
    total = 0
    with tarfile.open(fileobj=stream, mode="r|gz") as archive:
        for count, member in enumerate(archive):
            if count > 1000:
                raise ValueError("Too many files")
            path = member.name
            if member.isdir() and path in ("dist", "dist/assets", "dist/icons"):
                continue
            if path != "polivalka" and not re.fullmatch(
                r"dist/(?:assets/|icons/)?[A-Za-z0-9_-][A-Za-z0-9_.-]*", path
            ):
                raise ValueError("Unexpected release member")
            total += member.size
            if total > LIMIT or not member.isfile() or member.size < 1:
                raise ValueError("Invalid release member")
            target = dest / path
            target.parent.mkdir(exist_ok=True, parents=True)
            with target.open("xb") as out:
                shutil.copyfileobj(archive.extractfile(member), out)
            target.chmod(0o555 if path == "polivalka" else 0o444)
    for path in ("polivalka", "dist/index.html", "dist/manifest.webmanifest"):
        if not (dest / path).is_file():
            raise ValueError("Incomplete release")


def run(name, release, port, env):
    flags = ["--restart=unless-stopped"] if name == CURRENT else []
    docker("run", "-d", "--name", name, *flags,
           "--network", "polivalka_default", "--read-only",
           "--cap-drop=ALL", "--security-opt=no-new-privileges",
           "--pids-limit=128", "--memory=192m", "--user=65534:65534",
           "-p", f"127.0.0.1:{port}:8080", "-p", f"127.0.0.1:{port+1}:8081",
           "-v", f"{release}/polivalka:/polivalka:ro", "-v", f"{release}/dist:/dist:ro",
           *[item for key in env for item in ("-e", key)],
           "debian:bookworm-slim", "/polivalka", env=env)


def ready(port, env):
    for _ in range(20):
        try:
            for offset, path, header in [
                (0, "/healthz", {}),
                (1, "/polivalka/web/", {"X-Polivalka-Origin": env["WEB_ORIGIN_KEY"]}),
                (0, "/polivalka/state", {"Authorization": "Bearer " + env["PANEL_KEY"]}),
            ]:
                req = Request(f"http://127.0.0.1:{port+offset}{path}", headers=header)
                with urlopen(req, timeout=2) as res:
                    if not 200 <= res.status < 300:
                        raise ValueError("Unhealthy release")
            return
        except OSError:
            time.sleep(.4)
    raise RuntimeError("Health checks failed")


def remove(name):
    if name in docker("ps", "-a", "--format", "{{.Names}}").splitlines():
        docker("rm", "-f", name)


def idle():
    sql = """SELECT COALESCE(snapshot->'device'->>'phase','idle')='idle'
        AND NOT COALESCE((snapshot->'device'->>'pump')::boolean,false)
        AND NOT EXISTS (SELECT 1 FROM commands WHERE NOT done
        AND expires > extract(epoch FROM now())*1000) FROM controller WHERE id=1"""
    return docker("exec", "polivalka_db_1", "psql", "-U", "polivalka", "-Atc", sql) == "t"


def heartbeat():
    sql = "SELECT seen FROM controller WHERE id=1"
    return int(docker("exec", "polivalka_db_1", "psql", "-U", "polivalka", "-Atc", sql))


def deploy(release):
    env = dict(line.split("=", 1) for line in (ROOT/".app.env").read_text().splitlines() if line)
    remove(PROBE)
    try:
        run(PROBE, release, 18573, env)
        ready(18573, env)
    finally:
        remove(PROBE)
    for _ in range(180):
        if idle():
            break
        time.sleep(5)
    else:
        raise RuntimeError("Controller busy, previous deployment kept")
    containers = docker("ps", "--format", "{{.Names}}").splitlines()
    old = (CURRENT,) if CURRENT in containers else LEGACY
    if not all(service in containers for service in old):
        raise RuntimeError("Check current deployment")
    before = heartbeat()
    online = time.time() * 1000 - before < 15000
    remove(PREVIOUS)
    if not idle():
        raise RuntimeError("Controller busy")
    try:
        docker("stop", "-t", "10", *old)
        before = heartbeat()
        if old == (CURRENT,):
            docker("rename", CURRENT, PREVIOUS)
        run(CURRENT, release, 18571, env)
        ready(18571, env)
        if online:
            for _ in range(25):
                if heartbeat() > before:
                    break
                time.sleep(2)
            else:
                raise RuntimeError("Controller did not reconnect")
    except Exception:
        if old == (CURRENT,) and PREVIOUS in docker("ps", "-a", "--format", "{{.Names}}").splitlines():
            remove(CURRENT)
            docker("rename", PREVIOUS, CURRENT)
        elif old == LEGACY:
            remove(CURRENT)
        docker("start", *old)
        raise
    print("Healthy release", release.name, flush=True)


def main():
    command = os.environ.get("SSH_ORIGINAL_COMMAND", "")
    match = re.fullmatch(r"publish ([a-f0-9]{40}) ([a-f0-9]{64})", command)
    if not match:
        raise SystemExit("Only Polivalka releases are accepted")
    revision, digest = match.groups()
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
    os.umask(0o022)
    RELEASES.mkdir(exist_ok=True)
    with (ROOT/"deploy.lock").open("w") as lock, tempfile.TemporaryFile() as data:
        fcntl.flock(lock, fcntl.LOCK_EX)
        buf = sys.stdin.buffer.read(LIMIT + 1)
        if len(buf) > LIMIT or hashlib.sha256(buf).hexdigest() != digest:
            raise ValueError("Damaged transfer")
        data.write(buf)
        del buf
        data.seek(0)
        release = Path(tempfile.mkdtemp(prefix=revision+"-", dir=RELEASES))
        try:
            unpack(data, release)
            deploy(release)
        finally:
            # Keep mounted releases only, including the rollback container.
            used = docker("inspect", "--format", "{{range .Mounts}}{{println .Source}}{{end}}",
                          *docker("ps", "-aq", "--filter", "name=polivalka").split())
            for folder in RELEASES.iterdir():
                if re.fullmatch("[a-f0-9]{40}-[a-z0-9_]{8}",folder.name) and str(folder)+"/" not in used:
                    shutil.rmtree(folder)


if __name__ == "__main__":
    main()
