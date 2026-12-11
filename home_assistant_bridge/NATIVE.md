# Standalone bridge for Windows and Linux

Use the native bridge on a computer that can reach your Home Assistant server. Home Assistant can run on a different device. The native bridge requires Python 3.9 or newer and does not depend on Docker or access to the Recorder database.

1. In Home Assistant, open your profile, select **Security**, and create a **Long-lived access token**.
2. From the Curing Chamber repository, run one of these commands:

   **Windows PowerShell**

   ```powershell
   py -3 home_assistant_bridge/bridge.py --api
   ```

   **Linux terminal**

   ```sh
   python3 home_assistant_bridge/bridge.py --api
   ```

3. On the computer running the bridge, open [the setup page](http://127.0.0.1:8124/). Enter the Home Assistant base address, such as `http://homeassistant.local:8123`, and the token. Select **Test and save connection**. Verify that setup shows supported temperature or humidity sensors.
4. In Curing Chamber, go to **Account → Chamber settings → Connect Home Assistant**. Enter the one-time pairing code on the bridge setup page. Back in Curing Chamber, select the sensors for each chamber and save.

Keep the bridge running to publish readings. Sensor discovery uses Home Assistant's REST API, and the bridge checks it about every 10 seconds. Only the normalized temperature and humidity readings and the Curing Chamber pairing credential go to Curing Chamber. The Home Assistant token is stored locally in the current user's bridge directory and sent only to the Home Assistant address you entered. Prefer HTTPS when crossing untrusted networks.

The bridge retains its configuration and pairing in `%LOCALAPPDATA%/CuringChamberBridge` on Windows and `${XDG_CONFIG_HOME:-$HOME/.config}/curing-chamber-bridge` on Linux. Run it under the same account on restart. The setup page listens on loopback. On a headless Linux machine, open access from your workstation using `ssh -L 8124:127.0.0.1:8124 user@bridge-host`.

The command above runs in the foreground. An installer, automatic startup, and Android distribution are separate from this native Python setup. For Home Assistant OS, use the [add-on](DOCS.md). The [Docker Recorder bridge](DOCKER.md) is still available.

Run only one bridge setup server on port 8124 per computer. If the older Docker bridge is already running on that computer, stop it before starting the native bridge.
