/*
  NoiseMap — NodeMCU ESP8266 + LM393 4-pin sound sensor
  Wi-Fi upload through the existing NoiseMap Google Apps Script receiver.

  Device: NM-SIM-01 | Location: 420
  Wiring: LM393 VCC -> 3V3, GND -> GND, AO -> A0, DO -> D5.

  Readings are raw ADC (0-1023), NOT dB or dB(A).
  Keep esp8266_secrets.h private; it is excluded from Git.
  TLS certificate verification is disabled for this prototype. Install a
  trusted root CA before field deployment.

  Arduino IDE: NodeMCU 1.0 (ESP-12E Module), ESP8266 board package.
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
#ifndef NOISEMAP_DEVICE_SECRET
#error "Add NOISEMAP_DEVICE_SECRET to hardware/esp8266_secrets.h"
#endif

static const char DEVICE_ID[] = "NM-SIM-01";
static const char LOCATION_ID[] = "420";
static const char SOURCE_NAME[] = "esp8266_lm393";
static const char FIRMWARE_VERSION[] = "esp8266-lm393-wifi-v1.1.0";
static const char APPS_SCRIPT_URL[] =
  "https://script.google.com/macros/s/AKfycbz6ART_ZOU3sx9a15_kmBWs8hN8hielk_KhnpeVxIrHRuVJYO4hYpN8xDS8-in63jcIUQ/exec";

static const uint8_t SOUND_ANALOG_PIN = A0;
static const uint8_t SOUND_DIGITAL_PIN = D5;
static const uint8_t SAMPLE_COUNT = 32;
static const uint32_t SAMPLE_GAP_MS = 6;
static const uint32_t OBSERVATION_INTERVAL_MS = 10000;
static const uint32_t HEARTBEAT_INTERVAL_MS = 30000;
static const uint32_t WIFI_RETRY_INTERVAL_MS = 10000;

uint32_t lastObservationAt = 0;
uint32_t lastHeartbeatAt = 0;
uint32_t lastWifiAttemptAt = 0;
bool heartbeatAccepted = false;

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
  return {static_cast<uint16_t>(total / SAMPLE_COUNT), minimum, maximum};
}

void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  const uint32_t now = millis();
  if (lastWifiAttemptAt != 0 &&
      now - lastWifiAttemptAt < WIFI_RETRY_INTERVAL_MS) return;
  lastWifiAttemptAt = now;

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
    heartbeatAccepted = false;
    lastHeartbeatAt = 0;
  } else {
    Serial.println();
    Serial.println("Wi-Fi connection not ready; will retry.");
  }
}

bool postJson(const String &payload, String &responseBody) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Upload skipped: Wi-Fi disconnected.");
    return false;
  }

  BearSSL::WiFiClientSecure secureClient;
  // Prototype only; replace with a trusted root CA before field deployment.
  secureClient.setInsecure();

  HTTPClient http;
  http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
  http.setTimeout(15000);
  if (!http.begin(secureClient, APPS_SCRIPT_URL)) {
    Serial.println("HTTPS begin failed.");
    return false;
  }
  http.addHeader("Content-Type", "application/json");
  const int httpCode = http.POST(payload);
  responseBody = http.getString();
  http.end();

  Serial.print("Apps Script HTTP status: ");
  Serial.println(httpCode);
  Serial.print("Apps Script response: ");
  Serial.println(responseBody);
  return httpCode >= 200 && httpCode < 300 &&
         responseBody.indexOf("\"ok\":true") >= 0;
}

String basePayload(const char *eventName) {
  String payload = "{";
  payload += "\"api_key\":\"" + String(NOISEMAP_DEVICE_SECRET) + "\",";
  payload += "\"event\":\"" + String(eventName) + "\",";
  payload += "\"device_id\":\"" + String(DEVICE_ID) + "\",";
  payload += "\"location_id\":\"" + String(LOCATION_ID) + "\",";
  payload += "\"source\":\"" + String(SOURCE_NAME) + "\",";
  payload += "\"firmware_version\":\"" + String(FIRMWARE_VERSION) + "\"";
  return payload;
}

bool sendHeartbeat() {
  String payload = basePayload("heartbeat") + "}";
  String response;
  const bool accepted = postJson(payload, response);
  heartbeatAccepted = accepted;
  if (accepted) {
    lastHeartbeatAt = millis();
    Serial.println("NoiseMap heartbeat accepted.");
  } else {
    Serial.println("Heartbeat rejected. Check device secret, registration, active location and Apps Script deployment.");
  }
  return accepted;
}

bool sendObservation() {
  const SoundSample sample = readSoundSensor();
  const int digitalOutput = digitalRead(SOUND_DIGITAL_PIN);
  String payload = basePayload("observation");
  payload += ",\"raw_adc\":" + String(sample.average);
  payload += ",\"sample_min\":" + String(sample.minimum);
  payload += ",\"sample_max\":" + String(sample.maximum);
  payload += ",\"digital_output\":" + String(digitalOutput);
  payload += ",\"status\":\"NORMAL\",\"warning_count\":0}";
  String response;

  Serial.println("----------------------------------");
  Serial.print("ADC average: "); Serial.println(sample.average);
  Serial.print("ADC min: "); Serial.println(sample.minimum);
  Serial.print("ADC max: "); Serial.println(sample.maximum);
  Serial.print("DO: "); Serial.println(digitalOutput);
  Serial.println("Measurement type: RAW ADC (not dB)");

  const bool saved = postJson(payload, response);
  Serial.println(saved ? "Observation saved to NoiseMap." : "Observation upload failed.");
  return saved;
}

void setup() {
  Serial.begin(115200);
  delay(500);
  pinMode(SOUND_DIGITAL_PIN, INPUT_PULLUP);
  Serial.println();
  Serial.println("NOISEMAP ESP8266 + LM393 STARTING");
  Serial.println("Device: NM-SIM-01 | Location: 420");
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
  if (!heartbeatAccepted ||
      now - lastHeartbeatAt >= HEARTBEAT_INTERVAL_MS) {
    sendHeartbeat();
    delay(100);
  }

  if (heartbeatAccepted &&
      (lastObservationAt == 0 ||
       now - lastObservationAt >= OBSERVATION_INTERVAL_MS)) {
    lastObservationAt = millis();
    sendObservation();
  }
  delay(50);
}
