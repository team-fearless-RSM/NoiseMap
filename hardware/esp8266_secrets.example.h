#pragma once

// Copy this file to esp8266_secrets.h in the same hardware folder.
// Fill in your own values. esp8266_secrets.h is ignored by Git.

#define WIFI_SSID "YOUR_WIFI_NETWORK_NAME"
#define WIFI_PASSWORD "YOUR_WIFI_PASSWORD"

// Generate this token using functions/scripts/provision-device.js.
// Store the raw token ONLY in your private esp8266_secrets.h file.
// Never commit the private file or paste this token into chat.
#define NOISEMAP_DEVICE_TOKEN "PASTE_PRIVATE_DEVICE_TOKEN_HERE"
