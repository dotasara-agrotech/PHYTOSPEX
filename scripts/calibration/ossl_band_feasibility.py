"""
Can a PHYTOSPEX-class instrument — 8 discrete LEDs, 405–940 nm — actually predict
the soil properties the app reports?

Method: take OSSL's lab-referenced VisNIR spectra (350–2500 nm @ 2 nm), keep ONLY
the 8 wavelengths PHYTOSPEX illuminates, and fit the same model against
(a) those 8 bands and (b) the full spectrum, as an upper bound. The gap between
them is exactly what the hardware gives up by stopping at 940 nm.

Model: ridge regression on log(1/R) — the standard soil-spectroscopy transform —
with an 80/20 split by SAMPLE, standardised features, and lambda chosen on a
validation slice. Deliberately simple and honest: a stronger model (PLS, Cubist,
CNN) would lift absolute numbers somewhat, but the 8-band-vs-full gap is a
property of the physics, not the regressor.
"""
import gzip, csv, math, sys, random
import numpy as np

SCRATCH = "/private/tmp/claude-501/-Users-ronak-Downloads-portfolio/972e3890-30b6-47cc-8337-09cd150b68ef/scratchpad/"
DEVICE_NM = [405, 470, 530, 590, 660, 740, 850, 940]

TARGETS = {
    "Organic carbon (%)":    "c.tot_usda.a622_w.pct",
    "Total nitrogen (%)":    "n.tot_usda.a623_w.pct",
    "Clay (%)":              "clay.tot_usda.a334_w.pct",
    "pH (H2O)":              "ph.h2o_usda.a268_index",
    "CEC (cmolc/kg)":        "cec_usda.a723_cmolc.kg",
    "Potassium (cmolc/kg)":  "k.ext_usda.a725_cmolc.kg",
    "Phosphorus (mg/kg)":    "p.ext_usda.a652_mg.kg",
    "EC (dS/m)":             "ec_usda.a364_ds.m",
}

MAX_ROWS = int(sys.argv[1]) if len(sys.argv) > 1 else 40000


def load_lab():
    lab = {}
    with gzip.open(SCRATCH + "ossl_lab.csv.gz", "rt", encoding="utf-8", errors="replace") as f:
        for row in csv.DictReader(f):
            uid = row.get("id.layer_uuid_txt")
            if not uid:
                continue
            rec = {}
            for name, col in TARGETS.items():
                v = row.get(col)
                if v not in (None, "", "NA"):
                    try:
                        rec[name] = float(v)
                    except ValueError:
                        pass
            if rec:
                lab[uid] = rec
    return lab


def load_spectra(lab, max_rows):
    """Stream the big file, keep the 8 device bands + the full grid, for rows we have lab data for."""
    with gzip.open(SCRATCH + "ossl_visnir.csv.gz", "rt", encoding="utf-8", errors="replace") as f:
        reader = csv.reader(f)
        header = next(reader)
        idx_uid = header.index("id.layer_uuid_txt")

        # Band columns look like scan_visnir.<nm>_ref
        band_cols, band_nm = [], []
        for i, c in enumerate(header):
            if c.startswith("scan_visnir.") and c.endswith("_ref"):
                try:
                    nm = int(c.split(".")[1].split("_")[0])
                except (ValueError, IndexError):
                    continue
                if 350 <= nm <= 2500:
                    band_cols.append(i); band_nm.append(nm)
        band_nm = np.array(band_nm)

        # Nearest available grid point to each device wavelength (grid is even nm).
        dev_idx = [int(np.argmin(np.abs(band_nm - nm))) for nm in DEVICE_NM]
        actual = [int(band_nm[i]) for i in dev_idx]

        X8, Xfull, Y, kept = [], [], [], 0
        import collections as _c; srcs = _c.Counter()
        idset = header.index("dataset.code_ascii_txt")
        for row in reader:
            uid = row[idx_uid]
            rec = lab.get(uid)
            if not rec:
                continue
            try:
                spec = np.array([float(row[i]) for i in band_cols], dtype=np.float32)
            except (ValueError, IndexError):
                continue
            # OSSL reflectance is 0–100 %; drop physically impossible spectra.
            if not np.all(np.isfinite(spec)) or spec.min() <= 0 or spec.max() > 1.5:
                continue
            X8.append(spec[dev_idx]); Xfull.append(spec); Y.append(rec); srcs[row[idset]] += 1
            kept += 1
            if kept >= max_rows:
                break
    print("  source libraries in the usable set:", dict(srcs))
    return np.array(X8), np.array(Xfull), Y, actual, band_nm


def absorbance(R):
    """log(1/R) — the standard transform. OSSL reflectance is already 0–1."""
    return np.log10(1.0 / np.clip(R, 1e-4, None))


def ridge_fit(Xtr, ytr, lam):
    n, p = Xtr.shape
    A = Xtr.T @ Xtr + lam * np.eye(p)
    return np.linalg.solve(A, Xtr.T @ ytr)


def evaluate(X, y, seed=0):
    """80/10/10 train/val/test. Returns R2 and RMSE on the held-out test set."""
    rng = np.random.default_rng(seed)
    idx = rng.permutation(len(y))
    n_tr, n_va = int(0.8 * len(y)), int(0.1 * len(y))
    tr, va, te = idx[:n_tr], idx[n_tr:n_tr + n_va], idx[n_tr + n_va:]

    mu, sd = X[tr].mean(0), X[tr].std(0) + 1e-9
    Z = (X - mu) / sd
    Z = np.hstack([Z, np.ones((len(Z), 1))])            # intercept
    ym = y[tr].mean()

    best, best_lam = None, None
    for lam in [1e-4, 1e-3, 1e-2, 1e-1, 1, 10, 100, 1000]:
        w = ridge_fit(Z[tr], y[tr] - ym, lam)
        pv = Z[va] @ w + ym
        rmse = math.sqrt(float(np.mean((pv - y[va]) ** 2)))
        if best is None or rmse < best:
            best, best_lam = rmse, lam

    w = ridge_fit(Z[np.concatenate([tr, va])], y[np.concatenate([tr, va])] - ym, best_lam)
    pt = Z[te] @ w + ym
    ss_res = float(np.sum((pt - y[te]) ** 2))
    ss_tot = float(np.sum((y[te] - y[te].mean()) ** 2))
    r2 = 1 - ss_res / ss_tot if ss_tot > 0 else float("nan")
    rmse = math.sqrt(ss_res / len(te))
    # RPIQ: interquartile range / RMSE — the field's standard "is this usable" metric.
    q1, q3 = np.percentile(y[te], [25, 75])
    rpiq = (q3 - q1) / rmse if rmse > 0 else float("nan")
    return r2, rmse, rpiq, len(te)


def verdict(r2):
    if r2 >= 0.80: return "good"
    if r2 >= 0.65: return "usable"
    if r2 >= 0.50: return "screening only"
    if r2 >= 0.30: return "weak"
    return "NOT PREDICTIVE"


print(f"Loading lab reference values…")
lab = load_lab()
print(f"  {len(lab):,} samples with at least one target\n")

print(f"Streaming spectra (cap {MAX_ROWS:,} rows)…")
X8, Xfull, Y, actual, band_nm = load_spectra(lab, MAX_ROWS)
print(f"  {len(Y):,} usable spectra, {Xfull.shape[1]} bands ({int(band_nm.min())}–{int(band_nm.max())} nm)")
print(f"  device bands mapped to: {actual}\n")

A8, Afull = absorbance(X8), absorbance(Xfull)

print(f"{'Property':<24}{'n':>7}  {'8-band R2':>10} {'RPIQ':>6}  {'full R2':>8}  {'lost':>6}   verdict")
print("─" * 92)
rows = []
for name in TARGETS:
    mask = np.array([name in rec for rec in Y])
    if mask.sum() < 400:
        continue
    y = np.array([rec[name] for rec in Y if name in rec], dtype=np.float64)
    keep = np.isfinite(y)
    y, m8, mf = y[keep], A8[mask][keep], Afull[mask][keep]

    r2_8, rmse8, rpiq8, n_te = evaluate(m8, y)
    r2_f, _, _, _ = evaluate(mf, y)
    lost = r2_f - r2_8
    rows.append((name, len(y), r2_8, rpiq8, r2_f, lost))
    print(f"{name:<24}{len(y):>7,}  {r2_8:>10.3f} {rpiq8:>6.2f}  {r2_f:>8.3f}  {lost:>6.3f}   {verdict(r2_8)}")

print("─" * 92)
print("\n8-band R2 = what a PHYTOSPEX-class device can do.  full R2 = a 350–2500 nm lab")
print("instrument on identical samples.  'lost' is the cost of stopping at 940 nm.")
print("RPIQ > 2.0 is broadly considered usable for screening; > 2.5 for quantification.")


# ── How to reproduce ────────────────────────────────────────────────────────
#   curl -O https://storage.googleapis.com/soilspec4gg-public/ossl_soillab_L0_v1.2.csv.gz
#   curl -O https://storage.googleapis.com/soilspec4gg-public/ossl_visnir_L0_v1.2.csv.gz
#   python3 ossl_band_feasibility.py 200000
# Adjust SCRATCH at the top to wherever those two files live. numpy only.
