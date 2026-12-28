#pragma once
#include <ArduinoJson.h>
#include <cstdint>

namespace watering {
using SoilMaskProvider = uint8_t (*)();
void startSensors(SoilMaskProvider configuredInputs);
void addReading(JsonDocument& packet);
void confirmReading(JsonDocument& reply);
}  // namespace watering
