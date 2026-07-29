# Single source of truth for the crop-calendar strings + the Kotlin CropCalendar.
# Emits values/calendar_strings.xml, values-hi/calendar_strings.xml, and CropCalendar.kt
# so the resource keys and the R.string/R.array refs are consistent by construction.

RES = "/Users/ronak/pcb phytospex/phytospex-app/android-app/app/src/main/res"
KT = "/Users/ronak/pcb phytospex/phytospex-app/android-app/app/src/main/java/com/dotasara/phytospex/data/analyzer/CropCalendar.kt"

# crop_key: (Crop enum, is_generic)
CROPS = [
    ("generic", None, True),
    ("wheat", "Wheat", False),
    ("rice", "Rice", False),
    ("maize", "Maize", False),
    ("cotton", "Cotton", False),
    ("sugarcane", "Sugarcane", False),
    ("vegetables", "Vegetables", False),
    ("pulses", "Pulses", False),
]
STAGES = [("sowing", "Sowing"), ("vegetative", "Vegetative"),
          ("reproductive", "Reproductive"), ("maturity", "Maturity")]

BOUNDARIES = {
    "wheat": (20, 45, 90), "rice": (20, 45, 75), "maize": (20, 45, 70),
    "cotton": (30, 60, 110), "sugarcane": (45, 120, 270),
    "vegetables": (20, 40, 70), "pulses": (20, 40, 70),
}

# DATA[crop][stage] = {name:(en,hi), window:(en,hi), summary:(en,hi), actions:[(en,hi),...]}
def S(en, hi): return (en, hi)
DATA = {
 "generic": {
  "sowing": dict(name=S("Land prep & sowing","भूमि तैयारी और बुवाई"), window=S("0–20 days after sowing","बुवाई के 0–20 दिन बाद"),
    summary=S("Seedbed and early root establishment.","बीज-क्यारी और शुरुआती जड़ स्थापना।"),
    actions=[S("Apply all phosphorus and potash plus part of the nitrogen as a basal dose at sowing.","पूरा फॉस्फोरस और पोटाश तथा कुछ नाइट्रोजन बुवाई के समय बेसल खुराक के रूप में डालें।"),
             S("Ensure good soil moisture for even germination.","समान अंकुरण के लिए मिट्टी में अच्छी नमी रखें।")]),
  "vegetative": dict(name=S("Vegetative growth","वानस्पतिक वृद्धि"), window=S("20–45 DAS","20–45 दिन"),
    summary=S("Leaves and roots build up — peak nitrogen demand.","पत्तियाँ और जड़ें बढ़ती हैं — नाइट्रोजन की सबसे अधिक माँग।"),
    actions=[S("Top-dress the remaining nitrogen (urea) now.","बची हुई नाइट्रोजन (यूरिया) की टॉप-ड्रेसिंग अभी करें।"),
             S("Keep the soil moist and control weeds early.","मिट्टी नम रखें और खरपतवार जल्दी नियंत्रित करें।")]),
  "reproductive": dict(name=S("Flowering","फूल अवस्था"), window=S("45–75 DAS","45–75 दिन"),
    summary=S("Flowering and setting — the most moisture-sensitive phase.","फूल और फल बनना — नमी के प्रति सबसे संवेदनशील चरण।"),
    actions=[S("Avoid heavy fresh nitrogen now; make sure potassium is adequate.","अभी भारी ताज़ा नाइट्रोजन न दें; पोटैशियम पर्याप्त रखें।"),
             S("Do not let the crop face water stress during flowering.","फूल आने के दौरान फसल को पानी की कमी न होने दें।")]),
  "maturity": dict(name=S("Maturity","परिपक्वता"), window=S("75+ DAS","75+ दिन"),
    summary=S("Grain/fruit filling and ripening.","दाना/फल भरना और पकना।"),
    actions=[S("Stop nitrogen — at this stage it only delays maturity.","नाइट्रोजन बंद करें — इस चरण में यह केवल पकाई में देरी करती है।"),
             S("Taper off irrigation as the crop approaches harvest.","कटाई नज़दीक आते ही सिंचाई कम करते जाएँ।")]),
 },
 "wheat": {
  "sowing": dict(name=S("Sowing / CRI","बुवाई / CRI"), window=S("0–20 DAS","0–20 दिन"),
    summary=S("Sowing to crown-root initiation.","बुवाई से क्राउन-रूट आरंभ तक।"),
    actions=[S("Drill all P (DAP/SSP) and K plus about half the nitrogen as basal.","पूरा P (DAP/SSP) और K तथा लगभग आधी नाइट्रोजन बेसल के रूप में डालें।"),
             S("The first irrigation at crown-root initiation (~21 days) is the most critical of the season.","क्राउन-रूट आरंभ (~21 दिन) पर पहली सिंचाई मौसम की सबसे अहम होती है।")]),
  "vegetative": dict(name=S("Tillering","कल्ले फूटना"), window=S("20–45 DAS","20–45 दिन"),
    summary=S("Tillering — the peak nitrogen demand.","कल्ले फूटना — नाइट्रोजन की सबसे अधिक माँग।"),
    actions=[S("Top-dress the remaining urea now, ideally with the CRI irrigation.","बची हुई यूरिया की टॉप-ड्रेसिंग अभी करें, अच्छा हो CRI सिंचाई के साथ।"),
             S("Remove weeds early so they don't rob the crop of nitrogen.","खरपतवार जल्दी हटाएँ ताकि वे फसल की नाइट्रोजन न छीनें।")]),
  "reproductive": dict(name=S("Jointing–Flowering","गाँठ–फूल अवस्था"), window=S("45–90 DAS","45–90 दिन"),
    summary=S("Jointing, booting and flowering.","गाँठ बनना, बाली फूलना और फूल आना।"),
    actions=[S("Hold heavy nitrogen; ensure irrigation at jointing, booting and flowering.","भारी नाइट्रोजन रोकें; गाँठ, बूटिंग और फूल पर सिंचाई सुनिश्चित करें।"),
             S("Scout for yellow/brown rust and treat early.","पीले/भूरे रतुआ की निगरानी करें और जल्दी उपचार करें।")]),
  "maturity": dict(name=S("Grain fill","दाना भरना"), window=S("90–120 DAS","90–120 दिन"),
    summary=S("Grain filling to ripening.","दाना भरने से पकने तक।"),
    actions=[S("Apply no more nitrogen.","अब और नाइट्रोजन न डालें।"),
             S("Give a light irrigation at grain fill, then let the field dry for harvest.","दाना भरते समय हल्की सिंचाई दें, फिर कटाई के लिए खेत सूखने दें।")]),
 },
 "rice": {
  "sowing": dict(name=S("Transplanting","रोपाई"), window=S("0–20 DAT","0–20 दिन"),
    summary=S("Transplanting and rooting.","रोपाई और जड़ पकड़ना।"),
    actions=[S("Apply P and K plus part of the nitrogen as basal before transplanting.","रोपाई से पहले P और K तथा कुछ नाइट्रोजन बेसल के रूप में डालें।"),
             S("Keep 2–5 cm of standing water while seedlings establish.","पौध जमने तक 2–5 सेमी खड़ा पानी रखें।")]),
  "vegetative": dict(name=S("Tillering","कल्ले फूटना"), window=S("20–45 DAT","20–45 दिन"),
    summary=S("Active tillering — peak nitrogen demand.","सक्रिय कल्ले फूटना — नाइट्रोजन की सबसे अधिक माँग।"),
    actions=[S("Top-dress nitrogen at active tillering.","सक्रिय कल्ले फूटने पर नाइट्रोजन की टॉप-ड्रेसिंग करें।"),
             S("Keep a thin water film and weed the field.","पानी की पतली परत रखें और खेत की निराई करें।")]),
  "reproductive": dict(name=S("Panicle–Flowering","बाली–फूल अवस्था"), window=S("45–75 DAT","45–75 दिन"),
    summary=S("Panicle initiation to flowering.","बाली बनने से फूल आने तक।"),
    actions=[S("Apply the panicle-initiation nitrogen split; potassium aids grain filling.","बाली-आरंभ की नाइट्रोजन खुराक दें; पोटैशियम दाना भरने में मदद करता है।"),
             S("Never let the field dry out at flowering — it is highly sensitive.","फूल आने पर खेत कभी न सूखने दें — यह बहुत संवेदनशील है।")]),
  "maturity": dict(name=S("Ripening","पकना"), window=S("75–110 DAT","75–110 दिन"),
    summary=S("Grain filling to ripening.","दाना भरने से पकने तक।"),
    actions=[S("Stop nitrogen.","नाइट्रोजन बंद करें।"),
             S("Drain the field about 10 days before harvest.","कटाई से लगभग 10 दिन पहले खेत का पानी निकाल दें।")]),
 },
 "maize": {
  "sowing": dict(name=S("Sowing","बुवाई"), window=S("0–20 DAS","0–20 दिन"),
    summary=S("Germination and early growth.","अंकुरण और शुरुआती वृद्धि।"),
    actions=[S("Apply basal P and K with a starter dose of nitrogen.","बेसल P और K के साथ नाइट्रोजन की शुरुआती खुराक डालें।"),
             S("Keep the seedbed moist for even emergence.","समान उगाव के लिए बीज-क्यारी नम रखें।")]),
  "vegetative": dict(name=S("Knee-high","घुटने तक ऊँचाई"), window=S("20–45 DAS","20–45 दिन"),
    summary=S("Rapid vegetative growth (knee-high, V6–V8).","तेज़ वानस्पतिक वृद्धि (घुटने तक, V6–V8)।"),
    actions=[S("Top-dress nitrogen at the knee-high stage.","घुटने तक ऊँचाई पर नाइट्रोजन की टॉप-ड्रेसिंग करें।"),
             S("Maintain steady moisture and control weeds.","लगातार नमी बनाए रखें और खरपतवार नियंत्रित करें।")]),
  "reproductive": dict(name=S("Tasseling–Silking","नर-मंजरी–सिल्किंग"), window=S("45–70 DAS","45–70 दिन"),
    summary=S("Tasseling and silking — most moisture-sensitive.","नर-मंजरी और सिल्किंग — नमी के प्रति सबसे संवेदनशील।"),
    actions=[S("Do not let the crop face water stress now — it sets the yield.","अभी फसल को पानी की कमी न होने दें — यही उपज तय करती है।"),
             S("Ensure potassium is adequate; avoid fresh heavy nitrogen.","पोटैशियम पर्याप्त रखें; ताज़ा भारी नाइट्रोजन से बचें।")]),
  "maturity": dict(name=S("Grain fill","दाना भरना"), window=S("70–100 DAS","70–100 दिन"),
    summary=S("Grain filling to maturity.","दाना भरने से परिपक्वता तक।"),
    actions=[S("Taper nitrogen and irrigation.","नाइट्रोजन और सिंचाई कम करते जाएँ।"),
             S("Let the cobs dry down before harvest.","कटाई से पहले भुट्टों को सूखने दें।")]),
 },
 "cotton": {
  "sowing": dict(name=S("Sowing","बुवाई"), window=S("0–30 DAS","0–30 दिन"),
    summary=S("Germination and seedling stage.","अंकुरण और पौध अवस्था।"),
    actions=[S("Apply basal P and K with a light nitrogen dose.","बेसल P और K के साथ हल्की नाइट्रोजन खुराक डालें।"),
             S("Ensure moisture for even germination.","समान अंकुरण के लिए नमी रखें।")]),
  "vegetative": dict(name=S("Squaring","स्क्वेयरिंग"), window=S("30–60 DAS","30–60 दिन"),
    summary=S("Vegetative growth and square formation.","वानस्पतिक वृद्धि और स्क्वेयर बनना।"),
    actions=[S("Top-dress nitrogen now.","अभी नाइट्रोजन की टॉप-ड्रेसिंग करें।"),
             S("Manage early sucking pests (jassids, whitefly).","शुरुआती रस-चूसक कीट (हरा तेला, सफेद मक्खी) पर नियंत्रण करें।")]),
  "reproductive": dict(name=S("Flowering–Boll","फूल–टिंडा"), window=S("60–110 DAS","60–110 दिन"),
    summary=S("Flowering and boll development — peak demand.","फूल और टिंडा विकास — सबसे अधिक माँग।"),
    actions=[S("Keep water and potassium adequate for boll filling.","टिंडा भरने के लिए पानी और पोटैशियम पर्याप्त रखें।"),
             S("Avoid water stress; spray micronutrients only if clearly deficient.","पानी की कमी से बचें; कमी स्पष्ट हो तभी सूक्ष्म-पोषक छिड़कें।")]),
  "maturity": dict(name=S("Boll opening","टिंडा खुलना"), window=S("110–160 DAS","110–160 दिन"),
    summary=S("Boll opening and maturity.","टिंडा खुलना और परिपक्वता।"),
    actions=[S("Stop nitrogen.","नाइट्रोजन बंद करें।"),
             S("Reduce irrigation to encourage uniform boll opening.","एक-समान टिंडा खुलने के लिए सिंचाई कम करें।")]),
 },
 "sugarcane": {
  "sowing": dict(name=S("Planting","रोपाई"), window=S("0–45 DAS","0–45 दिन"),
    summary=S("Germination and establishment.","अंकुरण और स्थापना।"),
    actions=[S("Apply basal P and K with part of the nitrogen.","बेसल P और K के साथ कुछ नाइट्रोजन डालें।"),
             S("Keep the field moist for good sett germination.","अच्छे अंकुरण के लिए खेत नम रखें।")]),
  "vegetative": dict(name=S("Tillering","कल्ले फूटना"), window=S("45–120 DAS","45–120 दिन"),
    summary=S("Tillering and early growth.","कल्ले फूटना और शुरुआती वृद्धि।"),
    actions=[S("Top-dress nitrogen and earth up the rows.","नाइट्रोजन की टॉप-ड्रेसिंग करें और कतारों पर मिट्टी चढ़ाएँ।"),
             S("Weed the inter-rows and keep moisture steady.","कतारों के बीच निराई करें और नमी बनाए रखें।")]),
  "reproductive": dict(name=S("Grand growth","मुख्य वृद्धि"), window=S("120–270 DAS","120–270 दिन"),
    summary=S("Grand growth — peak nitrogen, potash and water demand.","मुख्य वृद्धि — नाइट्रोजन, पोटाश और पानी की सबसे अधिक माँग।"),
    actions=[S("Ensure full irrigation and adequate potash.","पूरी सिंचाई और पर्याप्त पोटाश सुनिश्चित करें।"),
             S("Prop or tie the canes to prevent lodging.","गिरने से बचाने के लिए गन्नों को सहारा दें या बाँधें।")]),
  "maturity": dict(name=S("Ripening","पकना"), window=S("270–360 DAS","270–360 दिन"),
    summary=S("Ripening and sugar accumulation.","पकना और शर्करा जमा होना।"),
    actions=[S("Withhold nitrogen.","नाइट्रोजन रोक दें।"),
             S("Reduce irrigation before harvest to raise sugar recovery.","शर्करा बढ़ाने के लिए कटाई से पहले सिंचाई कम करें।")]),
 },
 "vegetables": {
  "sowing": dict(name=S("Transplanting","रोपाई"), window=S("0–20 DAS","0–20 दिन"),
    summary=S("Nursery to transplanting.","नर्सरी से रोपाई तक।"),
    actions=[S("Apply basal P and K with a light nitrogen dose.","बेसल P और K के साथ हल्की नाइट्रोजन खुराक डालें।"),
             S("Transplant healthy seedlings into moist soil.","स्वस्थ पौध को नम मिट्टी में रोपें।")]),
  "vegetative": dict(name=S("Vegetative","वानस्पतिक"), window=S("20–40 DAS","20–40 दिन"),
    summary=S("Leafy growth.","पत्तेदार वृद्धि।"),
    actions=[S("Feed nitrogen little and often rather than one big dose.","एक बड़ी खुराक के बजाय नाइट्रोजन थोड़ा-थोड़ा बार-बार दें।"),
             S("Keep moisture steady to avoid checks in growth.","वृद्धि रुकने से बचाने के लिए नमी स्थिर रखें।")]),
  "reproductive": dict(name=S("Flowering–Fruiting","फूल–फल अवस्था"), window=S("40–70 DAS","40–70 दिन"),
    summary=S("Flowering and fruit set.","फूल आना और फल बनना।"),
    actions=[S("Supply potassium and calcium for fruit quality.","फल गुणवत्ता के लिए पोटैशियम और कैल्शियम दें।"),
             S("Irrigate evenly — swings in moisture cause cracking and blossom-end rot.","एक-समान सिंचाई करें — नमी में उतार-चढ़ाव से फल फटते हैं और ब्लॉसम-एंड रॉट होता है।")]),
  "maturity": dict(name=S("Harvest","कटाई"), window=S("70+ DAS","70+ दिन"),
    summary=S("Fruiting and repeated harvest.","फल आना और बार-बार तुड़ाई।"),
    actions=[S("Reduce nitrogen late in the cycle.","चक्र के अंत में नाइट्रोजन कम करें।"),
             S("Maintain steady moisture through the picking period.","तुड़ाई अवधि भर स्थिर नमी बनाए रखें।")]),
 },
 "pulses": {
  "sowing": dict(name=S("Sowing","बुवाई"), window=S("0–20 DAS","0–20 दिन"),
    summary=S("Germination and nodulation start.","अंकुरण और ग्रंथि बनना शुरू।"),
    actions=[S("Apply full phosphorus with only a small starter of nitrogen — pulses fix their own.","पूरा फॉस्फोरस और बहुत थोड़ी शुरुआती नाइट्रोजन दें — दालें अपनी नाइट्रोजन खुद बनाती हैं।"),
             S("Treat the seed with Rhizobium culture if available.","उपलब्ध हो तो बीज को राइज़ोबियम कल्चर से उपचारित करें।")]),
  "vegetative": dict(name=S("Vegetative","वानस्पतिक"), window=S("20–40 DAS","20–40 दिन"),
    summary=S("Branching; root nodules fix nitrogen.","शाखाएँ बनना; जड़-ग्रंथियाँ नाइट्रोजन स्थिर करती हैं।"),
    actions=[S("Rely on nitrogen fixation — do not over-apply urea.","नाइट्रोजन स्थिरीकरण पर निर्भर रहें — यूरिया अधिक न डालें।"),
             S("Ensure phosphorus and a light irrigation for good nodulation.","अच्छी ग्रंथियों के लिए फॉस्फोरस और हल्की सिंचाई सुनिश्चित करें।")]),
  "reproductive": dict(name=S("Flowering–Podding","फूल–फली अवस्था"), window=S("40–70 DAS","40–70 दिन"),
    summary=S("Flowering and pod filling.","फूल आना और फली भरना।"),
    actions=[S("Avoid fresh nitrogen; a foliar spray helps only if clearly deficient.","ताज़ा नाइट्रोजन से बचें; कमी स्पष्ट हो तभी पर्ण-छिड़काव लाभकारी है।"),
             S("Keep moisture adequate at flowering and pod fill.","फूल और फली भरते समय नमी पर्याप्त रखें।")]),
  "maturity": dict(name=S("Maturity","परिपक्वता"), window=S("70–100 DAS","70–100 दिन"),
    summary=S("Pod maturity and drying.","फली पकना और सूखना।"),
    actions=[S("Stop irrigation as the pods mature.","फली पकते ही सिंचाई बंद करें।"),
             S("Harvest at the right moisture to avoid shattering.","बिखरने से बचाने के लिए सही नमी पर कटाई करें।")]),
 },
}

def esc(s):
    return s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace("'", "\\'")

def emit_xml(idx):  # idx 0=en, 1=hi
    lines = ['<resources>', '    <!-- Crop calendar (generated by scripts/gen_calendar.py — edit there) -->']
    for ck, _enum, _gen in CROPS:
        for sk, _se in STAGES:
            d = DATA[ck][sk]
            base = f"cal_{ck}_{sk}"
            lines.append(f'    <string name="{base}_name">{esc(d["name"][idx])}</string>')
            lines.append(f'    <string name="{base}_window">{esc(d["window"][idx])}</string>')
            lines.append(f'    <string name="{base}_summary">{esc(d["summary"][idx])}</string>')
            lines.append(f'    <string-array name="{base}_actions">')
            for a in d["actions"]:
                lines.append(f'        <item>{esc(a[idx])}</item>')
            lines.append('    </string-array>')
        lines.append('')
    lines.append('</resources>')
    return '\n'.join(lines) + '\n'

open(f"{RES}/values/calendar_strings.xml", "w").write(emit_xml(0))
open(f"{RES}/values-hi/calendar_strings.xml", "w").write(emit_xml(1))

def stage_expr(ck, sk, se):
    base = f"cal_{ck}_{sk}"
    return (f"        s(CropStage.{se}, R.string.{base}_name, R.string.{base}_window, "
            f"R.string.{base}_summary, R.array.{base}_actions),")

def list_block(ck):
    out = []
    for sk, se in STAGES:
        out.append(stage_expr(ck, sk, se))
    return "\n".join(out)

kt = f'''package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.R
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.CropStage
import com.dotasara.phytospex.domain.model.CropStageInfo

/**
 * Conservative, widely-accepted crop calendars for the crops the app advises on.
 * Content (names, windows, summaries, actions) lives in the calendar_strings.xml
 * resource files (res/values, res/values-hi) as resource ids so it localizes with
 * the app language; this file only maps each
 * crop+stage to those ids and holds the day-boundary math. Generated from
 * scripts/gen_calendar.py — edit the generator, not this file, for content.
 *
 * Timing is indicative and shifts with variety, sowing date and climate — the UI
 * says so. Values are agronomic guidance, not a prescription.
 */
object CropCalendar {{

    /** All four stages for a crop, in growth order. */
    fun stages(crop: Crop): List<CropStageInfo> = calendars[crop] ?: generic

    /** The info for one stage of a crop (never null for a valid stage). */
    fun info(crop: Crop, stage: CropStage): CropStageInfo? =
        stages(crop).firstOrNull {{ it.stage == stage }}

    /** Best-effort: which stage a crop is in at [daysAfterSowing]; null if negative. */
    fun stageForDaysAfterSowing(crop: Crop, daysAfterSowing: Int): CropStage? {{
        if (daysAfterSowing < 0) return null
        val b = boundaries[crop] ?: genericBoundaries
        return when {{
            daysAfterSowing < b[0] -> CropStage.Sowing
            daysAfterSowing < b[1] -> CropStage.Vegetative
            daysAfterSowing < b[2] -> CropStage.Reproductive
            else -> CropStage.Maturity
        }}
    }}

    // Day thresholds separating [Sowing | Vegetative | Reproductive | Maturity].
    private val genericBoundaries = intArrayOf(20, 45, 75)
    private val boundaries: Map<Crop, IntArray> = mapOf(
{chr(10).join(f'        Crop.{c} to intArrayOf({b[0]}, {b[1]}, {b[2]}),' for c,b in [("Wheat",BOUNDARIES["wheat"]),("Rice",BOUNDARIES["rice"]),("Maize",BOUNDARIES["maize"]),("Cotton",BOUNDARIES["cotton"]),("Sugarcane",BOUNDARIES["sugarcane"]),("Vegetables",BOUNDARIES["vegetables"]),("Pulses",BOUNDARIES["pulses"])])}
    )

    private fun s(stage: CropStage, nameRes: Int, windowRes: Int, summaryRes: Int, actionsRes: Int) =
        CropStageInfo(stage, nameRes, windowRes, summaryRes, actionsRes)

    private val generic = listOf(
{list_block("generic")}
    )

    private val calendars: Map<Crop, List<CropStageInfo>> = mapOf(
'''
for ck, enum, gen in CROPS:
    if gen: continue
    kt += f"        Crop.{enum} to listOf(\n{list_block(ck)}\n        ),\n"
kt += "    )\n}\n"
open(KT, "w").write(kt)

n_str = len(CROPS)*len(STAGES)*3
n_arr = len(CROPS)*len(STAGES)
print(f"wrote calendar_strings.xml (en+hi): {n_str} strings + {n_arr} string-arrays each")
print(f"wrote CropCalendar.kt")
