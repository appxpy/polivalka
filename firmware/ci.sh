#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
python3 -m unittest discover -s tests -p ota_client.py

c++ -std=c++17 tests/readings.cpp -o "$work/readings"
"$work/readings"
c++ -std=c++17 tests/link.cpp -o "$work/link"
c++ -std=c++17 tests/valves.cpp firmware/polivalka/core.cpp -o "$work/valves"
"$work/link"
"$work/valves"

# Never copy developer credentials, build caches or a live binary into CI artifacts.
sketch="$work/polivalka"
mkdir "$sketch"
cp firmware/polivalka/{polivalka.ino,build_opt.h,settings.h,secrets.example.h,core.cpp,core.h,link.h,hardware.h,transport.cpp,transport.h,sensors.cpp,sensors.h,readings.h,version.h,ota.cpp,ota.h} "$sketch/"
cp firmware/ota.py "$work/"
tar -czf "$work/polivalka-source.tar.gz" -C "$work" polivalka ota.py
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
    # Compile the real OTA code with ephemeral keys, never the owner's credentials.
    HOME="$work" python3 "$work/ota.py" init
    (cd "$work" && HOME="$work" python3 -c 'import ota; ota.credentials(ota.Path("polivalka/ota_credentials.h"))')
  fi
  arduino-cli compile --fqbn esp32:esp32:esp32:PartitionScheme=min_spiffs \
    --output-dir "$work/out-$dry" "$sketch"
done
mkdir -p build/firmware
cp "$work/polivalka-source.tar.gz" build/firmware/
cp "$work/out-1/polivalka.ino.merged.bin" build/firmware/polivalka-simulation.bin
