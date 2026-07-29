# PHYTOSPEX — Firmware Security Hardening (Phase C)

How to lock down a production ESP32‑S3 unit: **Secure Boot v2**, **Flash
Encryption**, and **anti‑rollback**, and how they relate to the app‑level
**signed OTA** already implemented.

> ⚠️ **eFuse burns are permanent and one‑way.** They cannot be scripted from this
> repo or undone. Do them by hand on a *sacrificial* board first, then on the EOL
> line. This document is the procedure; it does not perform any of it.

## What each layer protects

| Layer | Protects against | Root of trust |
|------|------------------|---------------|
| **App‑level OTA signing** (ECDSA P‑256, done ✅) | A tampered/forged image being *flashed* over the AP | The `OTA_PUBLIC_KEY_PEM` in `config.h`; private key offline |
| **Secure Boot v2** (RSA‑3072) | Any unsigned/modified bootloader or app *booting* | eFuse‑burned public‑key digest |
| **Flash Encryption** (AES‑256‑XTS) | Reading secrets off the flash (dumped chip): WiFi creds, bonded BLE keys, factory salt | eFuse‑burned flash key (unreadable) |
| **Anti‑rollback** | Downgrading to an older, vulnerable signed image | eFuse secure‑version counter |

They're complementary: OTA signing is our software gate *before* writing the
partition (works today, no eFuses); Secure Boot is the hardware gate *at boot*.
Ship both.

## 1. Anti‑rollback (makes the OTA rollback in `Ota.cpp` real)

`Ota::pendingVerify()` / `Ota::confirmHealthy()` already call the ESP‑IDF rollback
APIs, but they only *do* something when the bootloader is built with rollback on.
Enable in the IDF `sdkconfig`:

```
CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE=y
CONFIG_APP_ANTI_ROLLBACK=y
CONFIG_APP_SECURE_VERSION=1        # bump on each security release
```

Then a freshly‑flashed image boots `PENDING_VERIFY`; `main.cpp` confirms it only
if the optics self‑check passes, else the bootloader restores the previous image
on the next reset. `CONFIG_APP_ANTI_ROLLBACK` also refuses images with a lower
`secure_version` at boot — a hardware backstop under our app‑level "must be
strictly newer" check (`OTA_ALLOW_DOWNGRADE 0`).

## 2. Secure Boot v2 (RSA‑3072)

Signs the second‑stage bootloader + app; the SoC boots only images signed by the
private key whose *digest* is burned into eFuse `BLOCK_KEY`.

```bash
# One-time, offline: generate the signing key (KEEP OFFLINE / in an HSM).
espsecure.py generate_signing_key --version 2 secure_boot_signing_key.pem
```
`sdkconfig`:
```
CONFIG_SECURE_BOOT=y
CONFIG_SECURE_BOOT_V2_ENABLED=y
CONFIG_SECURE_SIGNED_APPS_RSA_SCHEME=y
CONFIG_SECURE_BOOT_SIGNING_KEY="secure_boot_signing_key.pem"
```
On first secure boot the bootloader burns the key digest; thereafter only signed
images boot. Signed OTA images must be **RSA‑signed for Secure Boot** *and* carry
our **ECDSA app‑level signature** (the release/signing step does both).

## 3. Flash Encryption (AES‑256‑XTS)

Encrypts app, bootloader and NVS in flash so a dumped chip yields nothing useful.
Use **Release** mode in production (Development mode is re‑flashable and for the
bench only).

```
CONFIG_SECURE_FLASH_ENC_ENABLED=y
CONFIG_SECURE_FLASH_ENCRYPTION_MODE_RELEASE=y
```
The flash‑encryption key is generated on‑device and its eFuse is read‑protected.
After enabling, plaintext `esptool` reads fail — which is the point. Store the
per‑device AP salt (`AP_KEY_SALT`) and any secret only behind flash encryption.

## 4. PlatformIO / Arduino caveat

The Arduino framework ships a **pre‑compiled** bootloader, so Secure Boot v2 /
Flash Encryption / rollback (which require a *custom bootloader*) can't be turned
on with `build_flags` alone. Two supported paths:

1. **Arduino‑as‑IDF‑component** — build the Arduino core inside an ESP‑IDF project
   with the `sdkconfig` above (recommended for a production, secured build).
2. Keep PlatformIO/Arduino for development, and produce the **secured release
   image via ESP‑IDF** on the release machine.

`platformio.ini` is already on `min_spiffs.csv` (two ~1.9 MB OTA app slots — fits
WiFi + BLE + OTA). The dev build runs unsecured; the security eFuses are burned
only on the secured release path.

## 5. Key custody (all offline / HSM)

| Key | Used by | Where |
|-----|---------|-------|
| OTA signing (ECDSA P‑256) | `scripts/sign_firmware.js`, portal upload | offline; public key committed |
| Secure Boot (RSA‑3072) | `espsecure.py`, release build | offline / HSM |
| Flash Encryption (AES‑256) | generated on device | read‑protected eFuse |
| `AP_KEY_SALT` (per‑device AP pw) | firmware build flag | build server secret |

## EOL / release checklist

1. Build the **secured release** image (Secure Boot + Flash Encryption + rollback,
   `secure_version` set) via the IDF path.
2. Sign it for Secure Boot (RSA) **and** with the OTA key (`sign_firmware.js`).
3. Flash on the line; verify the eFuses burned (secure boot enabled, flash enc
   release, key digest present) with `espefuse.py summary`.
4. Confirm a plaintext flash read fails and an unsigned image is rejected at boot.
5. Publish the signed OTA image to the portal (`POST /api/v1/firmware`).
