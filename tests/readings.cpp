#include <cassert>
#include "../firmware/polivalka/readings.h"
using namespace watering;
int main() {
  static_assert(queueCapacity == 2160);
  static_assert(sizeof(ReadingBuffer<queueCapacity>) <= 44 * 1024);
  assert(Reading{1}.at() == 10000);
  Reading r;
  assert(r.humidity == -1 && r.soil[0] == -1 && r.soil[4] == -1);
  uint8_t frame[] = {0x66,0xf4,0xc8,0x4e,0x19,0xae};
  assert(decodeAir(frame, r) && r.temperature == 2538 && r.humidity == 3213);
  frame[0] ^= 1;
  assert(!decodeAir(frame, r));
  frame[0] ^= 1;
  frame[5] ^= 1;
  assert(!decodeAir(frame, r));
  ReadingBuffer<2> q;
  assert(!q.peek(r));
  r.slot = 174000000;
  q.push(r);
  ++r.slot;
  q.push(r);
  q.acknowledge(r.at());
  assert(q.peek(r) && r.at() == 1740000000000LL);
  q.push(Reading{174000002});
  q.acknowledge(r.at());
  assert(q.peek(r) && r.slot == 174000001);
  q.acknowledge(r.at());
  q.acknowledge(r.at());
  assert(q.peek(r) && r.slot == 174000002);
  q.acknowledge(r.at());
  assert(!q.peek(r));
}
