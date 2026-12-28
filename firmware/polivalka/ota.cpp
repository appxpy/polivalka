#include "ota.h"
#include "version.h"
#if POLIVALKA_OTA
#include <Arduino.h>
#include <algorithm>
#include <atomic>
#include <esp_random.h>
#include "transport.h"
#include <WiFi.h>
#include <esp_app_desc.h>
#include <esp_https_server.h>
#include <esp_ota_ops.h>
#include <mbedtls/pk.h>
#include <psa/crypto.h>
#include "ota_credentials.h"

#if !CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE
#error OTA requires a bootloader with rollback support
#endif
// Arduino normally confirms the image before setup(). Wait for real diagnostics.
extern "C" bool verifyRollbackLater() { return true; }

namespace watering {
bool trialBoot() {
  esp_ota_img_states_t state;
  return esp_ota_get_state_partition(esp_ota_get_running_partition(), &state) == ESP_OK &&
         state == ESP_OTA_IMG_PENDING_VERIFY;
}
bool confirmBoot() {
  return esp_ota_mark_app_valid_cancel_rollback() == ESP_OK;
}
void rollbackBoot() {
  Serial.println("OTA: startup failed, rolling back");
  esp_ota_mark_app_invalid_rollback_and_reboot();
}

namespace {
httpd_handle_t server = nullptr;
std::atomic<bool> receiving{false}, finished{false};
WiFiUDP trigger;
constexpr char prefix[] = "polivalka-ota-v1:";
char targetVersion[15]{};
bool requested = false;
uint8_t proofHash[32];

int hexDigit(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}
int readHex(httpd_req_t* req, const char* name, uint8_t* dst, size_t capacity) {
  char text[145];
  size_t n = httpd_req_get_hdr_value_len(req, name);
  if (!n || n % 2 || n >= sizeof(text) || n / 2 > capacity ||
      httpd_req_get_hdr_value_str(req, name, text, sizeof(text)) != ESP_OK) return -1;
  for (size_t i = 0; i < n; i += 2) {
    int a = hexDigit(text[i]), b = hexDigit(text[i + 1]);
    if (a < 0 || b < 0) return -1;
    dst[i / 2] = uint8_t(a * 16 + b);
  }
  return int(n / 2);
}
bool verifySignature(const uint8_t* digest, const uint8_t* sig, size_t n, bool client) {
  mbedtls_pk_context key;
  mbedtls_pk_init(&key);
  const auto* pem = client ? otaClientKey : otaSigningKey;
  size_t len = client ? sizeof(otaClientKey) : sizeof(otaSigningKey);
  bool ok = mbedtls_pk_parse_public_key(&key, pem, len) == 0 &&
            mbedtls_pk_verify(&key, MBEDTLS_MD_SHA256, digest, 32, sig, n) == 0;
  mbedtls_pk_free(&key);
  return ok;
}
bool authorized(httpd_req_t* req) {
  uint8_t proof[72];
  int n = readHex(req, "X-Client-Proof", proof, sizeof(proof));
  return n > 0 && verifySignature(proofHash, proof, n, true);
}
esp_err_t status(httpd_req_t* req) {
  if (!authorized(req)) return httpd_resp_send_err(req, HTTPD_403_FORBIDDEN, "Invalid client");
  char id[65], body[192];
  // The SDK's logging helper truncates the ELF digest to nine characters.
  const auto* desc = esp_app_get_description();
  for (size_t i = 0; i < sizeof(desc->app_elf_sha256); ++i)
    snprintf(id + i * 2, 3, "%02x", desc->app_elf_sha256[i]);
  snprintf(body, sizeof(body), "{\"version\":\"" POLIVALKA_VERSION "\",\"slot\":\"%s\",\"elf\":\"%s\",\"trial\":%s,\"heap\":%u}",
           esp_ota_get_running_partition()->label, id, trialBoot() ? "true" : "false",
           unsigned(ESP.getFreeHeap()));
  httpd_resp_set_type(req, "application/json");
  esp_err_t result = httpd_resp_sendstr(req, body);
  finished = true;
  return result;
}
esp_err_t reject(httpd_req_t* req, const char* code, const char* msg) {
  httpd_resp_set_status(req, code);
  httpd_resp_sendstr(req, msg);
  finished = true;
  return ESP_FAIL; // Close the connection, including any unread request body.
}
bool receiveImage(httpd_req_t* req, const esp_partition_t* target, const uint8_t* expected) {
  psa_hash_operation_t hash = PSA_HASH_OPERATION_INIT;
  if (psa_hash_setup(&hash, PSA_ALG_SHA_256) != PSA_SUCCESS) return false;
  esp_ota_handle_t handle = 0;
  bool ok = esp_ota_begin(target, OTA_WITH_SEQUENTIAL_WRITES, &handle) == ESP_OK;
  size_t left = req->content_len;
  const uint32_t start = millis();
  uint8_t buf[2048], got[32];
  while (ok && left && millis() - start < 120000) {
    int n = httpd_req_recv(req, reinterpret_cast<char*>(buf), std::min(left, sizeof(buf)));
    ok = n > 0 && psa_hash_update(&hash, buf, n) == PSA_SUCCESS &&
         esp_ota_write(handle, buf, n) == ESP_OK;
    if (ok) left -= n;
  }
  size_t len = 0;
  ok = ok && !left && psa_hash_finish(&hash, got, sizeof(got), &len) == PSA_SUCCESS &&
       len == sizeof(got) && !memcmp(got, expected, len);
  psa_hash_abort(&hash);
  if (!ok) {
    if (handle) esp_ota_abort(handle);
    return false;
  }
  return esp_ota_end(handle) == ESP_OK && esp_ota_set_boot_partition(target) == ESP_OK;
}

esp_err_t upload(httpd_req_t* req) {
  if (!authorized(req) || !targetVersion[0]) return reject(req, "403 Forbidden", "Invalid client");
  const auto* target = esp_ota_get_next_update_partition(nullptr);
  if (!target || target == esp_ota_get_running_partition() ||
      req->content_len < 1024 || req->content_len > target->size)
    return reject(req, "400 Bad Request", "Invalid app size or slot");
  uint8_t digest[32], sig[72];
  const int n = readHex(req, "X-Signature", sig, sizeof(sig));
  if (n <= 0 || readHex(req, "X-SHA256", digest, 32) != 32 || !verifySignature(digest, sig, n, false))
    return reject(req, "403 Forbidden", "Invalid signature");
  receiving = true;
  if (!receiveImage(req, target, digest)) {
    receiving = false;
    return reject(req, "422 Unprocessable Content", "Image rejected");
  }
  httpd_resp_sendstr(req, "rebooting");
  delay(400);
  ESP.restart();
  return ESP_OK;
}

bool serve() {
  httpd_ssl_config_t cfg = HTTPD_SSL_CONFIG_DEFAULT();
  cfg.port_secure = 8443;
  cfg.httpd.max_open_sockets = 1;
  cfg.httpd.max_uri_handlers = 2;
  cfg.httpd.task_priority = 2;
  cfg.httpd.stack_size = 14336;
  cfg.httpd.recv_wait_timeout = 6;
  cfg.tls_handshake_timeout_ms = 6000;
  cfg.servercert = otaCert;
  cfg.servercert_len = sizeof(otaCert);
  cfg.prvtkey_pem = otaKey;
  cfg.prvtkey_len = sizeof(otaKey);
  if (httpd_ssl_start(&server, &cfg) != ESP_OK) {
    server = nullptr;
    Serial.println("OTA: listener failed");
    return false;
  }
  httpd_uri_t get{}, post{};
  get.uri = post.uri = "/ota";
  get.method = HTTP_GET;
  get.handler = status;
  post.method = HTTP_POST;
  post.handler = upload;
  if (httpd_register_uri_handler(server, &get) != ESP_OK ||
      httpd_register_uri_handler(server, &post) != ESP_OK) {
    httpd_ssl_stop(server);
    server = nullptr;
    return false;
  }
  Serial.printf("OTA HTTPS heap=%u largest=%u\n", unsigned(ESP.getFreeHeap()),
                unsigned(ESP.getMaxAllocHeap()));
  return true;
}
void reply(const uint8_t* data, size_t n) {
  if (trigger.beginPacket(trigger.remoteIP(), trigger.remotePort())) {
    trigger.write(data, n);
    trigger.endPacket();
  }
}
}  // namespace

bool startUpdateServer() {
  const auto* next = esp_ota_get_next_update_partition(nullptr);
  if (!next || next == esp_ota_get_running_partition() || !trigger.begin(8443)) return false;
  Serial.printf("OTA ready %s:8443 %s heap=%u\n", WiFi.localIP().toString().c_str(),
                esp_ota_get_running_partition()->label, unsigned(ESP.getFreeHeap()));
  return true;
}

// A signed single-use invitation keeps unauthenticated traffic from suspending
// the panel. The ESP32 cannot reliably allocate two concurrent TLS sessions.
void checkUpdateRequest() {
  constexpr int prefixLen = sizeof(prefix) - 1;
  static uint8_t challenge[prefixLen + 14 + 32];
  static size_t challengeLen;
  static uint32_t issued = 0;
  static IPAddress requester;
  int size = trigger.parsePacket();
  if (!size) return;
  uint8_t packet[72];
  if (size > int(sizeof(packet)) || trigger.read(packet, size) != size) {
    trigger.clear();
    return;
  }
  if (size >= prefixLen && size <= prefixLen + 14 && !memcmp(packet, prefix, prefixLen)) {
    if (size > prefixLen) {
      int dots = 0, digits = 0;
      for (int i = prefixLen; i < size; ++i) {
        if (packet[i] == '.' && digits) {
          ++dots;
          digits = 0;
        } else if (packet[i] < '0' || packet[i] > '9' || ++digits > 4) {
          return;
        }
      }
      if (dots != 2 || !digits) return;
    }
    memcpy(challenge, packet, size);
    esp_fill_random(challenge + size, 32);
    challengeLen = size + 32;
    issued = millis();
    requester = trigger.remoteIP();
    reply(challenge, challengeLen);
    return;
  }
  if (size < 64 || !issued || millis() - issued > 10000 || trigger.remoteIP() != requester) return;
  issued = 0;
  uint8_t digest[32];
  size_t len;
  if (psa_hash_compute(PSA_ALG_SHA_256, challenge, challengeLen, digest, sizeof(digest), &len)
        != PSA_SUCCESS || len != sizeof(digest) || !verifySignature(digest, packet, size, true)) return;
  // A separate proof is sent only inside the certificate-verified HTTPS connection.
  challenge[0] = 'P';
  if (psa_hash_compute(PSA_ALG_SHA_256, challenge, challengeLen, proofHash, sizeof(proofHash), &len)
        != PSA_SUCCESS || len != sizeof(proofHash)) return;
  if (!reserveUpdate()) {
    reply((const uint8_t*)"busy", 4);
    return;
  }
  const size_t n = challengeLen - 32 - prefixLen;
  memcpy(targetVersion, challenge + prefixLen, n);
  targetVersion[n] = 0;
  requested = true;
}

const char* updateTarget() { return targetVersion; }

// The last regular heartbeat publishes the target version before TLS switches.
void servePendingUpdate() {
  if (!requested) return;
  requested = false;
  closeSocket();
  receiving = false;
  finished = false;
  if (serve()) {
    reply((const uint8_t*)"ready", 5);
    uint32_t start = millis();
    while (!finished && (receiving || millis() - start < 12000)) delay(50);
    httpd_ssl_stop(server);
    server = nullptr;
  } else {
    reply((const uint8_t*)"error", 5);
  }
  targetVersion[0] = 0;
  releaseUpdate();
}
}  // namespace watering
#endif
