#pragma once
#include <array>
#include <cstdint>
#include <deque>
#include <string>
#include <vector>
namespace watering {
constexpr unsigned PLANTS = 5, RULES = 16, QUEUE_LIMIT = 8;
constexpr uint32_t MAX_RUN_MS = 300000, SETTLE_MS = 500, DRAIN_MS = 200;
struct Plant {
  char name[48]{};
  uint16_t open = 1500, closed = 0;
  bool configured = false;
};
struct Rule {
  bool used = false, enabled = true;
  uint8_t plant = 0, days = 127;
  uint16_t minute = 0, ml = 0;
  int64_t lastMinute = -1;
};
struct Config {
  std::array<Plant, PLANTS> plants{};
  std::array<Rule, RULES> rules{};
  uint32_t msPerMl = 500;
  int16_t utcOffset = 180;
  bool calibrated = false, paused = false, manualEmpty = false;
  uint32_t lastUpdate = 0;
};
Config defaults();
bool valid(const Config&);
std::vector<uint8_t> encode(const Config&);
bool decode(const std::vector<uint8_t>&, Config&);
inline bool ownerAllowed(int64_t sender, int64_t chat, int64_t owner) {
  return owner > 0 && sender == owner && chat == owner;
}
struct Hardware {
  virtual ~Hardware() = default;
  virtual void pump(bool) = 0;
  virtual bool servo(uint8_t, uint16_t) = 0;
  virtual void off() = 0;
};
struct Store {
  virtual ~Store() = default;
  virtual bool save(const Config&) = 0;
};
constexpr uint32_t MEASURE_LIMIT = 60000;
enum class Mode { Volume, Timed, Measure, ValveTest };
struct Job {
  uint8_t plant = 0;
  uint16_t ml = 0;
  uint32_t duration = 0;
  int64_t enqueuedAt = 0;
  Mode mode = Mode::Volume;
};
struct Notice {
  std::string text;
  bool urgent = false;
  uint64_t id = 0;
};
enum class Phase { Idle, Preparing, Opening, Pumping, Draining, Releasing, Fault, Tuning };
class Engine {
 public:
  Engine(Hardware&, Store&, Config = defaults(), unsigned channels = PLANTS, bool live = false);
  bool available(unsigned p) const { return p < channels_ && p < PLANTS && cfg_.plants[p].configured; }
  bool needsCalibration() const { return live_ && !cfg_.calibrated; }
  bool exclusive() const {
    return phase_ == Phase::Tuning || (active_ && job_.mode != Mode::Volume) ||
           (!queue_.empty() && queue_.front().mode != Mode::Volume);
  }
  std::string manual(unsigned plant, Mode mode, unsigned amount, uint32_t id);
  uint32_t measureStop(uint32_t now);

  bool beginTune(unsigned plant, uint32_t now);
  bool previewTune(bool closed, int delta);
  bool tuningClosed() const { return tuningClosed_; }
  bool holdingValve() const { return phase_ == Phase::Tuning && moved_; }
  bool endTune(bool save, uint32_t now, uint32_t id = 0);
  const Plant& draft() const { return draft_; }
  void boot();
  void tick(uint32_t now, int64_t epoch = 0);
  std::string water(unsigned plant, unsigned ml, uint32_t update = 0, int64_t epoch = 0);
  bool commit(const Config&);
  bool recordUpdate(uint32_t);
  void stop(const std::string& reason = "Остановлено");
  void sensorEmpty(bool);
  bool empty() const;
  bool faulted() const { return fault_; }
  const Config& config() const { return cfg_; }
  Phase phase() const { return phase_; }
  size_t queued() const { return queue_.size(); }
  bool pumpActive() const { return pump_; }
  uint32_t remainingMs() const {
    return pump_ && now_ - since_ < job_.duration ? job_.duration - (now_ - since_) : 0;
  }
  const Job& active() const { return job_; }
  const Notice* notice() const { return notices_.empty() ? nullptr : &notices_.front(); }
  void acknowledgeNotice(uint64_t id = 0);
  void notify(std::string, bool urgent = false);

 private:
  unsigned channels_;
  bool live_;
  Hardware& hw_;
  Store& store_;
  Config cfg_;
  Phase phase_ = Phase::Idle;
  std::deque<Job> queue_;
  std::deque<Notice> notices_;
  Job job_{};
  bool active_ = false, pump_ = false, fault_ = false, sensorEmpty_ = false, dirty_ = false;
  Plant draft_{};
  bool moved_ = false, tuningClosed_ = false;
  unsigned prepare_ = 0;
  uint32_t now_ = 0, since_ = 0;
  std::string completion_;
  uint64_t nextNotice_ = 0;
  void setPump(bool);
  void fail(const std::string&);
  void prepare();
  void releaseNext();
  bool readyForPump() const;
  void finish(const std::string&);
  void schedules(int64_t);
  bool enqueue(unsigned, unsigned, int64_t);
};
std::string execute(Engine&, const std::string&, uint32_t update = 0, int64_t epoch = 0);
std::string status(const Engine&);
std::string help();
}  // namespace watering
