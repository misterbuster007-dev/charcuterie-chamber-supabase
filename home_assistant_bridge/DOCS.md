# Connect Home Assistant

1. Install and start **Curing Chamber Bridge** from the Curing Chamber repository in Home Assistant.
2. Select **Open Web UI** on the add-on’s page.
3. In Curing Chamber, sign in and open **Account → Chamber settings → Connect Home Assistant**.
4. Enter the one-time pairing code in the bridge’s Web UI. Return to Curing Chamber and select the temperature and humidity sensors for your chamber.

The bridge uses Home Assistant Supervisor’s API to read temperature and humidity sensors. You don’t need to make Home Assistant publicly accessible or enter a Home Assistant password in Curing Chamber. The bridge sends detected sensors and their readings to the account that claims the pairing code. It does not send relay commands.

This package is for Home Assistant OS. Home Assistant Container installations need the standalone bridge.
