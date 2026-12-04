# Curing Chamber Bridge for Home Assistant Container

Use this setup if Home Assistant already runs in Docker on Linux, including Ubuntu. You need Docker Engine, Docker Compose, and Home Assistant’s default SQLite Recorder database. The bridge reads the existing configuration directory so it can find the Recorder database and its active journal files. The directory is mounted read-only. This setup does not support a Recorder configured with a separate database server.

Clone the repository, then set the configuration path to the host directory mapped to `/config` in your Home Assistant container:

```sh
git clone https://github.com/misterbuster007-dev/charcuterie-chamber-supabase.git
cd charcuterie-chamber-supabase
export HOME_ASSISTANT_CONFIG=/path/to/home-assistant-config
docker compose -f compose.bridge.yml up -d --build
```

On the Linux host, open [Bridge setup](http://127.0.0.1:8124/). For a headless host, forward the port from your workstation with `ssh -L 8124:127.0.0.1:8124 user@home-assistant-host`, then open the same address on your workstation.

In Curing Chamber, go to **Account → Chamber settings → Connect Home Assistant**. Enter the one-time code on the bridge setup page. Back in Curing Chamber, select the temperature and humidity sensors for your chamber and save. No Home Assistant login or API key is entered on the setup page.

The setup page is bound to the host’s loopback interface. The Docker volume retains pairing across restarts. To update the bridge, pull the latest repository changes and rerun `docker compose -f compose.bridge.yml up -d --build` with the same configuration path.
