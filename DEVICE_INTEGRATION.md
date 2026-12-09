# NoiseMap Device-to-Firebase Integration

## Active integration route

The active prototype route is:

ESP8266 + LM393 → HTTPS Google Apps Script receiver → Firestore project `noisemap-a8609` → NoiseMap website.

The Apps Script receiver uses the existing private `NM_DEVICE_SECRET` Script Property. The ESP8266 sends it in the JSON request body as `api_key`. The device does not contain a Firebase service-account key or a team member's Firebase password.

## Device configuration

- Device ID: `NM-SIM-01`
- Location document ID: `420`
- Source: `esp8266_lm393`
- Observation interval: 10 seconds
- Heartbeat interval: 10 seconds
- Heartbeat timeout on dashboard: 30 seconds (three missed heartbeat intervals)

The device must already be registered in Firestore and assigned to location `420`. The location must exist and have `status: active`. Run `activateNoiseMapEsp8266Device()` in the existing Apps Script project only after confirming those records.

## Message format

Heartbeat:

```json
{
  "api_key": "PRIVATE_DEVICE_SECRET",
  "event": "heartbeat",
  "device_id": "NM-SIM-01",
  "location_id": "420",
  "source": "esp8266_lm393",
  "firmware_version": "esp8266-lm393-wifi-v1.1.0"
}
```

Observation:

```json
{
  "api_key": "PRIVATE_DEVICE_SECRET",
  "event": "observation",
  "device_id": "NM-SIM-01",
  "location_id": "420",
  "source": "esp8266_lm393",
  "firmware_version": "esp8266-lm393-wifi-v1.1.0",
  "raw_adc": 285,
  "sample_min": 282,
  "sample_max": 290,
  "digital_output": 0,
  "status": "NORMAL",
  "warning_count": 0
}
```

The receiver validates the device secret, registered device, location assignment and raw ADC range. It writes observations with `deviceId`, `locationId`, `rawValue`, `timestamp`, `createdAt`, `source` and `isSimulated: false`. A heartbeat updates `lastHeartbeatAt`; the dashboard treats a heartbeat within 30 seconds as online when the device is active.

## Firestore access

- Public read: `locations`, `devices`, `observations`.
- Team-member access only: `alerts`, `actions`, `teamMembers` membership checks.
- Device secrets and private statistics remain inaccessible to public website clients.
- Never make Firestore public-writable to solve device ingestion.

## Project alignment

The Firebase Web App configuration in `js/firebase.js` uses project `noisemap-a8609`. The Apps Script source `apps-script/Code.gs` must use the same project ID in `NM_PROJECT`. After changing that constant, deploy a new version of the existing Apps Script web app; GitHub Pages deployment does not update Apps Script.

## Measurement limits

`raw_adc` is a prototype microphone-module reading (0–1023), not calibrated dB or dB(A). Do not claim regulatory exceedance or enable automatic alerts based only on these values. Validate the sensor against a calibrated sound-level meter first.
