#pragma once
#include <ArduinoJson.h>

namespace watering {
void startSensors();
void addReading(JsonDocument& packet);
void confirmReading(JsonDocument& reply);
}  // namespace watering
