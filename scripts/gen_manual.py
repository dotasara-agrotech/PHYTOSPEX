# Single source of truth for the user-manual content + ManualScreen.kt.
# Emits res/values/manual_strings.xml, res/values-hi/manual_strings.xml, and
# ManualScreen.kt so resource keys and R.string refs stay consistent.
# Item kinds: ("t", en, hi) = ManualText; ("s", n, en, hi) = NumberedStep(n, …).

RES = "/Users/ronak/pcb phytospex/phytospex-app/android-app/app/src/main/res"
KT = "/Users/ronak/pcb phytospex/phytospex-app/android-app/app/src/main/java/com/dotasara/phytospex/ui/screens/manual/ManualScreen.kt"

def T(en, hi): return ("t", en, hi)
def S(n, en, hi): return ("s", n, en, hi)

# (id, icon, title_en, title_hi, [items])
SECTIONS = [
 ("intro", "Info", "What is PHYTOSPEX?", "PHYTOSPEX क्या है?", [
   T("PHYTOSPEX is a handheld soil sensor. It shines eight colours of light (from violet 405 nm to near-infrared 940 nm) into a soil sample and measures how much reflects back. That reflection pattern is turned into soil health readings — pH, moisture, organic matter and the main nutrients — in a couple of minutes, right in the field.",
     "PHYTOSPEX एक हैंडहेल्ड मिट्टी सेंसर है। यह मिट्टी के नमूने पर आठ रंगों की रोशनी (बैंगनी 405 nm से निकट-अवरक्त 940 nm तक) डालता है और मापता है कि कितनी वापस परावर्तित होती है। उस परावर्तन पैटर्न को कुछ ही मिनटों में, खेत में ही, मिट्टी स्वास्थ्य पाठ्यांक — pH, नमी, जैविक पदार्थ और मुख्य पोषक तत्व — में बदल दिया जाता है।"),
   T("It is not a lab replacement for legal certificates, but a fast, repeatable guide to help you decide what your soil needs.",
     "यह कानूनी प्रमाणपत्रों के लिए प्रयोगशाला का विकल्प नहीं है, बल्कि यह तय करने में मदद करने वाला एक तेज़, दोहराने योग्य मार्गदर्शक है कि आपकी मिट्टी को क्या चाहिए।"),
 ]),
 ("device", "Widgets", "Know your device", "अपने डिवाइस को जानें", [
   T("The unit has a few parts you'll use:", "इकाई के कुछ हिस्से हैं जिनका आप उपयोग करेंगे:"),
   S(1, "Sensor window — the flat opening you press against soil.", "सेंसर विंडो — सपाट खुला भाग जिसे आप मिट्टी पर दबाते हैं।"),
   S(2, "Power button — press to switch on/off.", "पावर बटन — चालू/बंद करने के लिए दबाएँ।"),
   S(3, "Status light — shows power, connection and scanning state.", "स्टेटस लाइट — पावर, कनेक्शन और स्कैनिंग स्थिति दिखाती है।"),
   S(4, "USB-C port — for charging.", "USB-C पोर्ट — चार्जिंग के लिए।"),
   S(5, "White reference cap — used during calibration.", "श्वेत संदर्भ कैप — कैलिब्रेशन के दौरान उपयोग होती है।"),
 ]),
 ("charge", "BatteryChargingFull", "Charge the battery", "बैटरी चार्ज करें", [
   S(1, "Plug a USB-C cable into the port and a phone charger.", "USB-C केबल को पोर्ट और फ़ोन चार्जर में लगाएँ।"),
   S(2, "The status light shows charging; it changes when full.", "स्टेटस लाइट चार्जिंग दिखाती है; पूरा होने पर बदल जाती है।"),
   S(3, "A full charge lasts for many scans. The app shows the exact battery percentage once connected.", "एक पूरा चार्ज कई स्कैन तक चलता है। कनेक्ट होने पर ऐप सटीक बैटरी प्रतिशत दिखाता है।"),
   T("The device uses a rechargeable 18650 cell. Charge fully before first use.", "डिवाइस में रिचार्जेबल 18650 सेल है। पहले उपयोग से पहले पूरा चार्ज करें।"),
 ]),
 ("power", "PowerSettingsNew", "Turn on &amp; the status light", "चालू करना और स्टेटस लाइट", [
   S(1, "Press the power button. The status light comes on.", "पावर बटन दबाएँ। स्टेटस लाइट जल जाती है।"),
   S(2, "After a moment the light pulses — this means the device has created its WiFi hotspot and is ready to connect.", "थोड़ी देर बाद लाइट पल्स करती है — इसका मतलब है डिवाइस ने अपना WiFi हॉटस्पॉट बना लिया है और कनेक्ट होने के लिए तैयार है।"),
   T("Light guide: steady = on, pulsing = ready to connect, spinning/among colours = scanning, red = attention needed (see Troubleshooting).", "लाइट गाइड: स्थिर = चालू, पल्स = कनेक्ट के लिए तैयार, घूमती/रंग बदलती = स्कैनिंग, लाल = ध्यान चाहिए (समस्या-समाधान देखें)।"),
 ]),
 ("wifi", "Wifi", "Connect over WiFi", "WiFi से कनेक्ट करें", [
   S(1, "On the app home, tap New soil scan (or Connect device).", "ऐप होम पर, नई मिट्टी स्कैन (या डिवाइस कनेक्ट करें) दबाएँ।"),
   S(2, "Allow location/nearby-devices permission — Android needs it to find the device.", "स्थान/निकटवर्ती-डिवाइस अनुमति दें — डिवाइस खोजने के लिए Android को इसकी ज़रूरत है।"),
   S(3, "Tap Scan for devices. Choose the one named PHYTOSPEX-XXXX.", "डिवाइस खोजें दबाएँ। PHYTOSPEX-XXXX नाम वाला चुनें।"),
   S(4, "The app joins the device and loads its details automatically.", "ऐप डिवाइस से जुड़ता है और उसके विवरण अपने आप लोड करता है।"),
   T("The device makes its own WiFi hotspot; you don't need internet to connect or to scan soil. Keep mobile data on if you also want weather and AI features at the same time.", "डिवाइस अपना WiFi हॉटस्पॉट बनाता है; कनेक्ट करने या मिट्टी स्कैन करने के लिए इंटरनेट की ज़रूरत नहीं। साथ ही मौसम और AI सुविधाएँ चाहिए तो मोबाइल डेटा चालू रखें।"),
 ]),
 ("calibrate", "Tune", "Calibrate before scanning", "स्कैन से पहले कैलिब्रेट करें", [
   T("Calibration teaches the device what 'bright' and 'dark' look like right now, so readings stay accurate as light and temperature change. Do it at the start of a session and if the temperature changes a lot.", "कैलिब्रेशन डिवाइस को सिखाता है कि अभी 'उजला' और 'अँधेरा' कैसा दिखता है, ताकि रोशनी और तापमान बदलने पर भी पाठ्यांक सटीक रहें। इसे सत्र की शुरुआत में और तापमान बहुत बदलने पर करें।"),
   S(1, "Open the device screen and tap Calibrate.", "डिवाइस स्क्रीन खोलें और कैलिब्रेट करें दबाएँ।"),
   S(2, "Place the white reference cap over the sensor, tap Run white.", "सेंसर पर श्वेत संदर्भ कैप लगाएँ, श्वेत चलाएँ दबाएँ।"),
   S(3, "Cover the sensor completely (dark), tap Run dark.", "सेंसर को पूरी तरह ढकें (अँधेरा), डार्क चलाएँ दबाएँ।"),
   S(4, "When it shows Calibrated, you're ready to scan.", "जब कैलिब्रेट हो गया दिखे, आप स्कैन के लिए तैयार हैं।"),
 ]),
 ("sample", "Agriculture", "Take a good soil sample", "अच्छा मिट्टी नमूना लें", [
   S(1, "Clear surface debris (leaves, stones) from a small patch.", "एक छोटे हिस्से से सतही कचरा (पत्ते, पत्थर) हटाएँ।"),
   S(2, "Take soil from root depth (about 5–15 cm), not just the top crust.", "जड़ की गहराई (लगभग 5–15 सेमी) से मिट्टी लें, केवल ऊपरी परत से नहीं।"),
   S(3, "Break up clods; remove roots and stones. Slightly level it.", "ढेले तोड़ें; जड़ें और पत्थर हटाएँ। इसे हल्का समतल करें।"),
   S(4, "For a field, mix samples from a few spots for a fair average.", "खेत के लिए, उचित औसत हेतु कुछ जगहों के नमूने मिलाएँ।"),
   T("Consistency matters more than perfection — sample the same way each time so results are comparable.", "पूर्णता से अधिक निरंतरता मायने रखती है — हर बार एक ही तरीके से नमूना लें ताकि परिणाम तुलनीय हों।"),
 ]),
 ("scan", "Biotech", "Run a soil scan", "मिट्टी स्कैन चलाएँ", [
   S(1, "On the device screen tap Scan soil.", "डिवाइस स्क्रीन पर मिट्टी स्कैन दबाएँ।"),
   S(2, "Press the sensor window flat against the prepared soil, blocking outside light.", "सेंसर विंडो को तैयार मिट्टी पर सपाट दबाएँ, बाहरी रोशनी रोकते हुए।"),
   S(3, "Hold still while the eight wavelengths fire — you'll see the spectrum build up live.", "जब आठ तरंगदैर्घ्य चलें तब स्थिर रहें — आप स्पेक्ट्रम को लाइव बनते देखेंगे।"),
   S(4, "When it finishes, the app analyses it and shows your result.", "समाप्त होने पर, ऐप उसका विश्लेषण कर आपका परिणाम दिखाता है।"),
 ]),
 ("camera", "PhotoCamera", "Use the AI camera (optional)", "AI कैमरा का उपयोग (वैकल्पिक)", [
   T("Photograph leaves to check for visual signs of deficiency or disease. This is optional and works on its own or together with a soil scan for a combined diagnosis.", "कमी या रोग के दृश्य संकेत जाँचने के लिए पत्तियों की फ़ोटो लें। यह वैकल्पिक है और अकेले या मिट्टी स्कैन के साथ संयुक्त निदान के लिए काम करता है।"),
   S(1, "Tap AI camera on the home screen or from a result.", "होम स्क्रीन पर या परिणाम से AI कैमरा दबाएँ।"),
   S(2, "Fill the frame with a healthy-to-affected leaf, in good light.", "अच्छी रोशनी में, फ़्रेम को स्वस्थ-से-प्रभावित पत्ती से भरें।"),
   S(3, "Capture a few leaves; review and retake if blurry.", "कुछ पत्तियाँ कैप्चर करें; धुंधली हों तो देखकर दोबारा लें।"),
   S(4, "Tap Analyze to add the findings to your result.", "निष्कर्ष अपने परिणाम में जोड़ने के लिए विश्लेषण दबाएँ।"),
 ]),
 ("results", "Assessment", "Read your results", "अपने परिणाम पढ़ें", [
   T("Each result has:", "हर परिणाम में है:"),
   S(1, "An overall soil score and one-line summary.", "एक समग्र मिट्टी स्कोर और एक-पंक्ति सारांश।"),
   S(2, "Key values — pH, moisture, organic matter, N, P, K, EC — each with a Low / OK / High tag.", "मुख्य मान — pH, नमी, जैविक पदार्थ, N, P, K, EC — हर एक पर कम / ठीक / अधिक टैग।"),
   S(3, "The raw spectrum (tap to expand) for advanced users.", "उन्नत उपयोगकर्ताओं के लिए कच्चा स्पेक्ट्रम (विस्तार हेतु दबाएँ)।"),
   S(4, "Leaf findings, if you added photos.", "पत्ती निष्कर्ष, यदि आपने फ़ोटो जोड़ी हों।"),
   T("Colours: green = in range, amber = watch, red = needs attention.", "रंग: हरा = सीमा में, पीला = ध्यान दें, लाल = ध्यान चाहिए।"),
 ]),
 ("advice", "Science", "Fertilizer &amp; treatment advice", "उर्वरक और उपचार सलाह", [
   T("Based on the readings (and your crop, if selected) the app suggests ranked actions — fertilizer type and rough dose, soil amendments like lime or compost, and irrigation notes — with the reason for each.", "पाठ्यांकों (और चुनी गई फसल) के आधार पर ऐप क्रमबद्ध कार्य सुझाता है — उर्वरक प्रकार और मोटी खुराक, चूना या कम्पोस्ट जैसे मृदा सुधारक, और सिंचाई सुझाव — हर एक के कारण के साथ।"),
   T("Treat these as guidance. For large applications or unusual soils, confirm with a local agronomist and follow product labels and local regulations.", "इन्हें मार्गदर्शन मानें। बड़े प्रयोग या असामान्य मिट्टी के लिए, स्थानीय कृषि विशेषज्ञ से पुष्टि करें और उत्पाद लेबल व स्थानीय नियमों का पालन करें।"),
 ]),
 ("fieldinfo", "Cloud", "Field &amp; soil info", "खेत और मिट्टी की जानकारी", [
   T("With internet on, the app also shows weather, rainfall and the typical soil for your GPS location. This is general reference to plan around — it is clearly separated from your device's measured readings.", "इंटरनेट चालू होने पर, ऐप आपके GPS स्थान के लिए मौसम, वर्षा और सामान्य मिट्टी भी दिखाता है। यह योजना बनाने का सामान्य संदर्भ है — यह आपके डिवाइस के मापे गए पाठ्यांकों से स्पष्ट रूप से अलग है।"),
 ]),
 ("care", "Build", "Care &amp; maintenance", "देखभाल और रखरखाव", [
   S(1, "Keep the sensor window clean; wipe gently with a soft, dry cloth.", "सेंसर विंडो साफ़ रखें; नरम, सूखे कपड़े से धीरे पोंछें।"),
   S(2, "Don't scratch or press hard objects on the window.", "विंडो पर खरोंच या कठोर वस्तुएँ न दबाएँ।"),
   S(3, "Store dry, out of direct sun and extreme heat.", "सूखा रखें, सीधी धूप और अत्यधिक गर्मी से दूर।"),
   S(4, "Recharge every few months if unused.", "उपयोग न होने पर हर कुछ महीनों में रिचार्ज करें।"),
 ]),
 ("trouble", "HelpOutline", "Troubleshooting", "समस्या-समाधान", [
   T("Device not found: make sure it's on and the light is pulsing; keep the phone close; grant location/nearby-devices permission; try again.", "डिवाइस नहीं मिला: सुनिश्चित करें कि यह चालू है और लाइट पल्स कर रही है; फ़ोन पास रखें; स्थान/निकटवर्ती-डिवाइस अनुमति दें; फिर से कोशिश करें।"),
   T("Scan blocked: calibrate first — a scan needs a valid calibration.", "स्कैन रुका: पहले कैलिब्रेट करें — स्कैन के लिए मान्य कैलिब्रेशन चाहिए।"),
   T("Odd readings: re-seat the sensor flat on soil with no outside light; re-calibrate if the temperature changed a lot.", "अजीब पाठ्यांक: सेंसर को बिना बाहरी रोशनी के मिट्टी पर सपाट दोबारा लगाएँ; तापमान बहुत बदला हो तो फिर कैलिब्रेट करें।"),
   T("Won't turn on: charge for a while, then retry the power button.", "चालू नहीं होता: कुछ देर चार्ज करें, फिर पावर बटन दोबारा दबाएँ।"),
   T("Still stuck? Use Contact us to reach Dotasara Agrotech support.", "फिर भी अटके? Dotasara Agrotech सहायता तक पहुँचने के लिए संपर्क करें का उपयोग करें।"),
 ]),
 ("safety", "Shield", "Safety", "सुरक्षा", [
   S(1, "Don't look directly into the sensor LEDs during a scan.", "स्कैन के दौरान सेंसर LED में सीधे न देखें।"),
   S(2, "Keep the device away from water and don't submerge it.", "डिवाइस को पानी से दूर रखें और डुबोएँ नहीं।"),
   S(3, "Use only a standard USB-C charger; don't damage the battery.", "केवल मानक USB-C चार्जर का उपयोग करें; बैटरी को नुकसान न पहुँचाएँ।"),
   S(4, "Keep away from small children.", "छोटे बच्चों से दूर रखें।"),
 ]),
]

EXTRA = [
 ("man_getting_started", "Getting started", "शुरुआत करें"),
 ("man_tip", "Tip: the same steps appear as short hints inside each screen while you work. This manual is always here under Help.",
            "सुझाव: काम करते समय यही चरण हर स्क्रीन में छोटे संकेत के रूप में दिखते हैं। यह मैनुअल हमेशा मदद के अंदर यहाँ है।"),
]

def esc(s): return s.replace('&amp;','&').replace('&','&amp;').replace('<','&lt;').replace('>','&gt;').replace("'","\\'")

def en_hi(it):
    return (it[1], it[2]) if it[0] == "t" else (it[2], it[3])  # T(en,hi) vs S(n,en,hi)

def emit_xml(idx):
    L = ['<resources>', '    <!-- User manual (generated by scripts/gen_manual.py — edit there) -->']
    for sid, icon, ten, thi, items in SECTIONS:
        L.append(f'    <string name="man_{sid}_title">{esc(ten if idx==0 else thi)}</string>')
        for i, it in enumerate(items, 1):
            val = en_hi(it)[idx]
            L.append(f'    <string name="man_{sid}_b{i}">{esc(val)}</string>')
        L.append('')
    for key, en, hi in EXTRA:
        L.append(f'    <string name="{key}">{esc(en if idx==0 else hi)}</string>')
    L.append('</resources>')
    return '\n'.join(L) + '\n'

open(f"{RES}/values/manual_strings.xml","w").write(emit_xml(0))
open(f"{RES}/values-hi/manual_strings.xml","w").write(emit_xml(1))

def body(items, sid):
    out=[]
    for i, it in enumerate(items, 1):
        key=f"R.string.man_{sid}_b{i}"
        if it[0]=="t": out.append(f"            ManualText(stringResource({key}))")
        else: out.append(f"            NumberedStep({it[1]}, stringResource({key}))")
    return "\n".join(out)

sections_kt=[]
for sid, icon, ten, thi, items in SECTIONS:
    sections_kt.append(
f'''    ManualSection(stringResource(R.string.man_{sid}_title), Icons.Rounded.{icon}) {{
        Column {{
{body(items, sid)}
        }}
    }},''')

icons = sorted({icon for _,icon,_,_,_ in SECTIONS})
icon_imports = "\n".join(f"import androidx.compose.material.icons.rounded.{ic}" for ic in icons)

kt = f'''package com.dotasara.phytospex.ui.screens.manual

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.material.icons.Icons
{icon_imports}
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import com.dotasara.phytospex.R
import com.dotasara.phytospex.ui.components.ExpandableCard
import com.dotasara.phytospex.ui.components.ManualText
import com.dotasara.phytospex.ui.components.NumberedStep
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.components.SectionHeader
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme

private data class ManualSection(
    val title: String,
    val icon: ImageVector,
    val body: @Composable () -> Unit,
)

/**
 * The user manual: how to use PHYTOSPEX and every feature it needs. Content is
 * an accordion so a farmer can jump straight to a task. Text lives in the
 * manual_strings.xml resource files (localized); generated from
 * scripts/gen_manual.py — edit the generator, not this file, for content.
 */
@Composable
fun ManualScreen(nav: AppNavigator) {{
    ScreenScaffold(title = stringResource(R.string.manual_title), onBack = nav::back) {{
        SectionHeader(stringResource(R.string.man_getting_started))
        manualSections().forEachIndexed {{ i, s ->
            ExpandableCard(title = s.title, icon = s.icon, initiallyExpanded = i == 0) {{
                s.body()
            }}
        }}
        Spacer(Modifier.height(AppTheme.dimens.lg))
        ManualText(stringResource(R.string.man_tip))
        Spacer(Modifier.height(AppTheme.dimens.xl))
    }}
}}

@Composable
private fun manualSections(): List<ManualSection> = listOf(
{chr(10).join(sections_kt)}
)
'''
open(KT,"w").write(kt)
n = sum(1+len(items) for _,_,_,_,items in SECTIONS) + len(EXTRA)
print(f"wrote manual_strings.xml (en+hi): {n} strings; ManualScreen.kt with {len(SECTIONS)} sections, icons={icons}")
