#include "core.h"

#include <algorithm>
#include <cstring>
#include <limits>
namespace watering {
Config defaults() {
  Config c{};
  const char* names[] = {"Фикус", "Бонсай", "Растение 3", "Растение 4", "Растение 5"};
  for (unsigned i = 0; i < PLANTS; ++i)
    std::strncpy(c.plants[i].name, names[i], sizeof(c.plants[i].name) - 1);
  c.plants[0].configured = true;
  c.plants[0].closed = 1920;
  return c;
}
bool valid(const Config& c) {
  if (c.msPerMl < 1 || c.msPerMl > 60000 || c.utcOffset < -720 || c.utcOffset > 840) return false;
  for (const auto& p : c.plants) {
    if (!std::memchr(p.name, 0, sizeof(p.name))) return false;
    for (const char* a = p.name; *a; ++a)
      if (static_cast<unsigned char>(*a) < 32) return false;
    if (p.configured &&
        (p.open < 1000 || p.open > 2000 || p.closed < 1000 || p.closed > 2000 || p.open == p.closed))
      return false;
  }
  for (const auto& r : c.rules)
    if (r.used && (r.plant >= PLANTS || !r.days || r.days > 127 || r.minute >= 1440 || !r.ml || r.ml > 500 ||
                   uint64_t(r.ml) * c.msPerMl > MAX_RUN_MS))
      return false;
  return true;
}
static uint32_t crc(const uint8_t* p, size_t n) {
  uint32_t c = ~0u;
  while (n--) {
    c ^= *p++;
    for (int i = 0; i < 8; ++i) c = (c >> 1) ^ (0xedb88320u & uint32_t(-int(c & 1)));
  }
  return ~c;
}
std::vector<uint8_t> encode(const Config& c) {
  std::vector<uint8_t> b = {'W', 'T', 'R', 1};
  auto put = [&](uint64_t v, unsigned n) {
    while (n--) {
      b.push_back(uint8_t(v));
      v >>= 8;
    }
  };
  put(c.msPerMl, 4);
  put(uint16_t(c.utcOffset), 2);
  put(c.calibrated, 1);
  put(c.paused, 1);
  put(c.manualEmpty, 1);
  put(c.lastUpdate, 4);
  for (const auto& p : c.plants) {
    for (char ch : p.name) put(uint8_t(ch), 1);
    put(p.open, 2);
    put(p.closed, 2);
    put(p.configured, 1);
  }
  for (const auto& r : c.rules) {
    put(r.used, 1);
    put(r.enabled, 1);
    put(r.plant, 1);
    put(r.days, 1);
    put(r.minute, 2);
    put(r.ml, 2);
    put(uint64_t(r.lastMinute), 8);
  }
  put(crc(b.data(), b.size()), 4);
  return b;
}
bool decode(const std::vector<uint8_t>& b, Config& out) {
  if (b.size() < 8 || b[0] != 'W' || b[1] != 'T' || b[2] != 'R' || b[3] != 1) return false;
  uint32_t saved = 0;
  for (int i = 0; i < 4; ++i) saved |= uint32_t(b[b.size() - 4 + i]) << (8 * i);
  if (saved != crc(b.data(), b.size() - 4)) return false;
  size_t at = 4;
  bool ok = true;
  auto get = [&](unsigned n) {
    uint64_t v = 0;
    if (at + n > b.size() - 4) {
      ok = false;
      return v;
    }
    for (unsigned i = 0; i < n; ++i) v |= uint64_t(b[at++]) << (8 * i);
    return v;
  };
  auto boolean = [&]() {
    auto v = get(1);
    if (v > 1) ok = false;
    return v == 1;
  };
  Config c{};
  c.msPerMl = get(4);
  c.utcOffset = int16_t(get(2));
  c.calibrated = boolean();
  c.paused = boolean();
  c.manualEmpty = boolean();
  c.lastUpdate = get(4);
  for (auto& p : c.plants) {
    for (char& ch : p.name) ch = char(get(1));
    p.open = get(2);
    p.closed = get(2);
    p.configured = boolean();
  }
  for (auto& r : c.rules) {
    r.used = boolean();
    r.enabled = boolean();
    r.plant = get(1);
    r.days = get(1);
    r.minute = get(2);
    r.ml = get(2);
    r.lastMinute = int64_t(get(8));
  }
  if (!ok || at != b.size() - 4 || !valid(c)) return false;
  out = c;
  return true;
}
Engine::Engine(Hardware& h, Store& s, Config c, unsigned channels, bool live)
    : channels_(channels), live_(live), hw_(h), store_(s), cfg_(c) {}
void Engine::setPump(bool on) {
  hw_.pump(on);
  pump_ = on;
}
void Engine::boot() {
  setPump(false);
  hw_.off();
  queue_.clear();
  active_ = false;
  phase_ = Phase::Idle;
  if (!valid(cfg_)) fail("Повреждены настройки");
  if (empty()) notify("Вода закончилась. Полив заблокирован до заполнения ёмкости.", true);
}
void Engine::notify(std::string s, bool urgent) {
  if (notices_.size() >= 32) {
    auto it = std::find_if(notices_.begin(), notices_.end(), [](const Notice& n) { return !n.urgent; });
    if (it != notices_.end())
      notices_.erase(it);
    else
      notices_.pop_back();
  }
  if (urgent)
    notices_.push_front({std::move(s), true, ++nextNotice_});
  else
    notices_.push_back({std::move(s), false, ++nextNotice_});
}
void Engine::acknowledgeNotice(uint64_t id) {
  if (!id) {
    if (!notices_.empty()) notices_.pop_front();
    return;
  }
  auto it = std::find_if(notices_.begin(), notices_.end(), [&](const Notice& n) { return n.id == id; });
  if (it != notices_.end()) notices_.erase(it);
}
void Engine::fail(const std::string& reason) {
  setPump(false);
  hw_.off();
  fault_ = true;
  phase_ = Phase::Fault;
  queue_.clear();
  active_ = false;
  notify("Аварийная остановка: " + reason, true);
}
bool Engine::commit(const Config& c) {
  if (!valid(c)) return false;
  if (c.manualEmpty && !empty()) stop("Вода закончилась");
  if (c.paused && !cfg_.paused) stop("Поливы приостановлены");
  if (pump_) {
    cfg_ = c;
    dirty_ = true;
    return true;
  }
  if (!store_.save(c)) {
    fail("ошибка памяти, полив заблокирован");
    return false;
  }
  dirty_ = false;
  bool becameEmpty = c.manualEmpty && !cfg_.manualEmpty;
  bool filled = !c.manualEmpty && cfg_.manualEmpty;
  cfg_ = c;
  if (becameEmpty)
    notify("Вода закончилась. Насос остановлен, очередь отменена. Заполни ёмкость и отправь /tank full.",
           true);
  if (filled && !empty()) notify("Ёмкость заполнена. Новые поливы разрешены; отменённые не повторяются.");
  return true;
}
bool Engine::recordUpdate(uint32_t id) {
  if (!id) return true;
  if (id <= cfg_.lastUpdate) return false;
  auto c = cfg_;
  c.lastUpdate = id;
  return commit(c);
}
bool Engine::empty() const { return cfg_.manualEmpty || sensorEmpty_; }
void Engine::sensorEmpty(bool value) {
  bool was = empty();
  sensorEmpty_ = value;
  if (!was && empty()) {
    stop("Вода закончилась");
    notify("Вода закончилась. Насос остановлен, очередь отменена.", true);
  } else if (was && !empty())
    notify("Датчик: вода снова есть. Новые поливы разрешены.");
}
bool Engine::enqueue(unsigned plant, unsigned ml, int64_t epoch) {
  if (queue_.size() >= QUEUE_LIMIT) return false;
  queue_.push_back({uint8_t(plant - 1), uint16_t(ml), uint32_t(uint64_t(ml) * cfg_.msPerMl), epoch});
  return true;
}
std::string Engine::water(unsigned plant, unsigned ml, uint32_t id, int64_t epoch) {
  if (plant < 1 || plant > PLANTS) return "Номер растения: 1–5.";
  if (exclusive()) return "Идёт ручной цикл.";
  if (!readyForPump()) return "Настрой все подключённые клапаны.";
  if (needsCalibration()) return "Сначала измерь расход.";
  if (!available(plant - 1)) return "Сначала настрой клапан этого растения: /valve N OPEN CLOSE.";
  if (!ml || ml > 500 || uint64_t(ml) * cfg_.msPerMl > MAX_RUN_MS)
    return "Объём 1–500 мл, время не больше 300 секунд.";
  if (fault_) return "Полив заблокирован из-за ошибки оборудования или памяти.";
  if (cfg_.paused) return "Поливы на паузе. /resume";
  if (empty()) return "Вода закончилась. Полив заблокирован.";
  if (queue_.size() >= QUEUE_LIMIT) return "Очередь заполнена.";
  if (id && id <= cfg_.lastUpdate) return "Эта команда уже обработана.";
  if (!recordUpdate(id)) return "Ошибка памяти: полив не запущен.";
  enqueue(plant, ml, epoch);
  return "Добавлено в очередь: " + std::string(cfg_.plants[plant - 1].name) + ", " + std::to_string(ml) +
         " мл (" + std::to_string(uint64_t(ml) * cfg_.msPerMl / 1000) + " с" +
         (cfg_.calibrated ? ")." : "; расход пока расчётный).");
}
std::string Engine::manual(unsigned plant, Mode mode, unsigned amount, uint32_t id) {
  if (mode != Mode::ValveTest && !readyForPump()) return "Настрой все подключённые клапаны.";
  if (!available(plant - 1) || fault_ || empty() || cfg_.paused)
    return "Запуск заблокирован. Проверь состояние блока.";
  if (phase_ != Phase::Idle || !queue_.empty()) return "Контроллер занят.";
  if (!amount || mode == Mode::Volume || amount > (mode == Mode::Measure ? 5000u : MAX_RUN_MS / 1000))
    return "Вне диапазона.";
  if (!recordUpdate(id)) return "Повтор команды или ошибка памяти.";
  uint32_t duration = mode == Mode::Measure ? MEASURE_LIMIT : amount * 1000;
  queue_.push_back({uint8_t(plant - 1), uint16_t(mode == Mode::Measure ? amount : 0), duration, 0, mode});
  return {};
}
uint32_t Engine::measureStop(uint32_t now) {
  if (!exclusive()) return 0;
  uint32_t duration = phase_ == Phase::Pumping && job_.mode == Mode::Measure ? now - since_ : 0;
  now_ = now;
  stop(duration && duration < MEASURE_LIMIT ? "Замер завершён" : "Замер отменён");
  return duration < MEASURE_LIMIT ? duration : 0;
}
bool Engine::beginTune(unsigned plant, uint32_t now) {
  if (phase_ != Phase::Idle || fault_ || pump_ || !queue_.empty() || !available(plant - 1)) return false;
  setPump(false);
  job_ = {uint8_t(plant - 1), 0, 0, 0, Mode::ValveTest};
  draft_ = cfg_.plants[job_.plant];
  moved_ = tuningClosed_ = false;
  phase_ = Phase::Tuning;
  since_ = now;
  return true;
}
bool Engine::previewTune(bool closed, int delta) {
  if (phase_ != Phase::Tuning || pump_ || delta < -100 || delta > 100) return false;
  auto& position = closed ? draft_.closed : draft_.open;
  int next = position + delta;
  if (next < 1000 || next > 2000) return false;
  if (!hw_.servo(job_.plant, next)) {
    fail("Ошибка PCA9685 при настройке");
    return false;
  }
  position = next;
  tuningClosed_ = closed;
  moved_ = true;
  return true;
}
bool Engine::endTune(bool save, uint32_t now, uint32_t id) {
  if (phase_ != Phase::Tuning) return false;
  if (save) {
    if (draft_.open == draft_.closed || (id && id <= cfg_.lastUpdate)) return false;
    auto next = cfg_;
    next.plants[job_.plant] = draft_;
    if (id) next.lastUpdate = id;
    if (!commit(next)) return false;
  }
  if (!moved_) {
    phase_ = Phase::Idle;
    return true;
  }
  active_ = true;
  now_ = now;
  finish(save ? "Настройка сохранена" : "Возврат к сохранённому открытию");
  return true;
}
void Engine::stop(const std::string& why) {
  queue_.clear();
  setPump(false);
  if (phase_ == Phase::Releasing) return;
  if (phase_ == Phase::Tuning && moved_) active_ = true;
  if (active_ && phase_ != Phase::Fault) {
    completion_ = why;
    phase_ = Phase::Draining;
    since_ = now_;
  } else {
    hw_.off();
    if (!fault_) phase_ = Phase::Idle;
  }
}
bool Engine::readyForPump() const {
  for (unsigned p = 0; p < channels_; ++p)
    if (!available(p)) return false;
  return true;
}
// Move one servo at a time. Only the selected valve moves in a bench test.
void Engine::releaseNext() {
  while (prepare_ < PLANTS) {
    const unsigned p = prepare_++;
    if (!available(p) || (job_.mode == Mode::ValveTest && p != job_.plant)) continue;
    if (!hw_.servo(p, cfg_.plants[p].open)) {
      fail("Не удалось открыть клапан после остановки");
      return;
    }
    since_ = now_;
    return;
  }
  hw_.off();
  active_ = false;
  phase_ = Phase::Idle;
  notify(completion_ + ": " + std::string(cfg_.plants[job_.plant].name) + ".");
}
void Engine::prepare() {
  if (job_.mode == Mode::ValveTest) {
    if (!hw_.servo(job_.plant, cfg_.plants[job_.plant].closed)) {
      fail("клапан не отвечает");
      return;
    }
    phase_ = Phase::Preparing;
    since_ = now_;
    return;
  }
  while (prepare_ < PLANTS) {
    unsigned p = prepare_++;
    if (p == job_.plant || !available(p)) continue;
    if (!hw_.servo(p, cfg_.plants[p].closed)) {
      fail("клапан не отвечает");
      return;
    }
    since_ = now_;
    return;
  }
  if (!hw_.servo(job_.plant, cfg_.plants[job_.plant].open)) {
    fail("клапан не отвечает");
    return;
  }
  phase_ = Phase::Opening;
  since_ = now_;
}
void Engine::finish(const std::string& why) {
  setPump(false);
  completion_ = why;
  phase_ = Phase::Draining;
  since_ = now_;
}
void Engine::schedules(int64_t epoch) {
  if (epoch < 1704067200 || epoch > 4102444800LL) return;
  int64_t minute = (epoch + int64_t(cfg_.utcOffset) * 60) / 60;
  int dayMinute = int(minute % 1440);
  int weekday = int((minute / 1440 + 3) % 7);
  for (unsigned i = 0; i < RULES; ++i) {
    const auto& r = cfg_.rules[i];
    if (!r.used || !r.enabled || r.minute != dayMinute || !(r.days & (1 << weekday)) ||
        minute <= r.lastMinute)
      continue;
    auto c = cfg_;
    c.rules[i].lastMinute = minute;
    if (!commit(c)) return;
    if (cfg_.paused || empty() || fault_) {
      if (empty()) notify("Полив по расписанию пропущен: нет воды.");
      continue;
    }
    if (exclusive() || needsCalibration()) {
      notify("По графику пропущено — ручной цикл или нет калибровки.");
      continue;
    }
    if (!readyForPump() || !available(r.plant) || !enqueue(r.plant + 1, r.ml, epoch))
      notify("Полив по расписанию пропущен: клапан не настроен или очередь заполнена.");
  }
}
void Engine::tick(uint32_t now, int64_t epoch) {
  now_ = now;
  if (fault_) return;
  if (phase_ == Phase::Pumping && uint32_t(now - since_) >= job_.duration)
    finish(job_.mode == Mode::Measure ? "Лимит 60 с. Замер отменён" : "Полив завершён");
  if (!pump_ && dirty_) {
    if (!commit(cfg_)) return;
  }
  schedules(epoch);
  if (fault_) return;
  // The PCA9685 repeats the pulse until explicitly changed. No idle timeout while tuning.
  if (phase_ == Phase::Tuning) return;
  if (phase_ == Phase::Idle) {
    if (queue_.empty() || cfg_.paused || empty()) return;
    job_ = queue_.front();
    queue_.pop_front();
    if (job_.enqueuedAt && epoch > job_.enqueuedAt + 1800) {
      notify("Полив отменён: более 30 минут в очереди.");
      return;
    }
    if (!available(job_.plant) || (job_.mode != Mode::ValveTest && !readyForPump())) {
      notify("Полив отменён. Проверь настройки клапанов.");
      return;
    }
    active_ = true;
    prepare_ = 0;
    completion_ = "Полив завершён";
    setPump(false);
    phase_ = Phase::Preparing;
    since_ = now;
    prepare();
    return;
  }
  switch (phase_) {
    case Phase::Preparing:
      if (uint32_t(now - since_) >= SETTLE_MS) {
        if (job_.mode == Mode::ValveTest)
          finish("Проверка клапана завершена");
        else
          prepare();
      }
      break;
    case Phase::Opening:
      if (uint32_t(now - since_) >= SETTLE_MS) {
        if (empty() || cfg_.paused) {
          finish("Полив отменён");
          break;
        }
        setPump(true);
        phase_ = Phase::Pumping;
        since_ = now;
        if (job_.mode == Mode::Volume)
          notify("Полив: " + std::string(cfg_.plants[job_.plant].name) + ", " + std::to_string(job_.ml) +
                 " мл.");
      }
      break;
    case Phase::Draining:
      if (uint32_t(now - since_) >= DRAIN_MS) {
        phase_ = Phase::Releasing;
        prepare_ = 0;
        releaseNext();
      }
      break;
    case Phase::Releasing:
      if (uint32_t(now - since_) >= SETTLE_MS) releaseNext();
      break;
    default:
      break;
  }
}
}  // namespace watering
