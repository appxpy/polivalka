#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

c++ -std=c++17 tests/readings.cpp -o "$work/readings"
"$work/readings"
c++ -std=c++17 tests/link.cpp -o "$work/link"
c++ -std=c++17 tests/valves.cpp firmware/polivalka/core.cpp -o "$work/valves"
"$work/link"
"$work/valves"

# Never copy developer credentials, build caches or a live binary into CI artifacts.
sketch="$work/polivalka"
mkdir "$sketch"
cp firmware/polivalka/{polivalka.ino,build_opt.h,settings.h,secrets.example.h,core.cpp,core.h,link.h,hardware.h,transport.cpp,transport.h,sensors.cpp,sensors.h,readings.h} "$sketch/"
tar -czf "$work/polivalka-source.tar.gz" -C "$work" polivalka
for dry in 1 0; do
  sed "s/^#define WATERING_DRY_RUN 1$/#define WATERING_DRY_RUN $dry/" \
    "$sketch/secrets.example.h" > "$sketch/secrets.h"
  if [[ "$dry" == 0 ]]; then
    # Ensure the linker also builds the Wi-Fi and TLS paths for the hardware target.
    cat >> "$sketch/secrets.h" <<'END'
#undef WIFI_SSID
#undef DEVICE_TOKEN
#define WIFI_SSID "polivalka-ci"
#define DEVICE_TOKEN "not-a-real-device-token-for-ci-only"
#define WATERING_GATEWAY_PROBE 1
END
  fi
  arduino-cli compile --fqbn esp32:esp32:esp32:PartitionScheme=huge_app \
    --output-dir "$work/out-$dry" "$sketch"
done
mkdir -p build/firmware
cp "$work/polivalka-source.tar.gz" build/firmware/
cp "$work/out-1/polivalka.ino.merged.bin" build/firmware/polivalka-simulation.bin
