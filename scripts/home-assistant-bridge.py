import argparse
import getpass
import json
import math
import os
import sqlite3
import time
import urllib.request
import uuid
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path("/config")
SETTINGS = ROOT / ".curing-chamber-bridge.json"
WRITER = ROOT / ".curing-chamber-writer"


def call(settings, name, data):
    request = urllib.request.Request(
        settings["url"] + "/rest/v1/rpc/" + name,
        data=json.dumps(data).encode(),
        headers={"Content-Type": "application/json", "apikey": settings["key"]},
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.load(response)


def pair(settings):
    code = str(uuid.UUID(getpass.getpass("Home Assistant pairing code: ").strip()))
    writer = call(settings, "register_home_assistant_bridge", {"code": code})
    if not writer:
        raise SystemExit("That code has expired or was already used.")
    temporary = WRITER.with_suffix(".tmp")
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w") as stream:
        stream.write(writer)
    temporary.replace(WRITER)
    print("Paired. The sensors should appear in Curing Chamber shortly.")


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
    sensors = []
    for entity, state, timestamp, metadata in rows:
        attributes = json.loads(metadata)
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


def publish(settings):
    previous = None
    last_publish = 0
    while True:
        try:
            if WRITER.is_file():
                writer = WRITER.read_text().strip()
                with closing(sqlite3.connect("file:/config/home-assistant_v2.db?mode=ro", uri=True)) as db:
                    sample = inventory(db)
                now = time.monotonic()
                if (writer, sample) != previous or now - last_publish >= 60:
                    if call(settings, "publish_home_assistant_sensors", {"token": writer, "sample": sample}):
                        previous = (writer, sample)
                        last_publish = now
        except (OSError, sqlite3.Error, ValueError) as error:
            print(type(error).__name__, flush=True)
        time.sleep(10)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--pair", action="store_true")
    args = parser.parse_args()
    settings = json.loads(SETTINGS.read_text())
    if args.pair:
        pair(settings)
    else:
        publish(settings)
