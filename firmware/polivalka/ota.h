#pragma once
#include "core.h"
#include "settings.h"
#if !WATERING_DRY_RUN && __has_include("ota_credentials.h")
#define POLIVALKA_OTA 1
#else
#define POLIVALKA_OTA 0
#endif

namespace watering {
inline bool otaIdle(const Engine& e) {
  if (e.phase() != Phase::Idle || e.pumpActive() || e.queued() || e.faulted()) return false;
  if (!e.config().paused)
    for (const auto& rule : e.config().rules)
      if (rule.used && rule.enabled) return false;
  return true;
}

#if POLIVALKA_OTA
// These hooks acquire the controller mutex. No flash or network I/O under that lock.
bool reserveUpdate();
void releaseUpdate();
bool startUpdateServer();
void checkUpdateRequest();
const char* updateTarget();
void servePendingUpdate();
bool trialBoot();
bool confirmBoot();
void rollbackBoot();
#endif
}  // namespace watering
