import argparse
import getpass
import html
import json
import math
import os
import secrets
import sqlite3
import threading
import time
import urllib.request
import uuid
from contextlib import closing
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs


ROOT = Path("/config")
SETTINGS = ROOT / ".curing-chamber-bridge.json"
PAIRING_DIR = Path(os.environ.get("CURING_BRIDGE_PAIRING_DIR", ROOT / ".curing-chamber-pairing"))
WRITER = PAIRING_DIR / "writer"
LEGACY_WRITER = ROOT / ".curing-chamber-writer"


def call(settings, name, data):
    request = urllib.request.Request(
        settings["url"] + "/rest/v1/rpc/" + name,
        data=json.dumps(data).encode(),
        headers={"Content-Type": "application/json", "apikey": settings["key"]},
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.load(response)


def pair(settings, code):
    writer = call(settings, "register_home_assistant_bridge", {"code": str(uuid.UUID(code.strip()))})
    if not writer:
        raise ValueError("That code has expired or was already used.")
    PAIRING_DIR.mkdir(mode=0o700, exist_ok=True)
    temporary = PAIRING_DIR / (".writer-" + uuid.uuid4().hex)
    with os.fdopen(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as stream:
        stream.write(writer)
    temporary.replace(WRITER)


def inventory(db):
    rows = db.execute("""
        SELECT m.entity_id, s.state, s.last_updated_ts, a.shared_attrs
        FROM states_meta m
        JOIN states s ON s.state_id = (
          SELECT state_id FROM states WHERE metadata_id = m.metadata_id ORDER BY state_id DESC LIMIT 1
        )
        JOIN state_attributes a ON a.attributes_id = s.attributes_id
        WHERE m.entity_id LIKE 'sensor.%'
          AND json_extract(a.shared_attrs, '$.device_class') IN ('temperature', 'humidity')
        ORDER BY m.entity_id LIMIT 64
    """)
    return normalize_sensors(rows)


def normalize_sensors(rows):
    sensors = []
    for entity, state, timestamp, metadata in rows:
        attributes = json.loads(metadata) if isinstance(metadata, str) else metadata
        kind = attributes["device_class"]
        unit = attributes.get("unit_of_measurement")
        if (kind == "temperature" and unit not in ("°C", "°F")) or (kind == "humidity" and unit != "%"):
            continue
        try:
            value = float(state)
            if not math.isfinite(value):
                value = None
        except ValueError:
            value = None
        if kind == "temperature" and unit == "°F" and value is not None:
            value = round((value - 32) * 5 / 9, 2)
        sensors.append({
            "id": entity,
            "kind": kind,
            "name": attributes.get("friendly_name") or entity,
            "value": value,
            "measuredAt": datetime.fromtimestamp(timestamp, timezone.utc).isoformat() if timestamp else None,
        })
    return sensors


def local_inventory():
    with closing(sqlite3.connect("file:/config/home-assistant_v2.db?mode=ro", uri=True)) as db:
        return inventory(db)


def supervisor_inventory():
    request = urllib.request.Request(
        "http://supervisor/core/api/states",
        headers={"Authorization": "Bearer " + os.environ["SUPERVISOR_TOKEN"]},
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        states = json.load(response)
    rows = []
    for state in states:
        entity = state.get("entity_id", "")
        attributes = state.get("attributes") or {}
        if entity.startswith("sensor.") and attributes.get("device_class") in ("temperature", "humidity"):
            updated = state.get("last_updated")
            timestamp = datetime.fromisoformat(updated).timestamp() if updated else None
            rows.append((entity, state["state"], timestamp, attributes))
    return normalize_sensors(sorted(rows, key=lambda row: row[0])[:64])


def publish(settings, get_inventory=local_inventory):
    previous = None
    last_publish = 0
    while True:
        try:
            writer_file = WRITER if WRITER.is_file() else LEGACY_WRITER
            if writer_file.is_file():
                writer = writer_file.read_text().strip()
                sample = get_inventory()
                now = time.monotonic()
                if (writer, sample) != previous or now - last_publish >= 60:
                    if call(settings, "publish_home_assistant_sensors", {"token": writer, "sample": sample}):
                        previous = (writer, sample)
                        last_publish = now
        except (OSError, sqlite3.Error, ValueError) as error:
            print(type(error).__name__, flush=True)
        time.sleep(10)


def setup_page(settings, get_inventory=local_inventory, ingress=False, standalone=False):
    allowed_hosts = {"127.0.0.1:8124", "localhost:8124"}
    allowed_origins = {None, "null", *(f"http://{host}" for host in allowed_hosts)}
    csrf = secrets.token_urlsafe(32)
    pair_lock = threading.Lock()

    class SetupHandler(BaseHTTPRequestHandler):
        def trusted_request(self):
            if ingress:
                return self.client_address[0] == "172.30.32.2"
            return self.headers.get("Host") in allowed_hosts

        def show(self, message="", error=False):
            if not self.trusted_request() or self.path != "/":
                self.send_error(404)
                return
            try:
                sensors = get_inventory()
            except (OSError, sqlite3.Error, ValueError):
                sensors = []
            counts = {kind: sum(sensor["kind"] == kind for sensor in sensors) for kind in ("temperature", "humidity")}
            connected = WRITER.is_file() or LEGACY_WRITER.is_file()
            feedback = f'<p class="feedback" role="status">{html.escape(message)}</p>' if message else ""
            form = "" if connected and not error else f"""
                <form method="post">
                  <input type="hidden" name="csrf" value="{csrf}">
                  <label for="code">One-time pairing code</label>
                  <input id="code" name="code" required maxlength="36" autocomplete="off" spellcheck="false">
                  <button>Pair Home Assistant</button>
                </form>"""
            description = (
                "Home Assistant is paired. Return to Curing Chamber to choose the sensors for each chamber."
                if connected else
                "In Curing Chamber, open Account → Chamber settings → Connect Home Assistant. Enter the code here."
            )
            page = f"""<!doctype html>
              <html lang="en"><head><meta charset="utf-8">
                <meta name="viewport" content="width=device-width, initial-scale=1">
                <title>Connect Home Assistant · Curing Chamber</title>
                <style>
                  :root {{ color-scheme: dark; font-family: system-ui,sans-serif; background: #0b0e14; color: #f1f5f9; }}
                  body {{ margin: 0; padding: 28px 16px; }}
                  main {{ max-width: 430px; margin: auto; padding: 24px; background: #121722; border: 1px solid #263146; border-radius: 20px; }}
                  h1 {{ font-size: 24px; margin: 0 0 12px; }}
                  p {{ line-height: 1.5; }}
                  form {{ display: grid; gap: 10px; margin: 20px 0; }}
                  input,button {{ font: inherit; padding: 10px 12px; border-radius: 10px; min-height: 44px; box-sizing: border-box; }}
                  input {{ border: 1px solid #3b4962; background: #0d111a; color: #fff; }}
                  button {{ border: 0; background: #f59e0b; color: #1c1304; font-weight: 700; }}
                  a {{ color: #7dd3fc; }}
                  .feedback {{ color: #fbbf24; }}
                </style>
              </head><body><main>
                <h1>Connect Home Assistant</h1>
                <p>{description}</p>
                <p>Found {counts['temperature']} temperature and {counts['humidity']} humidity sensors.</p>
                {feedback}
                {form}
                <a href="https://charcuterie-chamber-supabase.onrender.com/">Open Curing Chamber</a>
              </main></body></html>""".encode()
            self.send_response(400 if error else 200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(page)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            parent = "'self'" if ingress else "'none'"
            self.send_header("Content-Security-Policy", f"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors {parent}; base-uri 'none'")
            self.end_headers()
            self.wfile.write(page)

        def do_GET(self):
            self.show()

        def do_POST(self):
            if (self.path != "/" or not self.trusted_request() or
                (not ingress and self.headers.get("Origin") not in allowed_origins) or
                self.headers.get_content_type() != "application/x-www-form-urlencoded"):
                self.send_error(403)
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 512:
                    self.send_error(400)
                    return
                data = parse_qs(self.rfile.read(length).decode(), max_num_fields=2)
                if not secrets.compare_digest(data.get("csrf", [""])[0], csrf):
                    self.show("The setup page was restarted. Enter your code again on this page.", error=True)
                    return
                with pair_lock:
                    if WRITER.is_file() or LEGACY_WRITER.is_file():
                        self.show("This Home Assistant is already paired.")
                        return
                    pair(settings, data.get("code", [""])[0])
            except ValueError:
                self.show("Check the pairing code. It may have expired or already been used.", error=True)
                return
            except OSError:
                self.show("Could not reach Curing Chamber. Try again.", error=True)
                return
            self.show("Paired successfully. Sensor discovery may take a few seconds.")

    if ingress:
        address = ("0.0.0.0", 8099)
    else:
        address = ("0.0.0.0" if standalone else "127.0.0.1", 8124)
    ThreadingHTTPServer(address, SetupHandler).serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--pair", action="store_true")
    mode.add_argument("--setup", action="store_true")
    mode.add_argument("--addon", action="store_true")
    mode.add_argument("--standalone", action="store_true")
    args = parser.parse_args()
    settings_path = Path(__file__).with_name("project.json") if args.addon or args.standalone else SETTINGS
    settings = json.loads(settings_path.read_text())
    if args.pair:
        try:
            pair(settings, getpass.getpass("Home Assistant pairing code: "))
        except ValueError as error:
            raise SystemExit(str(error))
        print("Paired. The sensors should appear in Curing Chamber shortly.")
    elif args.setup:
        setup_page(settings)
    elif args.addon:
        threading.Thread(target=publish, args=(settings, supervisor_inventory), daemon=True).start()
        setup_page(settings, supervisor_inventory, ingress=True)
    elif args.standalone:
        threading.Thread(target=publish, args=(settings,), daemon=True).start()
        setup_page(settings, standalone=True)
    else:
        publish(settings)
