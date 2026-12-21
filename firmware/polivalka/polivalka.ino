#include <sys/time.h>
#include <Adafruit_PWMServoDriver.h>
#include <Arduino.h>
#include <ArduinoJson.h>
#include <ArduinoHttpClient.h>
static_assert(WS_TX_BUFFER_SIZE >= 12288, "Build ArduinoHttpClient with -DWS_TX_BUFFER_SIZE=12288");
#include <Preferences.h>
#include <WiFi.h>
#include <esp_wifi.h>
#include <ping/ping_sock.h>
#include <WiFiClientSecure.h>
#include <Wire.h>
#include <time.h>

#include <memory>

#include "core.h"
#include "link.h"
#include "settings.h"
using namespace watering;
SET_LOOP_TASK_STACK_SIZE(24576);

class Outputs : public Hardware {
  Adafruit_PWMServoDriver pca{0x40};
  bool ready = false;

 public:
  uint16_t lastUs[PLANTS]{};
  int8_t pwm[PLANTS]{-1,-1,-1,-1,-1};

  bool begin() {
    pinMode(PUMP_GPIO, OUTPUT);
    digitalWrite(PUMP_GPIO, LOW);
#if WATERING_DRY_RUN
    ready = true;
    Serial.println("DRY RUN: pump forced LOW, servo commands simulated; no I2C access.");
#else
    Wire.begin(I2C_SDA_GPIO, I2C_SCL_GPIO);
    Wire.setClock(100000);
    Wire.setTimeOut(50);
    ready = pca.begin();
    if (ready) {
      pca.setPWMFreq(50);
      off();
    }
#endif
    return ready;
  }
  void pump(bool on) override {
#if WATERING_DRY_RUN
    Serial.printf("SIM pump %s\n", on ? "ON" : "OFF");
#else
    digitalWrite(PUMP_GPIO, on && ready ? HIGH : LOW);
    Serial.printf("Pump GPIO=%d\n", on && ready);
#endif
  }
  bool servo(uint8_t channel, uint16_t us) override {
    if (!ready || channel >= PLANTS || us < 1000 || us > 2000) return false;
#if WATERING_DRY_RUN
    lastUs[channel] = us;
    pwm[channel] = 1;
    Serial.printf("SIM CH%u %u us\n", channel, us);
    return true;
#else
    Serial.printf("CH%u us=%u\n", channel, us);
    uint16_t ticks = (us * 4096UL + 10000UL) / 20000UL;
    bool ok = pca.setPWM(channel, 0, ticks) == 0 && pca.getPWM(channel, true) == ticks;
    if (ok) lastUs[channel] = us;
    pwm[channel] = ok ? 1 : -1;
    return ok;
#endif
  }
  void off() override {
#if WATERING_DRY_RUN
    for (auto &v : pwm) v = 0;
    Serial.println("SIM all servo PWM OFF");
#else
    if (ready)
      for (unsigned c = 0; c < 16; ++c) {
        bool ok = pca.setPWM(c, 0, 4096) == 0;
        if (c < PLANTS) pwm[c] = ok ? 0 : -1;
      }
#endif
  }
} outputs;
class Nvs : public Store {
  Preferences prefs;

 public:
  bool healthy = false;
  bool load(Config& c) {
    healthy = prefs.begin(WATERING_DRY_RUN ? "water-sim" : "watering", false);
    if (!healthy) return false;
    size_t n = prefs.getBytesLength("config");
    if (!n) return save(c);
    if (n > 4096) {
      healthy = false;
      return false;
    }
    std::vector<uint8_t> b(n);
    if (prefs.getBytes("config", b.data(), n) != n || !decode(b, c)) {
      healthy = false;
      return false;
    }
    return true;
  }
  bool firstWebBoot() { return healthy && !prefs.getBool("webReady", false); }
  void markWebReady() { prefs.putBool("webReady", true); }
  bool save(const Config& c) override {
    if (!healthy) return false;
    auto b = encode(c);
    return prefs.putBytes("config", b.data(), b.size()) == b.size();
  }
} storage;
std::unique_ptr<Engine> engine;
SemaphoreHandle_t appMutex = nullptr;
struct Guard {
  Guard() { xSemaphoreTake(appMutex, portMAX_DELAY); }
  ~Guard() { xSemaphoreGive(appMutex); }
};
uint32_t measured = 0;
String resultId, resultText;
bool resultOK = false;
uint32_t lastGood = 0, pingMs = 0;
struct Item {
  int64_t at;
  int channel;
  std::string text;
  unsigned ml;
};
std::deque<Item> events;
int64_t eventTime() {
  timeval tv{};
  gettimeofday(&tv, nullptr);
  const int64_t ms = int64_t(tv.tv_sec) * 1000 + tv.tv_usec / 1000;
  // Avoid losing a newer event when a snapshot is acknowledged in the same millisecond.
  return !events.empty() && events.back().at >= ms ? events.back().at + 1 : ms;
}
void control(void*) {
  for (;;) {
    {
      Guard g;
      auto& e = *engine;
      if (e.pumpActive() && e.active().mode == Mode::Measure && millis() - lastGood > 10000)
        e.stop("Связь потеряна");
      e.tick(millis(), time(nullptr));
      while (auto n = e.notice()) {
        const Job& j = e.active();
        unsigned ml = (j.mode == Mode::Volume && n->text.rfind("Полив завершён:", 0) == 0) ? j.ml : 0;
        if (events.size() >= 24) events.pop_front();
        events.push_back({eventTime(), j.plant, n->text, ml});
        e.acknowledgeNotice();
      }
    }
    vTaskDelay(pdMS_TO_TICKS(10));
  }
}
void snapshot(JsonObject s) {
  auto& e = *engine;
  const Config& c = e.config();
  auto d = s["device"].to<JsonObject>();
  const char* phases[] = {"idle",     "preparing", "opening", "pumping",
                          "draining", "releasing",   "fault",   "tuning"};
  const char* modes[] = {"volume", "timed", "measure", "valveTest"};
  auto phase = e.phase();
  d["phase"] = phases[int(phase)];
  d["activeChannel"] = nullptr;
  d["mode"] = nullptr;
  if (phase != Phase::Idle && phase != Phase::Fault) {
    d["activeChannel"] = e.active().plant;
    if (phase == Phase::Tuning) {
      d["draft"]["openUs"] = e.draft().open;
      d["draft"]["closedUs"] = e.draft().closed;
      d["draft"]["closed"] = e.tuningClosed();
    } else
      d["mode"] = modes[int(e.active().mode)];
  }
  if (lastGood) d["pingMs"] = pingMs;
  auto signals = d["servos"].to<JsonArray>();
  for (unsigned i = 0; i < CONNECTED_CHANNELS; ++i) {
    auto info = signals.add<JsonObject>();
    if (outputs.lastUs[i]) info["lastUs"] = outputs.lastUs[i];
    else info["lastUs"] = nullptr;
    if (outputs.pwm[i] >= 0) info["pwm"] = outputs.pwm[i] == 1;
    else info["pwm"] = nullptr;
  }
  d["pump"] = e.pumpActive();
  d["paused"] = c.paused;
  d["empty"] = e.empty();
  d["manualEmpty"] = c.manualEmpty;
  d["sensor"] = false;
  d["clock"] = time(nullptr) > 1704067200;
  d["utcOffset"] = c.utcOffset;
  d["queued"] = e.queued();
  d["msPerMl"] = nullptr;
  if (c.calibrated) d["msPerMl"] = c.msPerMl;
  d["remainingMs"] = nullptr;
  if (e.pumpActive()) d["remainingMs"] = e.remainingMs();
  d["measuredMs"] = nullptr;
  if (measured) d["measuredMs"] = measured;
  auto plants = s["channels"].to<JsonArray>();
  for (unsigned i = 0; i < PLANTS; i++) {
    const auto& p = c.plants[i];
    if (!p.configured) continue;
    auto x = plants.add<JsonObject>();
    x["id"] = i;
    x["name"] = p.name;
    x["available"] = e.available(i);
    x["openUs"] = p.open;
    x["closedUs"] = p.closed;
  }
  auto rules = s["rules"].to<JsonArray>();
  for (unsigned i = 0; i < RULES; i++) {
    const auto& r = c.rules[i];
    if (!r.used) continue;
    auto x = rules.add<JsonObject>();
    x["id"] = i + 1;
    x["channel"] = r.plant;
    x["minute"] = r.minute;
    x["days"] = r.days;
    x["ml"] = r.ml;
    x["enabled"] = r.enabled;
  }
  auto history = s["history"].to<JsonArray>();
  for (auto& v : events) {
    auto x = history.add<JsonObject>();
    x["channel"] = v.channel;
    x["at"] = v.at;
    x["text"] = v.text;
    if (v.ml) x["ml"] = v.ml;
  }
}
bool applyCommand(JsonObjectConst cmd) {
  auto& e = *engine;
  Config c = e.config();
  const char* t = cmd["type"] | "";
  auto is = [&](const char* name) { return strcmp(t, name) == 0; };
  int i = cmd["channel"] | -1, v = cmd["value"] | -1;
  if (i < 0 || i >= int(PLANTS)) return false;
  auto& p = c.plants[i];
  auto a = cmd["payload"];
  auto idle = e.phase() == Phase::Idle && !e.queued();
  if (is("stop")) {
    e.stop();
    c.paused = true;
    measured = 0;
    return e.commit(c);
  }
  if (e.faulted()) return false;
  if (is("resume")) {
    c.paused = false;
    return e.commit(c);
  }
  if (is("tank") && (v == 0 || v == 1)) {
    c.manualEmpty = v;
    return e.commit(c);
  }
  if (is("timezone") && idle && v >= -720 && v <= 840) {
    c.utcOffset = v;
    return e.commit(c);
  }
  if (is("plantAdd") || is("rename")) {
    if (!idle || p.configured == is("plantAdd")) return false;
    const char* name = a["name"] | "";
    if (!*name || strlen(name) >= sizeof(p.name)) return false;
    if (is("plantAdd")) {
      p = Plant{};
      p.closed = 1920;
      p.configured = true;
    }
    strlcpy(p.name, name, sizeof(p.name));
    return e.commit(c);
  }
  if (!p.configured) return false;
  if (is("plantRemove") && idle) {
    for (auto& r : c.rules)
      if (r.used && r.plant == i) return false;
    p = Plant{};
    return e.commit(c);
  }
  if (is("valve") && idle) {
    int op = a["openUs"] | 0, cl = a["closedUs"] | 0;
    if (op < 1000 || op > 2000 || cl < 1000 || cl > 2000 || op == cl) return false;
    p.open = op;
    p.closed = cl;
    return e.commit(c);
  }
  if (is("ruleDelete") && idle && v >= 1 && v <= int(RULES) && c.rules[v - 1].used &&
      c.rules[v - 1].plant == i) {
    c.rules[v - 1] = Rule{};
    return e.commit(c);
  }
  if (!e.available(i)) return false;
  if (is("ruleSet") && idle && c.calibrated) {
    int n = a["id"] | -1, m = a["minute"] | -1, days = a["days"] | 0, ml = a["ml"] | 0;
    if (m < 0 || m >= 1440 || days < 1 || days > 127 || ml < 1 || ml > 500 || n < 0 || n > int(RULES))
      return false;
    if (n && (!c.rules[n - 1].used || c.rules[n - 1].plant != i)) return false;
    if (!n)
      for (int j = 0; j < int(RULES); j++)
        if (!c.rules[j].used) {
          n = j + 1;
          break;
        }
    if (!n) return false;
    c.rules[n - 1] = {true,         a["enabled"].as<bool>(),  uint8_t(i), uint8_t(days), uint16_t(m),
                      uint16_t(ml), c.rules[n - 1].lastMinute};
    return e.commit(c);
  }
  if (is("tuneBegin")) return e.beginTune(i + 1, millis());
  if (e.phase() == Phase::Tuning && e.active().plant == i) {
    if (is("tunePreview")) return e.previewTune(a["closed"].as<bool>(), a["delta"] | 1000);
    if (is("tuneSave") || is("tuneCancel")) return e.endTune(is("tuneSave"), millis());
  }
  if (is("measureStop") && e.pumpActive() && e.active().mode == Mode::Measure && e.active().plant == i) {
    measured = e.measureStop(millis());
    return measured != 0;
  }
  if (is("calibrate") && idle && measured && v > 0 && v <= 5000) {
    c.msPerMl = (measured + v / 2) / v;
    c.calibrated = true;
    if (!e.commit(c)) return false;
    measured = 0;
    return true;
  }
  if (is("water")) {
    size_t before = e.queued();
    e.water(i + 1, v, 0, time(nullptr));
    return e.queued() > before;
  }
  if (is("measure") || is("timed") || is("valveTest")) {
    auto mode = is("measure") ? Mode::Measure : is("timed") ? Mode::Timed : Mode::ValveTest;
    if (!e.manual(i + 1, mode, is("valveTest") ? 1 : v, 0).empty()) return false;
    measured = 0;
    return true;
  }
  return false;
}
// ArduinoHttpClient writes each WebSocket header byte separately. Coalesce
// the header, mask and payload into a single TLS write for the small frames.
class FrameClient : public WiFiClientSecure {
  uint8_t buffer[1536];
  size_t used = 0;
  bool batching = false;
 public:
  void beginFrame() { used = 0; batching = true; }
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
      if (n && (n > 2048 || socketClient.messageType() != TYPE_TEXT || !socketClient.isFinal())) return false;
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
  Serial.printf("WiFi TX set=%s read=%s limit=%.2f dBm\n",
                esp_err_to_name(setTx), esp_err_to_name(getTx), actual / 4.0);
  if (esp_wifi_set_bandwidth(WIFI_IF_STA, WIFI_BW20) != ESP_OK)
    Serial.println("WiFi bandwidth unchanged");
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
}
void setup() {
  Serial.begin(115200);
  bool ready = outputs.begin();
  Config c = defaults();
  bool stored = storage.load(c);
  // Do not start inherited Telegram schedules before the owner reviews them.
  if (stored && storage.firstWebBoot()) {
    for (const auto& rule : c.rules)
      if (rule.used && rule.enabled) c.paused = true;
    stored = storage.save(c);
    if (stored) storage.markWebReady();
  }
  Serial.printf("Web boot: PCA=%d NVS=%d channels=%d paused=%d\n", ready, stored, CONNECTED_CHANNELS, c.paused);
  appMutex = xSemaphoreCreateMutex();
  if (!appMutex) abort();
  engine.reset(new Engine(outputs, storage, c, CONNECTED_CHANNELS, true));
  engine->boot();
  if (!stored) engine->commit(c);
  if (!ready) {
    c.paused = true;
    engine->commit(c);
  }
  if (xTaskCreatePinnedToCore(control, "control", 12288, nullptr, 3, nullptr, 1) != pdPASS) abort();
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
      Serial.printf("Gateway %u ms ch=%d RSSI=%d\n", unsigned(ms), int(WiFi.channel()), int(WiFi.RSSI()));
  };
  hooks.on_ping_timeout = [](esp_ping_handle_t, void*) { Serial.println("Gateway timeout"); };
  hooks.on_ping_end = [](esp_ping_handle_t session, void*) {
    uint32_t received=0;
    esp_ping_get_profile(session, ESP_PING_PROF_REPLY, &received, sizeof(received));
    Serial.printf("Gateway replies %u/600\n", unsigned(received));
    esp_ping_delete_session(session);
  };
  esp_ping_handle_t session = nullptr;
  if (esp_ping_new_session(&config, &hooks, &session) == ESP_OK &&
      esp_ping_start(session) != ESP_OK) esp_ping_delete_session(session);
}
void loop() {
  const bool connected = WiFi.status() == WL_CONNECTED && WiFi.localIP() != IPAddress(0, 0, 0, 0);
  if (connected) checkGateway();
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
  if (!connected || time(nullptr) < 1704067200 || !strlen(DEVICE_HOST) ||
      strlen(DEVICE_TOKEN) < 32) {
    static uint32_t lastLog = 0;
    if (millis() - lastLog > 5000) {
      lastLog = millis();
      Serial.printf("Waiting: WiFi=%d clock=%d\n", WiFi.status(), time(nullptr) >= 1704067200);
    }
    delay(500);
    return;
  }
  JsonDocument packet;
  int64_t through = 0;
  {
    Guard g;
    snapshot(packet["snapshot"].to<JsonObject>());
    if (!events.empty()) through = events.back().at;
  }
  if (resultId.length()) {
    packet["result"]["id"] = resultId;
    packet["result"]["ok"] = resultOK;
    packet["result"]["message"] = resultText;
  }
  String data;
  serializeJson(packet, data);
  // Only LinkRecovery handles Wi-Fi loss. A failed WSS exchange may belong
  // to the previous association, even if a new IP has already arrived.
  if (!tls.connected()) {
    if (!openSocket()) {
      Serial.printf("WSS connect failed RSSI=%d\n", int(WiFi.RSSI()));
      socketClient.stop();
      delay(1000);
      return;
    }
    Serial.println("WSS connected");
  }
  const auto sent = millis();
  String body;
  JsonDocument reply;
  const bool parsed = exchangeFrame(data, body) && !deserializeJson(reply, body);
  JsonVariantConst command = reply.as<JsonObjectConst>()["command"];
  const bool success = parsed && !command.isUnbound() && (command.isNull() || command.is<JsonObjectConst>());
  const uint32_t elapsed = millis() - sent;
  static unsigned exchanges = 0;
  if (!success || elapsed > 500 || exchanges++ % 15 == 0)
    Serial.printf("WSS valid=%d total=%lu ms RSSI=%d\n", success, (unsigned long)elapsed, int(WiFi.RSSI()));
  if (!success) socketClient.stop();
  bool fast = false;
  if (success) {
    Guard g;
    lastGood = millis();
    pingMs = elapsed;
    while (!events.empty() && events.front().at <= through) events.pop_front();
    auto cmd = reply["command"].as<JsonObjectConst>();
    if (cmd.isNull())
      resultId = "";
    else {
      String id = cmd["id"] | "";
      if (id.length() && id != resultId) {
        resultId = id;
        resultOK = (millis() - sent < 8000 || cmd["type"] == "stop") && applyCommand(cmd);
        resultText = resultOK ? "Выполнено" : "Команда отклонена контроллером";
        if (events.size() >= 24) events.pop_front();
        const char *kind = cmd["type"] | "";
        events.push_back({eventTime(),
                          uint8_t(cmd["channel"] | 0),
                          std::string(resultOK ? "Принято · " : "Отклонено · ") + kind, 0});
      }
    }
    fast = engine->phase() != Phase::Idle || resultId.length();
  }
  delay(!success ? 500 : fast ? 200 : 850);
}
