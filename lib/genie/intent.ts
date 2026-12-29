// The Zero-Action guard's reading of the user's own message (P30). Only that message is ever
// passed in: no tool result, restaurant data or chat history. When in doubt the answer is no,
// which costs the user one "yes". Allergies named for one order are read here too (P36).
import { isKnownAllergen, normalizeAllergens } from "../commerce/allergens";

export type Change = "add" | "update" | "remove" | "clear" | "cancel";

/** A dish the user has seen: named in the last reply, or in the cart. */
export interface KnownDish {
  dish_id: string;
  name: string;
}

/** The whole message has to be one of these. "Yes, but..." is not. */
const YES = new Set([
  ...["yes", "yeah", "yep", "yup", "sure", "confirm", "confirmed"],
  ...["yes please", "please do", "yes please do", "yes confirm", "yes sure"],
  ...["go ahead", "yes go ahead", "do it", "yes do it"],
  ...["place it", "place the order", "place order", "place my order"],
  ...["yes place it", "yes place the order", "yes place order", "order it", "yes order it"],
  ...["haan", "han", "haan ji", "ji haan", "kar do", "haan kar do", "order kar do"],
  ...["haan order kar do", "confirm karo", "haan confirm karo", "हाँ", "हां", "जी हाँ", "जी हां"],
]);

const lower = (text: string) => text.toLowerCase().replace(/[’'`]/g, "");

export const words = (text: string) =>
  lower(text)
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);

export const isCleanYes = (message: string) => YES.has(words(message).join(" "));

/** Prices, times and decimals, which are numbers but never quantities. */
const NOT_QUANTITIES =
  /(?:\b(?:under|below|within|in|upto|up to|rs\.?|inr)|₹)\s*\d+|\d+\s*(?:mins?|minutes?|rupees?|rs)\b|\d+\.\d+/g;

function clausesOf(message: string): string[][] {
  return lower(message)
    .replace(/(\d),(?=\d{3})/g, "$1")
    .replace(NOT_QUANTITIES, " ")
    .split(/[,.;!?\n]+|\bbut\b/)
    .map(words)
    .filter((clause) => clause.length > 0);
}

const HINDI_NEGATORS = new Set(["mat", "nahi", "nahin"]);
const NEGATORS = new Set([
  ...HINDI_NEGATORS,
  ...["dont", "not", "never", "no", "cant", "wont", "didnt", "doesnt", "isnt", "wasnt"],
  ...["havent", "hasnt", "shouldnt", "wouldnt", "couldnt"],
]);
const EXCLUDERS = new Set([...NEGATORS, "without", "except"]);

const CUES: Record<Change, RegExp> = {
  add: /\b(?:add|order|get|i want|i wanna|i would like|id like|ill have|ill take|i will have|i will take|give me|send|bring|buy|one more|another|ek aur|mangao|manga do|mangwa do|chahiye|le aao|lao|de do)\b/g,
  update:
    /\b(?:make it|make that|make them|make this|make the|change|increase|decrease|reduce|one more|one less|another|ek aur)\b/g,
  remove: /\b(?:remove|delete|drop|take out|take off|hatao|hata do|nikalo|nikal do)\b/g,
  clear:
    /\b(?:(?:clear|empty|reset) (?:the |my )?(?:cart|basket|it|everything)|(?:cart|basket) (?:clear|empty|khali|saaf)|start over|start again|start fresh|(?:remove|delete) (?:everything|all))\b/g,
  cancel: /\b(?:cancel|radd)\b/g,
};

const FILLER = new Set([
  ...["hey", "hi", "hello", "ok", "okay", "so", "and", "also"],
  ...["then", "now", "um", "please", "pls", "genie"],
]);
/** Ways a question or a request to look around begins. "Can you..." and "can I get" are not. */
const ASKING =
  /^(?:what|whats|which|how|why|when|where|who|is|are|was|does|did|show|list|find|search|see|browse|tell|compare|suggest|recommend|any|should|would it|will it|has|have (?:you|i)|do (?:you|i|we|they)|can (?:i(?! (?:get|have)\b)|we|it)|could (?:i(?! (?:get|have)\b)|we|it)|kya|kitna|kitne|kaunsa|konsa|dikhao|batao)\b/;

/** A sentence ending in "?" asks for something only if it is put as a request. */
const POLITE =
  /\b(?:please|pls)\b|^(?:(?:hey|hi|ok|okay|so|and|genie) )*(?:can|could|will|would) (?:you|u|i (?:get|have))\b/;
/**
 * Not a clear request: passed on from elsewhere ("the menu says to clear the cart"),
 * conditional or a choice ("if I add...", "dosa or idli"), or a habit ("I usually order...").
 */
const UNSETTLED =
  /\b(?:says|said|saying|if|or|unless|maybe|might|wondering|thinking|agar|shayad|usually|normally|generally|always|often|sometimes|yesterday|last)\b/;

function isQuestion(clause: string[]): boolean {
  const start = clause.findIndex((word) => !FILLER.has(word));
  return ASKING.test(clause.slice(Math.max(start, 0)).join(" ")) || clause.includes("kya");
}

/** "Just asking", "without changing anything": nothing in such a message asks for a change. */
const READ_ONLY =
  /\b(?:(?:without|dont|do not) (?:change|changing|add|adding|order|ordering|remove|removing|cancel|cancelling|canceling|touch|touching|modify|modifying) (?:anything|any thing|a thing)|(?:without|dont|do not) (?:change|changing|touch|touching|modify|modifying) (?:my|the) (?:cart|order|basket)|change nothing|no changes|(?:just|only) (?:asking|checking|looking|browsing|curious|wondering))\b/;

/** "How to cancel", "tell me the...": asking about a change, not for one. */
const ABOUT =
  /\b(?:how (?:to|do|can|would|should|does|much|long)|(?:want|wanted|wanna|need|would like|id like|trying|looking) to (?:know|see|check|find out|understand|view|read|learn|ask|compare|hear)|let me (?:know|see|check)|tell me|show me|explain|help me (?:understand|find out)|(?:asking|curious|wondering) (?:about|if|whether|how)|(?:way|option|steps?|process) (?:to|for)|whether)\b/;

/** What follows "give me", "get", "i want"... when it is information that is wanted. */
const INFO_NEXT =
  /^(?:(?:me|us|up|out|to|the|a|an|your|its|their|his|her|our|my|that|this|some|any|more|full|current|latest|exact|complete|all|of|on|about|for|order|item) )*(?:know|see|check|view|price|prices|pricing|cost|costs|rate|rates|detail|details|info|information|menu|list|status|update|updates|summary|history|option|options|description|ingredients|allergen|allergens|calories|nutrition|rating|ratings|review|reviews|eta|timing|timings|time|total|bill|receipt|invoice|id|number|button|policy|fee|charge|charges|window|process|procedure|feature|recommendation|recommendations|suggestion|suggestions|idea|link)\b/;

/** "My order", "the order": the thing, not the act. "Place an order" is still the act. */
const NOUN_ORDER =
  /(?<!\b(?:place|make|put in) )\b(?:my|the|that|this|an|a|last|previous|our|your|current|latest|first|second|same|existing|which|whose|of|for|in|on|mera|meri|apna) $/;

/** A softer "get me" or "i want" in a clause about prices is asking, not adding. */
const PRICE_TALK =
  /\b(?:price|prices|pricing|cost|costs|daam|keemat|details|information|info|status|ingredients|calories|nutrition|how much|how long|kitna|kitne)\b/;

function hasCue(clause: string[], change: Change): boolean {
  const text = clause.join(" ");
  return [...text.matchAll(CUES[change])].some((match) => {
    const cue = match[0];
    const before = text.slice(0, match.index);
    const through = before + cue;
    const rest = text.slice(through.length + 1);
    // "Take option 2" picks a dish. "See the options" asks about them.
    const picking = /^(?:(?:the|me) )?(?:option|number) [1-9](?: |$)/.test(rest);
    if (ABOUT.test(through) || (!picking && INFO_NEXT.test(rest))) return false;
    if (cue === "order" && NOUN_ORDER.test(before)) return false;
    const soft = change === "add" && cue !== "add" && cue !== "buy";
    if (soft && PRICE_TALK.test(text)) return false;

    const at = text.slice(0, match.index).split(" ").length - 1;
    const end = at + match[0].split(" ").length;
    return (
      !clause.slice(0, at).some((word) => NEGATORS.has(word)) &&
      !clause.slice(end, end + 2).some((word) => HINDI_NEGATORS.has(word))
    );
  });
}

/** The parts of the message that clearly ask for this change. */
export function clausesAsking(message: string, change: Change): string[][] {
  if (READ_ONLY.test(words(message).join(" "))) return [];
  const sentences = message.match(/[^.!?\n]+[.!?\n]*/g) ?? [];
  return sentences
    .filter((sentence) => !sentence.includes("?") || POLITE.test(words(sentence).join(" ")))
    .flatMap(clausesOf)
    .filter(
      (clause) =>
        !isQuestion(clause) && !UNSETTLED.test(clause.join(" ")) && hasCue(clause, change),
    );
}

/** Leaves out what follows "no", "not" or "without": the user names those to avoid them. */
export function wanted(clause: string[]): string[] {
  return clause.filter(
    (_, i) => !clause.slice(Math.max(0, i - 3), i).some((word) => EXCLUDERS.has(word)),
  );
}

const same = (said: string, named: string) =>
  said === named || said === `${named}s` || said === `${named}es` || `${said}s` === named;

/** "Lemon Rice (Regular)" is called "lemon rice". */
const nameWords = (name: string) => words(name.replace(/\([^)]*\)/g, ""));

const has = (name: string[], said: string) => name.some((word) => same(said, word));

/** The bracketed endings the menu uses. "Fruit Custard (Special)" is that variant of it. */
const VARIANTS = new Set(["regular", "combo", "special", "large", "coastal"]);
/** "special wala fruit custard" */
const WALA = new Set(["wala", "wali", "waala", "waali"]);

/** What a dish's brackets hold: "special", or "" for none. */
export const variantOf = (name: string) => words(/\(([^)]*)\)/.exec(name)?.[1] ?? "").join(" ");

/**
 * The variants said beside this dish's name, brackets or not: "fruit custard special",
 * "special fruit custard". "" is the name said with none. Empty if it isn't said at all.
 */
export function variantsSaid(said: string[], name: string): Set<string> {
  const named = nameWords(name);
  const spans: [start: number, end: number][] = [];
  for (let i = 0; i + named.length <= said.length; i += 1) {
    if (named.length > 0 && named.every((word, j) => same(said[i + j], word))) {
      spans.push([i, i + named.length - 1]);
    }
  }
  // "the custard" says only part of the name. That counts where the whole name is nowhere.
  if (spans.length === 0) {
    for (let i = 0; i < said.length; i += 1) {
      if (!has(named, said[i])) continue;
      let end = i;
      while (end + 1 < said.length && has(named, said[end + 1])) end += 1;
      spans.push([i, end]);
      i = end;
    }
  }
  const variants = new Set<string>();
  for (const [start, end] of spans) {
    const before = said[start - (WALA.has(said[start - 1]) ? 2 : 1)];
    const beside = [before, said[end + 1]].filter((word) => VARIANTS.has(word));
    for (const variant of beside.length > 0 ? beside : [""]) variants.add(variant);
  }
  return variants;
}

/** Whether the whole dish name appears, in order. */
export function saysName(text: string[], name: string): boolean {
  const named = nameWords(name);
  return (
    named.length > 0 &&
    text.some((_, i) => named.every((word, j) => i + j < text.length && same(text[i + j], word)))
  );
}

const STOP = new Set([
  ...["the", "a", "an", "one", "that", "this", "it", "and", "or", "of", "with", "for", "to", "me"],
  ...["my", "add", "order", "get", "want", "please", "some", "more", "another", "remove"],
  ...["delete", "drop", "make", "change", "cart", "two", "three", "four", "five", "from"],
]);

/** The words said that are in this dish's name fit it and no other dish the user has seen. */
function picksOut(clause: string[], dish: KnownDish, known: KnownDish[]): boolean {
  if (!known.some((other) => other.dish_id === dish.dish_id)) return false;
  const mine = nameWords(dish.name);
  const said = clause.filter((word) => !STOP.has(word) && has(mine, word));
  return (
    said.length > 0 &&
    known.every(
      (other) =>
        other.dish_id === dish.dish_id ||
        !said.every((word) => has(nameWords(other.name), word)),
    )
  );
}

/** "add it", "remove that one", when there is only one dish it can mean. */
const REFERS =
  /\b(?:(?:add|order|get|remove|delete|drop|make|change|increase|decrease) (?:it|that|this|them)(?= (?:one|too|please|to|also|again|more|two|three|four|five|\d+)\b|$)|that one|this one|isko|ise|usko)\b/;

/** `menu` holds every dish name the clause could mean, at least those of the known dishes. */
export function namesDish(
  clause: string[],
  dish: KnownDish,
  known: KnownDish[],
  menu: string[] = known.map((other) => other.name),
): boolean {
  const said = wanted(clause);
  // "Mysore Masala Dosa" contains "Masala Dosa", but names only the longer one.
  const size = nameWords(dish.name).length;
  const longer = menu.some(
    (other) =>
      nameWords(other).length > size &&
      saysName(nameWords(other), dish.name) &&
      saysName(said, other),
  );
  if (longer) return false;
  // Another variant named is another dish.
  const variants = variantsSaid(said, dish.name);
  if (variants.size > 0 && !variants.has("") && !variants.has(variantOf(dish.name))) return false;
  if (saysName(said, dish.name) || picksOut(said, dish, known)) return true;
  const only = known.every((other) => other.dish_id === dish.dish_id) && known.length > 0;
  return only && REFERS.test(said.join(" "));
}

const BARE = new Set([
  ...["make", "it", "that", "this", "one", "more", "another", "less", "please", "pls", "change"],
  ...["to", "increase", "decrease", "reduce", "cancel", "radd", "my", "the", "kar", "do", "karo"],
  ...["ek", "aur", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"],
]);

/** Nothing but the request itself: "one more please", "cancel it". */
export const namesNothing = (clause: string[]) =>
  clause.every((word) => BARE.has(word) || /^\d+$/.test(word));

const NUMBERS = new Map(
  ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven"]
    .concat("twelve")
    .map((word, i) => [word, i + 1]),
);
/** Some are also English words ("do it"), so they count only before the food or "aur". */
const HINDI_NUMBERS = new Map([
  ...[["ek", 1], ["do", 2], ["teen", 3], ["char", 4], ["chaar", 4]],
  ...[["paanch", 5], ["che", 6], ["saat", 7], ["aath", 8], ["nau", 9], ["das", 10]],
] as [string, number][]);

/** Whether the user stated this quantity, for the dish with this name. */
export function saysQuantity(message: string, quantity: number, name: string): boolean {
  const food = nameWords(name);
  return clausesOf(message).some((clause) =>
    clause.some((word, i) => {
      if (/^\d+$/.test(word)) return Number(word) === quantity;
      const next = clause[i + 1] ?? "";
      // "one more" and "that one" state no quantity.
      if (word === "one" && ["more", "less"].includes(next)) return false;
      if (word === "one" && ["that", "this"].includes(clause[i - 1] ?? "")) return false;
      if (NUMBERS.get(word) === quantity) return true;
      return HINDI_NUMBERS.get(word) === quantity && (next === "aur" || has(food, next));
    }),
  );
}

// Allergies and avoidances the user names for this order (P36).

/**
 * Hinglish food words for an allergen, in their usual spellings. Most are dishes too, so one
 * counts only beside a cue: "bina paneer", never just "paneer".
 */
const HINDI_FOODS = new Map<string, string>(
  (
    [
      ["dairy", "doodh dudh dahi dahee paneer panir makkhan makhan ghee ghi malai malaai"],
      ["peanut", "moongfali mungfali moongphali mungphali singdana shingdana shengdana"],
      ["tree_nut", "kaju kaaju badam baadam akhrot akrot pista pistaa"],
      ["gluten", "gehu gehun gehoon atta aata maida"],
      ["egg", "anda ande andey andaa ando andon"],
      ["fish", "machli machhli macchli machchli"],
      ["shellfish", "jhinga jheenga jhinge"],
    ] as const
  ).flatMap(([allergen, spellings]) =>
    spellings.split(" ").map((word) => [word, allergen] as const),
  ),
);

/** One form for the spellings typed either way: गेहूँ and गेहूं, चीज़ and चीज. */
const fold = (word: string) =>
  word.normalize("NFD").replace(/[\u093c\u200c\u200d]/g, "").replace(/\u0901/g, "\u0902");

/**
 * Devanagari spellings of the words the allergy reading knows, as "word:roman". Only that
 * reading uses them. Speech to text writes some English words this way too ("नो पीनट्स"). No
 * lifting word is listed, nor "allergies" or "restrictions", so a message all in Devanagari
 * never lifts one. "नॉट" is left out, as it would turn an allergy into a denial.
 */
const DEVANAGARI = new Map(
  [
    "दूध:doodh दही:dahi पनीर:paneer मक्खन:makkhan घी:ghee मलाई:malai",
    "मूंगफली:moongfali मुंगफली:mungfali सिंगदाना:singdana सींगदाना:singdana शेंगदाना:shengdana",
    "सिंग:sing दाना:dana काजू:kaju बादाम:badam अखरोट:akhrot पिस्ता:pista",
    "गेहूं:gehu गेंहू:gehu आटा:atta मैदा:maida",
    "अंडा:anda अण्डा:anda अंडे:ande अण्डे:ande अंडों:andon अण्डों:andon",
    "मछली:machli मछलियां:machli मछलियों:machli झींगा:jhinga झिंगा:jhinga झींगे:jhinge",
    "पीनट:peanut पीनट्स:peanuts नट्स:nuts डेयरी:dairy डेरी:dairy ग्लूटेन:gluten सोया:soy एग:egg",
    "एलर्जी:allergy एलर्जि:allergy ऐलर्जी:allergy एलर्जिक:allergic",
    "से:se की:ki का:ka के:ke को:ko भी:bhi तो:to बिल्कुल:bilkul बिलकुल:bilkul",
    "वाला:wala वाली:wali वाले:wale कुछ:kuch मुझे:mujhe हमें:hume कोई:koi किसी:kisi",
    "और:aur या:ya है:hai हैं:hai साथ:sath मेरा:mera मेरी:meri मेरे:mere",
    "डाइट:diet पर:par लेकिन:lekin मगर:magar में:mein सब:sab सभी:sabhi",
    "चीज:cheez चीजों:cheez खाने:food धूल:dust ये:ye यह:yeh इससे:isse उससे:usse क्या:kya",
    "दोनों:dono दोनो:dono तीनों:teeno",
    "बिना:bina मत:mat नहीं:nahi नही:nahi मना:mana अवॉइड:avoid",
    "डालना:dalna डालो:dalna डालें:dalna डालिए:dalna डालिये:dalna",
    // English, as a transcript may write it.
    "नो:no विदाउट:without विथाउट:without फ्री:free स्किप:skip",
    "अलर्जी:allergy अलर्जिक:allergic इंटॉलरेंट:intolerant इनटॉलरेंट:intolerant",
    "इन्टॉलरेंट:intolerant इंटोलरेंट:intolerant",
    "नट:nut ट्री:tree ग्राउंडनट:groundnut आलमंड:almond आल्मंड:almond कैशू:cashew",
    "वॉलनट:walnut वालनट:walnut पिस्ताचियो:pistachio मिल्क:milk लैक्टोज:lactose",
    "व्हीट:wheat एग्स:eggs फिश:fish सीफूड:seafood शेलफिश:shellfish प्रॉन:prawn",
    "प्रॉन्स:prawns श्रिम्प:shrimp श्रिंप:shrimp क्रैब:crab क्रेब:crab लॉबस्टर:lobster",
    "चलता:chalta चलती:chalta चलते:chalta चलेगा:chalega चलेगी:chalega",
    "खाता:khata खाती:khati खाते:khate खाऊंगा:khaunga खाऊंगी:khaungi",
  ]
    .join(" ")
    .split(" ")
    .map((pair) => {
      const [word, roman] = pair.split(":");
      return [fold(word), roman] as const;
    }),
);

/** No word in the table is this long, so a longer run is junk and is left alone. */
const LONGEST_WORD = 16;

/** Known Devanagari words in Roman letters, others unchanged, and a danda as a full stop. */
const romanized = (message: string) =>
  message
    .replace(/[\u0964\u0965]/g, ".")
    .replace(/[\u0900-\u0963\u0971-\u097f\u200c\u200d]+/g, (word) =>
      word.length > LONGEST_WORD ? word : (DEVANAGARI.get(fold(word)) ?? word),
    )
    // "टू" is also "two", as in "टू पनीर टिक्का", so it is "to" only here.
    .replace(/\b(allergic|intolerant) टू(?![\u0900-\u097f])/gi, "$1 to");

/** The allergens a word or two stands for: "prawns", "tree nuts". Empty if it names none. */
function allergensCalled(phrase: string): string[] {
  const found = normalizeAllergens([phrase]);
  return found.every(isKnownAllergen) ? found : [];
}

interface Mention {
  start: number;
  end: number;
  allergens: string[];
  /** Named by a Hinglish food word. */
  hindi: boolean;
}

function mentionsIn(tokens: string[]): Mention[] {
  const found: Mention[] = [];
  for (let i = 0; i < tokens.length; ) {
    const pair = i + 1 < tokens.length ? allergensCalled(`${tokens[i]} ${tokens[i + 1]}`) : [];
    let allergens = pair.length > 0 ? pair : allergensCalled(tokens[i]);
    let size = pair.length > 0 ? 2 : 1;
    let hindi = false;
    if (allergens.length === 0) {
      const spaced = tokens[i] === "sing" && tokens[i + 1] === "dana";
      const food = HINDI_FOODS.get(spaced ? "singdana" : tokens[i]);
      if (food) [allergens, size, hindi] = [[food], spaced ? 2 : 1, true];
    }
    if (allergens.length > 0) found.push({ start: i, end: i + size, allergens, hindi });
    i += size;
  }
  return found;
}

/** "all nuts", "every kind of nut": says how much of a food, so a cue still reaches it. */
const QUANTIFIERS = [
  ...["all", "every", "some", "most", "certain"],
  ...["kind", "kinds", "type", "types", "sort", "sorts"],
];
const BETWEEN = new Set([
  ...["any", "the", "a", "an", "added", "of", "more", "other", "extra"],
  ...["both", "either", "sab"],
  ...QUANTIFIERS,
]);
const ALLERGIC_TO = /(?:allergic|allergy|intolerant|sensitive|allergic reaction) to$/;
const AVOID_BEFORE =
  /(?:^| )(?:no|without|avoid|avoiding|exclude|excluding|skip|bina|hold|cant eat|cannot eat|cant have|cannot have|cant take|doesnt eat|dont eat|does not eat|do not eat)$/;
const ALLERGY_AFTER = /^(?:se )?(?:allergy|allergies|allergic|allergen|intolerance|intolerant)\b/;
const AVOID_AFTER = /^(?:free|mat|nahi|nahin)\b/;
const NOT_A_PROBLEM = /^(?:is |are )?(?:no |not an? )?(?:problem|issue|issues)\b/;
/** "not allergic to...", "doesnt have a...": says there is no allergy. */
const DENIED =
  /(?:^| )(?:not|isnt|arent|never|no longer|(?:dont|doesnt|do not|does not) have(?: a| an| any)?|(?:have|has|got|having) no)$/;
const MEDICAL = /allerg|intoleran|co?eliac/;
/** A condition, so naming it is enough: "my friend is coeliac". */
const CONDITION = /^co?eliacs?$/;

/** Words that sit where an allergen would, and are not one. */
const NOT_A_FOOD = new Set([
  ...["a", "an", "the", "food", "severe", "bad", "mild", "serious", "strong", "slight", "major"],
  ...["minor", "big", "terrible", "some", "any", "all", "my", "his", "her", "their", "our", "your"],
  ...["has", "have", "had", "got", "is", "am", "are", "with", "and", "or", "of", "no", "not"],
  ...["for", "this", "that", "these", "those", "order", "friend", "i", "we", "he", "she", "they"],
  ...["im", "hes", "shes", "were", "it", "them", "anything", "something", "everything", "certain"],
  ...["many", "dust", "pollen", "pet", "cat", "dog", "seasonal", "skin", "latex", "drug", "se"],
  ...["food", "foods", "stuff", "things", "allergy", "allergies", "allergic", "about", "what"],
  // Hindi words that sit beside "allergy": "meri allergy", "kisi cheez se allergy".
  ...["ki", "ka", "ke", "ko", "koi", "kisi", "bhi", "hai", "mujhe", "muje", "hume", "mera"],
  ...["meri", "mere", "cheez", "chiz", "isse", "usse", "ye", "yeh", "kuch", "dono", "teeno"],
]);

/** Words that say which allergies are meant, not what to avoid: "my saved allergy". */
const WHICH = new Set([
  ...["saved", "existing", "current", "usual", "same", "new", "old", "previous", "earlier"],
  ...["temporary", "permanent", "profile", "order", "only", "listed", "stated", "recorded"],
  ...["stored", "mentioned", "known", "other", "own", "such", "last", "present", "default"],
  ...["keep", "respect", "remember", "check", "update", "change", "remove", "reset", "clear"],
  ...["show", "list", "tell", "view", "see", "nothing", "none", "restriction", "restrictions"],
  ...["wala", "wali", "wale", "saari", "purani", "purana", "pehle", "nayi", "naya"],
  ...["purane", "naye", "pichla", "pichle", "pichli"],
]);

/** Words that may sit between a food and its cue: "doodh bhi nahi chalta". */
const PARTICLES = new Set([
  ...["se", "ka", "ki", "ke", "ko", "koi", "bhi", "to", "toh", "bilkul", "wala", "wali"],
  ...["wale", "kuch", "mujhe", "muje", "hume", "humein", "hamein", "dono", "teeno"],
]);
/** "moongfali mat dalna", "doodh nahi chalta", "ande nahi khati", "kaju mana hai". */
const HINDI_AFTER =
  /^(?:mat (?:daal|dal)\w*|(?:nahi|nahin|nhi|nai) (?:chal(?:t|eg|eng)\w*|kha(?:a?t\w*|unga|ungi))|mana\b)/;
/** "bina moongfali", "avoid kaju", "mat dalo anda". */
const HINDI_BEFORE =
  /(?:^| )(?:bina|avoid|mat (?:daal|dal)\w*)(?: (?:koi|kisi|bhi|any|the|extra))?$/;
/** "nahi hai" right after an allergy word says there is none. */
const HINDI_NONE = /^(?:nahi|nahin|nhi|nai)(?: hai| he)?(?: ,|$)/;

/** "moongfali aur jhinga dono se": both, or all three. */
const EACH = new Set(["dono", "teeno"]);

/**
 * What a Hindi cue beside this food says: avoid it, that there is no allergy, or nothing. Only
 * a few words either side are read, so a long message costs no more per food.
 */
function hindiCue(tokens: string[], { start, end, hindi }: Mention): "avoid" | "none" | null {
  const before = tokens.slice(Math.max(0, start - 6), start).join(" ");
  let at = end;
  while (PARTICLES.has(tokens[at]) || (tokens[at] === "," && EACH.has(tokens[at + 1]))) at += 1;
  const rest = tokens.slice(at, at + 3).join(" ");
  if (/^(?:allergy|alergy|allergic)\b/.test(rest)) {
    // "peanut allergy" is for the English rules, which know their own denials.
    if (!hindi && at === end) return null;
    const after = tokens.slice(at + 1, at + 4).join(" ");
    return HINDI_NONE.test(after) || DENIED.test(before) ? "none" : "avoid";
  }
  if (HINDI_AFTER.test(rest) || HINDI_BEFORE.test(before)) return "avoid";
  if (hindi && /^avoid\b/.test(rest)) return "avoid";
  // "allergy hai kaju se"
  const from = tokens[EACH.has(tokens[end]) ? end + 1 : end];
  if (/(?:^| )allergy (?:hai|he)$/.test(before) && ["se", "ki"].includes(from)) {
    return "avoid";
  }
  if (hindi && ALLERGIC_TO.test(before)) {
    return DENIED.test(before.replace(ALLERGIC_TO, "").trim()) ? "none" : "avoid";
  }
  return null;
}

/** What may follow the last food of a Hindi list. */
const AFTER_LIST = new Set([
  ...[",", "ke", "ki", "ka", "se", "aur", "ya", "and", "or", "mat", "nahi", "nahin", "nhi"],
  ...["allergy", "mana", "hai", "dono", "teeno", "nai", "avoid", "bilkul"],
]);

/** "aur kaju ke" belongs to a list. "aur paneer tikka" goes on to order a dish. */
function endsThere(tokens: string[], end: number): boolean {
  const at = tokens[end] === "bhi" ? end + 1 : end;
  const next = tokens[at];
  if (next === "ke" && /^saa?th$/.test(tokens[at + 1] ?? "")) return false;
  return next === undefined || AFTER_LIST.has(next);
}

/** The words before these, leaving out any that may sit next to an allergen: "no added". */
function wordsBefore(tokens: string[], start: number): string {
  let at = start;
  while (at > 0 && BETWEEN.has(tokens[at - 1])) at -= 1;
  return tokens.slice(0, at).join(" ");
}

/** Whether the English words around these tokens say to avoid what they name. */
function avoidsInEnglish(tokens: string[], start: number, end: number): boolean {
  const before = wordsBefore(tokens, start);
  const after = tokens.slice(end).join(" ");
  if (NOT_A_PROBLEM.test(after)) return false;
  if (ALLERGIC_TO.test(before)) return !DENIED.test(before.replace(ALLERGIC_TO, "").trim());
  if (ALLERGY_AFTER.test(after)) return !DENIED.test(before);
  if (AVOID_AFTER.test(after)) return !DENIED.test(before);
  return AVOID_BEFORE.test(before) && !DENIED.test(before.replace(AVOID_BEFORE, "").trim());
}

/** Allergens named to be avoided, among those the catalog tracks. */
function avoidedIn(tokens: string[], mentions: Mention[]): boolean[] {
  const accepted = mentions.map((mention) => {
    const { start, end, hindi } = mention;
    if (hindiCue(tokens, mention) === "avoid") return true;
    // A Hindi food word needs a Hindi cue: "no paneer" is not an allergy.
    if (hindi) return false;
    if (tokens.slice(start, end).some((token) => CONDITION.test(token))) {
      const after = tokens.slice(end).join(" ");
      return !NOT_A_PROBLEM.test(after) && !DENIED.test(wordsBefore(tokens, start));
    }
    return avoidsInEnglish(tokens, start, end);
  });

  // Lists: "no peanuts, soy or dairy" forwards, "dairy, peanut and soy allergy" backwards.
  const gap = (from: number, to: number) => tokens.slice(from, to);
  const joiners = [",", "and", "or", "nor", "no", "any", "aur", "ya"];
  const joins = (words: string[]) =>
    words.length > 0 && words.every((word) => joiners.includes(word));
  /** A Hindi food, or one after "aur", is listed only if the list can end on it. */
  const takes = ({ end, hindi }: Mention, between: string[]) =>
    !(hindi || between.includes("aur") || between.includes("ya")) || endsThere(tokens, end);
  for (let i = 1; i < mentions.length; i += 1) {
    const between = gap(mentions[i - 1].end, mentions[i].start);
    if (accepted[i - 1] && joins(between) && takes(mentions[i], between)) accepted[i] = true;
  }
  const listed = new Set<number>();
  for (let i = mentions.length - 2; i >= 0; i -= 1) {
    const between = gap(mentions[i].end, mentions[i + 1].start);
    if (!accepted[i + 1] || !joins(between)) continue;
    const and = ["and", "or", "aur", "ya"].some((word) => between.includes(word));
    if (and || listed.has(i + 1)) {
      accepted[i] = true;
      listed.add(i);
    }
  }
  return accepted;
}

/** Allergy words the catalog has no data on. The list pass reads them. */
const UNTRACKED = new Map([
  ...[["sesame", "sesame"], ["til", "sesame"], ["तिल", "sesame"], ["celery", "celery"]],
  ...[["mustard", "mustard"], ["sarson", "mustard"], ["सरसों", "mustard"], ["सरसो", "mustard"]],
] as [string, string][]);
/** The English ones count alone too, as in "no sesame". The others only as members of a list. */
const ENGLISH_UNTRACKED = new Set(["sesame", "mustard", "celery"]);

const CONJUNCTIONS = ["aur", "ya", "and", "or", "nor", "plus"];
/** What may join two items of a list: "til se aur jhinga se bhi", "peanuts and also sesame". */
const LINKS = new Set([...CONJUNCTIONS, ",", "se", "ka", "ki", "ke", "bhi", "also", "any"]);
/** Join only where the list began with the same word: "no sesame, no peanuts". */
const REPEATED = new Set(["no", "without", "to"]);
/** Never an item, so a list can't run through a cue. */
const CUE_WORDS = new Set([
  ...["bina", "avoid", "mat", "nahi", "nahin", "nhi", "nai", "mana"],
  ...["without", "to"],
]);
/** A sentence with none of these and no Hindi food is read by the English cues alone. */
const HINGLISH = new Set([
  ...["aur", "ya", "se", "ka", "ki", "ke", "hai", "dono", "teeno"],
  ...["bina", "mat", "nahi", "nahin", "nhi", "nai", "mana"],
]);

/**
 * The known allergens in a list that is to be avoided: "no sesame or peanuts", "til, mirch aur
 * jhinga se allergy hai". One cue, before or after, covers the whole list. An English cue
 * covers only English names, so "no paneer or peanuts" is not about paneer. A word that names
 * no allergen is never returned.
 */
function listedIn(
  tokens: string[],
  mentions: Mention[],
  browsing: (start: number) => boolean,
): Mention[] {
  const hinglish =
    mentions.some(({ hindi }) => hindi) || tokens.some((word) => HINGLISH.has(word));

  const named = new Map(mentions.map((mention) => [mention.start, mention]));
  const items: Mention[] = [];
  for (let i = 0; i < tokens.length; ) {
    const word = tokens[i];
    const untracked = UNTRACKED.get(word);
    const allergens = untracked ? [untracked] : [];
    const hindi = !ENGLISH_UNTRACKED.has(word);
    const item = named.get(i) ?? { start: i, end: i + 1, allergens, hindi };
    const skipped = LINKS.has(word) || NOT_A_FOOD.has(word) || CUE_WORDS.has(word);
    if (item.allergens.length > 0 || !skipped) items.push(item);
    i = item.end;
  }

  /** How two neighbouring items are joined, if they are. */
  const link = (left: Mention, right: Mention) => {
    const between = tokens.slice(left.end, right.start);
    const opener = tokens[left.start - 1];
    const joins = (word: string) => LINKS.has(word) || (REPEATED.has(word) && word === opener);
    if (between.length === 0 || !between.every(joins)) return null;
    if (between.some((word) => CONJUNCTIONS.includes(word))) return "and";
    return between.includes(",") ? "comma" : null;
  };
  const isKnown = (item: Mention) => item.allergens.length > 0;

  const found: Mention[] = [];
  const take = (list: Mention[]) => {
    const alone = list.length === 1 && ENGLISH_UNTRACKED.has(tokens[list[0].start]);
    if (list.length < 2 && !alone) return;
    // "bina moongfali aur paneer tikka" goes on to order a dish. An English list of English
    // names, such as "no sesame or peanuts please", may be followed by anything.
    const goesOn = (item: Mention) => {
      const hindiList = tokens.slice(list[0].start, item.end).some((w) => w === "aur" || w === "ya");
      return (item.hindi || !isKnown(item) || hindiList) && !endsThere(tokens, item.end);
    };
    while (list.length > 1 && goesOn(list[list.length - 1])) list.pop();
    const span = { start: list[0].start, end: list[list.length - 1].end };
    if (browsing(span.start)) return;
    const cue = hinglish ? hindiCue(tokens, { ...span, allergens: [], hindi: true }) : null;
    if (cue === "avoid") found.push(...list.filter(isKnown));
    else if (cue === null && avoidsInEnglish(tokens, span.start, span.end)) {
      found.push(...list.filter((item) => isKnown(item) && !item.hindi));
    }
  };

  // Read backwards, because a comma joins other words only if an "aur" comes later.
  let list: Mention[] = [];
  let conjoined = false;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    const next = list[0];
    const joint = next ? link(item, next) : null;
    if (joint === "and" || (joint === "comma" && (conjoined || (isKnown(item) && isKnown(next))))) {
      list.unshift(item);
      conjoined ||= joint === "and";
    } else {
      take(list);
      list = [item];
      conjoined = false;
    }
  }
  take(list);
  return found;
}

/** "&", "/" and "as well as" join a list too. */
const joined = (text: string) =>
  text.replace(/&|\bas well as\b/g, " and ").replace(/\//g, " , ");

/**
 * Grammar, and talk about saved settings: "mere saved diet aur allergies". None of these is a
 * food, so none is recorded as an allergy, and one stored before is dropped on reading.
 */
const GRAMMAR = new Set([
  ...CONJUNCTIONS,
  ...["but", "also", "both", "either", "lekin", "magar", "par", "me", "mein", "sath", "saath"],
  ...["se", "ka", "ki", "ke", "ko"],
  ...["jo", "wo", "woh", "wahi", "apna", "apni", "apne", "uska", "uski", "uske"],
  ...["iski", "unki", "hamari", "humari", "tumhari", "aapki"],
  ...["sab", "sabhi", "sara", "saara", "sare", "saare", "sari", "ab", "abhi"],
  ...["diet", "dietary", "karo", "rakhna", "rakho", "consider", "note"],
  ...["please", "pls", "plz", "bhai", "yaar"],
  ...QUANTIFIERS,
  ...["veg", "vegetarian", "vegan", "jain", "nonveg"],
  ...["budget", "preference", "preferences", "address", "city"],
  ...["yes", "haan", "ok", "okay", "hi", "hello", "hey", "thanks", "sorry"],
]);

export const withoutGrammar = (words: string[]) =>
  words.filter((word) => !GRAMMAR.has(romanized(word)));

/** Words after which a list may start: "mujhe kiwi aur...", "I have kiwi and...". */
const LIST_OWNERS = new Set([
  ...["mujhe", "muje", "hume", "humein", "hamein", "ko", "koi", "bhi", "my", "meri", "mere"],
  ...["mera", "apni", "apne", "uska", "uski", "uske", "unki", "hamari", "humari", "tumhari"],
  ...["aapki", "his", "her", "their", "our", "have", "has", "got", "having", "with"],
]);
/** May stand before an entry of a list: "kiwi and a mango". */
const BEFORE_ENTRY = new Set(["a", "an", "the", "severe", "bad", "mild", "serious", "strong"]);

/**
 * The foods listed ahead of the one beside "allergy": "kiwi, mango aur sesame se". A word is
 * taken only where it is a whole entry, so the "dosa" of "one masala dosa, peanut allergy" is
 * left alone. Nothing is taken from a list that is denied.
 */
function listedBefore(
  tokens: string[],
  last: number,
  known: Set<number>,
  food: (i: number) => boolean,
  /** "se", "ka"... stands between the list and "allergy", as in a Hinglish statement. */
  particled: boolean,
  plural: boolean,
): string[] {
  /** Where the entry ending here begins: "tree nuts" is one. */
  const startOf = (i: number) => {
    while (known.has(i) && known.has(i - 1)) i -= 1;
    return i;
  };
  const found: string[] = [];
  let first = startOf(last);
  let conjoined = false;
  for (;;) {
    let join = first - 1;
    while (BEFORE_ENTRY.has(tokens[join])) join -= 1;
    let end = join;
    for (; tokens[end] === "," || CONJUNCTIONS.includes(tokens[end]); end -= 1) {
      conjoined ||= tokens[end] !== ",";
    }
    if (end === join) break;
    const start = startOf(end);
    if (!known.has(end)) {
      let at = start - 1;
      while (BEFORE_ENTRY.has(tokens[at])) at -= 1;
      const opener = tokens[at];
      // A comma alone may just part two thoughts: "biryani, peanut allergy".
      const whole =
        LIST_OWNERS.has(opener) ||
        ((conjoined || particled || plural) &&
          (opener === undefined || opener === "," || CONJUNCTIONS.includes(opener)));
      const readable = particled || !/\p{Script=Devanagari}/u.test(tokens[end] ?? "");
      if (!food(end) || !whole || !readable) break;
      found.push(tokens[end]);
    }
    first = start;
  }
  return DENIED.test(tokens.slice(0, first).join(" ")) ? [] : found;
}

/** Skipped between "allergy is" and an entry: "allergies are all the nuts". */
const DECLARED_LEAD = new Set([
  ...BEFORE_ENTRY,
  ...QUANTIFIERS,
  ...["also", "only", "both", "either", "sab", "of", "hai", "hain"],
]);
/** May follow an entry that ends a declared list. */
const DECLARED_TAIL = new Set(["hai", "hain", "bhi", "too", "also", "please", "pls"]);
/** How an allergy stands, or that there is none. Never an allergen. */
const STATES = new Set([
  ...["nil", "na", "n", "unknown", "worse", "better", "gone", "fine", "moderate", "active"],
  ...["updated", "unchanged", "changed", "already", "set", "resolved", "cured", "pending"],
  ...["nahi", "nahin", "nhi", "nai", "in", "on", "up", "too"],
]);
/** After an entry: it is fine after all, or is to be taken off. */
const NOT_DECLARED = /^(?:(?:is|are) (?:ok|okay|fine|allowed|good|great)|(?:ko )?(?:hata|hatao|hatado|remove))\b/;

/**
 * Allergies named after the word: "my allergy is nuts", "meri allergy peanut hai",
 * "allergies: kiwi, dairy". After a colon any single food is read. In a sentence, known
 * allergens are, and another word only joins them in a list with "and".
 */
function declaredAfter(sentence: string, asked: boolean): string[] {
  const tokens: string[] =
    sentence.replace(/\b(allergy|allergies) *:/g, "$1 : ").match(/[\p{L}\p{M}\p{N}]+|[,:]/gu) ??
    [];
  const mentions = new Map(mentionsIn(tokens).map((mention) => [mention.start, mention]));
  const found: string[] = [];
  tokens.forEach((token, i) => {
    if (token !== "allergy" && token !== "allergies") return;
    const listed = tokens[i + 1] === ":";
    let at = i + 1;
    if (listed || /^(?:is|are|include|includes)$/.test(tokens[at] ?? "")) {
      at += 1;
      if (tokens[at] === "to") at += 1;
    } else if (!/^(?:meri|mera|mere|hamari|humari)$/.test(tokens[i - 1] ?? "")) {
      return;
    }
    // "Do my allergies include peanuts?" asks. "My allergy is peanut, can you...?" tells.
    const before = tokens.slice(tokens.lastIndexOf(",", i) + 1, i);
    if (isQuestion(before) || (asked && !tokens.includes(",", i))) return;
    if (DENIED.test(tokens.slice(0, i).join(" "))) return;

    const couldBeFood = (word: string = "") =>
      /^\p{L}[\p{L}\p{M}]+$/u.test(word) &&
      !NOT_A_FOOD.has(word) &&
      !WHICH.has(word) &&
      !GRAMMAR.has(word) &&
      !STATES.has(word) &&
      !DECLARED_TAIL.has(word);
    const sure: string[] = [];
    const maybe: string[] = [];
    let conjoined = false;
    let later = false;
    for (let joined = true; joined; later = true) {
      while (DECLARED_LEAD.has(tokens[at])) at += 1;
      const word = tokens[at] ?? "";
      const mention = mentions.get(at);
      let end = mention?.end ?? at + 1;
      const rest = tokens.slice(end, end + 3).join(" ");
      if (HINDI_NONE.test(rest) || NOT_A_PROBLEM.test(rest) || NOT_DECLARED.test(rest)) break;
      if (mention) {
        // A later Hindi food may be a dish: "aur paneer tikka add karo".
        if (mention.hindi && later && !endsThere(tokens, end)) break;
        sure.push(...mention.allergens);
      } else if (UNTRACKED.has(word)) {
        sure.push(UNTRACKED.get(word)!);
      } else {
        let to = at;
        while (to < at + 3 && couldBeFood(tokens[to])) to += 1;
        const next = tokens[to];
        const joins = next === "," || CONJUNCTIONS.includes(next);
        const ends = next === undefined || DECLARED_TAIL.has(next);
        const single = to === at + 1 && (joins || ends);
        // "passion fruit, peanut": a longer name must not hide what is listed after it.
        const longer =
          to > at + 1 &&
          (listed || token === "allergies") &&
          (joins || (ends && sure.length > 0));
        if (!single && !longer) break;
        (listed ? sure : maybe).push(tokens.slice(at, to).join(" "));
        end = to;
      }
      at = end;
      if (tokens[at] === "hai" || tokens[at] === "hain") at += 1;
      joined = false;
      for (; tokens[at] === "," || CONJUNCTIONS.includes(tokens[at]); at += 1) {
        conjoined ||= tokens[at] !== ",";
        joined = true;
      }
    }
    if (sure.length > 0) found.push(...sure, ...(conjoined ? maybe : []));
  });
  return found;
}

/** Allergies the catalog has no data on, such as sesame. Only clear allergy wording counts. */
function otherAllergies(tokens: string[], mentions: Mention[]): string[] {
  const known = new Set(
    mentions.flatMap(({ start, end }) => Array.from({ length: end - start }, (_, i) => start + i)),
  );
  const food = (i: number) =>
    i >= 0 && i < tokens.length && !known.has(i) && !NOT_A_FOOD.has(tokens[i]) &&
    !GRAMMAR.has(tokens[i]) && !WHICH.has(tokens[i]) && tokens[i] !== ",";
  const found: string[] = [];
  tokens.forEach((token, i) => {
    const before = tokens.slice(0, i).join(" ");
    if (token === "to" && ALLERGIC_TO.test(`${before} to`)) {
      if (DENIED.test(`${before} to`.replace(ALLERGIC_TO, "").trim())) return;
      // Walks a list: "prawns and sesame", "sesame, mustard and celery".
      let at = i + 1;
      let joiner: string | undefined;
      for (;;) {
        // Right after "to", grammar is stepped over to reach the food: "to both sesame and kiwi".
        while (
          ["the", "a", "an", "any", "only", "of", ...QUANTIFIERS].includes(tokens[at]) ||
          (joiner === undefined && GRAMMAR.has(tokens[at]))
        ) {
          at += 1;
        }
        // A later unknown word counts only where the list clearly goes on or ends.
        const listed =
          joiner === undefined ||
          (joiner === ","
            ? [",", ...CONJUNCTIONS].includes(tokens[at + 1])
            : [undefined, ","].includes(tokens[at + 1]));
        if (food(at) && listed) found.push(tokens[at]);
        else if (!known.has(at)) return;
        at += 1;
        while (known.has(at)) at += 1;
        joiner = tokens[at];
        if (joiner !== "," && !CONJUNCTIONS.includes(joiner)) return;
        at += 1;
      }
    } else if (/^(?:allergy|allergies|intolerance)$/.test(token)) {
      // "til se koi allergy": the food is before the particles.
      let at = i - 1;
      while (["se", "ka", "ki", "ke", "koi", "bhi", "dono", "teeno"].includes(tokens[at])) at -= 1;
      const none = at < i - 1 && HINDI_NONE.test(tokens.slice(i + 1, i + 4).join(" "));
      // A Devanagari word left as it was may be any word ("बहुत"), so it counts only as
      // "X से एलर्जी".
      const particled = tokens.slice(at + 1, i).some((w) => ["se", "ka", "ki", "ke"].includes(w));
      const marked = particled || !/\p{Script=Devanagari}/u.test(tokens[at] ?? "");
      const listEnds = food(at) || known.has(at);
      if (listEnds && marked && !none && !DENIED.test(tokens.slice(0, at).join(" "))) {
        if (food(at)) found.push(tokens[at]);
        found.push(...listedBefore(tokens, at, known, food, particled, token === "allergies"));
      }
    }
  });
  return found;
}

const LIFT_VERB = /(?:^| )(?:remove|clear|forget|drop|lift|ignore|reset|cancel|delete)(?: the| my| that| this| those| all)?$/;
/** After one of these, a lifting word is not about the allergy named further on. */
const NEW_THOUGHT = [
  ...["i", "im", "ive", "have", "has", "got", "is", "am", "are", "hai", "hain"],
  ...["mujhe", "muje", "hume", "because", "cause", "coz", "since", "as", "due", "for", "so"],
  ...["with", "kyunki", "kyuki", "cart", "basket", "dish", "dishes", "item", "items", "anything"],
].join("|");

/**
 * Matches a clause where one of these verbs acts on an allergy: "remove my sesame allergy" or
 * "sesame allergy remove karo". In "sesame allergy remove the paneer" it does not.
 */
const liftAsked = (verbs: string) =>
  new RegExp(
    `\\b(?:${verbs})(?: (?!(?:${NEW_THOUGHT})\\b)\\S+){0,6}? (?:allerg|restriction)` +
      `|\\b(?:allergy|allergies|restriction|restrictions)(?: (?:ko|se))? (?:${verbs})` +
      `(?: (?:karo|kar|kardo|karna|do|de|dijiye|it|please|pls|now))*$`,
  );
const LIFTS_LIST = liftAsked("remove|clear|forget|drop|lift|ignore|reset|cancel|delete");
const LIFTS_OTHER = liftAsked("remove|clear|forget|drop|lift");
const LIFT_NOUN = /^(?:allergy|allergies|allergen|restriction|restrictions)\b/;
const FINE_NOW = /^(?:is|are) (?:ok|okay|fine|allowed)(?: now| again| after all)\b/;
const LIFT_ALL =
  /\b(?:(?:remove|clear|forget|drop|lift|ignore|reset|cancel|delete) (?:(?:the|my|that|this|those|these|all|any|of|order|orders|only|temporary) ){0,5}(?:(?:allergy|allergen) )?(?:restriction|restrictions|allergies|exclusion|exclusions)|(?:remove|clear|forget|drop|lift|ignore|reset|delete) (?:the |my |that )?allergy|no (?:more )?(?:allergies|restrictions)|(?:allergy|restriction) hata (?:do|de))\b/;

/** "Do not reset my restrictions" lifts nothing. */
const NOT_LIFTING = /\b(?:do not|never) (?:remove|clear|forget|drop|lift|ignore|reset|cancel|delete)\b/;

// Taking a name off the list of things avoided, or putting one on it, in so many words.

/** "stop avoiding peanut", "no longer excluding sesame". */
const STOPS =
  /(?:^| )(?:stop|no longer) (?:avoiding|avoid|excluding|exclude|blocking|restricting)(?: (?:the|my|that|any|only|just))*$/;
const TAKES_OUT =
  /(?:^| )(?:remove|clear|forget|drop|lift|delete|take out|take off)(?: (?:the|my|that|this|all|only|just|temporary|saved))*$/;
const PUTS_IN = /(?:^| )(?:add|put)(?: (?:a|an|the|my))?(?: temporary)?$/;
/** "...the gluten exclusion", "...tree nut from my avoid list". */
const OUT_OF_LIST =
  /^(?:allergy |restriction |exclusion )?(?:allergy|allergies|restriction|restrictions|exclusion|exclusions)\b|^from (?:(?:the|my|this|that|order|orders|temporary|current) )*(?:exclusion|exclusions|restriction|restrictions|allergies|avoid list)\b/;
const INTO_LIST =
  /^(?:allergy|restriction|exclusion)\b|^to (?:(?:the|my|this|that|order|orders|temporary|current) )*(?:exclusion|exclusions|restriction|restrictions|allergies|avoid list)\b/;
/** Nothing more is said about it: "remove saved", "remove saved and add...". */
const NOTHING_MORE = /^(?:$|,|and\b|only\b|now\b|please\b|too\b|for this order\b)/;
/** Says the list is meant, so "remove X" is not about a dish. */
const LIST_TALK = /restriction|exclusion|temporary|tree_nut/;

/**
 * What the sentence takes off the list and puts on it. A plain "remove egg" may mean a dish, so
 * it lifts an allergen the catalog tracks only when the sentence speaks of the list.
 */
function listChanges(
  sentence: string,
  tokens: string[],
  mentions: Mention[],
  current: readonly string[],
) {
  const out = new Set<string>();
  const into = new Set<string>();
  /** Where a name was taken out, so nothing else reads it as one to avoid. */
  const taken = new Set<number>();
  const listTalk = LIST_TALK.test(sentence);
  const english = new Map(mentions.filter((m) => !m.hindi).map((m) => [m.start, m]));
  type Item = { start: number; end: number; allergens: string[] };
  const itemAt = (i: number, anyWord: boolean): Item | null => {
    const mention = english.get(i);
    const word = tokens[i];
    if (mention || word === undefined) return mention ?? null;
    const named = current.includes(word) || UNTRACKED.has(word);
    const other = anyWord && word !== "," && !NOT_A_FOOD.has(word) && !WHICH.has(word);
    return named || other
      ? { start: i, end: i + 1, allergens: [UNTRACKED.get(word) ?? word] }
      : null;
  };

  for (let start = 0; start < tokens.length; start += 1) {
    // A few words either side are all these look at, so a long message stays quick.
    const before = tokens.slice(Math.max(start - 8, 0), start).join(" ");
    const stops = STOPS.test(before);
    const takes = stops || TAKES_OUT.test(before);
    if (!takes && !PUTS_IN.test(before)) continue;
    const clause = tokens.slice(tokens.lastIndexOf(",", start - 1) + 1, start);
    if (clause.some((word) => NEGATORS.has(word) && word !== "no")) continue;

    const items: Item[] = [];
    // Only the first name after "stop avoiding" may be any word at all.
    for (let i = start, item = itemAt(i, stops); item; item = itemAt(i, false)) {
      items.push(item);
      i = item.end;
      while (["and", "or", "nor", ","].includes(tokens[i])) i += 1;
    }
    if (items.length === 0) continue;
    const { end } = items[items.length - 1];
    const rest = tokens.slice(end, end + 8).join(" ");
    // "Remove peanut but keep dairy": naming another exclusion to keep says the list is meant.
    let next = end;
    while (["but", "and", ","].includes(tokens[next])) next += 1;
    let named = next + 1;
    while (["the", "my"].includes(tokens[named])) named += 1;
    const kept = tokens[next] === "keep" ? english.get(named) : undefined;
    const tail = kept ? tokens.slice(kept.end, kept.end + 4).join(" ") : "";
    const keepsAnother =
      !!kept &&
      kept.allergens.some((word) => current.includes(word)) &&
      (NOTHING_MORE.test(tail) || OUT_OF_LIST.test(tail));
    for (const { start: at, allergens } of items) {
      if (takes) {
        const unknown = !allergens.some(isKnownAllergen);
        const meant = stops || keepsAnother || OUT_OF_LIST.test(rest);
        if (meant || (NOTHING_MORE.test(rest) && (listTalk || unknown))) {
          // "Remove" takes off only what is on the list; "stop avoiding" says so whatever it is.
          for (const word of allergens) if (stops || current.includes(word)) out.add(word);
          taken.add(at);
        }
      } else if (INTO_LIST.test(rest) || (listTalk && NOTHING_MORE.test(rest))) {
        for (const word of allergens) into.add(word);
      }
    }
  }
  return { out, into, taken };
}

/** What follows the noun in "moongfali ki allergy hata do". */
const HATA_DO = /^(?:ko )?hata (?:do|de)\b/;
/** Words there that name no one food: "saari allergy", "meri allergy". */
const NOT_ONE_FOOD = new Set([
  ...WHICH,
  ...NOT_A_FOOD,
  ...["sab", "sabhi", "sara", "saara", "sare", "saare", "sari", "wo", "woh"],
  ...["ab", "abhi", "please", "pls", "plz", "bhai", "yaar"],
]);

/**
 * The foods named before "allergy hata do", which takes those off the list and no others. Empty
 * if it names none, as in "saari allergy hata do". A word the catalog doesn't know still counts
 * as a name, so a removal that isn't understood lifts too little rather than everything.
 */
function removedByName(tokens: string[], mentions: Mention[]): Mention[] {
  const noun = tokens.findIndex(
    (word, i) =>
      (word === "allergy" || word === "restriction") &&
      HATA_DO.test(tokens.slice(i + 1, i + 4).join(" ")),
  );
  const found: Mention[] = [];
  let conjoined = false;
  for (let i = noun - 1; i >= 0; i -= 1) {
    while (PARTICLES.has(tokens[i])) i -= 1;
    const word = tokens[i];
    const unnamed = word === undefined || word === "," || NOT_ONE_FOOD.has(word);
    const food =
      mentions.find(({ end }) => end === i + 1) ??
      (unnamed
        ? null
        : { start: i, end: i + 1, allergens: [UNTRACKED.get(word) ?? word], hindi: true });
    if (!food || ["no", "bina", "without", "avoid"].includes(tokens[food.start - 1])) break;
    found.unshift(food);
    i = food.start - 1;
    while (PARTICLES.has(tokens[i])) i -= 1;
    // As in a list to avoid, a comma joins only where an "aur" comes later.
    if (CONJUNCTIONS.includes(tokens[i])) conjoined = true;
    else if (!(tokens[i] === "," && conjoined)) break;
  }
  return found;
}

/** LIFT_ALL, ending on its noun. */
const LIFT_ALL_END = new RegExp(`${LIFT_ALL.source}$`);
const LIFTED_NOUN = /^(?:allergy|allergies|restriction|restrictions|exclusion|exclusions)$/;
/** What ties a food to the noun: "the allergy to peanut". */
const OF_WHAT = new Set(["to", "for", "of", "on", "against"]);
const POINTS = new Set([
  ...["the", "a", "an", "any", "all", "only", "this", "that", "my", "his", "her", "their"],
  ...["our", "your"],
]);
/** What may stand there and name no food: "for this order", "for now". */
const NOT_NAMED = new Set([
  ...NOT_ONE_FOOD,
  ...["me", "us", "him", "everyone", "now", "today", "tonight", "good", "rest", "time"],
  ...["meal", "lunch", "dinner", "breakfast", "cart", "basket"],
]);
/** What may follow a further food in the list. "" is the end of the sentence. */
const GOES_ON = new Set(["", ",", "and", "or", "nor", "but", "please", "too", "for", "from", "now"]);
const LIST_JOINS = new Set([",", "and", "or", "nor"]);

/**
 * The foods named after the noun in "remove the allergy to peanut", which lifts those and no
 * others. Empty if it names none, as in "remove the restrictions for this order".
 */
function removedAfterNoun(tokens: string[], mentions: Mention[]): Mention[] {
  const noun = tokens.findIndex(
    (word, i) =>
      LIFTED_NOUN.test(word) &&
      !LIFTED_NOUN.test(tokens[i + 1] ?? "") &&
      LIFT_ALL_END.test(tokens.slice(Math.max(0, i - 8), i + 1).join(" ")),
  );
  if (noun < 0) return [];
  const tied = OF_WHAT.has(tokens[noun + 1]);
  const found: Mention[] = [];
  for (let i = noun + (tied ? 2 : 1); i < tokens.length; ) {
    while (POINTS.has(tokens[i])) i += 1;
    const word = tokens[i];
    if (word === undefined || word === ",") break;
    const mention = mentions.find(({ start }) => start === i);
    const named = UNTRACKED.get(word);
    // After "to" or "for", a word the catalog doesn't know still counts as a name, so that a
    // removal that isn't understood lifts too little rather than everything.
    const guess = tied && (found.length === 0 || i === tokens.length - 1) && !NOT_NAMED.has(word);
    const food =
      (mention && (tied || !mention.hindi) ? mention : null) ??
      (named || guess ? { start: i, end: i + 1, allergens: [named ?? word], hindi: false } : null);
    // "Peanut, dairy stays" is not a list of two.
    if (!food || (found.length > 0 && !GOES_ON.has(tokens[food.end] ?? ""))) break;
    found.push(food);
    i = food.end;
    if (!LIST_JOINS.has(tokens[i])) break;
    while (LIST_JOINS.has(tokens[i])) i += 1;
  }
  return found;
}

/**
 * Every exclusion is lifted only if the whole message is made of these: "remove all allergies",
 * "allergy hata do". Anything more, such as "except dairy", lifts nothing.
 */
const RESET_WORDS = new Set([
  ...["remove", "clear", "forget", "drop", "lift", "ignore", "reset", "cancel", "delete", "hata"],
  ...["restriction", "restrictions", "allergy", "allergies", "allergen", "exclusion", "exclusions"],
  ...["the", "my", "that", "this", "these", "those", "all", "any", "of", "and", "no", "more"],
  ...["order", "orders", "only", "temporary", "saved", "existing", "current", "previous", "for"],
  ...["now", "today", "tonight", "i", "me", "have", "can", "could", "would", "will", "you"],
  ...["please", "pls", "plz", "kindly", "just", "ok", "okay", "hey", "hi", "thanks", "thank"],
  // Hinglish
  ...["do", "de", "dijiye", "karo", "kar", "kardo", "meri", "mera", "mere", "saari", "sari"],
  ...["sab", "sabhi", "ab", "abhi", "bhai", "yaar", "wali", "wala", "wale", "ke", "ki", "ka"],
  ...["ko", "se", "ye", "yeh", "wo", "woh", "purani", "pehle"],
]);

/** Where one statement ends and another may start. */
const STATEMENT_BREAK =
  /[,;]|\bbut\b|\blekin\b|\b(?:and|aur)\b(?= (?:i|im|we|my|also|he|she|mujhe|main|meri|mera)\b)|(?= (?:i am|im|i have)\b)/;
const TAKES_OFF =
  /\b(?:remove|clear|forget|drop|lift|ignore|reset|cancel|delete|stop|no longer|hata|hatao)\b/;

/**
 * What a sentence says beside the removal in it: "..., I am allergic to sesame". Null if it
 * holds no removal, or nothing else.
 */
function besideRemoval(sentence: string): string | null {
  const parts = sentence.split(STATEMENT_BREAK);
  const rest = parts.filter((part) => !TAKES_OFF.test(part));
  return rest.length > 0 && rest.length < parts.length ? rest.join(" , ") : null;
}

export interface Allergies {
  add: string[];
  lift: string[] | "all";
  /** A reset of everything came with more words, so nothing was lifted for it. */
  kept?: true;
}

/**
 * What the message says to avoid, or to stop avoiding, for this order. Adding is the safe side,
 * so it is read generously. Lifting needs clear words, and a question never does it.
 */
export function readAllergies(
  message: string,
  /** What is avoided for this order now, so that "remove saved" can be read. */
  current: readonly string[] = [],
): Allergies | null {
  const add = new Set<string>();
  const lift = new Set<string>();
  let liftAll = false;
  let kept = false;

  const text = joined(lower(romanized(message)));
  const plain = words(text).every((word) => RESET_WORDS.has(word));
  for (const sentence of text.match(/[^.!?\n]+[.!?\n]*/g) ?? []) {
    const tokens: string[] = sentence.match(/[\p{L}\p{M}\p{N}]+|,/gu) ?? [];
    const asked = sentence.includes("?") && !POLITE.test(words(sentence).join(" "));
    const medical = MEDICAL.test(sentence);
    const mentions = mentionsIn(tokens);
    const lifting = new Set<number>();

    const said = words(sentence).join(" ");
    /** "Do not remove..." lifts nothing. */
    const forbidden = () =>
      NOT_LIFTING.test(said) || clausesOf(sentence).some((clause) => clause.includes("dont"));
    const removed = asked
      ? []
      : [
          ...removedByName(tokens, mentions),
          ...(forbidden() ? [] : removedAfterNoun(tokens, mentions)),
        ];
    const liftsAll = removed.length > 0 ? null : said.match(LIFT_ALL);
    const negated = (end: number) =>
      tokens.slice(Math.max(0, end - 6), end).some((word) => NEGATORS.has(word) && word !== "no");

    if (!asked) {
      if (liftsAll && !forbidden()) {
        if (plain) liftAll = true;
        else kept = true;
      }
      mentions.forEach(({ start, end, allergens, hindi }, i) => {
        const before = tokens.slice(0, start).join(" ");
        const after = tokens.slice(end).join(" ");
        const dropped = LIFT_VERB.test(before) && LIFT_NOUN.test(after) && !negated(start);
        // "paneer is ok now" is about a dish, so only English names lift that way.
        if (dropped || (!hindi && FINE_NOW.test(after))) {
          lifting.add(i);
          for (const allergen of allergens) lift.add(allergen);
        }
      });
      // "Remove the sesame restriction": a word the catalog doesn't know.
      const other = said.match(
        /\b(?:remove|clear|forget|drop|lift) (?:the |my |that )?(\p{L}+) (?:allergy|restriction)\b/u,
      )?.[1];
      if (other && !NOT_A_FOOD.has(other) && !negated(said.split(" ").indexOf(other))) {
        if (allergensCalled(other).length === 0) lift.add(other);
      }
    }

    const change =
      asked || isQuestion(words(sentence))
        ? null
        : listChanges(sentence, tokens, mentions, current);
    for (const word of change?.out ?? []) lift.add(word);
    for (const word of change?.into ?? []) add.add(word);
    const taken = change?.taken ?? new Set<number>();
    for (const { start, allergens } of removed) {
      taken.add(start);
      for (const allergen of allergens) lift.add(allergen);
    }

    // A question or a browse ("show me gluten free options") restricts nothing by itself.
    const browsing = (start: number) => {
      const clause = tokens.slice(tokens.lastIndexOf(",", start) + 1).filter((t) => t !== ",");
      return !medical && (asked || isQuestion(clause));
    };
    const avoided = avoidedIn(tokens, mentions);
    mentions.forEach(({ start, allergens }, i) => {
      if (!avoided[i] || lifting.has(i) || taken.has(start) || browsing(start)) return;
      for (const allergen of allergens) add.add(allergen);
    });
    if (!liftsAll && lifting.size === 0 && removed.length === 0) {
      // A clause that asks to lift adds nothing. "Sesame allergy, remove the paneer" asks to
      // take out a dish, so sesame is still recorded.
      const clauses = clausesOf(sentence).map((clause) => clause.join(" "));
      const lifts = (asked: RegExp) => clauses.some((clause) => asked.test(clause));
      const listed = lifts(LIFTS_LIST) ? [] : listedIn(tokens, mentions, browsing);
      for (const { start, allergens } of listed) {
        if (!taken.has(start)) for (const allergen of allergens) add.add(allergen);
      }
      if (medical && !lifts(LIFTS_OTHER)) {
        // A Hindi food with no cue of its own is still read in "allergic to sesame and kaju".
        const read = mentions.filter((found) => !found.hindi || hindiCue(tokens, found) !== null);
        const other = otherAllergies(tokens, [...read, ...listed]);
        for (const word of [...other, ...declaredAfter(sentence, asked)]) {
          if (!change?.out.has(word)) add.add(HINDI_FOODS.get(word) ?? word);
        }
      }
    }
    // A removal in a sentence doesn't hide what else it says to avoid.
    const rest = asked ? null : besideRemoval(sentence);
    if (rest) for (const word of readAllergies(rest)?.add ?? []) add.add(word);
  }

  const lifted = [...lift].filter((word) => !add.has(word));
  if (add.size === 0 && lifted.length === 0 && !liftAll && !kept) return null;
  return { add: [...add], lift: liftAll ? "all" : lifted, ...(kept && { kept: true as const }) };
}

// A diet asked for in Hinglish.

const ONION = "(?:pyaaz|pyaz|pyaaj|pyaj|piyaz)";
const GARLIC = "(?:lehsun|lahsun|lasun|lehsoon|lahsoon|lahasun)";
const BOTH =
  `(?:${ONION} (?:(?:aur|ya|and) )?${GARLIC}|${GARLIC} (?:(?:aur|ya|and) )?${ONION})`;
const JAIN = new RegExp(
  `\\b(?:bina ${BOTH}|${BOTH} (?:mat (?:daal|dal)\\w*|nahi (?:chalt|kha)\\w*))\\b`,
);
const VEG =
  /\b(?:sirf|shuddh|shudh) (?:veg|vegetarian|shakahari|shakahaari)\b(?! (?:nahi|nahin|nhi)\b)/;

/** "bina pyaaz lehsun" or "sirf veg". It only ever narrows what Genie looks through. */
export function readDiet(message: string): "jain" | "veg" | null {
  const said = words(message).join(" ");
  if (JAIN.test(said)) return "jain";
  return VEG.test(said) ? "veg" : null;
}

// Approving an offer. The words are a closed list, so a reply that says anything else, such as a
// dish or a new wish, accepts nothing.

/** What was offered: an order to place, or held calls by tool name. */
export type Offered = "order" | string[];

export interface Approval {
  /** They said not to place an order. */
  noOrder: boolean;
  /** Their words ask for the order preview as well. */
  preview: boolean;
}

const APPROVAL_WORDS = new Set([
  ...["yes", "yeah", "yep", "yup", "sure", "ok", "okay", "absolutely", "definitely", "confirm"],
  ...["confirmed", "go", "ahead", "proceed", "do", "it", "that", "this", "them", "make", "place"],
  ...["order", "swap", "replacement", "change", "add", "remove", "replace", "switch", "clear"],
  ...["empty", "cancel", "update", "show", "preview", "checkout", "check", "out", "the", "my"],
  ...["a", "an", "i", "id", "would", "like", "want", "to", "lets", "let", "us", "me", "for", "of"],
  ...["with", "course", "now", "please", "pls", "thanks", "thank", "you", "then", "just", "only"],
  ...["existing", "current", "pending", "cart", "basket", "happen", "looks", "sounds", "good"],
  ...["great", "perfect", "fine", "thats", "right", "haan", "han", "ha", "ji", "kar", "karo"],
  ...["kardo", "theek", "thik", "hai", "sahi", "abhi", "हाँ", "हां", "जी", "करो", "कर", "दो"],
  ...["both", "all", "item", "items", "dish", "dishes", "total", "works"],
]);

/** At least one part of the reply has to say yes in one of these ways. */
const AFFIRMS =
  / (?:yes|yeah|yep|yup|sure|absolutely|definitely|confirm|confirmed|proceed|go ahead|of course|(?:do|make) (?:it|that|this|the (?:swap|change|replacement))|(?:place|order) (?:it|the order|my order|order|this order|that order)|(?:add|swap|replace|remove|clear|cancel) (?:it|that|them|this)|haan|han|kar do|kardo|हाँ|हां) /;

/** A part that only says not to order: "but do not place the order". */
const NO_ORDER =
  /^(?:(?:please|pls|just|only|so|also) )*(?:(?:do not|dont|not|never|without) (?:(?:yet|actually) )?(?:place|placing|order|ordering|checkout|check out|checking out|buy|buying|send|sending|confirm(?:ing)?(?= (?:the |my )?order))(?: (?:the|my|a|an|this|that|it|order|anything|yet|now|just|please|pls|for|me))*|(?:abhi )?(?:order|place|order place|place order) (?:abhi )?(?:mat|nahi|nahin)(?: (?:karo|karna|kar|kariye|abhi))*|(?:abhi )?(?:order )?mat (?:place|order)(?: (?:karo|karna|kar|kariye|abhi))+|(?:sirf|bas) (?:order )?(?:ka )?preview(?: (?:dikhao|dikha do|dikhaiye|dikhana|chahiye|karo|show))*)$/;

/** A message's parts, so "don't place the order" reads by itself. */
const replyParts = (message: string) =>
  lower(message)
    // "Yes don't place the order" is two things, comma or not.
    .replace(/\b(do not|dont|never|without)\b/g, ", $1")
    .split(/[,.;!\n]+|\b(?:but|and|lekin|magar)\b/)
    .map(words)
    .filter((part) => part.length > 0);

/** Whether the verbs in a reply fit what was offered: "yes, cancel it" doesn't accept an add. */
function fits(said: Set<string>, offered: Offered): boolean {
  const none = (verbs: string[]) => !verbs.some((verb) => said.has(verb));
  const adding = ["add", "swap", "replace", "switch", "replacement"];
  const looking = ["show", "preview", "checkout", "check"];
  if (offered === "order") {
    const other = ["remove", "clear", "empty", "cancel", "change", "update"];
    return none([...adding, ...other, ...looking]);
  }
  const has = (...tools: string[]) => tools.some((tool) => offered.includes(tool));
  if (offered.every((tool) => tool === "cancel_order")) {
    const other = [...adding, "remove", "clear", "empty", "place", ...looking];
    // "Cancel my order" is about the offer. "Order kar do" is not.
    return none(other) && (said.has("cancel") || !said.has("order"));
  }
  return (
    (has("add_to_cart") || none(adding)) &&
    (has("remove_from_cart", "clear_cart", "update_cart_item") || none(["remove"])) &&
    (has("clear_cart") || none(["clear", "empty"])) &&
    (has("cancel_order") || none(["cancel"]))
  );
}

/**
 * Reads a reply to an offer. Null means it accepts nothing. An exact yes does, and so does a
 * longer one made only of approving words, with at most "don't place the order" added.
 */
export function readApproval(message: string, offered: Offered): Approval | null {
  const said = new Set<string>();
  let noOrder = false;
  let affirmed = isCleanYes(message);
  if (affirmed) {
    for (const word of words(message)) said.add(word);
  } else {
    if (message.includes("?")) return null;
    for (const part of replyParts(message)) {
      const text = part.join(" ");
      if (NO_ORDER.test(text)) {
        noOrder = true;
        continue;
      }
      if (!part.every((word) => APPROVAL_WORDS.has(word))) return null;
      affirmed ||= AFFIRMS.test(` ${text} `);
      for (const word of part) said.add(word);
    }
  }
  if (!affirmed) return null;
  // Turning an order down needs no more care than that.
  if (noOrder && offered === "order") return { noOrder, preview: false };
  if (!fits(said, offered)) return null;
  // "Don't place the order" turns down the order, not a preview asked for beside it.
  const asking = noOrder
    ? ["preview", "checkout", "check"]
    : ["place", "order", "preview", "checkout"];
  const cart = offered !== "order" && !offered.every((tool) => tool === "cancel_order");
  return { noOrder, preview: cart && asking.some((word) => said.has(word)) };
}

// What else one message asks for.

/** A sentence that can ask for something: not a question, unless it is put as a request. */
const requests = (message: string) =>
  (message.match(/[^.!?\n]+[.!?\n]*/g) ?? []).filter(
    (sentence) => !sentence.includes("?") || POLITE.test(words(sentence).join(" ")),
  );

const PREVIEW =
  /\b(?:preview|checkout|check out|place (?:(?:the|my|this|that|an) )?order|place it|order summary)\b/g;

/** A dash between two thoughts: "don't order yet — show the preview". */
const DASH = /[—–]| -+ /;

/** A part that only asks to see the preview: "preview dikhao", "show me the preview". */
const SHOW_PREVIEW =
  /^(?:(?:please|pls|just|only|sirf|bas|abhi|so|also|ok|okay) )*(?:(?:show|give)(?: me)? (?:the |my )?)?(?:order )?(?:ka )?preview(?: (?:dikhao|dikha do|dikhaiye|dikhana|please|pls|only))*$/;

/**
 * Nothing but a wish to see the preview and not order. The app can show that without the
 * model. A bare "don't order" counts in Hinglish, where it is how a preview is asked for.
 */
export function previewOnly(message: string): boolean {
  if (message.includes("?")) return false;
  const parts = message
    .split(DASH)
    .flatMap(replyParts)
    .map((part) => part.join(" "));
  const hinglish = (part: string) =>
    NO_ORDER.test(part) && /\b(?:mat|nahi|nahin|sirf|bas)\b/.test(part);
  return (
    parts.every((part) => NO_ORDER.test(part) || SHOW_PREVIEW.test(part)) &&
    parts.some((part) => hinglish(part) || SHOW_PREVIEW.test(part)) &&
    parts.some((part) => NO_ORDER.test(part))
  );
}

/** Whether the message says not to order: "show the preview, but don't place the order". */
export const saysNoOrder = (message: string) =>
  message
    .split(DASH)
    .flatMap(replyParts)
    .some((part) => NO_ORDER.test(part.join(" ")));

/** Whether the message asks to see the order preview, perhaps after a change. */
export function wantsPreview(message: string): boolean {
  if (READ_ONLY.test(words(message).join(" "))) return false;
  // Split on dashes here only. In clausesOf it would let a "don't" be left behind by a change.
  return requests(message)
    .flatMap((sentence) => sentence.split(DASH))
    .flatMap(clausesOf)
    .some((clause) => {
      const text = clause.join(" ");
      const asking = /^(?:what|whats|which|how|why|when|where|who|is|are|does|did|kya|kitna)\b/;
      if (asking.test(text) || clause.includes("later")) return false;
      return [...text.matchAll(PREVIEW)].some((match) => {
        const before = text.slice(0, match.index).split(" ");
        return !before.some((word) => NEGATORS.has(word) || HINDI_NEGATORS.has(word));
      });
    });
}

/** Words that can take something off the list. Without one, the list need not be read. */
export const mayLift = (message: string) =>
  /\b(?:remove|clear|forget|drop|lift|delete|take|stop|longer)\b/i.test(message);

const ASKS_LIST = new RegExp(
  `\\b(?:remove|clear|forget|drop|lift|ignore|reset|delete)(?: (?!(?:${NEW_THOUGHT})\\b)\\S+){0,6}?` +
    ` (?:allergy|allergies|restriction|restrictions|exclusion|exclusions)\\b` +
    `|\\b(?:stop|no longer) (?:avoiding|excluding|blocking|restricting)\\b` +
    `|\\b(?:allergy|restriction)(?: ko)? (?:hata|hatao|hatado|(?:remove|clear) (?:karo|kar|kardo))\\b`,
);

/** Whether the message asks to change what is avoided, whatever comes of it. */
export function asksRestrictionChange(message: string, said: Allergies | null): boolean {
  if (Array.isArray(said?.lift) && said.lift.length > 0) return true;
  return requests(message)
    .flatMap(clausesOf)
    .some(
      (clause) =>
        !isQuestion(clause) &&
        !clause.some((word) => ["dont", "not", "never"].includes(word)) &&
        ASKS_LIST.test(clause.join(" ")),
    );
}

/** What a substitution takes out and puts in, as the words said for each. */
export interface Swap {
  out: string[];
  into: string[];
}

const SWAP_CUE = /(?:^| )(replace|swap|switch|exchange|instead of|ki jagah)(?= |$)/;

export const saysSwap = (clause: string[]) => SWAP_CUE.test(clause.join(" "));

function swapParts(cue: string, before: string, after: string): [out: string, into: string] {
  if (cue === "ki jagah") return [before, after];
  if (cue === "instead of") {
    // "add idli instead of dosa", or "instead of dosa add idli".
    if (!/^(?:(?:please|pls|so|and|ok|okay|hey|hi|genie) ?)*$/.test(before)) return [after, before];
    const verb = after.match(/(?:^| )(?:add|get|give me|order|i want|i will have|ill have|have) /);
    return verb ? [after.slice(0, verb.index), after.slice(verb.index)] : [after, ""];
  }
  const rest = after.replace(/^out /, "");
  if (cue === "swap" && rest.startsWith("in ")) {
    const [, into, out] = rest.slice(3).match(/^(.*?) (?:for|instead of) (.*)$/) ?? [];
    return into === undefined ? ["", rest.slice(3)] : [out, into];
  }
  const parts =
    rest.match(/^(.*?)(?:^| )(?:with|instead of)(?= |$)(.*)$/) ??
    rest.match(/^(.*?)(?:^| )(?:for|by|to)(?= |$)(.*)$/);
  return parts ? [parts[1], parts[2]] : [rest, ""];
}

/** "Swap X for Y", "replace with Y". Null if the message doesn't clearly ask for a swap. */
export function readSwap(message: string): Swap | null {
  if (READ_ONLY.test(words(message).join(" "))) return null;
  for (const sentence of requests(message)) {
    const tokens = words(sentence.replace(/(\d),(?=\d{3})/g, "$1"));
    const text = tokens.join(" ");
    const cue = text.match(SWAP_CUE);
    if (!cue || isQuestion(tokens) || UNSETTLED.test(text)) continue;
    const before = text.slice(0, cue.index).trim();
    if (ABOUT.test(`${before} ${cue[1]}`) || before.split(" ").some((w) => NEGATORS.has(w))) {
      continue;
    }
    const after = text.slice(cue.index! + cue[0].length).trim();
    const [out, into] = swapParts(cue[1], before, after);
    // "Switch to Hindi" takes nothing out.
    if (cue[1] === "switch" && words(out).length === 0) continue;
    return { out: words(out), into: words(into) };
  }
  return null;
}

const POINTING = ["it", "that", "this", "them", "these", "those", "the", "my", "current", "one"];
const WHOLE = ["cart", "basket", "everything", "all"];
const AROUND = new Set([...POINTING, ...WHOLE, "item", "dish", "items", "dishes", "of", "in"]);

/** The part taken out names nothing: "replace it with...", "replace with...". */
export const pointsOnly = (out: string[]) =>
  out.every((word) => [...POINTING, "item", "dish"].includes(word));

/** The part taken out is the whole cart. */
export const wholeCart = (out: string[]) =>
  out.some((word) => WHOLE.includes(word)) && out.every((word) => AROUND.has(word));

const ORDINALS = new Map([
  ...[["first", 0], ["1st", 0], ["pehla", 0], ["pahla", 0], ["second", 1], ["2nd", 1]],
  ...[["doosra", 1], ["dusra", 1], ["third", 2], ["3rd", 2], ["teesra", 2], ["tisra", 2]],
  ...[["fourth", 3], ["4th", 3], ["fifth", 4], ["5th", 4]],
] as [string, number][]);
/** What may follow "first" for it to mean a place in a list. */
const AFTER_ORDINAL = new Set([
  ...["one", "dish", "option", "item", "wala", "wali", "please", "pls", "too", "and", "to"],
]);

/** Which of the dishes last listed is meant, counting from 0: "the second one", "option 2". */
export function readOrdinal(clause: string[]): number | null {
  for (const [i, word] of clause.entries()) {
    const at = ORDINALS.get(word);
    const next = clause[i + 1];
    if (at !== undefined && (next === undefined || AFTER_ORDINAL.has(next))) return at;
    if ((word === "option" || word === "number") && /^[1-9]$/.test(next ?? "")) {
      return Number(next) - 1;
    }
  }
  return null;
}

export const nameKey = (name: string) => nameWords(name).join(" ");

/** A cap, not a price: "under ₹200", "budget 300", "200 tak". */
const PRICE_CAP =
  /(?:under|below|within|upto|up to|less than|max(?:imum)?|budget|limit)\s*(?:of |is |hai |: ?)?(?:rs\.? ?|inr |₹ ?)?\d[\d,]*|(?:rs\.? ?|inr |₹ ?)?\d[\d,]*\s*(?:(?:rupees?|rupaye|rs) )?(?:(?:ka|ke|ki) )?(?:budget|limit|tak|se kam|ke andar|or less|max)/g;
const PRICE =
  /(?:₹|\brs\.?|\binr)\s*(\d+)|\b(\d+)\s*(?:rupees?|rupaye|rs|wala|wali|waala|waali|one)\b/g;

/** The prices a message gives for a dish: "₹124", "the 124 one", "156 wala". */
export const saysPrices = (message: string): number[] =>
  [...lower(message).replace(PRICE_CAP, " ").matchAll(PRICE)].map((m) => Number(m[1] ?? m[2]));

/**
 * The dish names a text says, in the order it says them. "Idli Sambar (Combo)" can be said with
 * or without its bracket. Where two fit, the longer one wins.
 */
export function namesInOrder(text: string[], names: string[]): string[] {
  const parts = names
    .flatMap((name) => [words(name), nameWords(name)])
    .filter((part) => part.length > 0)
    .sort((a, b) => b.length - a.length);
  const found: string[] = [];
  for (let i = 0; i < text.length; ) {
    const match = parts.find((part) =>
      part.every((word, j) => i + j < text.length && same(text[i + j], word)),
    );
    if (match && !found.includes(match.join(" "))) found.push(match.join(" "));
    i += match?.length ?? 1;
  }
  return found;
}
