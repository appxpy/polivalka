#include "../firmware/polivalka/core.h"
#include <cassert>
using namespace watering;

struct Rig : Hardware, Store {
  bool running = false, disabled = false;
  int bad = -1;
  std::array<int,5> pos{};
  void pump(bool on) override {
    if (on) {
      for (int i=0;i<5;i++) assert(pos[i] == (i==2 ? 1500 : 1920));
    }
    running = on;
  }
  bool servo(uint8_t i, uint16_t us) override {
    assert(!running);
    if (i == bad) return false;
    pos[i] = us;
    disabled = false;
    return true;
  }
  bool save(const Config&) override {return true;}
  void off() override {assert(!running); disabled = true;}
};
int main(){
  Config c=defaults();
  for(auto& p:c.plants) p=c.plants[0];
  for(int scenario=0;scenario<4;scenario++){
    Rig r;
    Engine e(r,r,c,5);
    e.boot();
    assert(e.manual(3,Mode::Timed,1,0).empty());
    if(scenario==3) r.bad=1;
    for(int t=0;t<=2500;t+=500)e.tick(t);
    if(scenario==3){assert(!r.running && e.phase()==Phase::Fault); continue;}
    assert(r.running);
    if(scenario==1)e.stop();
    if(scenario==2)e.sensorEmpty(true);
    if(!scenario)e.tick(3500);
    assert(!r.running && !r.disabled);
    for(int t=3700;t<=6700;t+=500)e.tick(t);
    assert(r.disabled && e.phase()==Phase::Idle);
    for(int us:r.pos)assert(us==1500);
  }
  Rig r;
  Engine e(r,r,defaults(),5);
  e.boot();
  assert(!e.manual(1,Mode::Timed,1,0).empty());
  assert(e.beginTune(1,0) && e.previewTune(true,0));
  e.tick(100000);
  assert(!r.disabled && r.pos[0]==1920);
  e.stop();
  e.tick(100200);
  e.tick(100700);
  assert(r.pos[0]==1500 && r.disabled);
}
