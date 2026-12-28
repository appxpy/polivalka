#!/usr/bin/env python3
"""Build and deploy a private Polivalka image over HTTPS with signed client requests."""
import argparse
import hashlib
import http.client
import ipaddress
import json
import os
import re
import select
from pathlib import Path
import socket
import ssl
import subprocess
import tempfile
import time

SKETCH = Path(__file__).resolve().parent / "polivalka"
ROOT = SKETCH.parent.parent if SKETCH.parent.name == "firmware" else SKETCH.parent
KEYS = Path.home() / ".config/polivalka/ota"
OUTPUT = ROOT / "build/ota-private"
APP = OUTPUT / "polivalka.ino.bin"
NAME = "polivalka.local"
SLOT_SIZE = 0x1E0000


def openssl(*args, data=None):
    return subprocess.run(["openssl", *args], cwd=KEYS, input=data, check=True,
                          stdout=subprocess.PIPE).stdout


def init():
    KEYS.mkdir(mode=0o700, parents=True, exist_ok=False)
    for role in ["ca", "device", "client", "sign"]:
        openssl("genpkey", "-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256",
                "-out", role + ".key")
    openssl("req", "-new", "-x509", "-key", "ca.key", "-days", "3650", "-sha256",
            "-subj", "/CN=Polivalka private CA", "-out", "ca.pem",
            "-addext", "basicConstraints=critical,CA:TRUE,pathlen:0",
            "-addext", "subjectKeyIdentifier=hash",
            "-addext", "keyUsage=critical,keyCertSign,cRLSign")
    openssl("pkey", "-in", "sign.key", "-pubout", "-out", "sign.pub")
    issue_certificates()
    print("Created private OTA credentials in", KEYS)


def issue_certificates():
    req = openssl("req", "-new", "-key", "device.key", "-subj", "/CN=" + NAME)
    ext = KEYS / "leaf.ext"
    ext.write_text("basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\n"
                   "subjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid:always\n"
                   f"extendedKeyUsage=serverAuth\nsubjectAltName=DNS:{NAME}\n")
    openssl("x509", "-req", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial",
            "-days", "3650", "-sha256", "-extfile", "leaf.ext", "-out", "device.pem", data=req)
    ext.unlink()
    openssl("verify", "-x509_strict", "-CAfile", "ca.pem", "device.pem")


def credentials(path):
    openssl("pkey", "-in", "client.key", "-pubout", "-out", "client.pub")
    values = [("otaClientKey", "client.pub"), ("otaCert", "device.pem"),
              ("otaKey", "device.key"), ("otaSigningKey", "sign.pub")]
    path.write_text("".join(
        f'static constexpr unsigned char {var}[] = R"PEM({(KEYS / file).read_text()})PEM";\n'
        for var, file in values))


def build():
    if not (SKETCH / "secrets.h").is_file():
        raise SystemExit("Missing local secrets.h")
    OUTPUT.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUTPUT.parent) as temp:
        sketch = Path(temp) / "polivalka"
        sketch.mkdir()
        for src in SKETCH.iterdir():
            if src.suffix in (".h", ".cpp", ".ino") and src.name != "ota_credentials.h":
                (sketch / src.name).write_bytes(src.read_bytes())
        credentials(sketch / "ota_credentials.h")
        with (sketch / "settings.h").open("a") as out:
            out.write("\nstatic_assert(WATERING_DRY_RUN == 0, \"OTA requires a hardware build\");\n")
        subprocess.run(["arduino-cli", "compile", "--fqbn",
                        "esp32:esp32:esp32:PartitionScheme=min_spiffs", "--build-path",
                        str(OUTPUT), str(sketch)], check=True)
    data = APP.read_bytes()
    print("Private image:", APP, "version:", version(data), "ELF:", image_id(data))


def version(data):
    match = re.search(rb'"version":"([0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4})","slot":', data)
    if not match:
        raise ValueError("Missing OTA version in application image")
    return match[1].decode()


def image_id(data):
    if not 1024 <= len(data) <= SLOT_SIZE or data[:1] != b"\xe9" or data[32:36] != bytes.fromhex("3254cdab"):
        raise ValueError("Expected ESP32 application, not merged flash or bootloader")
    if data[23] != 1 or hashlib.sha256(data[:-32]).digest() != data[-32:]:
        raise ValueError("Image checksum mismatch")
    if b"OTA ready " not in data or (KEYS / "sign.pub").read_bytes() not in data:
        raise ValueError("Image lacks OTA or belongs to another key set")
    return data[176:208].hex()


def wake(host, target=""):
    """Sign only the device's domain-separated, short-lived challenge."""
    prefix = b"polivalka-ota-v1:" + target.encode("ascii")
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.connect((host, 8443))
        sock.settimeout(8)
        sock.send(prefix)
        challenge = sock.recv(256)
        if len(challenge) != len(prefix) + 32 or not challenge.startswith(prefix):
            raise ValueError("Invalid device challenge")
        sock.send(openssl("dgst", "-sha256", "-sign", "client.key", data=challenge))
        result = sock.recv(32)
        if result == b"busy":
            raise RuntimeError("Controller busy. Pause enabled schedules and wait until idle.")
        if result != b"ready":
            raise RuntimeError("Could not open an OTA session")
        return openssl("dgst", "-sha256", "-sign", "client.key", data=b"P" + challenge[1:]).hex()


def send_image(conn, data, fields):
    # The ESP32 shares internal RAM between TLS, Wi-Fi and flash operations.
    # Keep a bounded transmit window and allow extra time for the first erases.
    conn.putrequest("POST", "/ota")
    for name, value in fields.items():
        conn.putheader(name, value)
    conn.putheader("Content-Length", str(len(data)))
    conn.endheaders()
    for i in range(0, len(data), 1024):
        pause = 0.45 if i == 0 else 0.18 if i < 8192 else 0.042
        if conn.sock.version() == "TLSv1.3":
            # Post-handshake session tickets can wake select without HTTP data.
            time.sleep(pause)
        elif select.select([conn.sock], [], [], pause)[0]:
            # Report early rejections instead of writing into a closed socket.
            break
        conn.send(data[i:i + 1024])


def request(host, data=None, headers=None):
    ctx = ssl.create_default_context(cafile=str(KEYS / "ca.pem"))
    conn = http.client.HTTPSConnection(NAME, 8443, context=ctx, timeout=8)
    try:
        with socket.create_connection((host, 8443), timeout=6) as raw:
            raw.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 8192)
            conn.sock = ctx.wrap_socket(raw, server_hostname=NAME)
            conn.sock.settimeout(135 if data else 8)
            fields = {"Connection": "close", **(headers or {})}
            if data is not None:
                send_image(conn, data, fields)
            else:
                conn.request("GET", "/ota", headers=fields)
            response = conn.getresponse()
            msg = response.read(1024)
            if response.status != 200:
                raise RuntimeError(f"OTA {response.status}: {msg.decode(errors='replace')}")
            return msg
    finally:
        conn.close()


def status(host):
    return json.loads(request(host, headers={"X-Client-Proof": wake(host)}))


def upload(host, reinstall=False):
    data = APP.read_bytes()
    elf = image_id(data)
    target = version(data)
    old = status(host)
    if old["trial"]:
        raise RuntimeError("Device is still validating its last update")
    if old["elf"] == elf and not reinstall:
        print("Already running this build")
        return
    if old["version"] == target and not reinstall:
        raise RuntimeError("Bump POLIVALKA_VERSION before publishing a new build")
    signature = openssl("dgst", "-sha256", "-sign", "sign.key", data=data)
    openssl("dgst", "-sha256", "-verify", "sign.pub", "-signature",
            "/dev/stdin", str(APP), data=signature)
    print(f"Uploading {len(data)} bytes, current slot {old['slot']}", flush=True)
    proof = wake(host, target)
    request(host, data, {"X-Client-Proof": proof, "X-SHA256": hashlib.sha256(data).hexdigest(),
                         "X-Signature": signature.hex()})
    deadline = time.monotonic() + 175
    while time.monotonic() < deadline:
        time.sleep(4)
        try:
            new = status(host)
        except (OSError, http.client.HTTPException, RuntimeError):
            continue
        if new["slot"] != old["slot"] and new["elf"] == elf and new["version"] == target and not new["trial"]:
            print("Verified boot:", new)
            return
    raise RuntimeError("New slot not confirmed. Check status before retrying.")


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_subparsers(dest="cmd", required=True)
    action.add_parser("init")
    action.add_parser("build")
    for name in ("status", "upload"):
        p = action.add_parser(name)
        p.add_argument("host", type=ipaddress.IPv4Address)
        if name == "upload":
            p.add_argument("--reinstall", action="store_true")
    args = parser.parse_args()
    if args.cmd == "init":
        init()
    elif args.cmd == "build":
        build()
    elif not args.host.is_private or args.host.is_loopback or args.host.is_link_local:
        parser.error("Use the local IPv4 address of the controller")
    elif args.cmd == "status":
        print(status(str(args.host)))
    else:
        upload(str(args.host), args.reinstall)


if __name__ == "__main__":
    main()
