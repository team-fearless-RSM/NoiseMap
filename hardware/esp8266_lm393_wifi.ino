/*
  NoiseMap — NodeMCU ESP8266 + LM393 4-pin sound sensor
  Secure HTTPS upload to the NoiseMap Firebase Cloud Function.

  Device:   NM-SIM-01
  Location: 420

  Wiring:
    LM393 VCC -> 3V3
    LM393 GND -> GND
    LM393 AO  -> A0
    LM393 DO  -> D5 (GPIO14)

  IMPORTANT:
    - Readings are raw ADC (0-1023), NOT dB or dB(A).
    - The server validates the device token and registration before writing.
    - Every accepted observation also refreshes the device heartbeat.
    - Keep hardware/esp8266_secrets.h private and out of Git.
    - TLS certificate verification is disabled for this prototype. Before
      field deployment, install a trusted root CA and replace setInsecure().

  Arduino IDE:
    Board: NodeMCU 1.0 (ESP-12E Module)
    Libraries: ESP8266 board package (ESP8266WiFi, ESP8266HTTPClient)
*/

#include <Arduino.h>
#include <ESP8266WiFi.h>
#include <ESP8266HTTPClient.h>
#include <WiFiClientSecureBearSSL.h>
#include "esp8266_secrets.h"

#ifndef WIFI_SSID
#error "Add WIFI_SSID to hardware/esp8266_secrets.h"
#endif
#ifndef WIFI_PASSWORD
#error "Add WIFI_PASSWORD to hardware/esp8266_secrets.h"
#endif
#ifndef NOISEMAP_DEVICE_TOKEN
#error "Add NOISEMAP_DEVICE_TOKEN to hardware/esp8266_secrets.h"
#endif

static const char DEVICE_ID[] = "NM-SIM-01";
static const char LOCATION_ID[] = "420";
static const char FIRMWARE_VERSION[] = "esp8266-lm393-wifi-v1.1.0";
static const char INGEST_URL[] =
  "https://asia-south1-noisemap-a8609.cloudfunctions.net/ingestDeviceData";

static const uint8_t SOUND_ANALOG_PIN = A0;
static const uint8_t SOUND_DIGITAL_PIN = D5;
static const uint8_t SAMPLE_COUNT = 32;
static const uint32_t SAMPLE_GAP_MS = 6;
static const uint32_t OBSERVATION_INTERVAL_MS = 10000;
static const uint32_t WIFI_RETRY_INTERVAL_MS = 10000;

uint32_t lastObservationAt = 0;
uint32_t lastWifiAttemptAt = 0;

struct SoundSample {
  uint16_t average;
  uint16_t minimum;
  uint16_t maximum;
};

SoundSample readSoundSensor() {
  uint32_t total = 0;
  uint16_t minimum = 1023;
  uint16_t maximum = 0;

  for (uint8_t i = 0; i < SAMPLE_COUNT; i++) {
    const uint16_t value = analogRead(SOUND_ANALOG_PIN);
    total += value;
    if (value < minimum) minimum = value;
    if (value > maximum) maximum = value;
    delay(SAMPLE_GAP_MS);
    yield();
  }

  SoundSample result;
  result.average = total / SAMPLE_COUNT;
  result.minimum = minimum;
  result.maximum = maximum;
  return result;
}

void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;

  const uint32_t now = millis();
  if (lastWifiAttemptAt != 0 &&
      now - lastWifiAttemptAt < WIFI_RETRY_INTERVAL_MS) return;
  lastWifiAttemptAt = now;

  Serial.println();
  Serial.print("Connecting to Wi-Fi: ");
  Serial.println(WIFI_SSID);

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  const uint32_t startedAt = millis();
  while (WiFi.status() != WL_CONNECTED &&
         millis() - startedAt < 15000) {
    delay(250);
    yield();
    Serial.print(".");
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println();
    Serial.print("Wi-Fi connected. IP: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println();
    Serial.println("Wi-Fi connection not ready; will retry.");
  }
}

bool postJson(const String &payload, String &responseBody) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Upload skipped: Wi-Fi is disconnected.");
    return false;
  }

  BearSSL::WiFiClientSecure secureClient;

  // Prototype only: use a trusted root CA before field deployment.
  secureClient.setInsecure();

  HTTPClient http;
  http.setTimeout(15000);

  if (!http.begin(secureClient, INGEST_URL)) {
    Serial.println("HTTPS begin failed.");
    return false;
  }

  http.addHeader("Content-Type", "application/json");
  http.addHeader("Authorization", "Bearer " + String(NOISEMAP_DEVICE_TOKEN));

  const int httpCode = http.POST(payload);
  responseBody = http.getString();
  http.end();

  Serial.print("NoiseMap HTTP status: ");
  Serial.println(httpCode);
  Serial.print("NoiseMap response: ");
  Serial.println(responseBody);

  return httpCode >= 200 && httpCode < 300 &&
         responseBody.indexOf("\"ok\":true") >= 0;
}

String observationPayload(const SoundSample &sample, int digitalOutput) {
  String payload = "{";
  payload += "\"device_id\":\"" + String(DEVICE_ID) + "\",";
  payload += "\"location_id\":\"" + String(LOCATION_ID) + "\",";
  payload += "\"raw_adc\":" + String(sample.average) + ",";
  payload += "\"status\":\"NORMAL\",";
  payload += "\"warning_count\":0,";
  payload += "\"event\":\"observation\",";
  payload += "\"firmware_version\":\"" + String(FIRMWARE_VERSION) + "\",";
  payload += "\"digital_output\":" + String(digitalOutput);
  payload += "}";
  return payload;
}

bool sendObservation() {
  const SoundSample sample = readSoundSensor();
  const int digitalOutput = digitalRead(SOUND_DIGITAL_PIN);
  const String payload = observationPayload(sample, digitalOutput);

  Serial.println("----------------------------------");
  Serial.print("ADC average: "); Serial.println(sample.average);
  Serial.print("ADC min: "); Serial.println(sample.minimum);
  Serial.print("ADC max: "); Serial.println(sample.maximum);
  Serial.print("DO: "); Serial.println(digitalOutput);
  Serial.println("Measurement type: RAW ADC (not dB)");

  String response;
  const bool saved = postJson(payload, response);
  Serial.println(saved
    ? "Observation saved; server heartbeat refreshed."
    : "Observation upload failed; will retry.");
  return saved;
}

void setup() {
  Serial.begin(115200);
  delay(500);
  pinMode(SOUND_DIGITAL_PIN, INPUT_PULLUP);

  Serial.println();
  Serial.println("====================================");
  Serial.println("NOISEMAP ESP8266 + LM393 STARTING");
  Serial.println("Device: NM-SIM-01");
  Serial.println("Location: 420");
  Serial.println("====================================");

  WiFi.persistent(false);
  WiFi.setAutoReconnect(true);
  connectWiFi();
}

void loop() {
  connectWiFi();
  if (WiFi.status() != WL_CONNECTED) {
    delay(250);
    return;
  }

  const uint32_t now = millis();
  if (lastObservationAt == 0 ||
      now - lastObservationAt >= OBSERVATION_INTERVAL_MS) {
    lastObservationAt = now;
    sendObservation();
  }

  delay(50);
}
