/*
  NoiseMap — NodeMCU ESP8266 + LM393 sound sensor
  Direct Firebase Authentication + Cloud Firestore REST connection.

  Project: noisemap-ead56 (same Firebase project used by the NoiseMap website)
  Device: NM-SIM-01 | Location: 420
  Wiring: LM393 VCC -> 3V3, GND -> GND, AO -> A0, DO -> D5.
  Wi-Fi onboarding: NoiseMap-NM-SIM-01 (WiFiManager captive portal).

  Firestore observations use the website's schema:
  deviceId, locationId, timestamp, rawValue, measurementType, unit,
  source, isSimulated, createdAt, rawAdc, sampleMin, sampleMax,
  peakToPeak, rms, digitalOutput.

  Readings are raw ADC (0-1023), NOT calibrated dB/dB(A) or Leq.
  Keep esp8266_secrets.h private; it must never be committed to GitHub.
  TLS verification is disabled for prototype testing only. Add a trusted
  root CA before field deployment.

  Requires ESP8266 board package, WiFiManager, ArduinoJson 7.
*/

#include <Arduino.h>
#include <ESP8266WiFi.h>
#include <WiFiManager.h>
#include <ESP8266HTTPClient.h>
#include <WiFiClientSecureBearSSL.h>
#include <ArduinoJson.h>
#include <time.h>
#include <math.h>
#include "esp8266_secrets.h"

#ifndef FIREBASE_API_KEY
#error "Add FIREBASE_API_KEY to hardware/esp8266_secrets.h"
#endif
#ifndef FIREBASE_EMAIL
#error "Add FIREBASE_EMAIL to hardware/esp8266_secrets.h"
#endif
#ifndef FIREBASE_PASSWORD
#error "Add FIREBASE_PASSWORD to hardware/esp8266_secrets.h"
#endif

static const char DEVICE_ID[] = "NM-SIM-01";
static const char LOCATION_ID[] = "420";
static const char SOURCE_NAME[] = "esp8266_lm393";
static const char FIREBASE_PROJECT_ID[] = "noisemap-ead56";
static const char SETUP_AP_NAME[] = "NoiseMap-NM-SIM-01";
static const char SETUP_AP_PASSWORD[] = "NMSetup2026";

static const uint8_t SENSOR_ANALOG_PIN = A0;
static const uint8_t SENSOR_DIGITAL_PIN = D5;
static const uint8_t WIFI_RESET_BUTTON = D1;
static const uint16_t SAMPLE_COUNT = 200;

static const uint32_t OBSERVATION_INTERVAL_MS = 10000;
static const uint32_t HEARTBEAT_INTERVAL_MS = 30000;
static const uint32_t TOKEN_REFRESH_INTERVAL_MS = 50UL * 60UL * 1000UL;

WiFiManager wifiManager;
String firebaseIdToken;
String firebaseUID;
uint32_t lastAuthenticationAt = 0;
uint32_t lastObservationAt = 0;
uint32_t lastHeartbeatAt = 0;
bool timeReady = false;

struct SensorData {
  int rawADC;
  int minValue;
  int maxValue;
  int peakToPeak;
  double rms;
  int digitalOutput;
};

String firestoreBaseURL() {
  return String("https://firestore.googleapis.com/v1/projects/") +
         FIREBASE_PROJECT_ID + "/databases/(default)/documents/";
}

String firebaseAuthURL() {
  return String("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=") +
         FIREBASE_API_KEY;
}

int httpsRequest(const String &method, const String &url,
                 const String &payload, String &response,
                 bool useAuth = true) {
  BearSSL::WiFiClientSecure client;
  // Prototype testing only. Replace with certificate validation for deployment.
  client.setInsecure();

  HTTPClient https;
  https.setTimeout(15000);
  if (!https.begin(client, url)) {
    Serial.println("HTTPS connection failed to start.");
    return -1;
  }

  https.addHeader("Content-Type", "application/json");
  if (useAuth && firebaseIdToken.length()) {
    https.addHeader("Authorization", "Bearer " + firebaseIdToken);
  }

  int status = -1;
  if (method == "POST") status = https.POST(payload);
  else if (method == "PATCH") status = https.sendRequest("PATCH", payload);
  else status = https.GET();

  response = https.getString();
  Serial.print("HTTP status: ");
  Serial.println(status);
  if (status < 200 || status >= 300) {
    Serial.println("Firebase response:");
    Serial.println(response);
  }
  https.end();
  return status;
}

void connectWiFi() {
  pinMode(WIFI_RESET_BUTTON, INPUT_PULLUP);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);

  if (digitalRead(WIFI_RESET_BUTTON) == LOW) {
    Serial.println("Wi-Fi reset requested; clearing saved network.");
    wifiManager.resetSettings();
    delay(700);
  }

  wifiManager.setConnectTimeout(20);
  wifiManager.setConfigPortalTimeout(0);
  Serial.println("Connecting to Wi-Fi / opening setup portal if needed...");

  if (!wifiManager.autoConnect(SETUP_AP_NAME, SETUP_AP_PASSWORD)) {
    Serial.println("Wi-Fi connection failed; restarting.");
    delay(1000);
    ESP.restart();
  }

  Serial.println("Wi-Fi connected.");
  Serial.print("SSID: ");
  Serial.println(WiFi.SSID());
  Serial.print("IP: ");
  Serial.println(WiFi.localIP());
}

bool authenticateFirebase() {
  Serial.println("Signing in to Firebase Authentication...");
  JsonDocument requestDoc;
  requestDoc["email"] = FIREBASE_EMAIL;
  requestDoc["password"] = FIREBASE_PASSWORD;
  requestDoc["returnSecureToken"] = true;

  String payload;
  serializeJson(requestDoc, payload);
  String response;
  int status = httpsRequest("POST", firebaseAuthURL(), payload, response, false);
  if (status != 200) {
    Serial.println("Firebase sign-in failed. Confirm that this account exists in noisemap-ead56.");
    return false;
  }

  JsonDocument result;
  if (deserializeJson(result, response)) {
    Serial.println("Could not parse Firebase sign-in response.");
    return false;
  }

  firebaseIdToken = result["idToken"].as<String>();
  firebaseUID = result["localId"].as<String>();
  if (!firebaseIdToken.length() || !firebaseUID.length()) {
    Serial.println("Firebase token or UID missing.");
    return false;
  }

  lastAuthenticationAt = millis();
  Serial.println("Firebase authentication successful.");
  Serial.print("Authenticated UID: ");
  Serial.println(firebaseUID);
  Serial.println("This UID must have a matching teamMembers document in noisemap-ead56.");
  return true;
}

bool ensureFirebaseAuthentication() {
  if (!firebaseIdToken.length() ||
      millis() - lastAuthenticationAt >= TOKEN_REFRESH_INTERVAL_MS) {
    firebaseIdToken = "";
    return authenticateFirebase();
  }
  return true;
}

void synchronizeTime() {
  Serial.println("Synchronizing clock with NTP...");
  configTime(0, 0, "pool.ntp.org", "time.nist.gov");
  time_t now = time(nullptr);
  uint8_t attempts = 0;
  while (now < 1700000000 && attempts < 30) {
    delay(500);
    yield();
    now = time(nullptr);
    attempts++;
  }
  timeReady = (now >= 1700000000);
  Serial.println(timeReady ? "Clock synchronized." : "Clock synchronization failed.");
}

String getTimestamp() {
  time_t now = time(nullptr);
  struct tm timeInfo;
  gmtime_r(&now, &timeInfo);
  char buffer[25];
  strftime(buffer, sizeof(buffer), "%Y-%m-%dT%H:%M:%SZ", &timeInfo);
  return String(buffer);
}

SensorData readNoiseSensor() {
  uint32_t total = 0;
  double squareTotal = 0;
  int minimum = 1023;
  int maximum = 0;

  for (uint16_t i = 0; i < SAMPLE_COUNT; i++) {
    int value = analogRead(SENSOR_ANALOG_PIN);
    total += value;
    squareTotal += (double)value * value;
    if (value < minimum) minimum = value;
    if (value > maximum) maximum = value;
    delayMicroseconds(500);
    yield();
  }

  double mean = (double)total / SAMPLE_COUNT;
  double variance = (squareTotal / SAMPLE_COUNT) - (mean * mean);
  if (variance < 0) variance = 0;

  SensorData data;
  data.rawADC = (int)round(mean);
  data.minValue = minimum;
  data.maxValue = maximum;
  data.peakToPeak = maximum - minimum;
  data.rms = sqrt(variance);
  data.digitalOutput = digitalRead(SENSOR_DIGITAL_PIN);
  return data;
}

void addStringField(JsonObject fields, const char *name, const String &value) {
  fields[name]["stringValue"] = value;
}
void addIntegerField(JsonObject fields, const char *name, int value) {
  fields[name]["integerValue"] = String(value);
}
void addDoubleField(JsonObject fields, const char *name, double value) {
  fields[name]["doubleValue"] = value;
}
void addTimestampField(JsonObject fields, const char *name, const String &value) {
  fields[name]["timestampValue"] = value;
}

bool uploadObservation(const SensorData &data) {
  if (!ensureFirebaseAuthentication()) return false;
  if (!timeReady) synchronizeTime();
  if (!timeReady) return false;

  JsonDocument document;
  JsonObject fields = document["fields"].to<JsonObject>();

  // These camelCase fields match the NoiseMap website's Firestore reader.
  addStringField(fields, "deviceId", DEVICE_ID);
  addStringField(fields, "locationId", LOCATION_ID);
  addStringField(fields, "source", SOURCE_NAME);
  addIntegerField(fields, "rawValue", data.rawADC);
  addIntegerField(fields, "rawAdc", data.rawADC);
  addIntegerField(fields, "sampleMin", data.minValue);
  addIntegerField(fields, "sampleMax", data.maxValue);
  addIntegerField(fields, "peakToPeak", data.peakToPeak);
  addDoubleField(fields, "rms", data.rms);
  addIntegerField(fields, "digitalOutput", data.digitalOutput);
  addStringField(fields, "measurementType", "raw_adc");
  addStringField(fields, "unit", "ADC (0-1023)");
  addStringField(fields, "firmwareVersion", "esp8266-firestore-v2.0.0");
  fields["isSimulated"]["booleanValue"] = false;
  addTimestampField(fields, "timestamp", getTimestamp());
  addTimestampField(fields, "createdAt", getTimestamp());

  String payload;
  serializeJson(document, payload);

  String documentId = String(DEVICE_ID) + "_" + String(millis());
  String url = firestoreBaseURL() + "observations?documentId=" + documentId;
  String response;
  Serial.println("Uploading live observation to noisemap-ead56 / observations...");
  int status = httpsRequest("POST", url, payload, response);

  if (status == 200) {
    Serial.println("LIVE OBSERVATION SAVED.");
    return true;
  }
  if (status == 401) {
    firebaseIdToken = "";
    if (authenticateFirebase()) return uploadObservation(data);
  }
  if (status == 403) {
    Serial.println("Permission denied: check teamMembers/{authenticated UID} and Firestore rules in noisemap-ead56.");
  }
  return false;
}

bool updateHeartbeat(int rawADC) {
  if (!ensureFirebaseAuthentication()) return false;
  if (!timeReady) synchronizeTime();
  if (!timeReady) return false;

  JsonDocument document;
  JsonObject fields = document["fields"].to<JsonObject>();
  addTimestampField(fields, "lastSeen", getTimestamp());
  addStringField(fields, "connectionStatus", "active");
  addIntegerField(fields, "lastRawAdc", rawADC);
  addStringField(fields, "networkType", "wifi");

  String payload;
  serializeJson(document, payload);

  String url = firestoreBaseURL() + "devices/" + DEVICE_ID +
    "?updateMask.fieldPaths=lastSeen" +
    "&updateMask.fieldPaths=connectionStatus" +
    "&updateMask.fieldPaths=lastRawAdc" +
    "&updateMask.fieldPaths=networkType";

  String response;
  Serial.println("Updating NoiseMap device heartbeat...");
  int status = httpsRequest("PATCH", url, payload, response);
  if (status == 200) {
    Serial.println("Device heartbeat updated.");
    return true;
  }
  if (status == 401) {
    firebaseIdToken = "";
    if (authenticateFirebase()) return updateHeartbeat(rawADC);
  }
  if (status == 403) {
    Serial.println("Heartbeat permission denied. Check teamMembers UID and device document ID.");
  }
  return false;
}

void setup() {
  Serial.begin(115200);
  delay(800);
  pinMode(SENSOR_DIGITAL_PIN, INPUT);
  pinMode(WIFI_RESET_BUTTON, INPUT_PULLUP);

  Serial.println();
  Serial.println("====================================");
  Serial.println(" NOISEMAP ESP8266 DIRECT FIRESTORE");
  Serial.println(" Device: NM-SIM-01 | Location: 420");
  Serial.println(" Project: noisemap-ead56");
  Serial.println("====================================");

  connectWiFi();
  synchronizeTime();
  authenticateFirebase();
  Serial.println("Initialization complete.");
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Wi-Fi disconnected. Reconnecting...");
    connectWiFi();
    firebaseIdToken = "";
    firebaseUID = "";
    synchronizeTime();
    authenticateFirebase();
  }

  const uint32_t now = millis();

  if (lastHeartbeatAt == 0 ||
      now - lastHeartbeatAt >= HEARTBEAT_INTERVAL_MS) {
    const int currentADC = analogRead(SENSOR_ANALOG_PIN);
    if (updateHeartbeat(currentADC)) lastHeartbeatAt = millis();
    delay(100);
  }

  if (lastObservationAt == 0 ||
      now - lastObservationAt >= OBSERVATION_INTERVAL_MS) {
    lastObservationAt = millis();
    SensorData data = readNoiseSensor();
    Serial.println();
    Serial.println("----- SENSOR DATA -----");
    Serial.print("Raw ADC average: "); Serial.println(data.rawADC);
    Serial.print("Minimum: "); Serial.println(data.minValue);
    Serial.print("Maximum: "); Serial.println(data.maxValue);
    Serial.print("Peak-to-peak: "); Serial.println(data.peakToPeak);
    Serial.print("RMS: "); Serial.println(data.rms, 2);
    Serial.print("Digital output: "); Serial.println(data.digitalOutput);
    Serial.println("Unit: raw ADC (0-1023), not dB");
    uploadObservation(data);
  }

  delay(50);
}
