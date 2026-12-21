#include "../firmware/polivalka/link.h"
#include <cassert>
int main() {
  LinkRecovery link;
  using L = LinkRecovery;
  uint32_t start = UINT32_MAX - 6000;
  assert(link.check(false, start) == L::Wait);
  assert(link.check(false, start + 7999) == L::Wait);
  assert(link.check(false, start + 8000) == L::Rejoin);
  assert(link.check(false, start + 22999) == L::Wait);
  assert(link.check(false, start + 23000) == L::RestartRadio);
  assert(link.check(false, start + 31000) == L::Rejoin);
  assert(link.check(true, start + 31001) == L::Wait);
  assert(link.check(false, start + 50000) == L::Wait);
  assert(link.check(false, start + 58000) == L::Rejoin);
}
