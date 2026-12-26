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

const normalized = (message: string) =>
  message
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/(\d),(?=\d{2,3}\b)/g, "$1");

interface Found {
  at: number;
  change: number | "clear";
}

export function budgetChange(message: string): BudgetChange {
  const text = normalized(message);
  const found: Found[] = [];

  /** `bare` is the smallest number that counts without a currency sign. */
  function take(match: RegExpMatchArray, first: number, bare: number) {
    const [lead, digits, thousands, trail] = match.slice(first, first + 4);
    const rupees = Math.floor(Number(digits) * (thousands ? 1000 : 1));
    if (rupees >= (lead || trail ? 1 : bare)) found.push({ at: match.index!, change: rupees });
  }

  for (const match of text.matchAll(BEFORE)) {
    if (NOT_MONEY.test(text.slice(match.index! + match[0].length))) continue;
    take(match, 2, match[1].startsWith("budget") ? 50 : 100);
  }
  for (const match of text.matchAll(AFTER)) {
    take(match, 1, match[5] === "budget" ? 50 : 100);
  }
  for (const match of text.matchAll(CLEARS)) {
    // Dropping a cap loosens things, so a question or a "don't" never does it.
    const before = text.slice(0, match.index).split(/[.!?\n]/).at(-1)!;
    const rest = text.slice(match.index! + match[0].length).match(/[.!?\n]/)?.[0];
    if (!NEGATED.test(before) && rest !== "?") found.push({ at: match.index!, change: "clear" });
  }
  // The last thing said wins.
  return found.sort((a, b) => a.at - b.at).at(-1)?.change ?? null;
}
