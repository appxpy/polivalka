#pragma once
#include <cstddef>
#include <cstdint>

namespace watering {

constexpr uint32_t sampleSeconds = 10;
constexpr size_t queueCapacity = 6 * 3600 / sampleSeconds;

// A UTC time slot identifies one sample, including after reconnect and reboot.
struct Reading {
  uint32_t slot = 0;
  int16_t soil[5] = {-1, -1, -1, -1, -1};
  int16_t temperature = 0, humidity = -1;  // hundredths. Negative humidity means no valid frame.
  int64_t at() const { return int64_t(slot) * sampleSeconds * 1000; }

  template <typename Read> void sampleSoil(uint8_t mask, Read read) {
    unsigned i = 0;
    for (auto& value : soil) {
      value = (mask & (1u << i)) ? read(i) : -1;
      ++i;
    }
  }
};

inline bool validWord(const uint8_t* p) {
  uint8_t crc = 0xff;
  for (int i = 0; i < 2; i++) {
    crc ^= p[i];
    for (int j = 0; j < 8; j++) crc = (crc << 1) ^ ((crc & 0x80) ? 0x31 : 0);
  }
  return crc == p[2];
}

inline bool decodeAir(const uint8_t* p, Reading& out) {
  if (!validWord(p) || !validWord(p + 3)) return false;
  const int32_t t = (p[0] << 8) | p[1], rh = (p[3] << 8) | p[4];
  out.temperature = (17500 * t + 32767) / 65535 - 4500;
  const int32_t value = (12500 * rh + 32767) / 65535 - 600;
  out.humidity = value < 0 ? 0 : value > 10000 ? 10000 : value;
  return true;
}

// Caller serializes access. Only discard a delivered slot on an exact server ACK.
// When the device is offline longer than the buffer covers, retain the newest samples.
template <size_t N> class ReadingBuffer {
  Reading rows[N];
  size_t head = 0, count = 0;

 public:
  void push(const Reading& r) {
    rows[(head + count) % N] = r;
    if (count < N) ++count;
    else head = (head + 1) % N;
  }
  bool peek(Reading& r) const {
    if (!count) return false;
    r = rows[head];
    return true;
  }
  void acknowledge(int64_t at) {
    if (count && rows[head].at() == at) {
      head = (head + 1) % N;
      --count;
    }
  }
};
}  // namespace watering
