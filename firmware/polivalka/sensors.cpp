#include <Arduino.h>
#include <Wire.h>
#include <algorithm>
#include <iterator>
#include <esp_adc/adc_oneshot.h>
#include "settings.h"
#include "readings.h"
#include "sensors.h"

namespace watering {
#if !WATERING_DRY_RUN
namespace {
constexpr uint8_t sht = 0x44;
constexpr adc_channel_t channels[] = {ADC_CHANNEL_6, ADC_CHANNEL_7, ADC_CHANNEL_5,
                                      ADC_CHANNEL_0, ADC_CHANNEL_3};  // GPIO 34,35,33,36,39
adc_oneshot_unit_handle_t adc = nullptr;
ReadingBuffer<queueCapacity> pending;
portMUX_TYPE lock = portMUX_INITIALIZER_UNLOCKED;
bool serverReady = false;
SoilMaskProvider soilMask;

uint8_t setupSoil() {
  adc_oneshot_unit_init_cfg_t unit{};
  unit.unit_id = ADC_UNIT_1;
  if (adc_oneshot_new_unit(&unit, &adc) != ESP_OK) return 0;
  adc_oneshot_chan_cfg_t config{};
  config.bitwidth = ADC_BITWIDTH_12;
  config.atten = ADC_ATTEN_DB_12;
  uint8_t ready = 0;
  for (unsigned i = 0; i < std::size(channels); ++i) {
    if (adc_oneshot_config_channel(adc, channels[i], &config) == ESP_OK)
      ready |= 1u << i;
    else
      Serial.printf("ADC_%c unavailable\n", 'A' + i);
  }
  return ready;
}

int16_t readSoil(adc_channel_t ch) {
  if (!adc) return -1;
  int values[129], n = 0, raw;
  // Discard conversions immediately after switching inputs. Spread the rest over
  // multiple radio bursts. A timeout is never a measurement of zero.
  for (int i = -5; i < 129; ++i) {
    if (adc_oneshot_read(adc, ch, &raw) == ESP_OK && i >= 0) values[n++] = raw;
    delay(2);
  }
  if (n < 65) return -1;
  std::sort(values, values + n);
  return values[n / 2];
}

bool readAir(Reading& r) {
  Wire1.beginTransmission(sht);
  Wire1.write(0xfd);
  if (Wire1.endTransmission() != 0) return false;
  delay(15);
  uint8_t data[6];
  if (Wire1.requestFrom(sht, sizeof(data)) != sizeof(data)) return false;
  for (auto& v : data) v = Wire1.read();
  return decodeAir(data, r);
}

void sampleTask(void*) {
  const uint8_t ready = setupSoil();
  bool bus = false;
  uint32_t last = 0;
  for (;;) {
    const auto now = time(nullptr);
    if (now >= 1704067200 && uint32_t(now / sampleSeconds) != last) {
      Reading r;
      r.slot = last = now / sampleSeconds;
      if (!bus) {
        bus = Wire1.begin(18, 19, 100000);
        if (bus) Wire1.setTimeOut(40);
      }
      if (bus && !readAir(r)) {
        delay(30);
        readAir(r);
      }
      // Take one snapshot and release the controller mutex before the ADC delays.
      const uint8_t active = ready & soilMask();
      r.sampleSoil(active, [](unsigned i) { return readSoil(channels[i]); });
      portENTER_CRITICAL(&lock);
      pending.push(r);
      portEXIT_CRITICAL(&lock);
      Serial.printf("Sample %lu ADC_A=%d B=%d C=%d D=%d E=%d T_centi=%d RH_centi=%d\n",
                    (unsigned long)last, r.soil[0], r.soil[1], r.soil[2], r.soil[3], r.soil[4],
                    r.temperature, r.humidity);
    }
    delay(250);
  }
}
}  // namespace
#endif

void startSensors(SoilMaskProvider configuredInputs) {
#if !WATERING_DRY_RUN
  soilMask = configuredInputs;
  if (xTaskCreatePinnedToCore(sampleTask, "sensors", 5120, nullptr, 1, nullptr, 1) != pdPASS)
    Serial.println("Sensors unavailable: cannot start task");
#endif
}

void addReading(JsonDocument& packet) {
#if !WATERING_DRY_RUN
  if (!serverReady) return;
  Reading r;
  portENTER_CRITICAL(&lock);
  const bool available = pending.peek(r);
  portEXIT_CRITICAL(&lock);
  if (!available) return;
  // Re-arm on a successful exchange. If the connection breaks during a
  // rollback, the next handshake must not send an unsupported reading.
  serverReady = false;
  auto data = packet["reading"].to<JsonObject>();
  data["at"] = r.at();
  data["stepSeconds"] = sampleSeconds;
  auto soil = data["soil"].to<JsonArray>();
  for (auto v : r.soil) {
    if (v < 0) soil.add(nullptr);
    else soil.add(v);
  }
  if (r.humidity < 0) {
    data["temperature"] = nullptr;
    data["humidity"] = nullptr;
  } else {
    data["temperature"] = r.temperature / 100.0;
    data["humidity"] = r.humidity / 100.0;
  }
  if (packet.overflowed()) packet.remove("reading");
#endif
}

void confirmReading(JsonDocument& reply) {
#if !WATERING_DRY_RUN
  // Older servers do not advertise support and reject unknown packet fields.
  serverReady = (reply["sensors"] | false) && (reply["sampleSeconds"] | 60U) == sampleSeconds;
  const int64_t at = reply["recordedAt"].as<int64_t>();
  if (at > 0) {
    portENTER_CRITICAL(&lock);
    pending.acknowledge(at);
    portEXIT_CRITICAL(&lock);
  }
#endif
}
}  // namespace watering
