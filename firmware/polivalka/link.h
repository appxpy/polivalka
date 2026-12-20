#pragma once
#include <stdint.h>

// Only affects the station interface. Never reset the ESP32 or the pump timer.
class LinkRecovery {
 public:
  enum Action { Wait, Rejoin, RestartRadio };
  Action check(bool hasIp, uint32_t now) {
    if (hasIp) {
      waiting = retried = false;
      return Wait;
    }
    if (!waiting) {
      waiting = true;
      since = now;
    }
    if (uint32_t(now - since) < (retried ? 15000u : 8000u)) return Wait;
    since = now;
    const auto action = retried ? RestartRadio : Rejoin;
    retried = !retried;
    return action;
  }
 private:
  uint32_t since = 0;
  bool waiting = false, retried = false;
};
