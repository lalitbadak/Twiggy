// Speech to text writes Hindi in Devanagari. This puts it in the Roman letters people type, with
// no dependency and no model call. Text in any other script is left exactly as it is.
//
// The allergy and budget readers (lib/genie) read Devanagari for themselves. Once a message is
// romanized they read the Latin instead, so every word they know has to come out spelled as
// they know it, and a spoken amount has to come out in digits.

const pairs = (lines: string[]) =>
  new Map(
    lines
      .join(" ")
      .split(" ")
      .map((pair) => {
        const [word, roman] = pair.split(":");
        return [fold(word), roman.replace(/_/g, " ")] as const;
      }),
  );

/** One form for the spellings typed either way: गेहूँ and गेहूं, फ़िश and फिश. */
function fold(word: string) {
  return word.normalize("NFD").replace(/[\u093c\u200c\u200d]/g, "").replace(/\u0901/g, "\u0902");
}

/** Words the sound rules below would spell differently from how people write them. */
const WORDS = pairs([
  // Allergens and the food they are in.
  "दूध:doodh दही:dahi पनीर:paneer मक्खन:makkhan घी:ghee मलाई:malai मूंगफली:moongfali",
  "मुंगफली:mungfali सिंगदाना:singdana सींगदाना:singdana शेंगदाना:shengdana सिंग:sing दाना:dana",
  "काजू:kaju बादाम:badam अखरोट:akhrot पिस्ता:pista गेहूं:gehu गेंहू:gehu आटा:atta मैदा:maida",
  "अंडा:anda अण्डा:anda अंडे:ande अण्डे:ande अंडों:andon अण्डों:andon मछली:machli",
  "मछलियां:machli मछलियों:machli झींगा:jhinga झिंगा:jhinga झींगे:jhinge तिल:til सरसों:sarson",
  "सरसो:sarson कीवी:kiwi आम:aam धूल:dust खाने:food चीज:cheez चीजों:cheez फूड:food",
  // English, as a transcript may write it.
  "पीनट:peanut पीनट्स:peanuts नट:nut नट्स:nuts ट्री:tree ग्राउंडनट:groundnut आलमंड:almond",
  "आल्मंड:almond कैशू:cashew वॉलनट:walnut वालनट:walnut पिस्ताचियो:pistachio डेयरी:dairy",
  "डेरी:dairy मिल्क:milk लैक्टोज:lactose ग्लूटेन:gluten व्हीट:wheat सोया:soy एग:egg एग्स:eggs",
  "फिश:fish सीफूड:seafood शेलफिश:shellfish प्रॉन:prawn प्रॉन्स:prawns श्रिम्प:shrimp",
  "श्रिंप:shrimp क्रैब:crab क्रेब:crab लॉबस्टर:lobster एलर्जी:allergy एलर्जि:allergy",
  "ऐलर्जी:allergy अलर्जी:allergy एलर्जिक:allergic अलर्जिक:allergic इंटॉलरेंट:intolerant",
  "इनटॉलरेंट:intolerant इन्टॉलरेंट:intolerant इंटोलरेंट:intolerant अवॉइड:avoid नो:no",
  "नॉट:not विदाउट:without विथाउट:without फ्री:free स्किप:skip डाइट:diet आई:I एम:am टू:to",
  "रिस्ट्रिक्शन:restriction प्रॉब्लम:problem",
  // Ordering.
  "ऑर्डर:order आर्डर:order प्लेस:place प्रीव्यू:preview प्रिव्यू:preview चेकआउट:checkout",
  "कार्ट:cart ऐड:add एड:add कैंसल:cancel कन्फर्म:confirm बजट:budget अंडर:under मैक्स:max",
  "मैक्सिमम:max रुपये:rupees रुपए:rupees रूपये:rupees रूपए:rupees रुपया:rupees",
  "रुपयों:rupees प्लीज:please प्लीज़:please डिलीवरी:delivery वेज:veg नॉनवेज:nonveg",
  "स्पाइसी:spicy स्पेशल:special रेगुलर:regular कॉम्बो:combo लार्ज:large मिनट:minutes",
  "मिनिट:minutes कैलोरी:calories ग्राम:grams किलोमीटर:km मीटर:meters",
  // Food.
  "बिरयानी:biryani डोसा:dosa इडली:idli सांभर:sambar सांबर:sambar वडा:vada मसाला:masala",
  "टिक्का:tikka नान:naan रोटी:roti चिकन:chicken मटन:mutton बटर:butter ब्राउनी:brownie",
  "आइसक्रीम:ice_cream कस्टर्ड:custard फ्रूट:fruit चॉकलेट:chocolate कॉफी:coffee क्रंच:crunch",
  "अनियन:onion प्याज:pyaaz लहसुन:lehsun",
  // Hindi written the way it is usually typed.
  "हां:haan हाँ:haan जी:ji ठीक:theek चाहिए:chahiye अंदर:andar अन्दर:andar भीतर:andar",
  "नीचे:kam नहीं:nahi नही:nahi मत:mat यह:yeh ये:ye वो:woh में:mein मैं:main हूं:hoon",
  "वाला:wala वाली:wali वाले:wale क्या:kya कुछ:kuch दोनों:dono दोनो:dono तीनों:teeno",
  "गेहूँ:gehu शाकाहारी:shakahari शुद्ध:shuddh सिर्फ:sirf पांच:paanch आठ:aath",
]);

const CONSONANTS = pairs([
  "क:k ख:kh ग:g घ:gh ङ:n च:ch छ:chh ज:j झ:jh ञ:n ट:t ठ:th ड:d ढ:dh ण:n त:t थ:th द:d",
  "ध:dh न:n प:p फ:ph ब:b भ:bh म:m य:y र:r ल:l ळ:l व:v श:sh ष:sh स:s ह:h",
]);
/** The letters a dot underneath turns into another sound. */
const DOTTED: Record<string, string> = { क: "q", ज: "z", फ: "f" };
const NUKTA = "\u093c";
const VIRAMA = "\u094d";

const VOWELS = new Map(
  Object.entries({
    अ: "a", आ: "aa", इ: "i", ई: "ee", उ: "u", ऊ: "oo", ऋ: "ri", ए: "e", ऐ: "ai", ओ: "o",
    औ: "au", ऍ: "e", ऑ: "o", ऎ: "e", ऒ: "o", ॐ: "om",
  }),
);
const MATRAS = new Map(
  Object.entries({
    "ा": "a", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo", "ृ": "ri", "े": "e", "ै": "ai",
    "ो": "o", "ौ": "au", "ॅ": "e", "ॉ": "o", "ॆ": "e", "ॊ": "o",
  }),
);

/** One syllable. `vowel` is null for the "a" a consonant carries unwritten. */
interface Syllable {
  onset: string[];
  vowel: string | null;
  coda: string;
}

function syllables(word: string): Syllable[] {
  const found: Syllable[] = [];
  let joining = false;
  for (const char of word) {
    const last = found.at(-1);
    const consonant = CONSONANTS.get(char);
    if (consonant) {
      if (joining && last) last.onset.push(consonant);
      else found.push({ onset: [consonant], vowel: null, coda: "" });
      joining = false;
    } else if (char === NUKTA && last?.onset.length) {
      const base = [...CONSONANTS].find(([, roman]) => roman === last.onset.at(-1))?.[0] ?? "";
      if (DOTTED[base]) last.onset[last.onset.length - 1] = DOTTED[base];
    } else if (char === VIRAMA) {
      joining = true;
    } else if (MATRAS.has(char) && last) {
      last.vowel = MATRAS.get(char)!;
    } else if (VOWELS.has(char)) {
      found.push({ onset: [], vowel: VOWELS.get(char)!, coda: "" });
    } else if ((char === "ं" || char === "ँ") && last) {
      last.coda = "n";
    } else if (char === "ः" && last) {
      last.coda = "h";
    }
  }
  return found;
}

/** A word by sound: the unwritten "a" is dropped where Hindi speakers drop it. */
function bySound(word: string): string {
  const parts = syllables(word);
  const silent = new Set<number>();
  const voiced = (i: number) => !silent.has(i);
  const bare = (i: number) =>
    parts[i].vowel === null && !parts[i].coda && parts[i].onset.length === 1;
  // At the end of a word: "घर" is "ghar".
  const end = parts.length - 1;
  if (end > 0 && bare(end)) silent.add(end);
  // In the middle, working backwards: "करना" is "karna", "समझना" is "samajhna".
  for (let i = end - 1; i > 0; i -= 1) {
    if (bare(i) && voiced(i + 1) && voiced(i - 1) && parts[i + 1].onset.length === 1) {
      silent.add(i);
    }
  }
  return parts
    .map((part, i) => {
      let vowel = part.vowel ?? (silent.has(i) ? "" : "a");
      // A long vowel that ends a word is typed short: "biryani", "aloo" stays.
      if (vowel === "ee" && i === end && !part.coda) vowel = "i";
      const next = parts[i + 1]?.onset[0] ?? "";
      const coda = part.coda === "n" && /^(?:p|b|m|ph|bh)$/.test(next) ? "m" : part.coda;
      return part.onset.join("") + vowel + coda;
    })
    .join("");
}

const wordToRoman = (word: string) => WORDS.get(fold(word)) ?? bySound(word.normalize("NFD"));

// Spoken amounts.

const NUMBERS = new Map(
  [...pairs([
    "एक:1 दो:2 तीन:3 चार:4 पांच:5 छह:6 छः:6 सात:7 आठ:8 नौ:9 दस:10 ग्यारह:11 बारह:12 तेरह:13",
    "चौदह:14 पंद्रह:15 पन्द्रह:15 सोलह:16 सत्रह:17 अठारह:18 उन्नीस:19 बीस:20 पच्चीस:25 तीस:30",
    "चालीस:40 पचास:50 साठ:60 सत्तर:70 पचहत्तर:75 अस्सी:80 नब्बे:90 डेढ़:1.5 ढाई:2.5",
  ])].map(([word, digits]) => [word, Number(digits)] as const),
);
/** "साढ़े तीन सौ" is 350 and "पौने दो सौ" 175. */
const FRACTIONS = new Map([[fold("साढ़े"), 0.5], [fold("सवा"), 0.25], [fold("पौने"), -0.25]]);
const HUNDRED = fold("सौ");
const THOUSAND = fold("हज़ार");
const BUDGET = fold("बजट");
const RUPEES = new Set(["रुपये", "रुपए", "रूपये", "रूपए", "रुपया", "रुपयों"].map(fold));
const LIMIT_AFTER = new Set(["तक", "के अंदर", "के अन्दर", "के भीतर", "से कम", "से नीचे"].map(fold));
const LIMIT_BEFORE = new Set(["बजट", "अंडर", "मैक्स", "मैक्सिमम"].map(fold));

/** A word, and the text that follows it up to the next. */
interface Token {
  word: string;
  after: string;
}

const numberOf = (word: string) =>
  /^\d+(?:\.\d+)?$/.test(word) ? Number(word) : NUMBERS.get(fold(word));

/** Works out "तीन सौ" or "दो हज़ार 500", leaving the total where the phrase was. */
function scale(tokens: Token[], unit: string, size: number, tailDigits: number) {
  for (let i = 0; i < tokens.length; i += 1) {
    if (fold(tokens[i].word) !== unit) continue;
    const spaced = (at: number) => at >= 0 && /^\s*$/.test(tokens[at].after);
    let start = i;
    const count = spaced(i - 1) ? numberOf(tokens[i - 1].word) : undefined;
    if (count !== undefined) start -= 1;
    const fraction = spaced(start - 1) ? FRACTIONS.get(fold(tokens[start - 1].word)) : undefined;
    if (fraction !== undefined) start -= 1;
    let total = ((count ?? 1) + (fraction ?? 0)) * size;
    let end = i;
    const tail = spaced(i) && tokens[i + 1] ? numberOf(tokens[i + 1].word) : undefined;
    if (tail !== undefined && Number.isInteger(tail) && String(tail).length === tailDigits) {
      total += tail;
      end += 1;
    }
    tokens.splice(start, end - start + 1, { word: String(total), after: tokens[end].after });
    i = start;
  }
}

/** Puts in digits the numbers that are amounts, so the budget is read from the Latin too. */
function amounts(tokens: Token[]) {
  scale(tokens, HUNDRED, 100, 2);
  scale(tokens, THOUSAND, 1000, 3);
  const at = (i: number) => (tokens[i] ? fold(tokens[i].word) : "");
  tokens.forEach((token, i) => {
    const value = NUMBERS.get(at(i));
    if (value === undefined) return;
    const limit =
      LIMIT_AFTER.has(at(i + 1)) ||
      LIMIT_AFTER.has(`${at(i + 1)} ${at(i + 2)}`) ||
      LIMIT_BEFORE.has(at(i - 1));
    // "दो" also means "give", so a small number counts only before "rupees".
    if (RUPEES.has(at(i + 1)) || (value >= 10 && limit)) token.word = String(value);
  });
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    if (at(i) !== BUDGET) continue;
    // "500 का बजट" is "500 budget".
    if (at(i - 1) === fold("का") && /^\d/.test(tokens[i - 2]?.word ?? "")) {
      tokens.splice(i - 1, 1);
      continue;
    }
    // "बजट है सिर्फ़ 200" is "budget is only 200".
    const only = at(i + 2) === fold("सिर्फ") ? 1 : 0;
    if (at(i + 1) === fold("है") && /^\d/.test(tokens[i + 2 + only]?.word ?? "")) {
      tokens[i + 1].word = "is";
      if (only) tokens[i + 2].word = "only";
    }
  }
}

const DEVANAGARI = /[\u0900-\u097f]/;
/** A run of Devanagari letters, or of digits standing on their own. */
const WORD = /([\u0900-\u0963\u0971-\u097f\u200c\u200d]+|\d+(?:\.\d+)?)/;

/** Devanagari in the Roman letters of everyday Hinglish. Everything else is kept as it is. */
export function devanagariToHinglish(text: string): string {
  if (!DEVANAGARI.test(text)) return text;
  const plain = text
    .replace(/[\u0966-\u096f]/g, (digit) => String(digit.charCodeAt(0) - 0x966))
    .replace(/[\u0964\u0965]/g, ".")
    .replace(/\u0970/g, ".");
  const [lead, ...rest] = plain.split(WORD);
  const tokens: Token[] = [];
  for (let i = 0; i < rest.length; i += 2) tokens.push({ word: rest[i], after: rest[i + 1] });
  amounts(tokens);
  const said = tokens.map(({ word, after }) => {
    const roman = DEVANAGARI.test(word) ? wordToRoman(word.replace(/[\u200c\u200d]/g, "")) : word;
    return roman + after;
  });
  return lead + said.join("");
}
