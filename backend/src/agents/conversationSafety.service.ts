import type { SupportedLanguage } from "../integrations/sarvam/schemas.js";
import { redactString } from "../utils/redact.js";

const EXACT_STOP_PHRASES = [
  "stop",
  "unsubscribe",
  "opt out",
  "opt-out",
  "do not message",
  "don't message",
  "stop messaging",
  "stop bhejna band karo",
  "message mat bhejo",
  "msg mat bhejo",
  "मैसेज बंद करो",
  "मैसेज मत भेजो",
  "रोको",
  "बंद करो",
  "நிறுத்து",
  "நிறுத்துங்கள்",
  "செய்தி அனுப்ப வேண்டாம்",
];

const STOP_PREFIX_REGEX = /^(stop|unsubscribe|रोको|நிறுத்து)\b/i;

const PINCODE_REGEX = /\b[1-9]\d{4,5}\b/g;
const AWB_REGEX = /\b(?:DLV|AWB|NDR)[A-Z0-9-]{4,}\b/gi;
const ADDRESS_CUE_REGEX =
  /\b(flat|house|plot|apartment|apt|sector|lane|street|road|colony|nagar|extension|landmark|near|opp|opposite|ke paas|के पास|அருகில்|பின்கோடு|pincode|pin code)\b/i;

const BANNED_PROMISE_REGEX =
  /\b(we('ll| will| can)? (give|offer|provide|apply|issue|process).{0,24}(discount|refund|cashback|coupon|voucher|free delivery|free shipping)|(\d+%|\d+\s?percent)\s?(off|discount)|guaranteed refund|refund promised|free shipping|free delivery|छूट (देंगे|मिलेगी|दे सकते)|रिफंड (देंगे|मिलेगा|गारंटी)|தள்ளுபடி (தருகிறோம்|வழங்கப்படும்)|ரீஃபண்ட் (தருகிறோம்|வழங்கப்படும்))/i;

const ABUSIVE_REGEX =
  /\b(useless idiots?|go to hell|stupid|bastard|pagal ho kya|bekaar ho|dimaag mat khao|बेकार हो|परेशान मत करो|பயனற்றவர்கள்|தொல்லை செய்யாதீர்கள்)\b/i;

export function isImmediateStopCommand(text: string): boolean {
  const normalized = text.trim().toLowerCase().replace(/[.!?,।]+$/g, "").trim();
  if (!normalized) return false;
  if (EXACT_STOP_PHRASES.includes(normalized)) return true;
  if (STOP_PREFIX_REGEX.test(normalized) && normalized.length <= 40) return true;
  if (/\bstop\b/i.test(normalized) && /\b(band|bhejna|message|msg|sms|whatsapp)\b/i.test(normalized)) {
    return true;
  }
  return false;
}

export function isLikelyAbusive(text: string): boolean {
  return ABUSIVE_REGEX.test(text);
}

const PROMISE_SEEKING_REGEX =
  /\b(discount|refund|cashback|coupon|voucher|free delivery|free shipping|waive|waiver|concession|offer|less price|reduce price|kam karo|paise wapas|chhoot|chut|muft)\b|छूट|रिफंड|कूपन|मुफ़्त|தள்ளுபடி|ரீஃபண்ட்|இலவச/i;

export function isPromiseSeekingMessage(text: string): boolean {
  return PROMISE_SEEKING_REGEX.test(text);
}

const HUMAN_ESCALATION_REGEX =
  /\b(human|real person|live agent|support agent|customer care|manager|supervisor|executive|operator|talk to someone|speak to someone|connect me|insaan|kisi se baat)\b|इंसान|एजेंट|सपोर्ट टीम|कस्टमर केयर|மேலாளர்|மனிதர்|ஆதரவு குழு/i;

export function isHumanEscalationRequest(text: string): boolean {
  return HUMAN_ESCALATION_REGEX.test(text);
}

const NEGATION_PREFIX_REGEX =
  /\b(cannot|can't|can not|unable to|do not|don't|will not|won't|not able to|never)\s+(promise|offer|give|provide|apply|issue|process|guarantee)\b|\b(promise|offer|refund|discount|free delivery|waada)\s+(nahi|nahin)\s*(kar|de|mil)?\b|नहीं कर सकत|वादा नहीं|முடியாது|உறுதியளிக்க முடியாது/i;

const CLAUSE_SPLIT_REGEX = /[.!?;]|\b(?:but|however|instead|lekin|par)\b|लेकिन|ஆனால்/i;

export function containsBannedPromise(responseText: string): boolean {
  const clauses = responseText.split(CLAUSE_SPLIT_REGEX);
  return clauses.some(
    (clause) => BANNED_PROMISE_REGEX.test(clause) && !NEGATION_PREFIX_REGEX.test(clause),
  );
}

export interface SafeTextResult {
  redactedText: string;
  containsPotentialAddress: boolean;
  containsPincode: boolean;
  containsPhone: boolean;
  containsAwb: boolean;
  wasRedacted: boolean;
}

/**
 * Strips raw PII (phones, emails, tokens, pincodes, AWBs, and likely street addresses)
 * BEFORE any message leaves the backend for Sarvam 105B.
 */
export function sanitizeCustomerTextForLlm(rawText: string): SafeTextResult {
  let text = redactString(rawText);
  const containsPhone = text !== rawText;

  const containsAwb = AWB_REGEX.test(text);
  AWB_REGEX.lastIndex = 0;
  text = text.replace(AWB_REGEX, "[REDACTED_ORDER_REF]");

  const containsPincode = PINCODE_REGEX.test(text);
  PINCODE_REGEX.lastIndex = 0;
  text = text.replace(PINCODE_REGEX, "[REDACTED_PINCODE]");

  const containsPotentialAddress = ADDRESS_CUE_REGEX.test(rawText) && rawText.trim().length >= 18;
  if (containsPotentialAddress) {
    // Do NOT send actual street address/landmark text to Sarvam 105B.
    text = "[CUSTOMER_PROVIDED_ADDRESS_DETAILS_REDACTED_USE_SECURE_FORM]";
  }

  return {
    redactedText: text,
    containsPotentialAddress,
    containsPincode,
    containsPhone,
    containsAwb,
    wasRedacted: text !== rawText,
  };
}

export function getOptOutConfirmation(language: SupportedLanguage): string {
  switch (language) {
    case "hinglish":
      return "Aapko delivery messages se opt-out kar diya gaya hai. Ab aapko aage koi message nahi bheja jayega.";
    case "hindi":
      return "आपको डिलीवरी संदेशों से ऑप्ट-आउट कर दिया गया है। अब आपको आगे कोई संदेश नहीं भेजा जाएगा।";
    case "tamil":
      return "டெலிவரி செய்திகளிலிருந்து நீங்கள் நீக்கப்பட்டுள்ளீர்கள். இனி உங்களுக்கு செய்திகள் அனுப்பப்பட மாட்டாது.";
    default:
      return "You have been opted out of delivery messages. We will not message you again.";
  }
}

export function getPoliteClosure(language: SupportedLanguage): string {
  switch (language) {
    case "hinglish":
      return "Kisi bhi asuvidha ke liye khed hai. Main is chat ko yahin close kar raha hoon. Madad chahiye ho to aap hamari support team se sampark kar sakte hain.";
    case "hindi":
      return "किसी भी असुविधा के लिए खेद है। मैं यह चैट यहीं समाप्त कर रहा हूँ। सहायता के लिए आप हमारी सपोर्ट टीम से संपर्क कर सकते हैं।";
    case "tamil":
      return "ஏற்பட்ட சிரமத்திற்கு வருந்துகிறோம். இந்த உரையாடலை இத்துடன் முடித்துக் கொள்கிறேன். உதவிக்கு எங்கள் ஆதரவுக் குழுவைத் தொடர்பு கொள்ளலாம்.";
    default:
      return "Sorry for the inconvenience. I am closing this chat politely now. You may reach our support team anytime if you need assistance.";
  }
}

export function getNoPromiseFallback(language: SupportedLanguage): string {
  switch (language) {
    case "hinglish":
      return "Maaf kijiye, main discount, refund ya free delivery ka promise nahi kar sakta. Kya aap order ki re-attempt schedule karna chahenge ya return (RTO) karwana chahenge?";
    case "hindi":
      return "माफ़ कीजिए, मैं छूट, रिफंड या मुफ़्त डिलीवरी का वादा नहीं कर सकता। क्या आप डिलीवरी दोबारा शेड्यूल करना चाहेंगे या ऑर्डर वापस करवाना चाहेंगे?";
    case "tamil":
      return "மன்னிக்கவும், தள்ளுபடி, ரீஃபண்ட் அல்லது இலவச டெலிவரி குறித்து உறுதியளிக்க முடியாது. மறு டெலிவரி செய்யலாமா அல்லது திருப்பி அனுப்பலாமா?";
    default:
      return "I cannot promise discounts, refunds, or free delivery. Would you like to schedule a re-attempt or proceed with returning the shipment?";
  }
}

export function getSecureAddressFormPrompt(language: SupportedLanguage): string {
  switch (language) {
    case "hinglish":
      return "Suraksha ke liye apna poora address (house number, landmark, city aur pincode) chat mein na likhein. Kripya secure address form kholkar details bharein.";
    case "hindi":
      return "सुरक्षा के लिए कृपया अपना पूरा पता (मकान नंबर, लैंडमार्क, शहर और पिनकोड) चैट में न लिखें। कृपया सुरक्षित एड्रेस फॉर्म में विवरण भरें।";
    case "tamil":
      return "பாதுகாப்பிற்காக முழு முகவரி மற்றும் பின்கோடை சாட்டில் பகிர வேண்டாம். தயவுசெய்து பாதுகாப்பான முகவரிப் படிவத்தைப் பயன்படுத்தவும்.";
    default:
      return "For your privacy, please do not share your full address or pincode in chat. Please use the secure address form to submit your house number, landmark, city, and pincode.";
  }
}

export function getSafeClarificationFallback(language: SupportedLanguage): string {
  switch (language) {
    case "hinglish":
      return "Maaf kijiye, abhi aapka request samajhne mein dikkat aa rahi hai. Hamari support team is par jald madad karegi.";
    case "hindi":
      return "माफ़ कीजिए, अभी आपका अनुरोध समझने में दिक्कत आ रही है। हमारी सपोर्ट टीम जल्द ही आपकी सहायता करेगी।";
    case "tamil":
      return "மன்னிக்கவும், உங்கள் கோரிக்கையை இப்போது செயல்படுத்த முடியவில்லை. எங்கள் குழு விரைவில் உதவும்.";
    default:
      return "Sorry, I am unable to process your request right now. I am routing this to our support team for assistance.";
  }
}

export function getTmsFailureSupportFallback(language: SupportedLanguage): string {
  switch (language) {
    case "hinglish":
      return "Dhanyavaad! Maine aapka request note kar liya hai. Abhi delivery system update karne mein temporary dikkat aa rahi hai, isliye hamari support team ise jald complete karegi.";
    case "hindi":
      return "धन्यवाद! मैंने आपका अनुरोध नोट कर लिया है। अभी डिलीवरी सिस्टम अपडेट करने में अस्थायी दिक्कत आ रही है, इसलिए हमारी सपोर्ट टीम इसे जल्द ही पूरा करके आपको बताएगी।";
    case "tamil":
      return "நன்றி! உங்கள் கோரிக்கையை குறித்துக் கொண்டேன். டெலிவரி அமைப்பைப் புதுப்பிப்பதில் தற்காலிக சிக்கல் உள்ளதால், எங்கள் ஆதரவுக் குழு இதை விரைவில் முடிக்கும்.";
    default:
      return "Thank you! I have noted your request. We hit a temporary issue updating our delivery system, so our support team will complete this for you shortly.";
  }
}
