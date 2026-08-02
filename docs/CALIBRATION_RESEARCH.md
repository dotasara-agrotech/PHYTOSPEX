# Calibration research — what PHYTOSPEX can and cannot measure

**Date:** 1 August 2026 · **Feeds:** `H07` (lab calibration), `H08` (model swap),
and the honesty constraints on the website and in the app.

This document exists because `H07` is described in the master program as *"the
single highest-value phase in this document"*, and because the app currently
reports ten soil parameters derived from **hand-authored coefficients with no
empirical basis**. That is the gap. This is the evidence for closing it.

---

## 1. How the device actually works

An LED fires, light hits soil, some comes back, a photodiode measures how much.
Repeat for eight wavelengths.

```
74HC595 ──> 8 LEDs (405,470,530,590,660,740,850,940 nm)
                      │ diffuse reflection off the soil
                      ▼
              photodiode ──> OPA381 transimpedance amp ──> ADS1220 24-bit ADC
```

Calibration is a two-point normalisation per channel:

```
reflectance(λ) = (raw(λ) − dark(λ)) / (white(λ) − dark(λ))
```

`dark` is LEDs off (sensor + amplifier offset), `white` is a reference tile
(illumination + optical throughput). That yields eight reflectance values in
0…1 — an eight-point sample of the soil's reflectance curve.

**The physics is sound.** Soil reflectance genuinely carries compositional
information: organic matter darkens soil across the visible; iron oxides have
characteristic features near 530/650/900 nm; water absorbs near 970 nm.

**The inference is not.** `BaselineSoilAnalyzer.rawValues()` maps those eight
numbers to ten soil properties with expressions like:

```kotlin
val oc = (1.6f - 2.6f * ix.visMean)                      // "darker vis ⇒ more OC"
val k  = (160f + ix.nirVisSlope * 200f + ix.redness * 80f)
```

The comments call these "physical intuition", which is accurate and honest — but
the coefficients (1.6, 2.6, 160, 200, 80) were chosen by hand, not fitted to
anything. They are placeholders wearing the costume of a model.

---

## 2. Do we need a dataset?

**Yes, and it is the difference between an instrument and a light meter.** You
cannot fit a transfer function without paired data: spectra alongside
laboratory-measured soil values for the same samples.

There are two distinct needs, and they are often confused:

| | Purpose | Can public data serve it? |
|---|---|---|
| **Calibration** | Learn reflectance → soil property | **Partly** — see §4 |
| **Validation** | Prove *your* unit agrees with an accredited lab | **No** — needs your own paired samples |

Public data can tell you *what is achievable in principle* and give you a
starting model. It cannot tell you that a PHYTOSPEX unit, with its own LEDs,
optics and stray light, reads correctly. Only sending your own scanned samples
to an accredited lab does that. **`H07` needs both.**

---

## 3. The dataset: OSSL (verified, downloadable today)

The **Open Soil Spectral Library**, from the Soil Spectroscopy for Global Good
initiative. All four URLs verified live on 1 Aug 2026:

| File | Size | Contents |
|---|---|---|
| `ossl_visnir_L0_v1.2.csv.gz` | 182 MB | VisNIR spectra, **350–2500 nm @ 2 nm** (1,076 bands) |
| `ossl_soillab_L0_v1.2.csv.gz` | 9.8 MB | Lab reference values, 78 properties |
| `ossl_soilsite_L0_v1.2.csv.gz` | 6.4 MB | Coordinates, depth, dataset, licence |
| `ossl_all_L0_v1.2.csv.gz` | 992 MB | Everything including MIR |

```
https://storage.googleapis.com/soilspec4gg-public/ossl_visnir_L0_v1.2.csv.gz
```

**135,651 samples.** Licences: CC-BY (92,832), JRC License Agreement (40,764),
ODC-ODbL (1,904), CC0 (151) — all permit use; CC-BY and ODbL carry attribution
and share-alike obligations worth reading before shipping a derived model.

**Seven of the eight PHYTOSPEX wavelengths are present exactly** (470, 530, 590,
660, 740, 850, 940). Only 405 nm is missing because the grid is even-numbered —
404 nm is 1 nm away. So the device can be *simulated* against the library by
keeping 8 of 1,076 columns.

Nine of the app's ten parameters have reference values (organic matter is the
exception, but it is derived from organic carbon by the Van Bemmelen factor,
which the app already does).

### The India problem

**OSSL contains 107 Indian samples.** Not 107 thousand — 107, all from
ICRAF-ISRIC, found by bounding-box search on coordinates. The library is 64 % USA
(KSSL) and 30 % Europe (LUCAS).

That matters because Vis-NIR calibrations are notoriously non-transferable
between soil populations. A model fitted on Iowa mollisols and French cambisols
should not be trusted on a Himachal alluvial or a Deccan vertisol without local
validation. India-specific work exists — ICAR-NBSS&LUP has a National Soil
Spectral Library in Nagpur, and there is a published Karnataka Soil Spectral
Library — but neither appears to be openly downloadable. **Both are worth a
direct approach; that is a relationship to build, not a file to download.**

---

## 4. What eight bands can actually predict — measured, not argued

> **Correction (1 Aug 2026, same day).** An earlier version of this document
> reported organic carbon at R² 0.765 and called it "usable". **That was wrong,
> and the error is instructive.** The figure came from a fit over OSSL's *entire*
> carbon range — which includes peat and organic horizons up to 78 % SOC. When a
> target spans 0–78 %, distinguishing peat from mineral soil is easy and R² looks
> excellent, but the model has not demonstrated any ability to work in the
> 0.3–0.8 % range where Indian agricultural soils actually sit. Restricting to
> realistic ranges collapses it. The corrected results are below.

Method: OSSL spectra, **only** the 8 PHYTOSPEX wavelengths, ridge regression on
log(1/R), split **by location** (not by row — KSSL contributes several horizons
per soil pit, and a random split would put the same site on both sides).

Reproduce: [`scripts/calibration/fit_soc_model.py`](../scripts/calibration/fit_soc_model.py).

### R² is almost entirely a function of how much range you allow in

Same model, same grouped split, only the carbon ceiling changes:

| SOC ceiling | test n | R² | RMSE (pp) | What that range is |
|---|---|---|---|---|
| none (0–78 %) | 3,026 | **0.785** | 8.27 | includes peat — *this produced the wrong 0.765* |
| ≤ 30 % | 2,365 | 0.548 | 4.40 | organic soils |
| ≤ 12 % | 2,121 | 0.276 | 1.81 | mineral soils |
| ≤ 6 % | 1,981 | 0.211 | 1.17 | typical cropland |
| ≤ 3 % | 1,716 | 0.270 | 0.66 | **Indian cropland range** |
| ≤ 1.5 % | 1,272 | 0.230 | 0.35 | **most Indian soils** |

The log-transform is not the cause — a raw-target fit gives the same pattern
(0.785 → 0.211 across the same ranges). It is the dynamic range.

**Within every agricultural range that matters, R² is 0.21–0.28.** RMSE at the
Indian end is 0.35 percentage points on soils that contain 0.3–0.8 % carbon —
an error roughly the size of the quantity being measured.

### It fails as a rating, too

Soil Health Cards report carbon as a class, not a number, so that is a fairer
test. Using the Indian SHC thresholds (Low < 0.5 %, Medium 0.5–0.75 %, High
> 0.75 %) on the ≤ 3 % subset:

| | |
|---|---|
| Exact-class accuracy | **53.9 %** |
| Always guessing the most common class | **51.5 %** |
| Within one class | 85.5 % |

**The model is 2.4 points better than a constant guess.** And the failure is
asymmetric in the worst possible direction:

| Lab truth | → Low | → Medium | → High | correct |
|---|---|---|---|---|
| **Low** | 85 | 260 | 239 | **15 %** |
| Medium | 12 | 72 | 165 | 29 % |
| High | 10 | 105 | 768 | 87 % |

Asked the question that actually matters — *"is this soil low in carbon, does it
need FYM or compost?"* — it catches **15 % of genuinely low-carbon soils**. Five
out of six farmers whose soil needs organic matter would be told it is fine.

### What this does and does not prove

It **does** show that a global model, fitted on public data resampled to 8 bands
in 405–940 nm, cannot quantify soil carbon at agricultural concentrations. The
information is not in those eight numbers.

It **does not** prove a locally-calibrated instrument is hopeless. Field NIR
tools routinely work by being calibrated to a narrow soil population — one
district, one soil type — where the confounders that wreck a global model are
held roughly constant. That is a genuinely different proposition, and it is the
only version of `H07` that has a chance.

It also does not test a better regressor. PLS, Cubist or a small neural net would
add something — but the full-spectrum comparison in the previous section showed
the ceiling: even with all 1,076 bands, clay/pH/CEC only reach 0.65–0.73, and
potassium reaches 0.25. You cannot model information the sensor never collected.

---

## 5. Recommendation

This is uncomfortable, so state it plainly: **on this evidence the device cannot
currently justify reporting any of the ten soil parameters as a number.**

1. **Stop reporting P, K, CEC and pH as measured values — now.** These are not
   measurable at 405–940 nm; potassium reaches only R² 0.25 even with a *full*
   lab spectrum. The app presents them in kg/ha with confidence bands. That is
   the most urgent thing to change, because it is a claim that cannot be
   supported rather than a number that could be tightened.
2. **Do not ship quantitative organic carbon yet either.** 0.35 pp RMSE on
   0.3–0.8 % soils is not a measurement. If SOC is shown at all before local
   calibration, it should be a relative indication with the limitation stated.
3. **Re-scope `H07` from "calibrate the model" to "find out whether a local
   calibration works at all."** Concretely: pick one district and one soil type,
   collect 150–300 samples, scan each with PHYTOSPEX, split each sample and send
   it to an NABL-accredited lab, then fit *on that population*. If R² on a
   held-out local set clears ~0.6, there is a product. If it does not, the honest
   answer is that 8 bands to 940 nm is the wrong hardware for soil chemistry.
4. **Decide that before spending on certification or manufacturing.** `P01`,
   `P02` and `M03` are expensive and assume the instrument measures something.
   This study costs a few hundred samples and answers the question first.
5. **If the answer is "wrong hardware", the fix is known and boring:** reaching
   1450 nm and 1940 nm needs an InGaAs detector and different emitters. Cost that
   against what clay/pH/CEC are worth commercially.
6. **Approach ICAR-NBSS&LUP** regardless — their National Soil Spectral Library
   would let you run step 3 on paper before buying a single sample bag.

The device is a well-built optical instrument. The gap is not the electronics or
the firmware, both of which are good. It is that eight bands stopping at 940 nm
appear not to carry enough information about soil chemistry — and that is much
better to learn now, from public data and a laptop, than after certification.

## Sources

- [Open Soil Spectral Library — documentation](https://docs.soilspectroscopy.org/)
- [OSSL database access](https://docs.soilspectroscopy.org/db-access.html)
- [OSSL paper (PLOS One)](https://journals.plos.org/plosone/article?id=10.1371%2Fjournal.pone.0296545)
- [ISRIC globally distributed VisNIR soil spectral library](https://data.isric.org/geonetwork/srv/api/records/1081ac75-78f7-4db3-b8cc-23b78a3aa769)
- [Meta-analysis: factors affecting P and K prediction accuracy by IR spectroscopy](https://doi.org/10.3390/agronomy15122771)
- [Prediction of soil macronutrients using NIR spectroscopy](https://www.sciencedirect.com/science/article/abs/pii/S0168169907001019)
- [ICAR-NBSS&LUP](https://icar-nbsslup.org.in/)
- [Karnataka Soil Spectral Library](https://www.researchgate.net/publication/375765153_Karnataka_Soil_Spectral_Library_A_tool_for_Rapid_Soil_Testing_Based_on_Reflectance_Properties_of_the_Soils_in_Karnataka)
