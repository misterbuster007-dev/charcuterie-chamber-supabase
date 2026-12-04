# Connect Home Assistant

1. In Home Assistant, open **Settings → Apps → Install app → ⋮ → Repositories**. On older versions, **Apps** is called **Add-ons**.
2. Add `https://github.com/misterbuster007-dev/charcuterie-chamber-supabase` or use [Add the repository to Home Assistant](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fmisterbuster007-dev%2Fcharcuterie-chamber-supabase).
3. Find **Curing Chamber Bridge**, then choose **Install**, **Start**, and **Open Web UI**.
4. In Curing Chamber, sign in and open **Account → Chamber settings → Connect Home Assistant**.
5. Enter the one-time pairing code in the bridge’s Web UI. Return to Curing Chamber and select the temperature and humidity sensors for your chamber.

The bridge uses Home Assistant Supervisor’s API to read temperature and humidity sensors. You don’t need to make Home Assistant publicly accessible or enter a Home Assistant password in Curing Chamber. The bridge sends detected sensors and their readings to the account that claims the pairing code. It does not send relay commands.

This package is for Home Assistant OS. Home Assistant Container installations need the standalone bridge.
