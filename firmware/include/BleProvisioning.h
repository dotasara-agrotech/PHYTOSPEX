#pragma once
#include <Arduino.h>

// BLE provisioning: a frictionless alternative to the QR-label + WiFi-picker
// first-connect. The unit advertises a small GATT service (name = AP SSID); the
// app connects, reads the identity, and reads the per-device AP passphrase over
// an ENCRYPTED (bonded) link — then joins the device WiFi automatically. The AP
// and the HTTP/WS API are unchanged; BLE only hands over the credentials.
//
// The passphrase characteristic requires an encrypted link (ESP32 "just works"
// bonding) so it isn't readable by a passive sniffer. See docs/SECURITY_HARDENING.
namespace BleProvisioning {

    // Start advertising. deviceName is the BLE advertised name (the AP SSID);
    // identityJson is served plaintext; apPassphrase is served encrypted-only.
    // No-op when BLE_PROVISIONING == 0.
    void begin(const String& deviceName, const String& identityJson, const String& apPassphrase);
}
