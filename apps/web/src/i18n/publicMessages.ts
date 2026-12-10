import { useLocale } from './context';
import type { Language, Message } from './messages';

const english = {
  welcome: "Welcome",
  signin: "Sign in",
  signup: "Request access",
  useDemo: "Use demo account",
  playDemo: "Play full demo",
  asReviewer: "as reviewer",
  asVictim: "as victim",
  demoDisabled: "Demo mode is not enabled on this server. Start the API with FORENSICIQ_DEMO_MODE=1.",
  landingStory: "The story",
  landingCapabilities: "Capabilities",
  landingWorkflow: "How it works",
  landingTitle1: "Follow the evidence.",
  landingTitle2: "Keep the thread.",
  landingIntro: "A case workspace for tracing digital evidence back to its source.",
  landingBeat1: "Start with fragments",
  landingBeat1Body: "A receipt, a bank statement, a chat note and an IP address enter the case as separate records.",
  landingBeat2: "Follow a shared identifier",
  landingBeat2Body: "A shared identifier opens a lead. Ownership still needs human review.",
  landingBeat3: "Seal the chain",
  landingBeat3Body: "A hash ties the record to its evidence. An unknown time stays unknown.",
  landingUnknown: "Unknown time",
  landingStatement: "A case is only as clear as the evidence you can trace back to its source.",
  landingPassport: "Evidence passport",
  landingPassportBody: "Inspect the original file, its fingerprint and the recorded chain of custody.",
  landingGraph: "Source-linked graph",
  landingGraphBody: "Follow shared identifiers to the source records that support each edge.",
  landingTimeline: "Timeline",
  landingTimelineBody: "Read events in context. Times with an unknown offset stay marked as unknown.",
  landingClaims: "Claims and review",
  landingClaimsBody: "Review draft claims alongside their citations, limitations and supporting records.",
  landingAudit: "Hash-chained audit",
  landingAuditBody: "Inspect the sequence of recorded events and verify the chain.",
  landingVictim: "Victim portal",
  landingVictimBody: "Prepare a complaint and find the official reporting channels for cyber fraud in India.",
  landingIntake: "Collect the records",
  landingIntakeBody: "Add synthetic source files and capture their provenance.",
  landingTrace: "Trace the links",
  landingTraceBody: "Inspect shared identifiers and check what each source supports.",
  landingReview: "Review the case",
  landingReviewBody: "Record human decisions and preserve the audit trail.",
  landingLanguageFact: "8 interface languages",
  landingSourceFact: "Findings link to source evidence",
  landingHumanFact: "Model drafts, humans decide",
  landingClosing: "Pick up the thread.",
  landingClosingBody: "Explore a synthetic case in the workspace or ask your case administrator for access.",
  landingSafety: "ForensicIQ uses synthetic demo data and never files official reports.",
  landingScroll: "Scroll to follow the evidence",
  authHeading: "Enter the case workspace.",
  authRequestHeading: "Start with your case administrator.",
  authIssue: "In this synthetic demo, the case administrator issues access. This form previews a request locally and sends nothing.",
  authShow: "Show token",
  authHide: "Hide token",
  authFailed: "Sign-in failed. Check your bearer token and make sure the local API is running.",
  authRole: "Access needed",
  authChooseRole: "Choose a role",
  authPreview: "Preview request",
  authPreviewed: "Share your selected role with your case administrator to request a demo token.",
  authLocal: "Run the demo locally",
  authApiStep: "From the repository root, set FORENSICIQ_INVESTIGATOR_TOKEN and FORENSICIQ_REVIEWER_TOKEN to distinct, randomly generated 32-byte tokens encoded as hex. Start the demo API with:",
  authWebStep: "In another terminal, run the following from the repository root:",
  authLastStep: "Open the local URL printed by Vite and sign in with your configured token.",
  authApiCommand: "cargo run --locked -p forensiciq-api",
  authWebCommand: "cd apps/web\nnpm ci\nnpm run dev",
} as const;

type PublicMessage = keyof typeof english;

type DemoMessage = 'useDemo' | 'playDemo' | 'asReviewer' | 'asVictim' | 'demoDisabled';
const demoMessages = {
  en: english,
  hi: {
    useDemo: "डेमो खाते का उपयोग करें", playDemo: "पूरा डेमो चलाएँ", asReviewer: "समीक्षक के रूप में", asVictim: "पीड़ित के रूप में",
    demoDisabled: "इस सर्वर पर डेमो मोड चालू नहीं है। API को FORENSICIQ_DEMO_MODE=1 के साथ शुरू करें।",
  },
  ta: {
    useDemo: "டெமோ கணக்கைப் பயன்படுத்தவும்", playDemo: "முழு டெமோவை இயக்கவும்", asReviewer: "மதிப்பாய்வாளராக", asVictim: "பாதிக்கப்பட்டவராக",
    demoDisabled: "இந்தச் சேவையகத்தில் டெமோ பயன்முறை இயக்கப்படவில்லை. FORENSICIQ_DEMO_MODE=1 உடன் API-ஐத் தொடங்கவும்.",
  },
  te: {
    useDemo: "డెమో ఖాతాను ఉపయోగించండి", playDemo: "పూర్తి డెమోను ప్రారంభించండి", asReviewer: "సమీక్షకుడిగా", asVictim: "బాధితుడిగా",
    demoDisabled: "ఈ సర్వర్‌లో డెమో మోడ్ ప్రారంభించబడలేదు. FORENSICIQ_DEMO_MODE=1 తో APIని ప్రారంభించండి.",
  },
  kn: {
    useDemo: "ಡೆಮೋ ಖಾತೆಯನ್ನು ಬಳಸಿ", playDemo: "ಪೂರ್ಣ ಡೆಮೋವನ್ನು ಪ್ರಾರಂಭಿಸಿ", asReviewer: "ಪರಿಶೀಲಕರಾಗಿ", asVictim: "ಸಂತ್ರಸ್ತರಾಗಿ",
    demoDisabled: "ಈ ಸರ್ವರ್‌ನಲ್ಲಿ ಡೆಮೋ ಮೋಡ್ ಸಕ್ರಿಯವಾಗಿಲ್ಲ. FORENSICIQ_DEMO_MODE=1 ನೊಂದಿಗೆ API ಅನ್ನು ಪ್ರಾರಂಭಿಸಿ.",
  },
  ml: {
    useDemo: "ഡെമോ അക്കൗണ്ട് ഉപയോഗിക്കുക", playDemo: "പൂർണ്ണ ഡെമോ ആരംഭിക്കുക", asReviewer: "അവലോകകനായി", asVictim: "ഇരയായി",
    demoDisabled: "ഈ സെർവറിൽ ഡെമോ മോഡ് പ്രവർത്തനക്ഷമമല്ല. FORENSICIQ_DEMO_MODE=1 ഉപയോഗിച്ച് API ആരംഭിക്കുക.",
  },
  bn: {
    useDemo: "ডেমো অ্যাকাউন্ট ব্যবহার করুন", playDemo: "সম্পূর্ণ ডেমো চালান", asReviewer: "পর্যালোচক হিসেবে", asVictim: "ভুক্তভোগী হিসেবে",
    demoDisabled: "এই সার্ভারে ডেমো মোড চালু নেই। FORENSICIQ_DEMO_MODE=1 দিয়ে API চালু করুন।",
  },
  mr: {
    useDemo: "डेमो खाते वापरा", playDemo: "संपूर्ण डेमो चालवा", asReviewer: "समीक्षक म्हणून", asVictim: "पीडित म्हणून",
    demoDisabled: "या सर्व्हरवर डेमो मोड सुरू नाही. FORENSICIQ_DEMO_MODE=1 वापरून API सुरू करा.",
  },
} satisfies Record<Language, Record<DemoMessage, string>>;

const messages = {
  en: english, hi: { ...english, ...demoMessages.hi }, ta: { ...english, ...demoMessages.ta },
  te: { ...english, ...demoMessages.te }, kn: { ...english, ...demoMessages.kn },
  ml: { ...english, ...demoMessages.ml }, bn: { ...english, ...demoMessages.bn },
  mr: { ...english, ...demoMessages.mr },
} satisfies Record<Language, Record<PublicMessage, string>>;

function isPublicMessage(key: PublicMessage | Message): key is PublicMessage {
  return Object.hasOwn(english, key);
}

export function usePublicLocale() {
  const locale = useLocale();
  return {
    ...locale,
    t: (key: PublicMessage | Message) => isPublicMessage(key) ? messages[locale.language][key] : locale.t(key),
  };
}
