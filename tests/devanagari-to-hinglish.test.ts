// Devanagari from speech to text, put in Roman letters. The allergy and budget readers must hear
// the same thing from the Latin as they did from the Devanagari.
import { describe, expect, it } from "vitest";
import { readBudget } from "@/lib/genie/budget";
import { readAllergies, saysNoOrder } from "@/lib/genie/intent";
import { devanagariToHinglish as roman } from "@/lib/voice/devanagariToHinglish";

describe("devanagariToHinglish", () => {
  it.each<[string, string]>([
    ["अंदर", "andar"],
    ["बिरयानी", "biryani"],
    ["मुझे पनीर चाहिए", "mujhe paneer chahiye"],
    ["करना है", "karna hai"],
    ["समझना", "samajhna"],
    ["घर पर खाना", "ghar par khana"],
    ["अभी ऑर्डर प्लेस मत करना", "abhi order place mat karna"],
  ])("writes Hindi %j as %j", (spoken, typed) => {
    expect(roman(spoken)).toBe(typed);
  });

  it.each([
    "Add 2 Masala Dosa, please!",
    "Fruit Custard (Special) under ₹300 🍮",
    "BUDGET: ₹1,500.50 — no nuts?",
    "",
    "   ",
    "?!., — ₹ 🎉",
  ])("leaves %j exactly as it was", (text) => {
    expect(roman(text)).toBe(text);
  });

  it("changes only the Devanagari in a mixed message", () => {
    expect(roman("Biryani Express 31 से 1 Fruit Custard (Special) add करो 🙂")).toBe(
      "Biryani Express 31 se 1 Fruit Custard (Special) add karo 🙂",
    );
  });

  it("writes Devanagari digits and the danda in ASCII", () => {
    expect(roman("२ डोसा। ₹३०० तक॥")).toBe("2 dosa. ₹300 tak.");
    expect(roman("क्या पनीर है?")).toBe("kya paneer hai?");
  });

  it("reads a dot under a letter, joined to it or not", () => {
    // ज़ as one code point, then as ज and a combining dot.
    expect(roman("\u095b\u0930\u093e")).toBe("zara");
    expect(roman("\u091c\u093c\u0930\u093e")).toBe("zara");
    expect(roman("फ़ल")).toBe("fal");
    expect(roman("लड़का")).toBe("ladka");
  });

  it("drops joiners", () => {
    expect(roman("कर\u200dना क\u200cल")).toBe("karna kal");
  });

  it.each([
    "म".repeat(20_000),
    "मूंगफली से एलर्जी ".repeat(300),
    "।\u200d".repeat(5_000),
  ])("copes with long and junk text", (text) => {
    expect(roman(text)).not.toMatch(/[\u0900-\u097f]/);
  });
});

describe("a romanized transcript reads as the Devanagari did", () => {
  it.each([
    "मुझे मूंगफली से एलर्जी है",
    "मूँगफली की एलर्जी है",
    "सिंग दाना से एलर्जी है",
    "मूंगफली से एलर्जिक हूं",
    "मुझे पीनट एलर्जी है",
    "दूध नहीं चलता",
    "बिना पनीर के",
    "अंडा मत डालना",
    "काजू और बादाम से एलर्जी है",
    "अखरोट से एलर्जी है",
    "पिस्ता मत डालना",
    "गेहूँ से एलर्जी है।",
    "मछली मना है",
    "पनीर टिक्का चाहिए, बिना मूंगफली के",
    "नो पीनट्स प्लीज",
    "विथाउट डेयरी",
    "पीनट फ्री",
    "मुझे नट एलर्जी है",
    "मुझे ट्री नट एलर्जी है",
    "मुझे शेलफ़िश से एलर्जी है",
    "प्रॉन्स से एलर्जी है",
    "सीफूड अलर्जी है",
    "लैक्टोज इंटॉलरेंट हूँ",
    "नो मिल्क, नो एग्स",
    "आई एम अलर्जिक टू पीनट्स",
    "तिल और झींगा से एलर्जी है",
    "सरसों और काजू मत डालना",
    "मुझे दूध और मूंगफली से एलर्जी है।",
    "मेरी एलर्जी मूंगफली है",
    "एक पनीर टिक्का ऐड कर दो",
    "दूध चलता है",
    "क्या पनीर है?",
    "दूध से कोई एलर्जी नहीं है",
    "धूल से एलर्जी है",
    "डाइट और एलर्जी का ध्यान रखना",
    "नो प्रॉब्लम",
    "नो स्पाइसी प्लीज",
    "वेज बिरयानी और बटर नान",
    "मेरी पुरानी एलर्जी का ध्यान रखना।",
    "डाइट की एलर्जी",
    "सब से एलर्जी",
    "लेकिन एलर्जी का ध्यान रखना",
    "मुझे फूड एलर्जी है",
    "खाने की चीज़ों से एलर्जी है",
    "मुझे एलर्जी है",
    "नौ पनीर टिक्का",
    "टू पनीर टिक्का ऐड करो",
    "प्रॉन बिरयानी ऐड कर दो",
    "नो एलर्जी",
    "मुझे कोई एलर्जी नहीं है",
    "कीवी और आम से एलर्जी है",
    "तिल, मूंगफली और दूध से एलर्जी है",
    "मुझे तिल और झींगा दोनों से एलर्जी है",
  ])("allergies in %j", (spoken) => {
    // Words with no dish data are recorded as they were written, so both scripts are folded.
    const latin: Record<string, string> = { तिल: "sesame", कीवी: "kiwi", आम: "aam" };
    const named = (text: string) =>
      (readAllergies(text)?.add ?? []).map((word) => latin[word] ?? word).sort();
    expect(named(roman(spoken))).toEqual(named(spoken));
  });

  it.each([
    "300 के अंदर",
    "300 के अन्दर कुछ खाना है",
    "तीन सौ रुपये के अंदर",
    "500 तक",
    "३०० के भीतर",
    "₹250 तक",
    "दो सौ पचास रुपए तक",
    "डेढ़ सौ के अंदर",
    "साढ़े तीन सौ से कम",
    "पौने दो सौ तक",
    "सवा सौ रुपये से नीचे",
    "बारह सौ तक",
    "एक हज़ार तक",
    "ढाई हजार के अंदर",
    "दो हज़ार पाँच सौ तक",
    "पचास रुपये के अंदर",
    "बजट 300",
    "मेरा बजट तीन सौ रुपये है",
    "मेरा बजट है सिर्फ़ दो सौ",
    "पांच सौ का बजट है",
    "अंडर 300 कुछ वेज",
    "दो पनीर टिक्का, तीन सौ के अंदर।",
    "दो पनीर टिक्का",
    "तीन सौ ग्राम पनीर",
    "8 बजे तक",
    "रात आठ बजे तक पहुंचा दो",
    "साढ़े आठ बजे तक",
    "30 मिनट के अंदर",
    "तीस मिनट के अंदर",
    "दो सौ मीटर के अंदर",
    "अंडर 500 कैलोरी",
    "चार लोगों के लिए",
    "कम से कम 300",
    "बजट दो लोगों का",
  ])("the budget in %j", (spoken) => {
    expect(readBudget(roman(spoken), null)).toEqual(readBudget(spoken, null));
  });

  it("keeps a spoken wish not to order", () => {
    expect(saysNoOrder(roman("अभी ऑर्डर प्लेस मत करना"))).toBe(true);
    expect(saysNoOrder(roman("सिर्फ प्रीव्यू दिखाओ"))).toBe(true);
  });
});
