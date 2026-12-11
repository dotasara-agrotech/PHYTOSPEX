// ENTOVE — what a trap can be set up for. Product as DATA (master program Q04):
// adding a crop or a pest is an edit here (later a DB record), never a code
// change in the portal, the app or the trap firmware.
//
// Thresholds are the published trap-based economic threshold levels (ETL). A
// pest with `trapEtl: null` has NO published trap threshold: the trap only
// times field scouting, and the app must show a trend, never a red/green
// verdict. Every number carries its source so the screen can name it.
//
// INTERNAL: lure codes and lamp windows are NOT in this file and must never be
// sent to a farmer-facing endpoint (patent inventions N1/N2/N4, filing target
// 31 Jan 2027). This catalog is the farmer-safe half.

const SOURCES = {
  cicr2019: "ICAR-CICR, Pink bollworm management strategies (2019)",
  dppqsCotton: "DPPQS, Integrated Pest Management package for cotton",
  tnauCotton: "TNAU Agritech portal, cotton plant protection",
  iihr: "ICAR-IIHR (no official trap threshold for fruit flies)",
};

const PESTS = {
  pbw: {
    name: { en: "Pink bollworm", hi: "गुलाबी सुंडी", pa: "ਗੁਲਾਬੀ ਸੁੰਡੀ" },
    scientific: "Pectinophora gossypiella",
    trapEtl: { perTrapPerNight: 8, consecutiveNights: 3, fromDaysAfterSowing: 45 },
    source: "cicr2019",
  },
  helicoverpa: {
    name: { en: "American bollworm", hi: "अमेरिकन सुंडी", pa: "ਅਮਰੀਕਨ ਸੁੰਡੀ" },
    scientific: "Helicoverpa armigera",
    trapEtl: { perTrapPerNight: 4, consecutiveNights: 1, fromDaysAfterSowing: 0 },
    source: "dppqsCotton",
  },
  spodoptera: {
    name: { en: "Tobacco caterpillar", hi: "तंबाकू सुंडी", pa: "ਤੰਬਾਕੂ ਸੁੰਡੀ" },
    scientific: "Spodoptera litura",
    trapEtl: null,
    source: "tnauCotton",
  },
  fruitfly: {
    name: { en: "Fruit fly", hi: "फल मक्खी", pa: "ਫਲ ਮੱਖੀ" },
    scientific: "Bactrocera spp.",
    trapEtl: null,
    source: "iihr",
  },
};

// The crop a technician picks at install decides which pests the trap targets.
const CROPS = {
  cotton: { name: { en: "Cotton", hi: "कपास", pa: "ਨਰਮਾ" }, pests: ["pbw", "helicoverpa", "spodoptera"] },
  okra: { name: { en: "Okra", hi: "भिंडी", pa: "ਭਿੰਡੀ" }, pests: ["helicoverpa", "spodoptera"] },
  tomato: { name: { en: "Tomato", hi: "टमाटर", pa: "ਟਮਾਟਰ" }, pests: ["helicoverpa", "spodoptera"] },
  cucurbits: { name: { en: "Gourds and melons", hi: "कद्दूवर्गीय", pa: "ਕੱਦੂ ਜਾਤੀ" }, pests: ["fruitfly"] },
  guava: { name: { en: "Guava", hi: "अमरूद", pa: "ਅਮਰੂਦ" }, pests: ["fruitfly"] },
  mango: { name: { en: "Mango", hi: "आम", pa: "ਅੰਬ" }, pests: ["fruitfly"] },
};

const isCrop = (id) => Object.prototype.hasOwnProperty.call(CROPS, id);

/** The catalog as the portal and app see it: crops with their pests resolved. */
function catalog() {
  return {
    crops: Object.entries(CROPS).map(([id, c]) => ({
      id,
      name: c.name,
      pests: c.pests.map((p) => ({ id: p, ...PESTS[p], source: SOURCES[PESTS[p].source] })),
    })),
  };
}

module.exports = { PESTS, CROPS, SOURCES, isCrop, catalog };
