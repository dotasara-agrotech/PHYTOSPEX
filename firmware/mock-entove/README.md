# Mock ENTOVE trap

Plays the trap's side of [`API_CONTRACT.md` Part G](../../docs/API_CONTRACT.md) against a portal
running with `ENTOVE_ENABLED=true`. The portal and the farmer app are built against it until the P1
traps report.

You need Node 18 or newer; there are no packages to install.

```bash
cd firmware/mock-entove
node mock-trap.js keygen ENT-000001        # writes keys/ENT-000001.key.pem + .pub.pem (gitignored)
ENTOVE_STAFF_TOKEN=<HQ session token> node mock-trap.js register ENT-000001
node mock-trap.js run ENT-000001 --times 20 --every 30
```

**What a run does:**
1. **Calls in.** Each run calls `POST /v1/entove/session` with a JWT signed by the trap's own key.
   * It's RS256 with an RSA-3072 key, the same as the ESP32-S3 Digital Signature peripheral.
   * It sends health readings that follow the time of day, and a GNSS fix near Mansa. Set the
     position with `--at lat,lon`.
2. **Shows its light.** The log prints **BLUE** while the trap is in stock and **GREEN** once a
   technician has installed it in the portal.
3. **Sends the test photo.** When the portal has queued one, the mock:
   * takes the photo (`plate.jpg`, or `--photo file.jpg`);
   * calls in again for an upload URL;
   * `PUT`s the JPEG, which is what the firmware does with `AT+HTTPPOSTFILE`.

`plate.jpg` is a synthetic sticky plate with drawn blobs. It is not a real catch and must not be
used to train or test the counting model.

**Not yet covered:** nightly windows, counts, OTA and a full simulated season (§7.9 of the app
plan). Those come with the counting worker and Postgres (D01).
