"""One-time migration on appxpy-ru from the two legacy service env files."""
import os
from pathlib import Path
import secrets
import subprocess

root = Path("/opt/polivalka")


def read(name):
    return dict(line.split("=", 1) for line in (root / name).read_text().splitlines()
                if line and not line.startswith("#"))


def main():
    os.umask(0o077)
    api, web = read(".env"), read(".web.env")
    password = secrets.token_hex(32)
    settings = dict(PGHOST="db", PGDATABASE="polivalka", PGUSER="polivalka_api",
                    PGPASSWORD=password, WEB_PGPASSWORD=web["PGPASSWORD"],
                    DEVICE_TOKEN=api["DEVICE_TOKEN"], PANEL_KEY=api["PANEL_KEY"],
                    JWT_SECRET=web["JWT_SECRET"], WEB_ORIGIN_KEY=web["WEB_ORIGIN_KEY"])
    sql = f"""
    BEGIN;
    CREATE ROLE polivalka_api LOGIN PASSWORD '{password}';
    GRANT SELECT, UPDATE ON controller TO polivalka_api;
    GRANT SELECT, INSERT, UPDATE ON commands TO polivalka_api;
    GRANT SELECT, INSERT ON events TO polivalka_api;
    GRANT SELECT, INSERT, DELETE ON sensor_readings TO polivalka_api;
    GRANT SELECT, INSERT, DELETE ON outages TO polivalka_api;
    COMMIT;
    """
    with (root / ".app.env").open("x") as out:
        for key, value in settings.items():
            print(key, value, sep="=", file=out)
    subprocess.run(["docker", "exec", "-i", "polivalka_db_1", "psql",
                    "-v", "ON_ERROR_STOP=1", "-U", "polivalka"],
                   input=sql, text=True, capture_output=True, check=True)


if __name__ == "__main__":
    main()
