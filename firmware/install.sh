#!/usr/bin/env bash
set -euo pipefail
index=https://espressif.github.io/arduino-esp32/package_esp32_index.json
arduino-cli core update-index --additional-urls "$index"
arduino-cli core install esp32:esp32@4.0.0 --additional-urls "$index"
arduino-cli lib install --no-deps ArduinoHttpClient@0.6.2 ArduinoJson@7.4.2 \
  'Adafruit BusIO@1.17.4' 'Adafruit PWM Servo Driver Library@3.0.3'
