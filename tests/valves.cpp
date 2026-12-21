#include "../firmware/polivalka/core.h"
#include <cassert>
using namespace watering;

struct Rig : Hardware, Store {
  bool running = false, disabled = false;
  int bad = -1;
  std::array<int, 5> pos{};
  void pump(bool on) override {
    if (on) {
      for (int i = 0; i < 5; i++) assert(pos[i] == (i == 2 ? 1500 : 1920));
    }
    running = on;
  }
  bool servo(uint8_t i, uint16_t us) override {
    assert(!running);
    if (i == bad) return false;
    pos[i] = us;
    disabled = false;
    return true;
  }
  bool save(const Config&) override { return true; }
  void off() override {
    assert(!running);
    disabled = true;
  }
};
void storageRoundTrip() {
  Config old = defaults(), restored;
  old.lastUpdate = 0xbeef;
  old.utcOffset = -120;
  old.rules[0] = {true, true, 0, 127, 300, 20, 256};
  auto bytes = encode(old);
  assert(bytes.size() == 542);
  assert(decode(bytes, restored));
  assert(encode(restored) == bytes);
  bytes[10] ^= 1;
  assert(!decode(bytes, restored));
  bytes.pop_back();
  assert(!decode(bytes, restored));
}

void calibrationLimits(Config c) {
  Rig r;
  Engine e(r, r, c, 5, true);
  e.boot();
  assert(!e.water(3, 10));
  assert(!e.queued());
  assert(!e.manual(3, Mode::Timed, MAX_RUN_MS / 1000 + 1));
  assert(e.manual(3, Mode::Measure, 50));
  const uint32_t start = UINT32_MAX - 3000;
  for (unsigned ms = 0; ms <= 2500; ms += 500) e.tick(start + ms);
  assert(r.running);
  e.tick(start + 2500 + MEASURE_LIMIT - 1);
  assert(r.running);
  e.tick(start + 2500 + MEASURE_LIMIT);
  assert(!r.running && e.measureStop(start + 2500 + MEASURE_LIMIT) == 0);
}

void scheduleOnce(Config c) {
  c.calibrated = true;
  c.utcOffset = 0;
  c.rules[0] = {true, true, 2, 1, 0, 100, -1};
  constexpr int64_t monday = 1704067200;
  Rig r;
  Engine e(r, r, c, 5, true);
  e.boot();
  e.tick(0, monday);
  assert(e.phase() == Phase::Preparing);
  Engine reset(r, r, e.config(), 5, true);
  reset.boot();
  reset.tick(0, monday + 10);
  assert(!reset.queued() && reset.phase() == Phase::Idle);
}

int main() {
  storageRoundTrip();
  Config c = defaults();
  for (auto& p : c.plants) p = c.plants[0];
  calibrationLimits(c);
  scheduleOnce(c);
  for (int scenario = 0; scenario < 4; scenario++) {
    Rig r;
    Engine e(r, r, c, 5);
    e.boot();
    assert(e.manual(3, Mode::Timed, 1));
    if (scenario == 3) r.bad = 1;
    for (int t = 0; t <= 2500; t += 500) e.tick(t);
    if (scenario == 3) {
      assert(!r.running && e.phase() == Phase::Fault);
      continue;
    }
    assert(r.running);
    if (scenario == 1) e.stop();
    if (scenario == 2) e.sensorEmpty(true);
    if (!scenario) e.tick(3500);
    assert(!r.running && !r.disabled);
    for (int t = 3700; t <= 6700; t += 500) e.tick(t);
    assert(r.disabled && e.phase() == Phase::Idle);
    for (int us : r.pos) assert(us == 1500);
  }
  Rig r;
  Engine e(r, r, defaults(), 5);
  e.boot();
  assert(!e.manual(1, Mode::Timed, 1));
  assert(e.beginTune(1, 0) && e.previewTune(true, 0));
  e.tick(100000);
  assert(!r.disabled && r.pos[0] == 1920);
  e.stop();
  e.tick(100200);
  e.tick(100700);
  assert(r.pos[0] == 1500 && r.disabled);
}
