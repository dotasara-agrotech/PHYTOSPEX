#include "BleProvisioning.h"
#include "config.h"

#if BLE_PROVISIONING

#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLESecurity.h>

namespace BleProvisioning {

void begin(const String& deviceName, const String& identityJson, const String& apPassphrase) {
    BLEDevice::init(deviceName.c_str());

    // Require an encrypted, bonded link before the passphrase characteristic can
    // be read. The device has no display/keypad, so this is "just works" pairing
    // (encrypted, unauthenticated) — enough to defeat a passive sniffer; a passer
    // must be physically present and actively MITM during the one-time pairing.
    BLESecurity* security = new BLESecurity();
    security->setAuthenticationMode(ESP_LE_AUTH_REQ_SC_BOND);
    security->setCapability(ESP_IO_CAP_NONE);
    security->setInitEncryptionKey(ESP_BLE_ENC_KEY_MASK | ESP_BLE_ID_KEY_MASK);

    BLEServer* server = BLEDevice::createServer();
    BLEService* service = server->createService(BLE_SVC_UUID);

    // Identity — plaintext read (nothing secret: serial, model, hwRev, fw, apSsid).
    BLECharacteristic* info = service->createCharacteristic(
        BLE_CHR_INFO, BLECharacteristic::PROPERTY_READ);
    info->setValue(identityJson.c_str());

    // AP passphrase — read only over an encrypted link.
    BLECharacteristic* pass = service->createCharacteristic(
        BLE_CHR_PASS, BLECharacteristic::PROPERTY_READ);
    pass->setAccessPermissions(ESP_GATT_PERM_READ_ENCRYPTED);
    pass->setValue(apPassphrase.c_str());

    service->start();

    BLEAdvertising* adv = BLEDevice::getAdvertising();
    adv->addServiceUUID(BLE_SVC_UUID);
    adv->setScanResponse(true);
    adv->setMinPreferred(0x06);  // helps iOS discovery
    BLEDevice::startAdvertising();
}

}  // namespace BleProvisioning

#else  // BLE_PROVISIONING == 0

namespace BleProvisioning {
void begin(const String&, const String&, const String&) {}
}

#endif
