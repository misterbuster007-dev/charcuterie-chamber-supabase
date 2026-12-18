import json
import re
import tempfile
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

import bridge


@contextmanager
def running(server):
    with server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield "http://127.0.0.1:" + str(server.server_port)
        finally:
            server.shutdown()
            thread.join()


class HomeAssistant(BaseHTTPRequestHandler):
    requests = []

    def log_message(self, *_):
        pass

    def do_GET(self):
        token = self.headers.get("Authorization")
        self.requests.append((self.path, token))
        if self.path == "/redirect/api/states":
            self.send_response(302)
            self.send_header("Location", "/untrusted")
            self.end_headers()
            return
        if self.path != "/api/states" or token != "Bearer local-token":
            self.send_error(401)
            return
        states = [
            {"entity_id": "sensor.room_temp", "state": "68", "last_updated": "2026-01-01T10:00:00Z",
             "attributes": {"device_class": "temperature", "unit_of_measurement": "°F", "friendly_name": "Room"}},
            {"entity_id": "sensor.room_humidity", "state": "unavailable",
             "attributes": {"device_class": "humidity", "unit_of_measurement": "%"}},
            {"entity_id": "sensor.room_battery", "state": "80",
             "attributes": {"device_class": "battery", "unit_of_measurement": "%"}},
        ]
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps(states).encode())


class ApiBridgeTest(unittest.TestCase):
    def test_addon_reconnects_and_resumes_publishing_after_revocation(self):
        class IngressServer(ThreadingHTTPServer):
            def get_request(self):
                connection, (_, port) = super().get_request()
                return connection, ("172.30.32.2", port)

        with tempfile.TemporaryDirectory() as folder:
            writer = Path(folder) / "writer"
            legacy = Path(folder) / "legacy-writer"
            legacy.write_text("revoked")
            pairing = bridge.AddonPairing()
            sample = [{"kind": "temperature", "value": 13.4}]
            server = None

            def capture(_, handler):
                nonlocal server
                server = IngressServer(("127.0.0.1", 0), handler)
                return server

            with patch.object(bridge, "ThreadingHTTPServer", capture), patch.object(IngressServer, "serve_forever"):
                bridge.setup_page({}, lambda: sample, ingress=True, addon_pairing=pairing)

            published = []

            def call(_, method, data):
                if method == "register_home_assistant_bridge":
                    return "replacement"
                published.append(data)
                return data["token"] == "replacement"

            with patch.multiple(bridge, WRITER=writer, LEGACY_WRITER=legacy), running(server) as url:
                url += "/"
                ticks = 0

                def tick(_):
                    nonlocal ticks
                    ticks += 1
                    if ticks == 2:
                        page = urllib.request.urlopen(url).read().decode()
                        self.assertIn("Pairing expired", page)
                        self.assertIn('name="code"', page)
                        csrf = re.search(r'name="csrf" value="([^"]+)', page)[1]
                        data = urllib.parse.urlencode({
                            "csrf": csrf, "code": "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
                        }).encode()
                        response = urllib.request.urlopen(url, data=data).read().decode()
                        self.assertIn("Paired successfully", response)
                    if ticks == 3:
                        raise StopIteration

                with patch.object(bridge, "call", side_effect=call), patch.object(bridge.time, "sleep", side_effect=tick):
                    with self.assertRaises(StopIteration):
                        bridge.publish({}, lambda: sample, addon_pairing=pairing)

            self.assertEqual(published, [
                {"token": "revoked", "sample": sample},
                {"token": "replacement", "sample": sample},
            ])

    def test_addon_stops_on_http_auth_errors_and_backs_off_transient_failures(self):
        for status in (401, 403):
            with self.subTest(status=status):
                pairing = bridge.AddonPairing()
                error = urllib.error.HTTPError("https://example.test", status, "", {}, None)
                with patch.object(bridge, "saved_writer", return_value="writer"), patch.object(
                    bridge, "call", side_effect=error
                ) as call, patch.object(bridge.time, "sleep", side_effect=[None, StopIteration]):
                    with self.assertRaises(StopIteration):
                        bridge.publish({}, lambda: [], addon_pairing=pairing)
                self.assertEqual(pairing.rejected_writer, "writer")
                call.assert_called_once()

        clock = 0
        attempted_at = []

        def sleep(seconds):
            nonlocal clock
            clock += seconds
            if clock > 510:
                raise StopIteration

        def publish_sample(*_):
            attempted_at.append(clock)
            if clock == 490:
                return True
            raise TimeoutError

        with patch.object(bridge, "saved_writer", return_value="writer"), patch.object(
            bridge, "call", side_effect=publish_sample
        ), patch.object(bridge.time, "sleep", side_effect=sleep), patch.object(
            bridge.time, "monotonic", side_effect=lambda: clock
        ):
            with self.assertRaises(StopIteration):
                bridge.publish({}, lambda: [clock], addon_pairing=bridge.AddonPairing())
        self.assertEqual(attempted_at, [0, 10, 30, 70, 150, 310, 490, 500, 510])

    def test_addon_reset_clears_current_and_legacy_pairings(self):
        class IngressServer(ThreadingHTTPServer):
            def get_request(self):
                connection, (_, port) = super().get_request()
                return connection, ("172.30.32.2", port)

        with tempfile.TemporaryDirectory() as folder:
            writer = Path(folder) / "writer"
            legacy = Path(folder) / "legacy-writer"
            writer.write_text("stale-writer")
            legacy.write_text("legacy-writer")
            server = None

            def capture(_, handler):
                nonlocal server
                server = IngressServer(("127.0.0.1", 0), handler)
                return server

            with patch.object(bridge, "ThreadingHTTPServer", capture), patch.object(IngressServer, "serve_forever"):
                bridge.setup_page({}, lambda: [], ingress=True)

            with patch.multiple(bridge, WRITER=writer, LEGACY_WRITER=legacy), running(server) as url:
                url += "/"
                initial = urllib.request.urlopen(url).read().decode()
                self.assertIn("Reset pairing", initial)
                csrf = re.search(r'name="csrf" value="([^"]+)', initial)[1]
                reset = urllib.parse.urlencode({"csrf": csrf, "reset": "yes"}).encode()
                response = urllib.request.urlopen(url, data=reset).read().decode()
                self.assertFalse(writer.exists())
                self.assertFalse(legacy.exists())
                self.assertIn('name="code"', response)
                pairing = urllib.parse.urlencode({"csrf": csrf, "code": "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"}).encode()
                with patch.object(bridge, "call", return_value="new-writer"):
                    response = urllib.request.urlopen(url, data=pairing).read().decode()
                self.assertIn("Paired successfully", response)
                self.assertEqual(writer.read_text(), "new-writer")

    def test_saves_and_reloads_readings_without_following_redirects(self):
        with tempfile.TemporaryDirectory() as folder, running(ThreadingHTTPServer(("127.0.0.1", 0), HomeAssistant)) as url:
            config = Path(folder) / "api.json"
            api = bridge.ApiInventory(config)
            HomeAssistant.requests.clear()
            with self.assertRaises(urllib.error.HTTPError) as response:
                api.save(url + "/redirect", "local-token")
            response.exception.close()
            self.assertEqual(HomeAssistant.requests, [("/redirect/api/states", "Bearer local-token")])
            self.assertFalse(config.exists())
            sensors = api.save(url + "/", "local-token")
            self.assertEqual(bridge.ApiInventory(config)(), sensors)
            self.assertEqual([sensor["id"] for sensor in sensors], ["sensor.room_humidity", "sensor.room_temp"])
            self.assertIsNone(sensors[0]["value"])
            self.assertEqual(sensors[1]["value"], 20)
            with self.assertRaises(urllib.error.HTTPError) as response:
                api.save(url, "bad-token")
            response.exception.close()
            self.assertEqual(api(), sensors)

    def test_setup_tests_connection_then_pairs_and_never_renders_token(self):
        with tempfile.TemporaryDirectory() as folder, running(ThreadingHTTPServer(("127.0.0.1", 0), HomeAssistant)) as ha_url:
            config = Path(folder) / "api.json"
            writer = Path(folder) / "writer"
            api = bridge.ApiInventory(config)
            server = None

            def capture(_, handler):
                nonlocal server
                server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
                return server

            with patch.object(bridge, "ThreadingHTTPServer", capture), patch.object(ThreadingHTTPServer, "serve_forever"):
                bridge.setup_page({}, api, api=api, writer_path=writer)

            def submit(url, **values):
                request = urllib.request.Request(url, data=urllib.parse.urlencode(values).encode(), headers=headers)
                return urllib.request.urlopen(request).read().decode()

            with running(server) as url, patch.object(bridge, "call", return_value="paired-writer") as call:
                url += "/"
                headers = {"Host": "127.0.0.1:8124"}
                initial = urllib.request.urlopen(urllib.request.Request(url, headers=headers)).read().decode()
                csrf = re.search(r'name="csrf" value="([^"]+)', initial)[1]
                code = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
                self.assertNotIn('name="code"', initial)
                with self.assertRaises(urllib.error.HTTPError) as response:
                    submit(url, csrf=csrf, code=code)
                self.assertEqual(response.exception.code, 400)
                response.exception.close()
                self.assertFalse(writer.exists())
                configured = submit(url, csrf=csrf, address=ha_url, token="local-token")
                self.assertIn("Found 1 temperature and 1 humidity sensors", configured)
                self.assertNotIn("local-token", configured)
                self.assertIn('name="code"', configured)
                self.assertIn("Paired successfully", submit(url, csrf=csrf, code=code))
                self.assertEqual(writer.read_text(), "paired-writer")
                call.assert_called_once_with({}, "register_home_assistant_bridge", {"code": code})
                with self.assertRaises(urllib.error.HTTPError) as response:
                    submit(url, csrf="wrong", reset="yes")
                response.exception.close()
                self.assertTrue(writer.exists())
                reset = submit(url, csrf=csrf, reset="yes")
                self.assertIn('name="code"', reset)
                self.assertFalse(writer.exists())
                self.assertTrue(config.exists())
                self.assertIn("Found 1 temperature and 1 humidity sensors", reset)
                self.assertIn("Paired successfully", submit(url, csrf=csrf, code=code))


if __name__ == "__main__":
    unittest.main()
