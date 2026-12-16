#include <HardwareSerial.h>
#include <PubSubClient.h>
#include <TinyGPS++.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>

const char* ssid = "YOUR_WIFI_SSID";
const char* wifiPassword = "YOUR_WIFI_PASSWORD";

const char* mqttServer =
    "sf1d606c.ala.asia-southeast1.emqxsl.com";
const int mqttPort = 8883;
const char* mqttUsername = "YOUR_MQTT_USERNAME";
const char* mqttPassword = "YOUR_MQTT_PASSWORD";
const char* mqttClientId = "ESP32_Smartlock_Mefby";

const char* rootCa = R"EOF(
-----BEGIN CERTIFICATE-----
MIIDjjCCAnagAwIBAgIQAzrx5qcRqaC7KGSxHQn65TANBgkqhkiG9w0BAQsFADBh
MQswCQYDVQQGEwJVUzEVMBMGA1UEChMMRGlnaUNlcnQgSW5jMRkwFwYDVQQLExB3
d3cuZGlnaWNlcnQuY29tMSAwHgYDVQQDExdEaWdpQ2VydCBHbG9iYWwgUm9vdCBH
MjAeFw0xMzA4MDExMjAwMDBaFw0zODAxMTUxMjAwMDBaMGExCzAJBgNVBAYTAlVT
MRUwEwYDVQQKEwxEaWdpQ2VydCBJbmMxGTAXBgNVBAsTEHd3dy5kaWdpY2VydC5j
b20xIDAeBgNVBAMTF0RpZ2lDZXJ0IEdsb2JhbCBSb290IEcyMIIBIjANBgkqhkiG
9w0BAQEFAAOCAQ8AMIIBCgKCAQEAuzfNNNx7a8myaJCtSnX/RrohCgiN9RlUyfuI
2/Ou8jqJkTx65qsGGmvPrC3oXgkkRLpimn7Wo6h+4FR1IAWsULecYxpsMNzaHxmx
1x7e/dfgy5SDN67sH0NO3Xss0r0upS/kqbitOtSZpLYl6ZtrAGCSYP9PIUkY92eQ
q2EGnI/yuum06ZIya7XzV+hdG82MHauVBJVJ8zUtluNJbd134/tJS7SsVQepj5Wz
tCO7TG1F8PapspUwtP1MVYwnSlcUfIKdzXOS0xZKBgyMUNGPHgm+F6HmIcr9g+UQ
vIOlCsRnKPZzFBQ9RnbDhxSJITRNrw9FDKZJobq7nMWxM4MphQIDAQABo0IwQDAP
BgNVHRMBAf8EBTADAQH/MA4GA1UdDwEB/wQEAwIBhjAdBgNVHQ4EFgQUTiJUIBiV
5uNu5g/6+rkS7QYXjzkwDQYJKoZIhvcNAQELBQADggEBAGBnKJRvDkhj6zHd6mcY
1Yl9PMWLSn/pvtsrF9+wX3N3KjITOYFnQoQj8kVnNeyIv/iPsGEMNKSuIEyExtv4
NeF22d+mQrvHRAiGfzZ0JFrabA0UWTW98kndth/Jsw1HKj2ZL7tcu7XUIOGZX1NG
Fdtom/DzMNU+MeKNhJ7jitralj41E6Vf8PlwUHBHQRFXGU7Aj64GxJUTFy8bJZ91
8rGOmaFvE7FBcf6IKshPECBV1/MUReXgRPTqh5Uykw7+U0b6LJ3/iyK5S9kJRaTe
pLiaWN0bfVKfjllDiIGknibVb63dDcY3fe0Dkhvld1927jyNxF1WW6LZZm6zNTfl
MrY=
-----END CERTIFICATE-----
)EOF";

#define BUZZER_PIN 14
#define GPS_RX 16
#define GPS_TX 17
#define RELAY_KONTAK 26
#define RELAY_JOK 33
#define RELAY_TANGKI 32
#define RELAY_STARTER 25

TinyGPSPlus gps;
HardwareSerial gpsSerial(2);
WiFiClientSecure mqttSecureClient;
PubSubClient mqttClient(mqttSecureClient);

bool relayState = false;
bool lockState = true;

unsigned long lastHeartbeat = 0;
unsigned long lastMqttReconnectAttempt = 0;
const unsigned long mqttReconnectInterval = 5000;

void beep(int milliseconds, int times) {
  for (int i = 0; i < times; i++) {
    digitalWrite(BUZZER_PIN, LOW);
    delay(milliseconds);
    digitalWrite(BUZZER_PIN, HIGH);

    if (i < times - 1) {
      delay(200);
    }
  }
}

void publishRetained(const char* topic, const char* payload) {
  if (mqttClient.connected()) {
    mqttClient.publish(topic, payload, true);
  }
}

void setKontak(bool state) {
  relayState = state;
  digitalWrite(RELAY_KONTAK, state ? LOW : HIGH);
  publishRetained("iot/status/power", state ? "ON" : "OFF");

  if (state) {
    beep(400, 2);
  } else {
    beep(200, 2);
  }
}

void setLock(bool locked) {
  if (relayState) {
    publishRetained("iot/status/lock", lockState ? "LOCKED" : "UNLOCK");
    return;
  }

  lockState = locked;
  publishRetained("iot/status/lock", locked ? "LOCKED" : "UNLOCK");

  if (locked) {
    beep(200, 2);
  } else {
    beep(400, 2);
  }
}

void triggerJok() {
  if (relayState) return;

  beep(300, 1);
  digitalWrite(RELAY_JOK, LOW);
  delay(800);
  digitalWrite(RELAY_JOK, HIGH);
  publishRetained("iot/status/seat", "Seat");
}

void triggerTangki() {
  if (relayState) return;

  beep(300, 1);
  digitalWrite(RELAY_TANGKI, LOW);
  delay(800);
  digitalWrite(RELAY_TANGKI, HIGH);
  publishRetained("iot/status/fuel", "Fuel");
}

void triggerStarter() {
  if (!relayState) return;

  digitalWrite(RELAY_STARTER, LOW);
  delay(1200);
  digitalWrite(RELAY_STARTER, HIGH);
  beep(100, 2);
  publishRetained("iot/status/starter", "Starter");
}

void triggerCallMode() {
  if (relayState) return;

  beep(500, 2);
  publishRetained("iot/status/call", "Call");
}

void subscribeTopics() {
  mqttClient.subscribe("iot/power");
  mqttClient.subscribe("iot/lock");
  mqttClient.subscribe("iot/starter");
  mqttClient.subscribe("iot/seat");
  mqttClient.subscribe("iot/fuel");
  mqttClient.subscribe("iot/call");
  mqttClient.subscribe("iot/alarm");
  Serial.println("MQTT topics subscribed");
}

void mqttCallback(char* topic, byte* payload, unsigned int length) {
  String message;
  message.reserve(length);

  for (unsigned int i = 0; i < length; i++) {
    message += static_cast<char>(payload[i]);
  }

  const String topicName(topic);
  if (topicName == "iot/power") {
    if (message == "ON") {
      setKontak(true);
    } else if (message == "OFF") {
      setKontak(false);
    }
  } else if (topicName == "iot/lock") {
    if (message == "LOCKED") {
      setLock(true);
    } else if (message == "UNLOCK") {
      setLock(false);
    }
  } else if (topicName == "iot/starter" && message == "TRIGGER") {
    triggerStarter();
  } else if (topicName == "iot/seat" && message == "TRIGGER") {
    triggerJok();
  } else if (topicName == "iot/fuel" && message == "TRIGGER") {
    triggerTangki();
  } else if (topicName == "iot/call" && message == "TRIGGER") {
    triggerCallMode();
  } else if (topicName == "iot/alarm" && message == "TRIGGER") {
    beep(500, 30);
    publishRetained("iot/status/alarm", "Alarm");
  }
}

void sendHeartbeat() {
  if (mqttClient.connected() &&
      millis() - lastHeartbeat >= 10000) {
    if (mqttClient.publish("iot/status/device", "ONLINE", true)) {
      lastHeartbeat = millis();
    }
  }
}

void reconnectMqtt() {
  if (WiFi.status() != WL_CONNECTED || mqttClient.connected()) {
    return;
  }

  const unsigned long now = millis();
  if (now - lastMqttReconnectAttempt < mqttReconnectInterval) {
    return;
  }
  lastMqttReconnectAttempt = now;

  Serial.println("Connecting to EMQX...");
  const bool connected = mqttClient.connect(
      mqttClientId,
      mqttUsername,
      mqttPassword,
      "iot/status/device",
      1,
      true,
      "OFFLINE");

  if (!connected) {
    Serial.printf("MQTT connection failed. State: %d\n", mqttClient.state());
    return;
  }

  Serial.println("MQTT connected");
  subscribeTopics();
  publishRetained("iot/status/device", "ONLINE");
  publishRetained("iot/status/power", relayState ? "ON" : "OFF");
  publishRetained("iot/status/lock", lockState ? "LOCKED" : "UNLOCK");
  lastHeartbeat = millis();
}

void checkWiFi() {
  static bool wasConnected = false;
  const bool connected = WiFi.status() == WL_CONNECTED;

  if (connected && !wasConnected) {
    Serial.println("WiFi connected");
    Serial.println(WiFi.localIP());
  } else if (!connected && wasConnected) {
    Serial.println("WiFi disconnected");
  }

  wasConnected = connected;
}

void setup() {
  Serial.begin(115200);

  gpsSerial.begin(9600, SERIAL_8N1, GPS_RX, GPS_TX);

  pinMode(RELAY_KONTAK, OUTPUT);
  pinMode(RELAY_JOK, OUTPUT);
  pinMode(RELAY_TANGKI, OUTPUT);
  pinMode(RELAY_STARTER, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);

  digitalWrite(RELAY_KONTAK, HIGH);
  digitalWrite(RELAY_JOK, HIGH);
  digitalWrite(RELAY_TANGKI, HIGH);
  digitalWrite(RELAY_STARTER, HIGH);
  digitalWrite(BUZZER_PIN, HIGH);

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(ssid, wifiPassword);

  mqttSecureClient.setCACert(rootCa);
  mqttClient.setServer(mqttServer, mqttPort);
  mqttClient.setCallback(mqttCallback);
  mqttClient.setKeepAlive(30);
  mqttClient.setSocketTimeout(5);
  mqttClient.setBufferSize(512);
}

void loop() {
  checkWiFi();

  if (WiFi.status() == WL_CONNECTED) {
    if (!mqttClient.connected()) {
      reconnectMqtt();
    } else {
      mqttClient.loop();
      sendHeartbeat();
    }
  }

  while (gpsSerial.available()) {
    gps.encode(gpsSerial.read());
  }
}
