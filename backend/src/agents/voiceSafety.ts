import type { BrandConfig } from "@prisma/client";
import type { SupportedLanguage } from "../integrations/sarvam/schemas.js";
import type { SarvamTtsLanguageCode } from "../integrations/sarvam/speech/tts.client.js";
import { isImmediateStopCommand } from "./conversationSafety.service.js";

const SPOKEN_STOP_PHRASES = [
  /stop calling( me)?/i,
  /don'?t call( me)? again/i,
  /do not call( me)?/i,
  /ab mujhe call mat karna/i,
  /call mat karo/i,
  /phone mat karo/i,
  /मुझे दोबारा कॉल मत करना/,
  /कॉल मत करो/,
  /எனக்கு மீண்டும் அழைக்க வேண்டாம்/,
  /அழைக்க வேண்டாம்/,
];

export function isSpokenStopRequest(text: string): boolean {
  if (isImmediateStopCommand(text)) return true;
  return SPOKEN_STOP_PHRASES.some((rx) => rx.test(text));
}

export function mapLanguageToTtsCode(language: SupportedLanguage): SarvamTtsLanguageCode {
  if (language === "tamil") return "ta-IN";
  if (language === "hindi" || language === "hinglish") return "hi-IN";
  return "en-IN";
}

export function selectConfiguredSpeaker(
  language: SupportedLanguage,
  defaults: { english: string; hindi: string; tamil: string },
  brandConfig?: BrandConfig | null,
): string | null {
  if (language === "tamil") {
    const sp = brandConfig?.voiceSpeakerTamil || defaults.tamil;
    return sp ? sp : null; // Never invent an unverified Tamil speaker ID
  }
  if (language === "hindi" || language === "hinglish") {
    return brandConfig?.voiceSpeakerHindi || defaults.hindi;
  }
  return brandConfig?.voiceSpeakerEnglish || defaults.english;
}

/**
 * Privacy-conscious opening greeting with AI disclosure.
 * Withholds order items, address, pincode, and brand details until recipient is confirmed.
 */
export function getVoiceOpeningGreeting(language: SupportedLanguage): string {
  switch (language) {
    case "hinglish":
    case "hindi":
      return "नमस्ते, मैं Dellivery का ऑटोमेटेड वॉइस असिस्टेंट बोल रहा हूँ। क्या डिलीवरी से जुड़ी एक छोटी-सी बात करने का यह सही समय है?";
    case "tamil":
      return "வணக்கம், நான் Dellivery-ன் தானியங்கி குரல் உதவியாளர் பேசுகிறேன். டெலிவரி தொடர்பாகச் சிறிது பேசலாமா?";
    default:
      return "Hello, this is Dellivery's automated voice assistant calling with a delivery update. Is this a convenient time to speak?";
  }
}

export function getSpeechRetryPrompt(language: SupportedLanguage): string {
  switch (language) {
    case "hinglish":
    case "hindi":
      return "माफ़ कीजिए, मैं स्पष्ट रूप से नहीं सुन पाया। क्या आप दोबारा बता सकते हैं?";
    case "tamil":
      return "மன்னிக்கவும், தெளிவாகக் கேட்கவில்லை. தயவுசெய்து மீண்டும் கூற முடியுமா?";
    default:
      return "Sorry, I did not catch that clearly. Could you please repeat?";
  }
}
