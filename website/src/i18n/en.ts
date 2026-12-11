/**
 * English copy. Keys are shared with hi.ts — every key here must exist there.
 *
 * Two rules govern this copy and they are not stylistic:
 *  1. Standing principle 9 — never overstate measurement confidence. The
 *     instrument is not yet lab-calibrated (phase H07), so nothing here claims
 *     laboratory accuracy, and the limitation is stated on the pages that matter.
 *  2. The device is pre-certification (WPC/ETA + BIS, phases P01/P02). Until
 *     those close it cannot be sold at scale, so the site offers pilots and
 *     enquiries — not a checkout.
 * Both should be revisited when H07 and P01/P02 land.
 */
export const en = {
  /* --- Chrome --- */
  "site.name": "Dotasara Agrotech",
  "site.tagline": "Field instruments for Indian farms",
  "site.description":
    "Dotasara Agrotech builds field instruments and advisory software for Indian agriculture: PHYTOSPEX reads the soil, ENTOVE watches a plot for crop pests.",

  "nav.home": "Home",
  "nav.products": "Products",
  "nav.howItWorks": "How it works",
  "nav.about": "About",
  "nav.contact": "Contact",
  "nav.careers": "Careers",
  "nav.menu": "Menu",
  "nav.skip": "Skip to main content",

  "lang.switch": "Language",
  "lang.en": "English",
  "lang.hi": "हिन्दी",

  /* --- Shared --- */
  "cta.enquire": "Request a demo",
  "cta.talk": "Talk to us",
  "cta.learnMore": "Learn more",
  "cta.viewProduct": "View details",
  "cta.allProducts": "All products",
  "common.priceOnRequest": "Price on request",
  "common.inDevelopment": "In field validation",
  "common.available": "Available",
  "common.backTo": "Back to",

  /* --- Home --- */
  "home.hero.eyebrow": "Dotasara Agrotech",
  // "soil" became "field" when ENTOVE joined the range: the sentence has to
  // cover what you put into a plot AND what is eating it. The economics framing
  // is load-bearing and kept — both products exist to stop money being spent on
  // a guess. The old lede ended "without a signal", which was true of PHYTOSPEX
  // and is now false as a company claim: ENTOVE reports over cellular.
  "home.hero.title": "Know your field before you spend on it.",
  "home.hero.lede":
    "A farmer in India decides what to put into a plot, and when to spray it — usually on guesswork, or on a report that arrives weeks after the window it was meant to guide. We design and build the instruments that answer those two questions in the field, and the plain-language software that turns an answer into a costed decision.",

  // Three facts, not three adjectives. Each one is checkable against the rest
  // of the site: the products page, the honesty section, the certification
  // notice. Nothing here is a credential we do not hold — there is no factory
  // tour, no ISO number and no customer count, because there is no factory,
  // no certificate and no customer yet.
  "home.hero.fact1": "Designed and built in India",
  "home.hero.fact2": "No mains, no signal required",
  "home.hero.fact3": "English and हिन्दी throughout",
  "home.hero.note":
    "Both instruments are in field validation ahead of certification. We are running pilots with farmers, FPOs and KVKs now.",

  "home.what.eyebrow": "What we make",
  "home.what.title": "Instruments, and the advice that makes them useful",
  "home.what.body":
    "A reading on its own does not grow anything. Every device we build is paired with software that turns the measurement into a specific, costed action — how much of which input, when, and what it will cost for your plot.",

  "home.pillar1.title": "Measure in the field",
  "home.pillar1.body":
    "Our instruments take the measurement where the crop is — soil read directly at the plot; pest pressure counted in the plot, night after night. No sample posting, no lab queue, no waiting for a report.",
  "home.pillar2.title": "Advice you can act on",
  "home.pillar2.body":
    "Readings become a ranked plan — which input, how much per acre, when to apply — grounded in ICAR and Soil Health Card guidance, with the sources shown.",
  "home.pillar3.title": "Built for real conditions",
  "home.pillar3.body":
    "Works fully offline, in English and हिन्दी, on an entry-level phone. Sunlight-readable, and designed to be usable if reading is hard.",

  "home.honesty.title": "What we will not claim",
  // Both instruments now, because both have a limit worth stating and they are
  // different limits — one infers chemistry it cannot measure, the other counts
  // a sample and must not be read as a census.
  "home.honesty.body":
    "PHYTOSPEX is an optical instrument, not a chemistry laboratory: it is being validated against accredited lab results, and until that study is complete it reports values with a confidence range and says so plainly in the app. ENTOVE counts the pests that come to it, which is a trend in pressure — not a census of your field, and never a count per plant. In both cases we would rather tell you where a reading stops than sell you a number you cannot trust.",

  "home.who.title": "Who we build for",
  "home.who.farmer": "Farmers",
  "home.who.farmerBody": "A per-plot answer in minutes, in your language, without needing a data connection.",
  "home.who.fpo": "FPOs & cooperatives",
  "home.who.fpoBody": "One instrument serving many member plots, with records kept per farmer and per season.",
  "home.who.kvk": "KVKs & institutions",
  "home.who.kvkBody": "Field-extension tooling with exportable records and Soil Health Card-aligned output.",

  "home.cta.title": "Running a pilot this season",
  "home.cta.body":
    "We are placing units with farmers, FPOs and agricultural institutions to validate the instrument in real field conditions. If that is you, we would like to hear from you.",

  /* --- Products --- */
  "products.title": "Products",
  "products.lede":
    "We build few instruments, properly, and finish one before starting the next. Everything here is designed for Indian field conditions and priced for Indian buyers.",
  "products.specs": "Specifications",
  // K17 — the spec sheet is generated from this same catalogue record at build
  // time, so it can never contradict the page above it.
  "products.specSheet": "Download product sheet (PDF)",
  // Shown only on the Hindi page: the sheet is English, because the base-14 PDF
  // fonts cannot represent Devanagari. See src/pages/products/[slug].pdf.ts.
  "products.specSheetEnglish": "The product sheet is in English.",
  "products.compare": "Compare products",
  "products.whatItDoes": "What it does",
  // Rendered only for products whose catalogue record carries limitKeys.
  "products.whatItDoesNot": "What it does not do",
  // Heading over the download when a product publishes no specification table,
  // so the sheet link is not filed under an empty "Specifications".
  "products.sheetTitle": "Product sheet",
  "products.status": "Status",

  "product.phytospex.tagline": "Field-portable soil spectrometer",
  "product.phytospex.body1":
    "PHYTOSPEX shines eight wavelengths of light — from violet through to near-infrared — into a soil sample and measures what comes back. The shape of that reflectance curve carries information about organic carbon, moisture, texture and nutrient status, which the instrument converts into soil health indicators.",
  "product.phytospex.body2":
    "It pairs with an Android phone over its own Wi-Fi hotspot, so it works in a field with no mobile signal. Readings, advice and history are stored on the phone and sync when you next have a connection.",
  "product.phytospex.benefit1": "A soil reading in minutes, at the plot, without posting a sample",
  "product.phytospex.benefit2": "Fertilizer advice as a ranked, costed plan per acre — not raw numbers",
  "product.phytospex.benefit3": "Works entirely offline; English and हिन्दी throughout",
  "product.phytospex.benefit4": "Export a PDF, CSV or Soil Health Card-style report for records",
  // Describes what is in the frame and nothing more. No dimension is quoted:
  // the ruler in the shot gives the scale, and a number read off a photograph
  // is exactly the kind of figure this site does not publish.
  "product.phytospex.limit1":
    "It is an optical instrument, not a chemistry laboratory. It measures reflected light and infers soil properties from the shape of it; a laboratory measures the chemistry directly.",
  "product.phytospex.limit2":
    "Validation against accredited laboratory results is not complete. Until it is, every value carries a confidence range and the app says plainly where it is uncertain.",
  "product.phytospex.limit3":
    "It does not replace a laboratory soil test or your Soil Health Card. It is built to give you a fast reading in the field between them, not instead of them.",
  "product.phytospex.limit4":
    "It reads the sample you give it, not the whole plot. Where you take the sample from and how you prepare it decide what the reading actually represents.",
  "product.phytospex.photoAlt":
    "A white PHYTOSPEX unit with a green side panel and an indicator panel on top, standing beside its open foam-lined carry case, which holds the sensor board and a quick-start card. A 15 cm ruler laid in front gives the scale.",

  /* --- ENTOVE ---
     FEATURES ONLY, and the omissions are the point: the compute architecture,
     the detection model, the emitter wavelengths, the capture subsystem, the
     cost structure and the go-to-market are all in a dossier classified
     "Confidential — engineering & commercial" and none of them are here. There
     is deliberately no spec.* block below for it, and its catalogue record
     carries `specs: []`.

     The limits are not a disclaimer appended to the claim — they ARE the claim.
     A monitoring device read as a control device has been mis-sold, and a trend
     read as a density is a number a farmer will act on and should not. */
  "product.entove.tagline": "Solar pest-surveillance trap",
  "product.entove.body1":
    "ENTOVE is a solar-powered, pole-mounted node that watches a plot for night-flying crop pests. Through the night it draws them in with ultraviolet light and a swappable, species-specific lure, photographs what arrives, and counts it — so the count happens whether or not anyone walked out to the trap that morning.",
  "product.entove.body2":
    "Each night's count goes out over a cellular link, geo-tagged and timestamped. Across a season those counts build a pest-pressure trend for that plot, and an alert is raised when the trend crosses the published threshold for the crop and pest being watched. It is the manual pheromone-trap count that ICAR and state extension already recommend — done every night, by the trap itself.",
  "product.entove.benefit1": "A counted, photographed catch every night — without anyone walking out to the trap",
  "product.entove.benefit2":
    "Pest pressure as a trend you can watch building, with an alert when it crosses the published threshold",
  "product.entove.benefit3": "Geo-tagged and timestamped, so counts stay comparable across plots and across seasons",
  "product.entove.benefit4":
    "Runs unattended through the year on solar power and reports over cellular — no mains, no Wi-Fi",
  "product.entove.benefit5": "Change the lure to change the pest it watches for",
  "product.entove.limit1":
    "It monitors; it does not control. The trap takes a small sample so it can be photographed and counted. It does not reduce the pest population in your field, and it is not an area-control device.",
  "product.entove.limit2":
    "What it reports is a relative pressure trend against a threshold — never an absolute count of pests per plant or per acre. One trap samples the insects that came to it, not the field around it.",
  "product.entove.limit3":
    "It sees night-flying adults that are drawn to light and respond to the fitted lure. Sucking pests, larvae inside stems and bolls, mites and soil stages never reach a trap like this, and are not reported.",
  "product.entove.limit4":
    "Day-flying pests such as whitefly, thrips and jassids are caught inconsistently and only with the matching variant fitted. They are a secondary capability, not a headline one.",
  "product.entove.limit5":
    "It catches insects it was not aiming at, including beneficial ones. The choice of lure and the short active window keep that small — and what is caught is counted and reported, not quietly dropped.",
  "product.entove.photoAlt":
    "An ENTOVE node mounted on a steel pole at the edge of a maize field at sunset. A solar panel is fixed above a white and green housing carrying the Dotasara Agrotech and ENTOVE marks; below it an ultraviolet tube glows behind a slotted guard, with a downward-facing camera and a collection tray beneath.",
  "product.entove.limit6":
    "The advice built on these counts is decision support, aligned to CIB&RC-registered label claims and routed through SAU, KVK and NPSS guidance. It is not an independent prescription and does not replace your agricultural officer.",

  /* ENTOVE in use. Same rule as above: what the node does and what comes out of
     it, never how it is built. Nothing here may name the lure mechanism, the
     emitters, the capture subsystem or the catch handling — those are under a
     patent filing (target 31 Jan 2027) and India has no general grace period. */
  "product.entove.steps.title": "How a night goes",
  "product.entove.output.title": "What you receive",
  "product.entove.output.body":
    "A short report for every night the trap ran, carrying the trend so far and where it stands against the threshold. The example is illustrative: no node has been deployed yet, so it shows no real field data.",
  "product.entove.targets.title": "Pests it is being set up to watch",
  "product.entove.targets.note":
    "Each pest needs its own lure, and each is being validated in the field before we offer it. Tell us which pest matters most where you farm: that decides what we validate next.",
  "product.entove.target1.name": "Pink bollworm",
  "product.entove.target1.crop": "Cotton",
  "product.entove.target2.name": "Fall armyworm",
  "product.entove.target2.crop": "Maize",
  "product.entove.target3.name": "Yellow stem borer",
  "product.entove.target3.crop": "Paddy",
  "product.entove.target4.name": "Gram pod borer (American bollworm)",
  "product.entove.target4.crop": "Cotton, chickpea, tomato",
  "product.entove.audience.title": "Who it is for",
  "product.entove.audience1":
    "FPOs and cooperatives that want one view of pest pressure across their members' plots, without sending someone out to read every trap.",
  "product.entove.audience2":
    "KVKs and state extension running pest surveillance, who need counts that are photographed, located and timestamped rather than written down later.",
  "product.entove.audience3":
    "Agricultural universities and research institutions comparing pest pressure across plots, seasons and practices.",
  "product.entove.audience4":
    "Growers of a high-value crop with a known pest, who want to see pressure building before the damage shows.",

  "products.stepByStep": "See it step by step",
  "products.faqTitle": "Common questions",
  "product.entove.faq.q1": "Will it reduce the pests in my field?",
  "product.entove.faq.a1":
    "No. ENTOVE is a monitoring trap: it takes a small sample of what flies in so that it can be counted. What it gives you is warning, when pressure is building and when it has crossed the published threshold, so that any action is taken at the right time and only when it is needed.",
  "product.entove.faq.q2": "Which pests can it watch for?",
  "product.entove.faq.a2":
    "Night-flying adult moths that respond to a lure. The pests listed above are where we are starting. The lure decides which pest is watched, so changing it changes the target. Sucking pests, larvae and soil stages do not come to a trap like this.",
  "product.entove.faq.q3": "Do I need a smartphone, or internet at the field?",
  "product.entove.faq.a3":
    "No. The node carries its own mobile connection, so it needs no Wi-Fi, no mains power and no phone at the field. Alerts are being designed to reach an ordinary mobile phone, so a smartphone is not required.",
  "product.entove.faq.q4": "What if there is no mobile signal at the plot?",
  "product.entove.faq.a4":
    "It keeps counting and holds each night's result until it has a link, then sends it with the original time and place. A weak signal delays a report; it does not change what the report says.",
  "product.entove.faq.q5": "How often does someone need to visit it?",
  "product.entove.faq.a5":
    "Rarely. During a season the lure is replaced on its recommended schedule, usually every few weeks, and the collection tray is emptied on the same visit. During a pilot, we make those visits.",
  "product.entove.faq.q6": "How is this different from the pheromone traps we already use?",
  "product.entove.faq.a6":
    "The trap count is the same one ICAR and state extension already recommend. The difference is who reads it. A manual trap is counted when someone walks out to it, and often nobody does. ENTOVE counts every night, keeps a photograph of what it counted, and sends the result with the time and place, so the season's trend has no gaps and can be checked.",
  "product.entove.faq.q7": "Can I buy one?",
  "product.entove.faq.a7":
    "Not yet. ENTOVE is completing WPC/ETA and BIS certification alongside its field validation. Pilot placements are open to FPOs, KVKs, state extension and institutions. Write to us with your district, your crop and the pest you want to watch.",

  /* Figure labels. Short on purpose: they are drawn inside an SVG at 10px. */
  "figure.night.alt":
    "A timeline of one night from sunset to sunrise. Shortly after dark the trap's light comes on for a set window. When the window ends the catch is photographed and counted, and the night's report is sent over the mobile network before sunrise.",
  "figure.night.heading": "ONE NIGHT",
  "figure.night.sunset": "sunset",
  "figure.night.window": "light on",
  "figure.night.count": "photo + count",
  "figure.night.sent": "report sent",
  "figure.night.sunrise": "sunrise",
  "figure.report.alt":
    "An illustrative night report for one cotton plot watching pink bollworm. It shows 22 moths in the trap last night, marked as above the threshold for the first time, with a small chart of the last eleven nights rising across a dashed threshold line, and a note that the report was sent before dawn with its location and time.",
  "figure.report.heading": "NIGHT REPORT",
  "figure.report.example": "illustrative",
  "figure.report.plot": "Plot A-14 · cotton",
  "figure.report.pest": "Pink bollworm",
  "figure.report.unit": "in the trap last night",
  "figure.report.status": "Above threshold · first night",
  "figure.report.trend": "last 11 nights",
  "figure.report.threshold": "threshold",
  "figure.report.footer": "Sent 04:10 · location and time attached",


  // The title is shared; the body is not. PHYTOSPEX is gated on lab validation
  // (H07) as well as certification; ENTOVE carries a cellular radio, so its
  // gates are WPC/ETA and BIS. A single notice could only be right about one.
  "product.notice.title": "Before you order",
  "product.phytospex.notice":
    "PHYTOSPEX is completing regulatory certification and laboratory validation. We are not taking general orders yet. Pilot placements with farmers, FPOs, KVKs and institutions are open, and we will publish pricing and availability once certification is complete.",
  "product.entove.notice":
    "ENTOVE carries a cellular radio, so it is completing WPC/ETA and BIS certification alongside its field validation. We are not taking orders. Pilot placements with FPOs, KVKs, state extension and institutional buyers are open, and we will publish pricing and availability once certification is complete.",

  /* --- How it works --- */
  "how.title": "How it works",
  "how.lede":
    "Two instruments, two jobs. Here is what each actually does, step by step — and, at the end, what our advice will and will not tell you to do.",

  "how.phytospex.title": "PHYTOSPEX — reading the soil",
  "how.phytospex.body": "Four steps, start to finish, standing in the field.",
  "how.entove.title": "ENTOVE — watching for pests",
  "how.entove.body":
    "Set up once, then it repeats itself every night for the season without anybody going out to it.",
  "how.entove.step1.title": "Mount it at the plot",
  "how.entove.step1.body":
    "The node goes on a pole at the edge of the field, and you fit the lure for the pest you want to watch. That choice is what makes the catch comparable to a published threshold rather than just a pile of insects.",
  "how.entove.step2.title": "It works through the night",
  "how.entove.step2.body":
    "Ultraviolet light and the lure draw night-flying pests in. A small sample is taken onto a plain tray so it can be photographed clearly — enough to identify and count, not enough to affect the field.",
  "how.entove.step3.title": "It counts, and sends",
  "how.entove.step3.body":
    "The catch is counted on the spot and the result goes out over the cellular link before morning, tagged with the location and the time. Nobody walks the field to read a trap.",
  "how.entove.step4.title": "You get a trend, not a headcount",
  "how.entove.step4.body":
    "Night after night the counts build a pest-pressure trend for that plot, and you are alerted when it crosses the published threshold for your crop and pest. The catch is a sample of what flew in — never a count of what is out there.",
  "how.step1.title": "Calibrate",
  "how.step1.body":
    "Take a white and dark reference reading. This corrects for the light source and the day's conditions, and takes a few seconds.",
  "how.step2.title": "Scan the soil",
  "how.step2.body":
    "Set the instrument down at the plot and load a prepared soil sample. The LEDs fire in sequence and the detector records the reflected light from each one.",
  "how.step3.title": "Read the result",
  "how.step3.body":
    "The app converts the spectrum into soil health indicators — organic carbon, nitrogen, phosphorus, potassium, pH, salinity and more — each shown with its confidence range and whether it is low, adequate or high.",
  "how.step4.title": "Act on the advice",
  "how.step4.body":
    "You get a ranked plan: which input, how much per acre, when to apply, and what it costs for your plot size. Recommendations are grounded in published ICAR and Soil Health Card guidance, and every dose is checked against a safe maximum before it is shown to you.",
  "how.safety.title": "On advice and safety",
  "how.safety.body":
    "Our advisory is a decision aid, not a prescription. It puts non-chemical and integrated practices first, caps every dose at a sourced safe maximum, and shows the source behind each recommendation. For anything unusual, confirm with your local agricultural officer or KVK.",

  /* --- About --- */
  "about.title": "About Dotasara Agrotech",
  "about.lede": "An Indian agritech company building field instruments that farmers can actually use.",
  "about.body1":
    "The decisions that cost an Indian farmer money are made on incomplete information. A soil sample goes to a lab and the report comes back weeks later, often after the sowing window it was meant to guide. A spray goes out on a guess about what is in the field, or on a neighbour's word. In both cases the numbers, when they arrive, rarely translate into what to buy on Saturday.",
  "about.body2":
    "We started Dotasara Agrotech to close that gap at the point where the decision is actually made: standing in the plot. That means the instrument has to travel to the plot, and be affordable and rugged; the software has to work with no signal and in the language the farmer thinks in; and the advice has to end in a specific, costed action.",
  "about.body3":
    "We are early. PHYTOSPEX reads the soil and ENTOVE watches a plot for pests; both are in field validation and neither is certified for sale yet. We publish what works and what does not, and we would rather move slower than overstate what our instruments can measure.",
  "about.principles.title": "How we work",
  "about.principle1.title": "Say what we can measure",
  "about.principle1.body":
    "Every reading carries its confidence. Where our validation is incomplete, we say so, in the app and here.",
  "about.principle2.title": "Safety before yield",
  "about.principle2.body":
    "Integrated and cultural practices come before chemicals; every dose is capped at a published safe maximum.",
  "about.principle3.title": "India-first, not India-adapted",
  "about.principle3.body":
    "Vernacular, low-bandwidth and offline are the design starting point, not a later port.",
  "about.principle4.title": "Your data is yours",
  "about.principle4.body":
    "We collect the minimum we need, keep it in India, and let you see, correct or delete it.",

  /* --- Contact --- */
  "contact.title": "Talk to us",
  "contact.lede":
    "Pilot placements, institutional enquiries, partnerships, or just a question about the instrument — this reaches us directly.",
  "contact.form.title": "Send an enquiry",
  "contact.form.name": "Your name",
  "contact.form.phone": "Phone number",
  "contact.form.email": "Email (optional)",
  "contact.form.orgType": "I am enquiring as",
  "contact.form.orgFarmer": "A farmer",
  "contact.form.orgFpo": "An FPO or cooperative",
  "contact.form.orgInstitution": "A KVK, university or government body",
  "contact.form.orgOther": "Something else",
  "contact.form.district": "District & state",
  "contact.form.message": "What would you like to ask?",
  "contact.form.submit": "Send enquiry",
  "contact.form.consent":
    "By sending this you agree that we may contact you about your enquiry. We will not share your details with anyone else. See our privacy policy.",
  "contact.direct.title": "Reach us directly",
  "contact.direct.email": "Email",
  "contact.direct.responseTime": "We reply to enquiries within two working days.",

  /* --- Legal --- */
  "legal.title": "Legal & privacy",
  "legal.lede": "The policies that govern how we handle your data and how we sell.",
  "legal.privacy": "Privacy policy",
  "legal.privacyDesc": "What we collect, why, how long we keep it, and your rights under the DPDP Act.",
  "legal.terms": "Terms of use",
  "legal.termsDesc": "The terms that apply to this website and our services.",
  "legal.lastUpdated": "Last updated",
  "legal.draftNotice":
    "This policy is published in draft while the company completes its statutory registrations. It states our actual practice today and will be reissued in final form, reviewed by counsel, before we take orders.",

  "privacy.title": "Privacy policy",
  "privacy.intro":
    "This policy explains what personal data Dotasara Agrotech collects, why we collect it, and what you can do about it. It is written to meet the Digital Personal Data Protection Act, 2023.",
  "privacy.s1.title": "What we collect",
  /* ⚠ THIS LIST IS LOAD-BEARING. Google Play's Data safety declaration must
     match it item for item, and Play checks. If the app starts collecting
     something new — or stops — this sentence changes in the same commit. The
     camera, precise location and third-party model disclosures below are here
     because the app genuinely does all three and the notice did not say so. */
  "privacy.s1.body":
    "From this website: only what you type into an enquiry form — your name, phone number, optional email, the type of organisation you represent, your district and your message. From the PHYTOSPEX app: your name, your email address, your mobile number, the soil readings you take, and the plot labels you choose to attach to them. The app also asks for two permissions when a feature needs them, and only then — your camera, to photograph a leaf for the AI plant check, and your precise location, to tag a reading to the plot it came from and to find the PHYTOSPEX instrument over Wi-Fi.",
  /* Phone verification. Its own section because it is the one place a third
     party receives a number BEFORE we do, and because Google requires that the
     disclosure be made — see the Firebase Phone Auth terms. */
  "privacy.s1b.title": "Your mobile number, and who sees it",
  "privacy.s1b.body":
    "An account needs a mobile number, and we confirm it with a code by SMS. Your email is not confirmed — it is how we reach you, not how we know you — but the number is, because it is what identifies your account to us, what our support team asks for, and the only way to get back in if you forget your password. The code is sent by Google's Firebase service on our behalf, so your number reaches Google as part of sending it, and Google also uses numbers submitted this way to detect abuse across its own services. By creating an account you agree to that. We store the number ourselves to identify your account, and we do not use it for marketing.",
  "privacy.s2.title": "Why we collect it",
  "privacy.s2.body":
    "Enquiry details are used to reply to you and to arrange a pilot or demonstration. App data is used to give you your results, keep your history, and — in aggregate and without identifying you — to improve the accuracy of our advisory. A leaf photograph is sent to Google's Gemini model to be read, because we do not run a vision model of our own. It is sent for that one request and we do not store it: what comes back, and all we keep, is a line of text describing what the model saw.",
  "privacy.s3.title": "What we do not do",
  "privacy.s3.body":
    "We do not sell your personal data. We do not share it with advertisers. We do not use your enquiry to add you to a marketing list you did not ask for.",
  "privacy.s4.title": "Where it is stored",
  "privacy.s4.body":
    "Personal data is stored on servers in India. Soil readings stay on your phone and are only sent to us if you are signed in and syncing.",
  "privacy.s5.title": "How long we keep it",
  "privacy.s5.body":
    "Enquiries are kept for as long as we are in contact with you and for two years afterwards. App data is kept while your account is active. When you delete your account, your personal data is removed, your readings are stripped of their account link and their GPS coordinates, and what remains contributes to our aggregate models anonymously. You can delete your account from Settings inside the app, or by writing to us — the account deletion page sets out exactly what goes and what stays.",
  "privacy.s6.title": "Your rights",
  "privacy.s6.body":
    "You can ask us what data we hold about you, ask us to correct it, ask us to delete it, and withdraw consent you previously gave. Write to us and we will act within the timelines the DPDP Act sets.",
  "privacy.s7.title": "Contact",
  "privacy.s7.body":
    "For any privacy question or request, or to raise a grievance, email us at the address below and we will respond.",

  "terms.title": "Terms of use",
  "terms.intro":
    "These terms apply to this website. They are not a sales contract — we are not selling through this site yet, and separate terms will govern any purchase when we are.",
  "terms.s1.title": "What this site is",
  "terms.s1.body":
    "This website describes Dotasara Agrotech and the instruments we are building. Product specifications, availability and timelines describe work in progress and may change as development and certification proceed.",
  "terms.s2.title": "Agricultural information is not professional advice",
  "terms.s2.body":
    "Anything on this site about soil, nutrients, fertilizer or crop management is general information to help you decide, not a prescription for your field. Soil and crop decisions depend on conditions we cannot see from here. Confirm anything material with your local agricultural officer, KVK or a qualified agronomist before acting on it. We are not liable for losses arising from decisions taken solely on the basis of information published here.",
  "terms.s3.title": "No warranty on the site itself",
  "terms.s3.body":
    "We try to keep this site accurate and available, but we provide it as it is. We do not promise it will be uninterrupted or free of errors, and we may change or remove content at any time.",
  "terms.s4.title": "Our content",
  "terms.s4.body":
    "The text, images, diagrams and design on this site belong to Dotasara Agrotech. You may read, share and link to them. You may not republish them as your own or use our name or marks to suggest we endorse you.",
  "terms.s5.title": "Links to other sites",
  "terms.s5.body":
    "Where we link to an external site — a government scheme, a research source, a standards body — we do not control it and are not responsible for its content.",
  "terms.s6.title": "Governing law",
  "terms.s6.body":
    "These terms are governed by the laws of India, and the courts of India have jurisdiction over any dispute arising from them.",
  "terms.s7.title": "Changes and contact",
  "terms.s7.body":
    "We may update these terms; the date above shows when they last changed. For any question about them, write to us at the address below.",

  /* Account deletion. Google Play requires a public page for this — see the
     header of legal/account-deletion.astro for why an in-app button is not
     enough. Every claim below is checked against what the portal's
     DELETE /api/v1/me actually does; do not soften or strengthen it here
     without changing the code first. */
  "deletion.title": "Delete your account and data",
  "deletion.intro":
    "You can delete your PHYTOSPEX account at any time, from inside the app or by writing to us. This page explains both routes, and exactly what is erased and what survives.",
  "deletion.inApp.title": "From the app (fastest)",
  "deletion.inApp.body":
    "Open the PHYTOSPEX app and go to Settings → Privacy & data → Delete account. It asks you to confirm, then erases the account immediately and signs you out. Nothing else is needed and nobody has to approve it.",
  "deletion.byEmail.title": "By email (if you have uninstalled the app)",
  "deletion.byEmail.body":
    "If the app is no longer on your phone, email us from the address your account uses and ask for it to be deleted. We act within thirty days, and usually within two working days.",
  "deletion.byEmail.cta": "Email a deletion request",
  "deletion.byEmail.verify":
    "We will confirm it is your account before deleting anything — an unverified request is how somebody else erases your records.",
  "deletion.mailSubject": "Delete my PHYTOSPEX account",
  "deletion.what.title": "What is deleted, and what is not",
  "deletion.what.body":
    "Your account is removed outright. Your soil readings are not deleted — they are detached from you: your account link and the GPS coordinates are stripped, and what remains is an unattributed soil measurement that continues to inform the regional baselines other farmers see. This is deliberate, and it is the one thing on this page worth reading twice.",
  "deletion.table.colWhat": "Data",
  "deletion.table.colWhen": "What happens on deletion",
  "deletion.table.account": "Account — your name, email address, mobile number and password",
  "deletion.table.accountWhen": "Deleted immediately, mobile number included. It cannot be recovered, and the number is freed for a new account. Note that Google keeps its own record of numbers used for verification, for abuse detection across its services; that is theirs, not ours, and deleting your account here does not reach it.",
  "deletion.table.scans": "Soil readings, plot labels and their GPS coordinates",
  "deletion.table.scansWhen":
    "The account link and the GPS coordinates are deleted. The measurement itself is kept, anonymously, for regional baselines. Note that a plot label you typed yourself stays attached to the reading, so avoid putting a person's name in one.",
  "deletion.table.photos": "Leaf photographs",
  "deletion.table.photosWhen":
    "Nothing to delete — we never store them. A photo is sent for analysis, the written finding comes back, and the image is not retained by us.",
  "deletion.table.aggregate": "Regional averages your readings contributed to",
  "deletion.table.aggregateWhen":
    "Kept. They are statistics across many farms with no way back to any individual, so there is nothing personal left in them to erase.",
  "deletion.table.invoices": "Purchase and warranty records, if you bought a device",
  "deletion.table.invoicesWhen":
    "Kept for as long as Indian tax and company law requires us to keep them. Deleting your app account does not and cannot delete a tax invoice.",
  "deletion.device.title": "Data on your own phone",
  "deletion.device.body":
    "Readings are stored on your phone as well as on our servers. Uninstalling the app removes everything it holds locally. Deleting your account does not by itself wipe the copy on a phone you are still signed in to — uninstall to do that.",
  "deletion.contact.body":
    "For anything on this page, or to raise a grievance about how we handled a request, write to us. You are entitled to an answer within the timelines the DPDP Act sets.",
  "legal.deletion": "Delete your account",
  "legal.deletionDesc": "How to erase your PHYTOSPEX account and what happens to the readings attached to it.",

  "legal.commerceNote":
    "Refund, shipping and warranty policies will be published alongside the online store. We are not selling through this site yet, so there is nothing for them to govern.",

  /* --- Footer --- */
  "footer.company": "Company",
  "footer.products": "Products",
  "footer.legal": "Legal",
  "footer.tagline": "Field instruments and advisory software for Indian agriculture.",
  "footer.rights": "All rights reserved.",
  "footer.registeredOffice": "Registered office",
  "footer.builtIn": "Built in India.",
  // K20 — the public warranty page. No lookup box: see the page's own header for
  // why one cannot exist on a static T0 site.
  "warranty.title": "Check your warranty",
  "warranty.lede": "Every PHYTOSPEX unit ships with a warranty certificate that carries its own address on the web. No account, no sign-in.",
  "warranty.scan.title": "Scan the code on your certificate",
  "warranty.scan.body": "The warranty certificate in the box has a QR code and a web address printed against each serial number. Open it and the page tells you whether that unit is still in cover, and until when.",
  "warranty.scan.note": "The page shows the unit's cover and nothing about who owns it \u2014 no name, no invoice, no price \u2014 so it is safe to show a dealer or a service centre.",
  "warranty.lost.title": "Lost the certificate?",
  "warranty.lost.body": "Write to us with the serial number printed on the unit and we will send the certificate and the link again. Tell us where you bought it if you can \u2014 it helps us find the record faster.",
  "warranty.nolookup.title": "Why there is no search box here",
  "warranty.nolookup.body": "Serial numbers live in the system that issues invoices, and that system is reachable only by our staff \u2014 deliberately, because it holds customer records. Rather than open it to the public, each unit's cover is published as its own page when the unit is delivered, and the address is printed on the paperwork that travels with it.",
  "warranty.covers.title": "What the warranty covers",
  "warranty.covers.body": "Defects in materials and workmanship under normal use, for the period stated on your certificate. Wear items, physical damage and unauthorised repairs are not covered. The full conditions are printed on the certificate itself.",


  // K23 — printed sheets only. A specification on paper has no revision date on
  // it and no way to show one, so it says where the current one lives instead.
  "print.revision": "Specifications may be revised. Confirm the current revision at the address above before quoting or ordering.",

  /* --- Credibility strip (home) --- */
  "proof.title": "Built on published agronomy, not guesswork",
  "proof.lede":
    "We are a young company with no track record to point at yet. So instead of testimonials, here is exactly what the advice rests on — and where it stops.",
  "proof.1.title": "Grounded in published Indian agronomy",
  "proof.1.body": "Soil advice follows ICAR and Soil Health Card guidance; pest advice follows CIB&RC-registered labels and the SAU, KVK and NPSS chain. Either way the app shows you the source.",
  "proof.2.title": "Every dose capped at a safe maximum",
  "proof.2.body": "Before any quantity reaches your screen it is checked against a source-backed limit. Over-application is refused, not rounded.",
  // Was "Works with no signal at all / The instrument talks to your phone over
  // its own Wi-Fi" — a PHYTOSPEX fact stated as a company one. With two devices
  // "the instrument" has no referent and the claim is wrong for ENTOVE, which
  // reports over cellular. What is true of both is that neither needs
  // infrastructure at the plot.
  "proof.3.title": "Built for fields with no infrastructure",
  "proof.3.body": "No mains, no Wi-Fi, no assumption of a signal. PHYTOSPEX works entirely offline against your phone; ENTOVE runs on solar and holds its counts until it can send them.",
  "proof.4.title": "English and हिन्दी throughout",
  "proof.4.body": "Not a translated afterthought — both languages were built in from the first screen, including the manual.",

  /* --- The range, on the home page ---
     Replaces home.how.*, which summarised PHYTOSPEX's four-step workflow on the
     company's front page. The steps themselves were not touched and are still
     published in full at /how-it-works, which cta.seeHow still links to. */
  /* --- How we build ---
     The engineering section a hardware company is expected to have, written
     with the constraint that every line must be true today. It is about the
     conditions we design TO — heat, dust, no mains, no signal, a season
     unattended — and not about plant, capacity, certifications or customers,
     none of which exist yet. When A01 closes and there is a real line, this is
     where it goes, with numbers. */
  "home.build.title": "How we build",
  "home.build.body":
    "A field instrument for Indian agriculture is a different problem from a laboratory instrument. These are the constraints we design to, and they are settled before anything else is.",
  "home.build.1.title": "Built for the field, not the bench",
  "home.build.1.body":
    "Heat, dust, monsoon, pole vibration, and a season of being left alone. Parts are specified with margin rather than to the edge of their rating, because an instrument that fails in a field produces no data and spends trust it cannot earn back.",
  "home.build.2.title": "No infrastructure assumed",
  "home.build.2.body":
    "No mains, no Wi-Fi, no assumption of a mobile signal. PHYTOSPEX works entirely offline against a phone; ENTOVE runs on solar and holds its counts until it has a link to send them over.",
  "home.build.3.title": "Indian crops, Indian sources, Indian languages",
  "home.build.3.body":
    "The pests, the crops, the thresholds and the agronomic sources are the ones in use here, and both languages were built in from the first screen. This is not a Western instrument with a translation layer added at the end.",
  "home.build.4.title": "Nothing is sold before it is certified",
  "home.build.4.body":
    "Both instruments are in field validation and completing the certification each needs. Until that is finished we place pilots, publish no price, and take no orders — including from people who would like to give us one.",

  "home.range.title": "The instruments",
  "home.range.body":
    "Two devices, each answering one question a farmer is already spending money on: what this plot needs, and what is eating it.",
  "cta.seeHow": "See how it works in detail",

  /* --- Closing CTA band --- */
  "cta.band.title": "We are placing units with farmers this season",
  "cta.band.body":
    "Pilots are open to farmers, FPOs, KVKs and agricultural institutions. If you would like to try one, or just want to ask something, we read every message.",
  "cta.band.action": "Get in touch",

  /* --- FAQ --- */
  "nav.faq": "FAQ",
  "faq.title": "Questions we get asked",
  "faq.lede": "Straight answers, including to the awkward ones.",
  "faq.q1": "Can I buy one today?",
  "faq.a1":
    "Not yet. PHYTOSPEX is completing regulatory certification and laboratory validation, and we are not taking general orders until that is finished. Pilot placements are open now, and we will publish pricing and availability the moment we can honour them.",
  "faq.q2": "How accurate is it?",
  "faq.a2":
    "This is the question we are least willing to answer loosely. The instrument measures reflected light honestly and repeatably; turning that into soil chemistry is the hard part, and our validation against accredited laboratory results is not complete. Until it is, the app shows a confidence range with every value and tells you plainly where it is uncertain. We would rather lose a sale than quote an accuracy figure we cannot yet defend.",
  "faq.q3": "Does it replace a laboratory soil test?",
  "faq.a3":
    "No, and we would be careful of anyone who says their field device does. A laboratory measures soil chemistry directly. This measures light and infers from it. It is built to give you a fast, in-field indication between lab tests — not to replace the Soil Health Card.",
  "faq.q4": "Does it need internet or a smartphone?",
  "faq.a4":
    "It needs an Android phone, but no internet. The device creates its own Wi-Fi hotspot that your phone joins. Readings, advice and history are stored on the phone and sync only when you next have a connection — and only if you are signed in.",
  "faq.q5": "What does it actually measure?",
  "faq.a5":
    "It shines eight wavelengths of light, from violet to near-infrared, onto a prepared soil sample and measures what comes back. The shape of that reflectance curve carries information about organic matter, moisture and soil condition, which the app converts into indicators with a confidence range.",
  "faq.q6": "Who is it for?",
  "faq.a6":
    "Individual farmers who want an answer at the plot; FPOs and cooperatives sharing one instrument across many member fields; and KVKs, universities and government bodies doing extension work who need exportable records.",
  "faq.q7": "What happens to my data?",
  "faq.a7":
    "Readings stay on your phone unless you sign in and sync. If you do, they are stored on servers in India. We do not sell your data or share it with advertisers, and you can ask us to export or delete it at any time.",
  "faq.q8": "How do I get involved in a pilot?",
  "faq.a8":
    "Email us with your district, what you grow, and roughly how much land — that is genuinely all we need to start a conversation. We reply within two working days.",
  "faq.more": "Something we have not answered?",


  /* --- Careers (K11) ---
     Only the CHROME is translated. The questions themselves come from the HR
     portal at runtime, in whatever wording HR configured, so a Hindi visitor
     sees Hindi page furniture around English questions until the form builder
     grows a second language. That is a real gap and it is better stated here
     than hidden. */
  "careers.title": "Careers",
  "careers.lede":
    "We are a small team building farm instruments and the software that runs them. If you want to work on something physical that ends up in a field, tell us what you have built.",
  "careers.loading": "Loading the application form…",
  "careers.unavailable":
    "The application form could not be loaded just now. Please try again in a few minutes, or email us directly.",
  "careers.form.name": "Full name",
  "careers.form.email": "Email",
  "careers.form.phone": "Phone number",
  "careers.form.resume": "Résumé / CV",
  "careers.form.resumeHelp": "PDF, DOC or DOCX, up to 5 MB.",
  "careers.form.required": "Required",
  "careers.form.optional": "Optional",
  "careers.form.choose": "Choose one…",
  "careers.form.consent":
    "I agree that Dotasara Agrotech may store this application and my résumé to consider me for a role, and I can ask for it to be deleted at any time.",
  "careers.form.submit": "Send application",
  "careers.form.sending": "Sending…",
  "careers.form.fixErrors": "Please check the highlighted fields.",
  "careers.success.title": "Application received.",
  "careers.success.body":
    "We read every application ourselves. If it looks like a fit we will be in touch — usually within two weeks.",
  "careers.error.network":
    "We could not reach our server. Check your connection and try again, or email us directly.",
  "careers.privacy": "How we handle your data",
  "careers.noOpenings": "Applications are closed at the moment.",

  /* --- Errors --- */
  "404.title": "Page not found",
  "404.body": "That page does not exist, or has moved.",
  "404.cta": "Go to the home page",
} as const;

export type UIKey = keyof typeof en;
