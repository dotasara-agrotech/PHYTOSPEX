// Crop disease & pest catalog (Phase D · item 4).
//
// Grounds the app's free-text Gemini leaf check in a curated, treatment-linked
// catalog of common Indian crop diseases/pests — so an identification comes with
// a DEFENSIBLE, safety-checked management plan (not open-ended AI text). Same
// spirit as the agronomy grounding (knowledge/agronomy.js).
//
// SAFETY FIRST: pesticides are hazardous and regulated. Every entry leads with
// CULTURAL / IPM measures; chemical options always carry the pre-harvest
// interval (`phiDays`) and a caution, and the module-level disclaimer insists on
// CIB&RC-approved products at label dose, PHI observance, PPE, and confirming the
// diagnosis with a KVK / plant-protection expert before spraying.
//
// HONESTY / SCOPE: entries are representative, source-*attributed* summaries of
// ICAR / state-agri-university plant-protection guidance and CIB&RC label context
// — a defensible seed, not verbatim label text. Doses are per ACRE and indicative;
// the product label is always authoritative.

const CATALOG_VERSION = "2026.07";

const SOURCES = {
  ICAR_CP: { id: "ICAR_CP", org: "ICAR", title: "ICAR crop Package of Practices — plant protection", note: "Crop-wise disease/pest management recommendations." },
  ICAR_IPM: { id: "ICAR_IPM", org: "ICAR — NCIPM / AICRP-IPM", title: "Integrated Pest Management modules", note: "Cultural/biological-first IPM for major crops." },
  SAU_PP: { id: "SAU_PP", org: "State Agricultural Universities", title: "State plant-protection advisories", note: "Region-specific thresholds and schedules." },
  CIBRC: { id: "CIBRC", org: "CIB&RC, Govt. of India", title: "Central Insecticides Board — approved uses & labels", note: "Only approved products/doses; label + PHI are authoritative." },
};

// type: "disease" | "pest" · doses per ACRE · phiDays = pre-harvest interval.
const ENTRIES = [
  // ---- Rice ----
  {
    id: "rice-blast", type: "disease", name: "Rice blast", pathogen: "Pyricularia oryzae",
    crops: ["rice"], severity: "high",
    symptoms: ["spindle-shaped lesions", "grey centre", "brown margin", "leaf spots", "neck rot", "node blast", "diamond lesions"],
    favorableConditions: "High humidity, excess nitrogen, cool nights with long dew periods.",
    cultural: ["Use resistant varieties.", "Avoid excess/late nitrogen; split it.", "Avoid dense planting; drain to reduce canopy humidity."],
    chemical: [{ product: "Tricyclazole 75% WP", activeIngredient: "tricyclazole", dosePerAcre: "120 g in 200 L water", method: "Foliar spray at first symptoms; repeat at boot leaf if needed.", phiDays: 21, caution: "Do not exceed label dose; observe PHI." }],
    ipmNote: "Balanced nitrogen + a resistant variety prevents most blast; spray only on appearance.",
    citationIds: ["ICAR_CP", "CIBRC"],
  },
  {
    id: "rice-bph", type: "pest", name: "Brown planthopper (BPH)", pathogen: "Nilaparvata lugens",
    crops: ["rice"], severity: "high",
    symptoms: ["hopperburn", "drying in patches", "circular patches", "insects at base", "sooty mould", "plant base"],
    favorableConditions: "Dense canopy, excess nitrogen, continuous flooding, indiscriminate insecticide use (resurgence).",
    cultural: ["Avoid excess nitrogen.", "Alternate wetting and drying; drain the field periodically.", "Provide alleyways; use resistant varieties.", "Conserve spiders/mirid bugs — avoid pyrethroids (they cause resurgence)."],
    chemical: [{ product: "Pymetrozine 50% WG", activeIngredient: "pymetrozine", dosePerAcre: "120 g in 200 L water", method: "Direct spray to the plant base where hoppers sit.", phiDays: 21, caution: "Never use synthetic pyrethroids — they trigger BPH resurgence." }],
    ipmNote: "Draining the field + avoiding pyrethroids controls most BPH without escalation.",
    citationIds: ["ICAR_IPM", "CIBRC"],
  },
  {
    id: "rice-blb", type: "disease", name: "Bacterial leaf blight", pathogen: "Xanthomonas oryzae",
    crops: ["rice"], severity: "moderate",
    symptoms: ["water-soaked lesions", "yellowing from leaf tip", "wavy margins", "leaf tips drying", "wilting seedlings"],
    favorableConditions: "High nitrogen, flooding/rain damage to leaves, warm humid weather.",
    cultural: ["Use resistant varieties.", "Balanced nitrogen; avoid flood damage and clipping.", "Drain the field; do not raise water level."],
    chemical: [{ product: "Copper oxychloride 50% WP", activeIngredient: "copper oxychloride", dosePerAcre: "400 g in 200 L water", method: "Partial control only; combine with cultural measures.", phiDays: null, caution: "No reliable chemical cure — resistant varieties + balanced N are primary." }],
    ipmNote: "Manage with resistant varieties and nitrogen; chemicals give only partial suppression.",
    citationIds: ["ICAR_CP"],
  },
  {
    id: "rice-stem-borer", type: "pest", name: "Yellow stem borer", pathogen: "Scirpophaga incertulas",
    crops: ["rice"], severity: "high",
    symptoms: ["dead heart", "white ear", "dead hearts", "whiteheads", "bored stem", "central shoot drying"],
    favorableConditions: "Staggered planting, high nitrogen.",
    cultural: ["Clip seedling tips before transplanting.", "Set up light traps; release Trichogramma egg parasitoids.", "Remove and destroy egg masses and stubble."],
    chemical: [{ product: "Cartap hydrochloride 4G", activeIngredient: "cartap hydrochloride", dosePerAcre: "8 kg broadcast", method: "Apply granules in standing water at dead-heart stage.", phiDays: 30, caution: "Observe PHI; keep granules out of drinking-water channels." }],
    ipmNote: "Trichogramma + light traps handle most stem borer; granules only above threshold.",
    citationIds: ["ICAR_IPM", "CIBRC"],
  },
  // ---- Wheat ----
  {
    id: "wheat-yellow-rust", type: "disease", name: "Yellow (stripe) rust", pathogen: "Puccinia striiformis",
    crops: ["wheat"], severity: "high",
    symptoms: ["yellow stripes", "yellow pustules", "powdery yellow", "stripes on leaves", "orange-yellow spores"],
    favorableConditions: "Cool (10–15°C) humid weather, susceptible varieties, early appearance in northern hills/plains.",
    cultural: ["Grow resistant varieties; sow on time.", "Scout early — hill/foothill fields first.", "Avoid excess nitrogen."],
    chemical: [{ product: "Propiconazole 25% EC", activeIngredient: "propiconazole", dosePerAcre: "200 ml in 200 L water", method: "Spray at first pustules; repeat after 15 days if spreading.", phiDays: 35, caution: "Spray early — rust spreads fast once established." }],
    ipmNote: "A resistant variety is the cheapest control; fungicide only on early detection.",
    citationIds: ["ICAR_CP", "CIBRC"],
  },
  {
    id: "wheat-aphid", type: "pest", name: "Wheat aphids", pathogen: "Rhopalosiphum / Sitobion spp.",
    crops: ["wheat"], severity: "moderate",
    symptoms: ["aphids on ears", "honeydew", "sticky leaves", "sooty mould", "curling leaves", "colonies on spike"],
    favorableConditions: "Mild winter, late-sown crop.",
    cultural: ["Conserve ladybird beetles and syrphid flies (natural enemies usually suffice).", "Sow on time; avoid excess nitrogen."],
    chemical: [{ product: "Imidacloprid 17.8% SL", activeIngredient: "imidacloprid", dosePerAcre: "40 ml in 200 L water", method: "Spray only if natural enemies are scarce and colonies exceed threshold.", phiDays: 40, caution: "Avoid spraying at flowering to protect pollinators." }],
    ipmNote: "Natural enemies control most aphids; spray is rarely economic.",
    citationIds: ["ICAR_IPM", "CIBRC"],
  },
  // ---- Maize ----
  {
    id: "maize-faw", type: "pest", name: "Fall armyworm", pathogen: "Spodoptera frugiperda",
    crops: ["maize"], severity: "high",
    symptoms: ["whorl damage", "window-paning", "ragged holes", "frass in whorl", "scraped leaves", "papery windows"],
    favorableConditions: "Warm weather, staggered/late sowing, continuous maize.",
    cultural: ["Scout weekly; hand-pick and crush egg masses and larvae.", "Apply dry sand + lime (9:1) into the whorl of young plants.", "Set pheromone traps; conserve natural enemies; time sowing in the community."],
    chemical: [{ product: "Emamectin benzoate 5% SG", activeIngredient: "emamectin benzoate", dosePerAcre: "80 g in 200 L water", method: "Direct spray into the whorl at 2–3 larvae/plant.", phiDays: 7, caution: "Rotate modes of action; do not spray the same product repeatedly." }],
    ipmNote: "Early whorl treatment (sand+lime / bio) works; use chemicals only above threshold and rotate them.",
    citationIds: ["ICAR_IPM", "CIBRC"],
  },
  {
    id: "maize-tlb", type: "disease", name: "Turcicum leaf blight", pathogen: "Exserohilum turcicum",
    crops: ["maize"], severity: "moderate",
    symptoms: ["cigar-shaped lesions", "long grey-green lesions", "boat-shaped spots", "leaf blight", "elliptical lesions"],
    favorableConditions: "Moderate temperature, high humidity, dew.",
    cultural: ["Grow resistant hybrids; rotate crops.", "Remove and destroy infected debris."],
    chemical: [{ product: "Mancozeb 75% WP", activeIngredient: "mancozeb", dosePerAcre: "600 g in 200 L water", method: "Prophylactic/early spray; repeat at 10-day intervals in wet spells.", phiDays: 15, caution: "Ensure good coverage; a contact fungicide needs re-application after rain." }],
    ipmNote: "Resistant hybrids + rotation usually suffice; spray in prolonged wet weather.",
    citationIds: ["ICAR_CP", "CIBRC"],
  },
  // ---- Cotton ----
  {
    id: "cotton-whitefly", type: "pest", name: "Whitefly", pathogen: "Bemisia tabaci",
    crops: ["cotton"], severity: "high",
    symptoms: ["tiny white insects", "underside of leaves", "yellowing leaves", "sooty mould", "sticky leaves", "leaf curl virus"],
    favorableConditions: "Hot dry weather, pyrethroid overuse (resurgence), leaf-curl-virus vectoring.",
    cultural: ["Yellow sticky traps; neem oil sprays.", "Avoid synthetic pyrethroids (cause resurgence).", "Rogue leaf-curl-infected plants; conserve natural enemies."],
    chemical: [{ product: "Diafenthiuron 50% WP", activeIngredient: "diafenthiuron", dosePerAcre: "240 g in 200 L water", method: "Spray at threshold; ensure leaf-underside coverage.", phiDays: 21, caution: "Never use pyrethroids on whitefly — they worsen the outbreak." }],
    ipmNote: "Sticky traps + neem + avoiding pyrethroids is the core; whitefly also spreads leaf-curl virus, so act early.",
    citationIds: ["ICAR_IPM", "CIBRC"],
  },
  {
    id: "cotton-pink-bollworm", type: "pest", name: "Pink bollworm", pathogen: "Pectinophora gossypiella",
    crops: ["cotton"], severity: "high",
    symptoms: ["rosette flowers", "damaged bolls", "bored bolls", "pink larvae in bolls", "exit holes on bolls"],
    favorableConditions: "Extended cotton season, late-standing crop.",
    cultural: ["Install pheromone (gossyplure) traps for monitoring + mass trapping.", "Terminate the crop on time; destroy stalks (no extended/ratoon crop).", "Remove and destroy rosette flowers and damaged bolls."],
    chemical: [{ product: "Chlorantraniliprole 18.5% SC", activeIngredient: "chlorantraniliprole", dosePerAcre: "60 ml in 200 L water", method: "Spray at threshold catches / boll damage; rotate MoA.", phiDays: 21, caution: "Follow resistance management; do not extend the crop season." }],
    ipmNote: "Pheromone traps + timely crop termination are decisive; chemicals support, not replace, them.",
    citationIds: ["ICAR_IPM", "CIBRC"],
  },
  // ---- Sugarcane ----
  {
    id: "cane-early-shoot-borer", type: "pest", name: "Early shoot borer", pathogen: "Chilo infuscatellus",
    crops: ["sugarcane"], severity: "moderate",
    symptoms: ["dead heart", "dead hearts in young crop", "central shoot drying", "bore holes near base", "rotten straw smell"],
    favorableConditions: "Dry weather in early crop stage, light soils.",
    cultural: ["Trash mulching to conserve moisture and deter egg-laying.", "Early planting; earthing up; remove and destroy dead hearts.", "Release Trichogramma; light irrigation in dry spells."],
    chemical: [{ product: "Chlorantraniliprole 18.5% SC", activeIngredient: "chlorantraniliprole", dosePerAcre: "150 ml drench", method: "Soil application/drench near the base in early crop.", phiDays: null, caution: "Time it to early crop; PHI is not the concern for a long-duration crop but follow the label." }],
    ipmNote: "Trash mulch + early planting cut most damage; treat only in a confirmed early attack.",
    citationIds: ["ICAR_IPM", "CIBRC"],
  },
  {
    id: "cane-red-rot", type: "disease", name: "Red rot", pathogen: "Colletotrichum falcatum",
    crops: ["sugarcane"], severity: "high",
    symptoms: ["drying of crown", "red internodes", "white patches in split cane", "alcoholic smell", "reddening with cross bands", "withering"],
    favorableConditions: "Waterlogging, infected setts, monoculture.",
    cultural: ["Plant only disease-free setts from a healthy crop; use resistant varieties.", "Treat setts with hot water / carbendazim before planting.", "Rogue and destroy affected clumps; rotate; ensure drainage."],
    chemical: [{ product: "Carbendazim 50% WP (sett treatment)", activeIngredient: "carbendazim", dosePerAcre: "sett dip 0.1% solution", method: "Dip setts before planting — there is no in-field cure once established.", phiDays: null, caution: "No spray cures standing red rot — prevention (setts + variety) is the only reliable control." }],
    ipmNote: "Red rot has NO field cure — healthy setts, resistant varieties, and roguing are everything.",
    citationIds: ["ICAR_CP"],
  },
  // ---- Soybean ----
  {
    id: "soy-ymv", type: "disease", name: "Yellow mosaic virus", pathogen: "Mungbean yellow mosaic virus (whitefly-vectored)",
    crops: ["soybean"], severity: "high",
    symptoms: ["yellow mosaic", "mottling", "bright yellow patches", "puckered leaves", "green-yellow mosaic", "stunting"],
    favorableConditions: "High whitefly population, susceptible varieties.",
    cultural: ["Grow resistant/tolerant varieties; sow on time.", "Rogue infected plants early.", "Manage the whitefly vector (yellow sticky traps, neem)."],
    chemical: [{ product: "Thiamethoxam 25% WG (vector control)", activeIngredient: "thiamethoxam", dosePerAcre: "40 g in 200 L water", method: "Target the whitefly vector — the virus itself cannot be sprayed.", phiDays: 20, caution: "You are controlling the vector, not curing the virus; resistant varieties matter most." }],
    ipmNote: "The virus is incurable — resistant varieties + early vector control are the defense.",
    citationIds: ["ICAR_CP", "CIBRC"],
  },
  // ---- Groundnut ----
  {
    id: "groundnut-tikka", type: "disease", name: "Tikka leaf spot", pathogen: "Cercospora / Phaeoisariopsis",
    crops: ["groundnut"], severity: "moderate",
    symptoms: ["brown spots", "leaf spots with yellow halo", "circular spots", "dark spots on leaflets", "defoliation", "late leaf spot"],
    favorableConditions: "Warm humid weather, continuous groundnut cropping.",
    cultural: ["Crop rotation; resistant varieties.", "Destroy infected crop residue."],
    chemical: [{ product: "Mancozeb 75% WP", activeIngredient: "mancozeb", dosePerAcre: "500 g in 200 L water", method: "Spray at first spots; repeat at 15-day intervals; alternate with tebuconazole.", phiDays: 15, caution: "Rotate fungicide groups to avoid resistance." }],
    ipmNote: "Rotation + timely fungicide protects pod yield; alternate MoA.",
    citationIds: ["ICAR_CP", "CIBRC"],
  },
  // ---- Potato / tomato ----
  {
    id: "potato-late-blight", type: "disease", name: "Late blight", pathogen: "Phytophthora infestans",
    crops: ["potato", "tomato"], severity: "high",
    symptoms: ["water-soaked lesions", "dark blotches", "white growth underside", "rapid blackening", "rotting foliage", "brown patches with pale halo"],
    favorableConditions: "Cool moist cloudy weather; spreads explosively — forecast-driven.",
    cultural: ["Use certified seed; hill/earth up well.", "Destroy volunteer plants and cull piles.", "Follow the late-blight forecast; ensure airflow."],
    chemical: [
      { product: "Mancozeb 75% WP (protectant)", activeIngredient: "mancozeb", dosePerAcre: "600 g in 200 L water", method: "Prophylactic before disease onset / on forecast; repeat weekly in wet weather.", phiDays: 15, caution: "Protectant only — apply before infection." },
      { product: "Cymoxanil + Mancozeb (curative)", activeIngredient: "cymoxanil + mancozeb", dosePerAcre: "400 g in 200 L water", method: "On first appearance / high-risk forecast; alternate with protectant.", phiDays: 15, caution: "Rotate systemic + contact to manage resistance." },
    ],
    ipmNote: "Late blight is forecast-driven and fast — protectant sprays BEFORE onset beat curative ones.",
    citationIds: ["ICAR_CP", "CIBRC"],
  },
  {
    id: "potato-early-blight", type: "disease", name: "Early blight", pathogen: "Alternaria solani",
    crops: ["potato", "tomato"], severity: "moderate",
    symptoms: ["target spots", "concentric rings", "brown spots with rings", "bullseye lesions", "older leaves first"],
    favorableConditions: "Warm weather with dew, nutrient-stressed/older foliage.",
    cultural: ["Maintain balanced nutrition (avoid stress).", "Rotate crops; remove lower infected leaves and debris."],
    chemical: [{ product: "Chlorothalonil 75% WP", activeIngredient: "chlorothalonil", dosePerAcre: "400 g in 200 L water", method: "Spray at first target spots; repeat at 10–15-day intervals.", phiDays: 7, caution: "Good coverage of lower/older leaves is key." }],
    ipmNote: "Balanced nutrition + rotation limit early blight; contact fungicide manages outbreaks.",
    citationIds: ["ICAR_CP", "CIBRC"],
  },
];

const DISCLAIMER =
  "This is a suggested identification from symptoms/AI — CONFIRM with a KVK / plant-protection " +
  "expert before spraying. Use only CIB&RC-approved products at the LABEL dose, observe the " +
  "pre-harvest interval (PHI), wear protective equipment, and prefer cultural / biological (IPM) " +
  "measures first. Doses are indicative per acre; the product label is authoritative.";

// Security phase 4 (#24): looked up by crop, product, unit or source id that
// arrive in requests. With Object.prototype behind them, "constructor" or
// "toString" would look like a known entry. No prototype, no inherited keys.
Object.setPrototypeOf(SOURCES, null);

module.exports = { CATALOG_VERSION, SOURCES, ENTRIES, DISCLAIMER };
