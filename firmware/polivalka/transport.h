#pragma once
#include <Arduino.h>
namespace watering {
void startNetwork();
bool networkReady();
bool connectSocket();
void closeSocket();
bool exchangeFrame(const String& data, String& reply);
}  // namespace watering
