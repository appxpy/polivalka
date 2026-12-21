#pragma once
#include <Adafruit_PWMServoDriver.h>
#include <Arduino.h>
#include <Preferences.h>
#include <Wire.h>
#include "core.h"
#include "settings.h"
namespace watering {
class Outputs : public Hardware {
  Adafruit_PWMServoDriver pca{0x40};
  bool ready = false;

 public:
  uint16_t lastUs[PLANTS]{};
  int8_t pwm[PLANTS]{-1, -1, -1, -1, -1};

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
    for (auto& v : pwm) v = 0;
    Serial.println("SIM all servo PWM OFF");
#else
    if (ready)
      for (unsigned c = 0; c < 16; ++c) {
        bool ok = pca.setPWM(c, 0, 4096) == 0;
        if (c < PLANTS) pwm[c] = ok ? 0 : -1;
      }
#endif
  }
};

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
};
}  // namespace watering
