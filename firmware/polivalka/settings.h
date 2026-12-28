#pragma once
#if __has_include("secrets.h")
#include "secrets.h"
#else
#define WATERING_DRY_RUN 1
#define WIFI_SSID ""
#define WIFI_PASS ""
#define DEVICE_HOST "tg.appxpy.com"
#define DEVICE_TOKEN ""
#endif
#ifndef WATERING_DRY_RUN
#define WATERING_DRY_RUN 1
#endif
#ifndef CONNECTED_CHANNELS
#define CONNECTED_CHANNELS 1
#endif
static_assert(CONNECTED_CHANNELS >= 1 && CONNECTED_CHANNELS <= 5);
constexpr int PUMP_GPIO = 27, I2C_SDA_GPIO = 21, I2C_SCL_GPIO = 22;
#ifndef WATERING_GATEWAY_PROBE
#define WATERING_GATEWAY_PROBE 0
#endif
#ifndef SOIL_SENSOR_MASK
#define SOIL_SENSOR_MASK 1  // Bits 0..4 correspond to A..E, independent of the valves.
#endif
static_assert(SOIL_SENSOR_MASK >= 0 && SOIL_SENSOR_MASK <= 31);
