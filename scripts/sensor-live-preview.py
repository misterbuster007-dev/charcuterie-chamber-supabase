import json
import math
import sqlite3
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path


def read_sensor(db, entity):
    row = db.execute(
        """SELECT s.state, s.last_updated_ts
           FROM states s JOIN states_meta m ON s.metadata_id = m.metadata_id
           WHERE m.entity_id = ? ORDER BY s.state_id DESC LIMIT 1""",
        (entity,),
    ).fetchone()
    if not row:
        return None
    try:
        value = float(row[0])
        timestamp = datetime.fromtimestamp(row[1], timezone.utc).isoformat()
    except (ValueError, TypeError, OverflowError):
        return None
    return {"value": value, "measuredAt": timestamp} if math.isfinite(value) else None


settings = json.loads(Path("/tmp/curing-sensor-preview.json").read_text())
db = sqlite3.connect("file:/config/home-assistant_v2.db?mode=ro", uri=True)
previous = None
while True:
    try:
        sample = {name: read_sensor(db, entity) for name, entity in settings["entities"].items()}
        if sample != previous:
            request = urllib.request.Request(
                settings["url"] + "/rest/v1/rpc/publish_sensor_preview",
                data=json.dumps({"token": settings["token"], "sample": sample}).encode(),
                headers={"Content-Type": "application/json", "apikey": settings["key"]},
            )
            with urllib.request.urlopen(request, timeout=10) as result:
                if json.load(result) is not True:
                    break
            previous = sample
    except (OSError, sqlite3.Error) as error:
        print(type(error).__name__, flush=True)
    time.sleep(10)
