// The budget the user states in their own message (P35). Only explicit budget phrases count, so
// times, distances and quantities are never read as money.

/** A new budget in rupees, "clear" to drop it, or null when the message doesn't say. */
export type BudgetChange = number | "clear" | null;

const CURRENCY = String.raw`(?:₹|\brs\.?|\binr\b|\brupees?\b)`;
const AMOUNT = String.raw`(${CURRENCY}\s*)?(\d+(?:\.\d+)?)(k\b)?(\s*(?:${CURRENCY}|/-))?`;

/** "under ₹300", "max 300", "budget is 300", "raise my budget from 300 to 500". */
const BEFORE = new RegExp(
  String.raw`\b(under|below|within|less than|up ?to|at most|not more than|no more than|` +
    String.raw`max(?:imum)?(?: (?:of|is))?|budget(?: from ₹?\s*\d+)?(?: (?:is|of|to|at|around))?)` +
    String.raw`\s*:?\s*(?:(?:around|about|only|just)\s+)?${AMOUNT}`,
  "g",
);
/** "300 budget", "300 ke andar", "₹300 tak". */
const AFTER = new RegExp(
  String.raw`${AMOUNT}\s*(budget|max(?:imum)?|tak|ke andar|se kam|or less|or under|or below)\b`,
  "g",
);
/** What follows a number that isn't money for the whole order. */
const NOT_MONEY = new RegExp(
  String.raw`^(?:\s*(?:mins?|minutes?|h|hrs?|hours?|secs?|seconds?|am|a\.m|pm|p\.m|baje|oclock|` +
    String.raw`km|kms|kilomet\w*|m|meters?|metres?|people|persons?|pax|items?|dishes|plates?|` +
    String.raw`pieces?|pcs|stars?|calories|kcal|cals?|kg|kgs|g|gm|gms|grams?|ml|percent|each|` +
    String.raw`per|a head|a person)\b|\s*%|[:./]\d)`,
);

/** "no budget", "remove my price limit", "price doesn't matter". */
const CLEARS = new RegExp(
  String.raw`\b(?:(?:no|remove|clear|forget|drop|ignore|reset|without) ` +
    String.raw`(?:(?:the|my|a|any|that) )?(?:budget(?![- ]friendly)|(?:price|spending) ` +
    String.raw`(?:limit|cap))|budget (?:(?:is )?(?:no|not an?) (?:issue|problem|bar|object)|` +
    String.raw`doesnt matter|hata\w*|nikal\w*)|price (?:doesnt matter|is no (?:issue|problem|` +
    String.raw`bar|object))|any price)\b`,
  "g",
);
const NEGATED = /\b(?:dont|not|never|mat|nahi|nahin)\b/;

// Speech to text writes Hindi in Devanagari ("तीन सौ रुपये के अंदर"), so the words a budget is
// said with are put into the ones the patterns above know. No word that drops a budget is among
// them, so a message all in Devanagari never drops one.
const fold = (text: string) =>
  text.normalize("NFD").replace(/[\u093c\u200c\u200d]/g, "").replace(/\u0901/g, "\u0902");

const DEVANAGARI = new Map(
  [
    "एक:1 दो:2 तीन:3 चार:4 पांच:5 छह:6 छः:6 सात:7 आठ:8 नौ:9 दस:10 ग्यारह:11 बारह:12",
    "तेरह:13 चौदह:14 पंद्रह:15 पन्द्रह:15 सोलह:16 सत्रह:17 अठारह:18 उन्नीस:19 बीस:20",
    "पच्चीस:25 तीस:30 चालीस:40 पचास:50 साठ:60 सत्तर:70 पचहत्तर:75 अस्सी:80 नब्बे:90",
    "डेढ़:1.5 ढाई:2.5",
    "के:ke अंदर:andar अन्दर:andar भीतर:andar तक:tak से:se कम:kam नीचे:kam का:ka है:is",
    "बजट:budget अंडर:under मैक्स:max मैक्सिमम:max सिर्फ:only",
    "रुपये:rupees रुपए:rupees रूपये:rupees रूपए:rupees रुपया:rupees रुपयों:rupees",
    // What follows a number that isn't money.
    "मिनट:minutes मिनिट:minutes घंटा:hour घंटे:hours बजे:baje किलोमीटर:km मीटर:meters",
    "कैलोरी:calories ग्राम:grams लोग:people लोगों:people",
  ]
    .join(" ")
    .split(" ")
    .map((pair) => {
      const [word, roman] = pair.split(":");
      return [fold(word), roman] as const;
    }),
);

/** "साढ़े तीन सौ" is 350 and "पौने दो सौ" 175. */
const FRACTIONS: Record<string, number> = { साढे: 0.5, सवा: 0.25, पौने: -0.25 };

/** Works out "3 सौ 50" or "2 हजार": the number words around सौ and हजार are digits by now. */
const scaled = (text: string, word: string, scale: number, rest: number) =>
  text.replace(
    new RegExp(
      String.raw`(?:(साढे|सवा|पौने) )?(?:(\d+(?:\.\d+)?) ?)?(?<![\u0900-\u097f])${word}` +
        String.raw`(?![\u0900-\u097f])(?: (\d{${rest}})(?![\d.]))?`,
      "g",
    ),
    (_, fraction?: string, count?: string, tail?: string) =>
      String((Number(count ?? 1) + (FRACTIONS[fraction ?? ""] ?? 0)) * scale + Number(tail ?? 0)),
  );

function romanized(message: string) {
  const known = fold(message)
    .replace(/[\u0964\u0965]/g, ".")
    .replace(/[\u0966-\u096f]/g, (digit) => String(digit.charCodeAt(0) - 0x966))
    // "पांच सौ का बजट" is "500 budget".
    .replace(/का (?=बजट)/g, "")
    .replace(/[\u0900-\u0963\u0971-\u097f]+/g, (word) => DEVANAGARI.get(word) ?? word);
  return scaled(scaled(known, "सौ", 100, 2), "हजार", 1000, 3);
}

const normalized = (message: string) =>
  romanized(message)
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/(\d),(?=\d{2,3}\b)/g, "$1");

// Words that make "under 500" or "500 tak" a statement about the budget itself. They count
// only close by: "something under 500 and tell me the total" is not one.
const LEADS_IN =
  /\b(?:budget|limit|cap|keep|spend(?:ing)?|total|bill|overall|altogether|(?:make|set|raise|lower) (?:it|that))\b/;
const FOLLOWS = /^\s*(?:in )?(?:total|overall|altogether|budget|limit)\b/;
const CLAUSE_END = /[,.;!?\n]/;

interface Found {
  at: number;
  change: number | "clear";
  /** Says it is the budget, not only the price of the thing being asked for. */
  explicit: boolean;
}

function read(message: string, active: boolean) {
  const text = normalized(message);
  const found: Found[] = [];

  function aboutBudget(match: RegExpMatchArray) {
    const before = text.slice(0, match.index).split(CLAUSE_END).at(-1)!;
    const nearby = before.trim().split(/\s+/).slice(-4).join(" ");
    return LEADS_IN.test(nearby) || FOLLOWS.test(text.slice(match.index! + match[0].length));
  }

  /** `bare` is the smallest number that counts without a currency sign. */
  function take(match: RegExpMatchArray, first: number, bare: number, explicit: boolean) {
    const [lead, digits, thousands, trail] = match.slice(first, first + 4);
    const rupees = Math.floor(Number(digits) * (thousands ? 1000 : 1));
    if (rupees < (lead || trail ? 1 : bare)) return;
    found.push({
      at: match.index!,
      change: rupees,
      explicit: explicit || aboutBudget(match),
    });
  }

  for (const match of text.matchAll(BEFORE)) {
    if (NOT_MONEY.test(text.slice(match.index! + match[0].length))) continue;
    take(match, 2, match[1].startsWith("budget") ? 50 : 100, /^(?:budget|max)/.test(match[1]));
  }
  for (const match of text.matchAll(AFTER)) {
    const suffix = match[5];
    take(match, 1, suffix === "budget" ? 50 : 100, /^(?:budget|max)/.test(suffix));
  }
  for (const match of text.matchAll(CLEARS)) {
    // Dropping a cap loosens things, so a question or a "don't" never does it.
    const before = text.slice(0, match.index).split(/[.!?\n]/).at(-1)!;
    const rest = text.slice(match.index! + match[0].length).match(/[.!?\n]/)?.[0];
    if (!NEGATED.test(before) && rest !== "?") {
      found.push({ at: match.index!, change: "clear", explicit: true });
    }
  }

  // The last thing said wins. While a budget stands, a price named for one thing doesn't
  // replace it: "add a dish under 500" is only about that dish.
  let change: BudgetChange = null;
  let passing: number | null = null;
  let standing = active;
  for (const next of found.sort((a, b) => a.at - b.at)) {
    if (next.change === "clear") {
      change = "clear";
      passing = null;
      standing = false;
    } else if (!standing || next.explicit) {
      change = next.change;
      passing = null;
      standing ||= next.explicit;
    } else {
      passing = next.change;
    }
  }
  return { change: change as BudgetChange, passing: passing as number | null };
}

/** What the message does to the budget. `active` says whether one already stands. */
export const budgetChange = (message: string, active = false): BudgetChange =>
  read(message, active).change;

/** `stored` stays with the chat. `cap` holds for this message and may only be tighter. */
export function readBudget(message: string, before: number | null) {
  const { change, passing } = read(message, before !== null);
  const stored = change === null ? before : change === "clear" ? null : change;
  const cap = passing === null || stored === null ? stored : Math.min(stored, passing);
  return { stored, cap, cleared: change === "clear" };
}
