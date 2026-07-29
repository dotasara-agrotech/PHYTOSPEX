#include "Ota.h"
#include "config.h"
#include <Update.h>
#include <mbedtls/sha256.h>
#include <mbedtls/pk.h>
#include <mbedtls/base64.h>
#include "esp_ota_ops.h"
#include <string.h>

namespace Ota {
namespace {
    bool gActive = false;
    mbedtls_sha256_context gSha;
    uint8_t gExpected[32];
    uint8_t gSig[96];        // ECDSA P-256 DER signature is ~70–72 bytes
    size_t  gSigLen = 0;
    String  gVersion;

    // Compare "X.Y.Z": returns >0 if a>b, <0 if a<b, 0 if equal.
    int semverCmp(const char* a, const char* b) {
        int av[3] = {0, 0, 0}, bv[3] = {0, 0, 0};
        sscanf(a, "%d.%d.%d", &av[0], &av[1], &av[2]);
        sscanf(b, "%d.%d.%d", &bv[0], &bv[1], &bv[2]);
        for (int i = 0; i < 3; i++) if (av[i] != bv[i]) return av[i] < bv[i] ? -1 : 1;
        return 0;
    }

    // 64 hex chars → 32 bytes; false if malformed.
    bool hexTo32(const String& hex, uint8_t out[32]) {
        if (hex.length() != 64) return false;
        auto nib = [](char c) -> int {
            if (c >= '0' && c <= '9') return c - '0';
            if (c >= 'a' && c <= 'f') return c - 'a' + 10;
            if (c >= 'A' && c <= 'F') return c - 'A' + 10;
            return -1;
        };
        for (int i = 0; i < 32; i++) {
            int hi = nib(hex[i * 2]), lo = nib(hex[i * 2 + 1]);
            if (hi < 0 || lo < 0) return false;
            out[i] = (uint8_t)((hi << 4) | lo);
        }
        return true;
    }

    Result fail(const char* err, const char* msg) {
        Ota::abort();
        Result r;
        r.ok = false;
        r.error = err;
        r.message = msg;
        return r;
    }
}  // namespace

Result begin(const String& version, const String& sha256Hex, const String& sigB64, size_t contentLen) {
#if !OTA_ENABLED
    Result r; r.error = "disabled"; r.message = "OTA is disabled in this build."; return r;
#else
    if (gActive) { Result r; r.error = "busy"; r.message = "An update is already in progress."; return r; }

    // 1) version must be strictly newer than what's running
    if (!OTA_ALLOW_DOWNGRADE && semverCmp(version.c_str(), FW_VERSION) <= 0) {
        Result r; r.error = "not_newer";
        r.message = String("Image v") + version + " is not newer than v" + FW_VERSION + ".";
        return r;
    }
    // 2) decode the expected hash and the signature up front
    if (!hexTo32(sha256Hex, gExpected)) return fail("bad_request", "Malformed sha256.");
    size_t olen = 0;
    if (mbedtls_base64_decode(gSig, sizeof(gSig), &olen,
                              (const unsigned char*)sigB64.c_str(), sigB64.length()) != 0 || olen == 0)
        return fail("bad_request", "Malformed signature.");
    gSigLen = olen;

    // open the inactive OTA partition
    if (!Update.begin(contentLen)) return fail("flash", Update.errorString());
    mbedtls_sha256_init(&gSha);
    mbedtls_sha256_starts(&gSha, 0);  // 0 ⇒ SHA-256 (not SHA-224)
    gVersion = version;
    gActive = true;
    Result r; r.ok = true; return r;
#endif
}

bool write(const uint8_t* data, size_t len) {
    if (!gActive) return false;
    mbedtls_sha256_update(&gSha, data, len);
    return Update.write(const_cast<uint8_t*>(data), len) == len;
}

Result finish() {
    if (!gActive) return fail("flash", "No update in progress.");

    uint8_t got[32];
    mbedtls_sha256_finish(&gSha, got);
    mbedtls_sha256_free(&gSha);

    // The streamed bytes must hash to the manifest value…
    if (memcmp(got, gExpected, 32) != 0)
        return fail("sha_mismatch", "Image hash did not match the manifest.");

    // …and the signature over that hash must verify against the release key.
    mbedtls_pk_context pk;
    mbedtls_pk_init(&pk);
    int prc = mbedtls_pk_parse_public_key(&pk, (const unsigned char*)OTA_PUBLIC_KEY_PEM,
                                          strlen(OTA_PUBLIC_KEY_PEM) + 1);
    if (prc != 0) { mbedtls_pk_free(&pk); return fail("bad_signature", "Bad public key."); }
    int vrc = mbedtls_pk_verify(&pk, MBEDTLS_MD_SHA256, got, 32, gSig, gSigLen);
    mbedtls_pk_free(&pk);
    if (vrc != 0) return fail("bad_signature", "Signature did not verify — refusing to flash.");

    // commit: finalize the write and set the new image as the boot partition
    if (!Update.end(true)) return fail("flash", Update.errorString());
    gActive = false;
    Result r; r.ok = true; r.message = String("Flashed v") + gVersion; return r;
}

void abort() {
    if (gActive) { Update.abort(); mbedtls_sha256_free(&gSha); }
    gActive = false;
    gSigLen = 0;
}

bool inProgress() { return gActive; }
const char* runningVersion() { return FW_VERSION; }

bool pendingVerify() {
    const esp_partition_t* running = esp_ota_get_running_partition();
    esp_ota_img_states_t st;
    if (running && esp_ota_get_state_partition(running, &st) == ESP_OK)
        return st == ESP_OTA_IMG_PENDING_VERIFY;
    return false;
}

void confirmHealthy() {
    // Harmless no-op if bootloader rollback isn't enabled; cancels the pending
    // rollback when it is (see docs — full anti-rollback needs the rollback
    // sdkconfig / secure boot from the later Phase-C items).
    esp_ota_mark_app_valid_cancel_rollback();
}

}  // namespace Ota
