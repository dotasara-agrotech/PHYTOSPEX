#pragma once
#include <Arduino.h>

// Signed over-the-air firmware update.
//
// The device is offline (it IS the SoftAP), so the app relays a signed image to
// POST /api/ota with the manifest in headers. We verify, in this order, that:
//   1. the version is strictly newer than FW_VERSION (unless OTA_ALLOW_DOWNGRADE),
//   2. the streamed bytes hash to the manifest SHA-256, and
//   3. an ECDSA P-256 signature over that hash verifies against OTA_PUBLIC_KEY_PEM.
// Only then do we commit the new image and reboot. Same scheme as the portal +
// scripts/sign_firmware.js — a tampered or unsigned image can never be flashed.
namespace Ota {

    struct Result {
        bool ok = false;
        String error;    // machine code: "not_newer" | "sha_mismatch" | "bad_signature" | "flash" | "disabled" | "busy"
        String message;  // human-readable
    };

    // Prepare an update: validate the manifest headers + open the OTA partition.
    // contentLen is the image size (Content-Length). Call write() with the body.
    Result begin(const String& version, const String& sha256Hex, const String& sigB64, size_t contentLen);

    // Feed a chunk of the image as it streams in. Returns false on a write error.
    bool write(const uint8_t* data, size_t len);

    // Finish: check the hash, verify the signature, and commit. On ok the caller
    // should reply, then reboot into the new image.
    Result finish();

    void abort();
    bool inProgress();

    const char* runningVersion();   // FW_VERSION

    // --- boot confirmation / anti-rollback ---
    // A freshly-flashed image boots pending verification; if it never confirms,
    // the bootloader rolls back to the previous image on the next reset.
    bool pendingVerify();           // running image awaiting confirmation?
    void confirmHealthy();          // mark the running image valid (cancel rollback)
}
