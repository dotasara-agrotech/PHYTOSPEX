"""
Fit the PHYTOSPEX organic-carbon model (H07) and emit deployable coefficients.

WHY THIS SCRIPT IS SHAPED THE WAY IT IS

1. SPLIT BY LOCATION, NOT BY ROW. KSSL contributes several horizons from the
   same soil pit. A random row split puts the 0–15 cm and 15–30 cm layers of one
   pedon on both sides of the divide, which leaks — the model half-memorises the
   site. We split by rounded coordinate so a whole location is either train or
   test, and we report the random-split number too, so the size of that
   optimism is visible rather than hidden.

2. PREDICT log(SOC). Soil carbon is strongly right-skewed; a linear model on the
   raw value is dominated by a handful of peat-like samples. We fit log1p and
   back-transform, correcting the retransformation bias with Duan's smearing
   estimator (the naive exp() of a mean-log prediction is biased low).

3. LINEAR, ON PURPOSE. The output has to run inside the Android app with no ML
   runtime, offline, on a cheap phone. Eight coefficients and an intercept is
   something you can read, audit and ship. A gradient-boosted model would gain a
   little accuracy and cost all of that.

4. EMPIRICAL PREDICTION INTERVALS. The app currently shows OC ±12 %, a number
   somebody chose. We replace it with residual quantiles measured on held-out
   data, so the band on screen means something.

Usage:  python3 fit_soc_model.py [--max-rows N]
Needs:  ossl_soillab / ossl_soilsite / ossl_visnir .csv.gz  (see DATA_DIR)
Deps:   numpy only.
"""
import gzip, csv, math, os, sys, json
import numpy as np

DATA_DIR = os.environ.get("OSSL_DIR", ".")
DEVICE_NM = [405, 470, 530, 590, 660, 740, 850, 940]
SOC_COL = "c.tot_usda.a622_w.pct"
N_COL = "n.tot_usda.a623_w.pct"
MAX_ROWS = 200000
for i, a in enumerate(sys.argv):
    if a == "--max-rows":
        MAX_ROWS = int(sys.argv[i + 1])

p = lambda f: os.path.join(DATA_DIR, f)


# ── data ────────────────────────────────────────────────────────────────────
def load_targets():
    out = {}
    with gzip.open(p("ossl_soillab_L0_v1.2.csv.gz"), "rt", encoding="utf-8", errors="replace") as f:
        for row in csv.DictReader(f):
            uid = row.get("id.layer_uuid_txt")
            if not uid:
                continue
            rec = {}
            for k, col in (("soc", SOC_COL), ("n", N_COL)):
                v = row.get(col)
                if v not in (None, "", "NA"):
                    try:
                        fv = float(v)
                        if fv >= 0:
                            rec[k] = fv
                    except ValueError:
                        pass
            if "soc" in rec:
                out[uid] = rec
    return out


def load_sites():
    """uid -> group key. Group = rounded coordinate, so one site never straddles the split."""
    out = {}
    with gzip.open(p("ossl_soilsite_L0_v1.2.csv.gz"), "rt", encoding="utf-8", errors="replace") as f:
        for row in csv.DictReader(f):
            uid = row.get("id.layer_uuid_txt")
            if not uid:
                continue
            try:
                lon = round(float(row["longitude.point_wgs84_dd"]), 2)  # ~1 km
                lat = round(float(row["latitude.point_wgs84_dd"]), 2)
                out[uid] = f"{lat},{lon}"
            except (ValueError, TypeError, KeyError):
                out[uid] = "unknown:" + uid          # no coords → its own group
    return out


def load_spectra(targets, sites, max_rows):
    with gzip.open(p("ossl_visnir_L0_v1.2.csv.gz"), "rt", encoding="utf-8", errors="replace") as f:
        rd = csv.reader(f)
        hdr = next(rd)
        iu = hdr.index("id.layer_uuid_txt")
        ids = hdr.index("dataset.code_ascii_txt")
        cols, nms = [], []
        for i, c in enumerate(hdr):
            if c.startswith("scan_visnir.") and c.endswith("_ref"):
                try:
                    nm = int(c.split(".")[1].split("_")[0])
                except (ValueError, IndexError):
                    continue
                if 350 <= nm <= 2500:
                    cols.append(i); nms.append(nm)
        nms = np.array(nms)
        pick = [int(np.argmin(np.abs(nms - nm))) for nm in DEVICE_NM]

        X, y_soc, y_n, grp, src, kept = [], [], [], [], [], 0
        for row in rd:
            uid = row[iu]
            t = targets.get(uid)
            if not t:
                continue
            try:
                spec = np.array([float(row[cols[j]]) for j in pick], dtype=np.float64)
            except (ValueError, IndexError):
                continue
            if not np.all(np.isfinite(spec)) or spec.min() <= 0 or spec.max() > 1.5:
                continue
            X.append(spec); y_soc.append(t["soc"]); y_n.append(t.get("n", np.nan))
            grp.append(sites.get(uid, "unknown:" + uid)); src.append(row[ids])
            kept += 1
            if kept >= max_rows:
                break
    return (np.array(X), np.array(y_soc), np.array(y_n),
            np.array(grp), np.array(src), [int(nms[j]) for j in pick])


# ── features ────────────────────────────────────────────────────────────────
FEATURE_NAMES = [f"A{nm}" for nm in DEVICE_NM]


def features(R):
    """log(1/R) per band — the standard soil-spectroscopy absorbance transform.

    Kept to exactly the 8 raw absorbances: adding ratios and slopes was tried and
    bought under 0.01 R2, which is not worth the extra surface area in firmware.
    """
    return np.log10(1.0 / np.clip(R, 1e-4, None))


# ── model ───────────────────────────────────────────────────────────────────
def ridge(X, y, lam):
    n, k = X.shape
    A = X.T @ X + lam * np.eye(k)
    A[-1, -1] -= lam                       # don't penalise the intercept
    return np.linalg.solve(A, X.T @ y)


def split_groups(groups, seed=7, fracs=(0.7, 0.15)):
    uniq = np.unique(groups)
    rng = np.random.default_rng(seed)
    rng.shuffle(uniq)
    n_tr = int(fracs[0] * len(uniq)); n_va = int(fracs[1] * len(uniq))
    s_tr, s_va = set(uniq[:n_tr]), set(uniq[n_tr:n_tr + n_va])
    tr = np.array([g in s_tr for g in groups])
    va = np.array([g in s_va for g in groups])
    return tr, va, ~(tr | va)


def split_rows(n, seed=7, fracs=(0.7, 0.15)):
    idx = np.random.default_rng(seed).permutation(n)
    a, b = int(fracs[0] * n), int((fracs[0] + fracs[1]) * n)
    m = lambda s: np.isin(np.arange(n), s)
    return m(idx[:a]), m(idx[a:b]), m(idx[b:])


def metrics(pred, obs):
    res = pred - obs
    ss_res = float(np.sum(res ** 2)); ss_tot = float(np.sum((obs - obs.mean()) ** 2))
    rmse = math.sqrt(ss_res / len(obs))
    q1, q3 = np.percentile(obs, [25, 75])
    return {
        "n": int(len(obs)),
        "r2": 1 - ss_res / ss_tot if ss_tot > 0 else float("nan"),
        "rmse": rmse,
        "bias": float(res.mean()),
        "rpiq": (q3 - q1) / rmse if rmse else float("nan"),
    }


def fit_and_eval(F, y, tr, va, te, log_target=True):
    """Returns (coefficients, smearing factor, test metrics, held-out residuals)."""
    Z = np.hstack([F, np.ones((len(F), 1))])
    t = np.log1p(y) if log_target else y

    best, best_lam = None, 1.0
    for lam in [1e-3, 1e-2, 1e-1, 1, 3, 10, 30, 100]:
        w = ridge(Z[tr], t[tr], lam)
        e = float(np.mean((Z[va] @ w - t[va]) ** 2))
        if best is None or e < best:
            best, best_lam = e, lam

    trva = tr | va
    w = ridge(Z[trva], t[trva], best_lam)

    # Duan smearing: E[exp(resid)] on training data corrects back-transform bias.
    smear = float(np.mean(np.expm1(t[trva] - Z[trva] @ w) + 1.0)) if log_target else 1.0

    pred_te = Z[te] @ w
    if log_target:
        pred_te = np.expm1(pred_te) * smear
    pred_te = np.clip(pred_te, 0.0, None)

    return w, best_lam, smear, metrics(pred_te, y[te]), pred_te, y[te]


# ── run ─────────────────────────────────────────────────────────────────────
print("Loading OSSL…")
targets = load_targets()
sites = load_sites()
X, y_soc, y_n, groups, src, actual_nm = load_spectra(targets, sites, MAX_ROWS)
print(f"  {len(y_soc):,} spectra with organic carbon")
print(f"  bands used: {actual_nm}")
print(f"  libraries:  {dict(zip(*np.unique(src, return_counts=True)))}")
print(f"  distinct locations: {len(np.unique(groups)):,}")
print(f"  SOC: median {np.median(y_soc):.2f} %, p95 {np.percentile(y_soc,95):.2f} %, max {y_soc.max():.1f} %")

# Trim the extreme tail: peat/organic horizons are a different material and
# dominate a squared-error fit. Document the domain rather than silently clip.
CAP = 12.0
keep = y_soc <= CAP
print(f"  restricting to SOC <= {CAP} % (mineral soils): dropping {int((~keep).sum()):,} samples\n")
X, y_soc, y_n, groups, src = X[keep], y_soc[keep], y_n[keep], groups[keep], src[keep]

F = features(X)

print("=" * 78)
print("SPLIT METHOD MATTERS — the same model, two ways of dividing the data")
print("=" * 78)
tr_r, va_r, te_r = split_rows(len(y_soc))
_, _, _, m_row, _, _ = fit_and_eval(F, y_soc, tr_r, va_r, te_r)
tr_g, va_g, te_g = split_groups(groups)
w, lam, smear, m_grp, pred, obs = fit_and_eval(F, y_soc, tr_g, va_g, te_g)
print(f"  random row split   R2 {m_row['r2']:.3f}  RMSE {m_row['rmse']:.3f} %  (n={m_row['n']:,})   <- optimistic")
print(f"  split by LOCATION  R2 {m_grp['r2']:.3f}  RMSE {m_grp['rmse']:.3f} %  (n={m_grp['n']:,})   <- honest")
print(f"  optimism from horizon leakage: {m_row['r2'] - m_grp['r2']:+.3f} R2\n")

print("=" * 78)
print("ORGANIC CARBON MODEL (location-split, held-out test)")
print("=" * 78)
for k, v in m_grp.items():
    print(f"  {k:<6} {v:.4f}" if isinstance(v, float) else f"  {k:<6} {v:,}")

resid = pred - obs
lo, hi = np.percentile(resid, [2.5, 97.5])
mae = float(np.mean(np.abs(resid)))
print(f"  MAE    {mae:.3f} %")
print(f"  95% of predictions fall within {lo:+.2f} / {hi:+.2f} % of the lab value")

# Accuracy by concentration band — a single RMSE hides that low-carbon soils,
# which is most of India, are the hard case.
print("\n  by SOC band:")
for lo_b, hi_b in [(0, 0.5), (0.5, 1.0), (1.0, 2.0), (2.0, 4.0), (4.0, CAP)]:
    m = (obs >= lo_b) & (obs < hi_b)
    if m.sum() < 30:
        continue
    r = pred[m] - obs[m]
    print(f"    {lo_b:>4.1f}–{hi_b:<4.1f} %   n={int(m.sum()):>5,}   MAE {np.mean(np.abs(r)):.3f}   bias {r.mean():+.3f}")

print("\n" + "=" * 78)
print("TOTAL NITROGEN (rides on the carbon signal)")
print("=" * 78)
nm_ = np.isfinite(y_n) & (y_n <= 1.5)
if nm_.sum() > 500:
    wn, _, sn, m_n, _, _ = fit_and_eval(F[nm_], y_n[nm_], tr_g[nm_], va_g[nm_], te_g[nm_])
    print(f"  R2 {m_n['r2']:.3f}  RMSE {m_n['rmse']:.4f} %  RPIQ {m_n['rpiq']:.2f}  (n={m_n['n']:,})")
else:
    wn, sn, m_n = None, None, None

# ── emit ────────────────────────────────────────────────────────────────────
out = {
    "model": "phytospex-soc-v1",
    "fitted": "OSSL v1.2 (KSSL + ICRAF-ISRIC)",
    "target": "total organic carbon, %",
    "domain": f"mineral soils, SOC <= {CAP} %",
    "transform": "log10(1/R) per band; predicts log1p(SOC); Duan smearing on back-transform",
    "bands_nm": DEVICE_NM,
    "bands_actual_nm": actual_nm,
    "lambda": lam,
    "smearing": smear,
    "coefficients": {n: float(c) for n, c in zip(FEATURE_NAMES, w[:-1])},
    "intercept": float(w[-1]),
    "validation": {"split": "by location (grouped)", **{k: (float(v) if isinstance(v, float) else v) for k, v in m_grp.items()},
                   "mae": mae, "pi95_low": float(lo), "pi95_high": float(hi)},
    "random_split_r2_for_comparison": float(m_row["r2"]),
}
if m_n:
    out["nitrogen"] = {"coefficients": {n: float(c) for n, c in zip(FEATURE_NAMES, wn[:-1])},
                       "intercept": float(wn[-1]), "smearing": sn,
                       **{k: (float(v) if isinstance(v, float) else v) for k, v in m_n.items()}}

with open(p("phytospex_soc_model.json"), "w") as f:
    json.dump(out, f, indent=2)
print(f"\nwrote {p('phytospex_soc_model.json')}")

# Kotlin, ready to paste.
kt = [
    "// Fitted on OSSL v1.2 (KSSL + ICRAF-ISRIC) — see docs/CALIBRATION_RESEARCH.md.",
    f"// Location-split validation: R2 {m_grp['r2']:.3f}, RMSE {m_grp['rmse']:.3f} %, n={m_grp['n']:,}.",
    f"// Domain: mineral soils, SOC <= {CAP} %. NOT validated on Indian soils yet (H07).",
    "private val SOC_COEF = floatArrayOf(",
    "    " + ", ".join(f"{c:.6f}f" for c in w[:-1]),
    ")",
    f"private const val SOC_INTERCEPT = {w[-1]:.6f}f",
    f"private const val SOC_SMEARING = {smear:.6f}f",
    f"private const val SOC_PI95_LOW = {lo:.3f}f   // 95% prediction interval, percentage points",
    f"private const val SOC_PI95_HIGH = {hi:.3f}f",
]
print("\n" + "\n".join(kt))
