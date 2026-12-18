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
import urllib.error
import urllib.request
import uuid
from contextlib import closing
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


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


def private_write(destination, content):
    destination.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    temporary = destination.with_name("." + destination.name + "-" + uuid.uuid4().hex)
    try:
        with os.fdopen(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as stream:
            stream.write(content)
        temporary.replace(destination)
    finally:
        temporary.unlink(missing_ok=True)


def pair(settings, code, writer_path=None):
    writer = call(settings, "register_home_assistant_bridge", {"code": str(uuid.UUID(code.strip()))})
    if not writer:
        raise ValueError("That code has expired or was already used.")
    private_write(writer_path or WRITER, writer)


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
    return state_inventory(states)


def state_inventory(states):
    if not isinstance(states, list):
        raise ValueError("Unexpected Home Assistant sensor response.")
    rows = []
    for state in states:
        entity = state.get("entity_id", "")
        attributes = state.get("attributes") or {}
        if entity.startswith("sensor.") and attributes.get("device_class") in ("temperature", "humidity"):
            updated = state.get("last_updated")
            timestamp = datetime.fromisoformat(updated.replace("Z", "+00:00")).timestamp() if updated else None
            rows.append((entity, state["state"], timestamp, attributes))
    return normalize_sensors(sorted(rows, key=lambda row: row[0])[:64])


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


class ApiInventory:
    def __init__(self, path):
        self.path = path
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    @staticmethod
    def validate(address, token):
        address = address.strip().rstrip("/")
        endpoint = urlsplit(address)
        if (endpoint.scheme not in ("http", "https") or not endpoint.hostname or endpoint.username is not None
                or endpoint.query or endpoint.fragment or not token or any(char.isspace() for char in token)):
            raise ValueError("Enter a Home Assistant HTTP(S) address and a long-lived access token.")
        return {"address": address, "token": token}

    def fetch(self, config):
        request = urllib.request.Request(
            config["address"] + "/api/states",
            headers={"Authorization": "Bearer " + config["token"], "Accept": "application/json"},
        )
        with self.opener.open(request, timeout=5) as response:
            return state_inventory(json.load(response))

    def save(self, address, token):
        config = self.validate(address, token.strip())
        sensors = self.fetch(config)
        private_write(self.path, json.dumps(config))
        return sensors

    def __call__(self):
        if not self.path.is_file():
            return []
        return self.fetch(json.loads(self.path.read_text(encoding="utf-8")))


def native_state_dir():
    if os.name == "nt":
        return Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local")) / "CuringChamberBridge"
    return Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config")) / "curing-chamber-bridge"


def saved_writer(writer_path=None):
    path = writer_path or (WRITER if WRITER.is_file() else LEGACY_WRITER)
    try:
        return path.read_text().strip()
    except FileNotFoundError:
        return None


class AddonPairing:
    rejected_writer = None


def publish(settings, get_inventory=local_inventory, writer_path=None, addon_pairing=None):
    previous = None
    last_publish = 0
    active_writer = None
    retry_at = 0
    retry_delay = 10
    while True:
        try:
            writer = saved_writer(writer_path)
            if writer != active_writer:
                active_writer = writer
                retry_at, retry_delay = 0, 10
                previous = None
            now = time.monotonic()
            rejected = addon_pairing is not None and writer == addon_pairing.rejected_writer
            if writer and not rejected and now >= retry_at:
                sample = get_inventory()
                if (writer, sample) != previous or now - last_publish >= 60:
                    try:
                        result = call(settings, "publish_home_assistant_sensors", {"token": writer, "sample": sample})
                    except urllib.error.HTTPError as error:
                        if addon_pairing is None or error.code not in (401, 403):
                            raise
                        error.close()
                        result = False
                    if addon_pairing is not None and result is False:
                        addon_pairing.rejected_writer = writer
                        print("Curing Chamber pairing rejected. Open the add-on Web UI to reconnect.", flush=True)
                    elif result:
                        previous = (writer, sample)
                        last_publish = time.monotonic()
                        retry_at, retry_delay = 0, 10
                    elif addon_pairing is not None:
                        raise ValueError("Unexpected publish response")
        except (OSError, sqlite3.Error, ValueError) as error:
            print(type(error).__name__, flush=True)
            if addon_pairing is not None:
                retry_at = time.monotonic() + retry_delay
                retry_delay = min(retry_delay * 2, 180)
        time.sleep(10)


def setup_page(settings, get_inventory=local_inventory, ingress=False, standalone=False, api=None,
               writer_path=None, addon_pairing=None):
    allowed_hosts = {"127.0.0.1:8124", "localhost:8124"}
    allowed_origins = {None, "null", *(f"http://{host}" for host in allowed_hosts)}
    csrf = secrets.token_urlsafe(32)
    pair_lock = threading.Lock()

    def paired():
        writer = saved_writer(writer_path)
        return bool(writer and (addon_pairing is None or writer != addon_pairing.rejected_writer))

    def pairing_expired():
        return (addon_pairing is not None and addon_pairing.rejected_writer is not None
                and saved_writer(writer_path) == addon_pairing.rejected_writer)

    def counts(sensors):
        return f"Found {sum(sensor['kind'] == 'temperature' for sensor in sensors)} temperature and {sum(sensor['kind'] == 'humidity' for sensor in sensors)} humidity sensors."

    class SetupHandler(BaseHTTPRequestHandler):
        def trusted_request(self):
            if ingress:
                return self.client_address[0] == "172.30.32.2"
            return self.headers.get("Host") in allowed_hosts

        def show(self, message="", error=False, sensors=None):
            if not self.trusted_request() or self.path != "/":
                self.send_error(404)
                return
            if sensors is None:
                try:
                    sensors = get_inventory()
                except (OSError, sqlite3.Error, ValueError):
                    sensors = []
            connected = paired()
            if not message and pairing_expired():
                message = "Pairing expired. Generate a new pairing code in Charcuterie Hub and enter it below."
            configured = api is None or api.path.is_file()
            feedback = f'<p class="feedback" role="status">{html.escape(message)}</p>' if message else ""
            form = "" if connected or not configured else f"""
                <form method="post">
                  <input type="hidden" name="csrf" value="{csrf}">
                  <label for="code">One-time pairing code</label>
                  <input id="code" name="code" required maxlength="36" autocomplete="off" spellcheck="false">
                  <button>Pair Home Assistant</button>
                </form>"""
            api_form = "" if api is None else f"""
                <form method="post">
                  <input type="hidden" name="csrf" value="{csrf}">
                  <label for="address">Home Assistant address</label>
                  <input id="address" name="address" type="url" required maxlength="2000"
                    placeholder="http://homeassistant.local:8123">
                  <label for="token">Long-lived access token</label>
                  <input id="token" name="token" type="password" required maxlength="4000" autocomplete="off">
                  <button>Test and save connection</button>
                </form>"""
            reset_form = "" if not connected or not (ingress or writer_path is not None) else f"""
                <details>
                  <summary>Reset pairing</summary>
                  <form method="post">
                    <input type="hidden" name="csrf" value="{csrf}">
                    <p>This clears the pairing on this bridge.
                    Remove the old connection in Curing Chamber if it is still listed.</p>
                    <button name="reset" value="yes">Reset pairing</button>
                  </form>
                </details>"""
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
                {api_form}
                <p>{description}</p>
                <p>{counts(sensors)}</p>
                {feedback}
                {form}
                {reset_form}
                <a href="https://charcuterie-chamber-supabase.onrender.com/{'#pair-home-assistant' if not connected else ''}">Open Curing Chamber</a>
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
                if not 0 < length <= (24000 if api else 512):
                    self.send_error(400)
                    return
                data = parse_qs(self.rfile.read(length).decode(), max_num_fields=3 if api else 2)
                if not secrets.compare_digest(data.get("csrf", [""])[0], csrf):
                    self.show("The setup page was restarted. Enter your code again on this page.", error=True)
                    return
                if api is not None and "address" in data:
                    try:
                        sensors = api.save(data["address"][0], data.get("token", [""])[0])
                    except urllib.error.HTTPError as error:
                        message = ("Home Assistant rejected the token. Check it and try again."
                                   if error.code in (401, 403) else
                                   "Home Assistant returned an error. Check the address and try again.")
                        self.show(message, error=True)
                    except ValueError:
                        self.show("Enter a valid Home Assistant address and token. The address must serve the Home Assistant API.", error=True)
                    except OSError:
                        self.show("Could not reach Home Assistant. Check the address and try again.", error=True)
                    else:
                        self.show("Home Assistant connection saved.", sensors=sensors)
                    return
                with pair_lock:
                    if (ingress or writer_path is not None) and data.get("reset") == ["yes"]:
                        if writer_path is not None:
                            writer_path.unlink(missing_ok=True)
                        else:
                            WRITER.unlink(missing_ok=True)
                            LEGACY_WRITER.unlink(missing_ok=True)
                        self.show("Pairing reset. Enter a new Curing Chamber pairing code.")
                        return
                    if paired():
                        self.show("This Home Assistant is already paired.")
                        return
                    if api is not None and not api.path.is_file():
                        self.show("Test and save the Home Assistant connection first.", error=True)
                        return
                    pair(settings, data.get("code", [""])[0], writer_path)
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
    mode.add_argument("--api", action="store_true", help="Run the native Home Assistant API bridge")
    args = parser.parse_args()
    settings_path = Path(__file__).with_name("project.json") if args.addon or args.standalone or args.api else SETTINGS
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
        addon_pairing = AddonPairing()
        threading.Thread(target=publish, args=(settings, supervisor_inventory),
                         kwargs={"addon_pairing": addon_pairing}, daemon=True).start()
        setup_page(settings, supervisor_inventory, ingress=True, addon_pairing=addon_pairing)
    elif args.standalone:
        threading.Thread(target=publish, args=(settings,), daemon=True).start()
        setup_page(settings, standalone=True)
    elif args.api:
        state_dir = native_state_dir()
        api = ApiInventory(state_dir / "home-assistant.json")
        writer_path = state_dir / "writer"
        threading.Thread(target=publish, args=(settings, api, writer_path), daemon=True).start()
        print("Open http://127.0.0.1:8124/ to set up the bridge.", flush=True)
        setup_page(settings, api, api=api, writer_path=writer_path)
    else:
        publish(settings)
