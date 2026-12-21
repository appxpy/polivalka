#include "transport.h"
#include <ArduinoHttpClient.h>
static_assert(WS_TX_BUFFER_SIZE >= 12288, "Build ArduinoHttpClient with -DWS_TX_BUFFER_SIZE=12288");
#include <WiFi.h>
#include <esp_wifi.h>
#include <ping/ping_sock.h>
#include <WiFiClientSecure.h>
#include "link.h"
#include "settings.h"
namespace watering {
// ArduinoHttpClient writes each WebSocket header byte separately. Coalesce
// the header, mask and payload into a single TLS write for the small frames.
class FrameClient : public WiFiClientSecure {
  uint8_t buffer[1536];
  size_t used = 0;
  bool batching = false;

 public:
  void beginFrame() {
    used = 0;
    batching = true;
  }
  bool flushFrame() {
    batching = false;
    return !used || WiFiClientSecure::write(buffer, used) == used;
  }
  size_t write(uint8_t b) override { return write(&b, 1); }
  size_t write(const uint8_t* data, size_t len) override {
    if (batching) {
      if (len <= sizeof(buffer) - used) {
        memcpy(buffer + used, data, len);
        used += len;
        return len;
      }
      if (!flushFrame()) return 0;
    }
    return WiFiClientSecure::write(data, len);
  }
};
FrameClient tls;
WebSocketClient socketClient(tls, DEVICE_HOST, 443);
bool exchangeFrame(const String& data, String& reply) {
  if (data.length() > WS_TX_BUFFER_SIZE || socketClient.beginMessage(TYPE_TEXT)) return false;
  const auto written = socketClient.print(data);
  tls.beginFrame();
  const int status = socketClient.endMessage();
  if (!tls.flushFrame() || status || written != data.length()) return false;
  const auto start = millis();
  int n = 0;
  while (tls.connected() && millis() - start < 3000) {
    if (!n) {
      n = socketClient.parseMessage();
      if (n && (n > 2048 || socketClient.messageType() != TYPE_TEXT || !socketClient.isFinal()))
        return false;
    }
    while (n && tls.available() && socketClient.available()) {
      int byteRead = socketClient.read();
      if (byteRead < 0) return false;
      reply += char(byteRead);
    }
    if (n && !socketClient.available()) return reply.length() == n;
    delay(5);
  }
  return false;
}
bool openSocket() {
  socketClient.stop();
  socketClient.setHttpResponseTimeout(4000);
  if (!tls.connect(DEVICE_HOST, 443, 4000)) return false;
  tls.setNoDelay(true);
  if (socketClient.begin("/polivalka/device") != 0) return false;
  String ready;
  return exchangeFrame(DEVICE_TOKEN, ready) && ready == "ready";
}
LinkRecovery recovery;
void startStation() {
  WiFi.mode(WIFI_STA);
  // Limit TX on this ESP32-D0WD-V3 rev 3.1 module (ESP-IDF issue 19621).
  // The driver uses quarter-dBm units. Reapply after each STA restart.
  constexpr int8_t txLimit = 34;
  int8_t actual = 0;
  const auto setTx = esp_wifi_set_max_tx_power(txLimit);
  const auto getTx = esp_wifi_get_max_tx_power(&actual);
  Serial.printf("WiFi TX set=%s read=%s limit=%.2f dBm\n", esp_err_to_name(setTx),
                esp_err_to_name(getTx), actual / 4.0);
  if (esp_wifi_set_bandwidth(WIFI_IF_STA, WIFI_BW20) != ESP_OK)
    Serial.println("WiFi bandwidth unchanged");
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
}
void startNetwork() {
  if (!strlen(WIFI_SSID)) return;
  WiFi.persistent(false);
  WiFi.onEvent([](WiFiEvent_t event, WiFiEventInfo_t info) {
    if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED)
      Serial.printf("WiFi lost reason=%u at=%lu\n", info.wifi_sta_disconnected.reason, millis());
    if (event == ARDUINO_EVENT_WIFI_STA_LOST_IP) Serial.println("WiFi lost IP");
    if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) Serial.printf("WiFi got IP at=%lu\n", millis());
  });
  startStation();
  configTime(0, 0, "pool.ntp.org", "time.cloudflare.com");
  tls.useBuiltinCACertBundle();
  tls.setHandshakeTimeout(8);
}
#if WATERING_GATEWAY_PROBE
// A bounded local probe after boot distinguishes LAN loss from upstream stalls.
void checkGateway() {
  static bool started = false;
  if (started) return;
  started = true;
  esp_ping_config_t config = ESP_PING_DEFAULT_CONFIG();
  config.count = 600;
  config.timeout_ms = 750;
  const auto gateway = WiFi.gatewayIP();
  if (!ipaddr_aton(gateway.toString().c_str(), &config.target_addr)) return;
  esp_ping_callbacks_t hooks = {};
  hooks.on_ping_success = [](esp_ping_handle_t session, void*) {
    uint32_t ms = 0, count = 0;
    esp_ping_get_profile(session, ESP_PING_PROF_TIMEGAP, &ms, sizeof(ms));
    esp_ping_get_profile(session, ESP_PING_PROF_REQUEST, &count, sizeof(count));
    if (ms > 100 || count % 15 == 1)
      Serial.printf("Gateway %u ms ch=%d RSSI=%d\n", unsigned(ms), int(WiFi.channel()),
                    int(WiFi.RSSI()));
  };
  hooks.on_ping_timeout = [](esp_ping_handle_t, void*) { Serial.println("Gateway timeout"); };
  hooks.on_ping_end = [](esp_ping_handle_t session, void*) {
    uint32_t received = 0;
    esp_ping_get_profile(session, ESP_PING_PROF_REPLY, &received, sizeof(received));
    Serial.printf("Gateway replies %u/600\n", unsigned(received));
    esp_ping_delete_session(session);
  };
  esp_ping_handle_t session = nullptr;
  if (esp_ping_new_session(&config, &hooks, &session) == ESP_OK && esp_ping_start(session) != ESP_OK)
    esp_ping_delete_session(session);
}
#endif
bool networkReady() {
  const bool connected = WiFi.status() == WL_CONNECTED && WiFi.localIP() != IPAddress(0, 0, 0, 0);
#if WATERING_GATEWAY_PROBE
  if (connected) checkGateway();
#endif
  const auto action = recovery.check(connected, millis());
  if (action != LinkRecovery::Wait && strlen(WIFI_SSID)) {
    tls.stop();
    if (action == LinkRecovery::RestartRadio) {
      Serial.println("WiFi restart STA");
      WiFi.mode(WIFI_OFF);
      delay(150);
      startStation();
    } else {
      Serial.println("WiFi rejoin");
      WiFi.disconnect(false, false, 500);
      WiFi.reconnect();
    }
  }
  if (!connected || time(nullptr) < 1704067200 || !strlen(DEVICE_HOST) || strlen(DEVICE_TOKEN) < 32) {
    static uint32_t lastLog = 0;
    if (millis() - lastLog > 5000) {
      lastLog = millis();
      Serial.printf("Waiting: WiFi=%d clock=%d\n", WiFi.status(), time(nullptr) >= 1704067200);
    }
    delay(500);
    return false;
  }
  return true;
}
void closeSocket() { socketClient.stop(); }
bool connectSocket() {
  if (!tls.connected()) {
    if (!openSocket()) {
      Serial.printf("WSS connect failed RSSI=%d\n", int(WiFi.RSSI()));
      socketClient.stop();
      delay(1000);
      return false;
    }
    Serial.println("WSS connected");
  }
  return true;
}
}  // namespace watering
