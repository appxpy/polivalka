#include <sys/time.h>
#include <Arduino.h>
#include <ArduinoJson.h>
#include <WiFi.h>
#include <time.h>

#include <memory>

#include "core.h"
#include "hardware.h"
#include "transport.h"
#include "sensors.h"
#include "ota.h"
#include "version.h"
#include "settings.h"
using namespace watering;
SET_LOOP_TASK_STACK_SIZE(24576);

Outputs outputs;
Nvs storage;
std::unique_ptr<Engine> engine;
SemaphoreHandle_t appMutex = nullptr;
struct Guard {
  Guard() { xSemaphoreTake(appMutex, portMAX_DELAY); }
  ~Guard() { xSemaphoreGive(appMutex); }
};
uint32_t measured = 0;
String resultId, resultText;
bool resultOK = false, supportsFirmware = false;
uint32_t lastGood = 0, pingMs = 0;
#if POLIVALKA_OTA
bool flashing = false, trial = false;
namespace watering {
bool reserveUpdate() {
  Guard g;
  if (flashing || trial || !storage.healthy || !otaIdle(*engine)) return false;
  flashing = true;
  return true;
}
void releaseUpdate() {
  Guard g;
  flashing = false;
}
}  // namespace watering
#endif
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
#if POLIVALKA_OTA
      if (trial && millis() > 120000) rollbackBoot();
      if (!flashing && !trial)
#endif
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
  if (supportsFirmware) {
    d["firmwareVersion"] = POLIVALKA_VERSION;
#if POLIVALKA_OTA
    if (*updateTarget()) d["otaTarget"] = updateTarget();
#endif
  }
  const char* phases[] = {"idle",     "preparing", "opening", "pumping",
                          "draining", "releasing", "fault",   "tuning"};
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
    if (outputs.lastUs[i])
      info["lastUs"] = outputs.lastUs[i];
    else
      info["lastUs"] = nullptr;
    if (outputs.pwm[i] >= 0)
      info["pwm"] = outputs.pwm[i] == 1;
    else
      info["pwm"] = nullptr;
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
#if POLIVALKA_OTA
  if (flashing || trial) return false;
#endif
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
  if (is("water")) return e.water(i + 1, v, time(nullptr));
  if (is("measure") || is("timed") || is("valveTest")) {
    auto mode = is("measure") ? Mode::Measure : is("timed") ? Mode::Timed : Mode::ValveTest;
    if (!e.manual(i + 1, mode, is("valveTest") ? 1 : v)) return false;
    measured = 0;
    return true;
  }
  return false;
}
void setup() {
  Serial.begin(115200);
  bool ready = outputs.begin();
  Config c = defaults();
  bool stored = storage.load(c);
#if POLIVALKA_OTA
  trial = trialBoot();
  if (trial && (!ready || !stored || !valid(c))) {
    rollbackBoot();
    abort();
  }
#endif
  // Do not start inherited Telegram schedules before the owner reviews them.
  if (stored && storage.firstWebBoot()) {
    for (const auto& rule : c.rules)
      if (rule.used && rule.enabled) c.paused = true;
    stored = storage.save(c);
    if (stored) storage.markWebReady();
  }
  Serial.printf("Web boot: PCA=%d NVS=%d channels=%d paused=%d\n", ready, stored, CONNECTED_CHANNELS,
                c.paused);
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
  startNetwork();
  startSensors([] {
    Guard g;
    return engine->config().soilMask();
  });
}
void loop() {
  if (!networkReady()) return;
#if POLIVALKA_OTA
  static bool listening = false;
  static uint32_t attempted = 0;
  if (!listening && (!attempted || millis() - attempted >= 15000)) {
    attempted = millis();
    listening = startUpdateServer();
  }
  if (listening) checkUpdateRequest();
#endif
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
  addReading(packet);
  String data;
  serializeJson(packet, data);
  // Only LinkRecovery handles Wi-Fi loss. A failed WSS exchange may belong
  // to the previous association, even if a new IP has already arrived.
  if (!connectSocket()) {
#if POLIVALKA_OTA
    servePendingUpdate();
#endif
    return;
  }
  const auto sent = millis();
  String body;
  JsonDocument reply;
  const bool parsed = exchangeFrame(data, body) && !deserializeJson(reply, body);
  JsonVariantConst command = reply.as<JsonObjectConst>()["command"];
  const bool success =
      parsed && !command.isUnbound() && (command.isNull() || command.is<JsonObjectConst>());
  const uint32_t elapsed = millis() - sent;
  static unsigned exchanges = 0;
  if (!success || elapsed > 500 || exchanges++ % 15 == 0)
    Serial.printf("WSS valid=%d total=%lu ms RSSI=%d\n", success, (unsigned long)elapsed,
                  int(WiFi.RSSI()));
  supportsFirmware = success && (reply["firmware"] | false);
  if (!success) closeSocket();
  bool fast = false;
  if (success) {
    confirmReading(reply);
    Guard g;
#if POLIVALKA_OTA
    if (trial && listening && !engine->faulted() && confirmBoot()) {
      trial = false;
      Serial.println("OTA confirmed");
    }
#endif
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
        const char* kind = cmd["type"] | "";
        events.push_back({eventTime(), uint8_t(cmd["channel"] | 0),
                          std::string(resultOK ? "Принято · " : "Отклонено · ") + kind, 0});
      }
    }
    fast = engine->phase() != Phase::Idle || resultId.length();
  }
#if POLIVALKA_OTA
  servePendingUpdate();
#endif
  delay(!success ? 500 : fast ? 200 : 850);
}
