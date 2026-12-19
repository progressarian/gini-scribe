import { CONSENT_PURPOSES, PRIVACY_NOTICE_URL } from "./privacyConsent.js";

const english = Object.fromEntries(
  CONSENT_PURPOSES.map(({ value, question, hint }) => [value, { question, hint }]),
);

export const NOTICE_LANGUAGES = [
  { value: "en", label: "English", noticeUrl: PRIVACY_NOTICE_URL, questions: english },
  {
    value: "hi",
    label: "हिन्दी",
    noticeUrl: "/privacy-hi.html",
    questions: {
      care_records: {
        question: "क्या गिनी आपके इलाज के लिए आपका स्वास्थ्य रिकॉर्ड रख और इस्तेमाल कर सकता है?",
        hint: "इसमें अस्पताल की मदद करने वाली भरोसेमंद सेवाएँ भी शामिल हैं, जैसे सुरक्षित स्टोरेज और AI। मना करने से इलाज नहीं रुकेगा।",
      },
      messages: {
        question: "क्या गिनी आपको WhatsApp, SMS या ऐप पर विज़िट और रिपोर्ट के संदेश भेज सकता है?",
        hint: "मना करने पर सिस्टम ये संदेश नहीं भेजेगा। लॉगिन कोड फिर भी भेजे जाएँगे।",
      },
    },
  },
  {
    value: "pa",
    label: "ਪੰਜਾਬੀ",
    noticeUrl: "/privacy-pa.html",
    questions: {
      care_records: {
        question: "ਕੀ ਗਿਨੀ ਤੁਹਾਡੇ ਇਲਾਜ ਲਈ ਤੁਹਾਡਾ ਸਿਹਤ ਰਿਕਾਰਡ ਰੱਖ ਅਤੇ ਵਰਤ ਸਕਦਾ ਹੈ?",
        hint: "ਇਸ ਵਿੱਚ ਹਸਪਤਾਲ ਦੀ ਮਦਦ ਕਰਨ ਵਾਲੀਆਂ ਭਰੋਸੇਯੋਗ ਸੇਵਾਵਾਂ ਵੀ ਸ਼ਾਮਲ ਹਨ, ਜਿਵੇਂ ਸੁਰੱਖਿਅਤ ਸਟੋਰੇਜ ਅਤੇ AI। ਨਾਂਹ ਕਰਨ ਨਾਲ ਇਲਾਜ ਨਹੀਂ ਰੁਕੇਗਾ।",
      },
      messages: {
        question:
          "ਕੀ ਗਿਨੀ ਤੁਹਾਨੂੰ WhatsApp, SMS ਜਾਂ ਐਪ 'ਤੇ ਵਿਜ਼ਿਟ ਅਤੇ ਰਿਪੋਰਟ ਦੇ ਸੁਨੇਹੇ ਭੇਜ ਸਕਦਾ ਹੈ?",
        hint: "ਨਾਂਹ ਕਰਨ 'ਤੇ ਸਿਸਟਮ ਇਹ ਸੁਨੇਹੇ ਨਹੀਂ ਭੇਜੇਗਾ। ਲਾਗਇਨ ਕੋਡ ਫਿਰ ਵੀ ਭੇਜੇ ਜਾਣਗੇ।",
      },
    },
  },
];
