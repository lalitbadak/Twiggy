// The Zero-Action guard's reading of the user's own message (P30). Only that message is ever
// passed in: no tool result, restaurant data or chat history. When in doubt the answer is no,
// which costs the user one "yes".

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

function hasCue(clause: string[], change: Change): boolean {
  const text = clause.join(" ");
  return [...text.matchAll(CUES[change])].some((match) => {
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
function wanted(clause: string[]): string[] {
  return clause.filter(
    (_, i) => !clause.slice(Math.max(0, i - 3), i).some((word) => EXCLUDERS.has(word)),
  );
}

const same = (said: string, named: string) =>
  said === named || said === `${named}s` || said === `${named}es` || `${said}s` === named;

/** "Lemon Rice (Regular)" is called "lemon rice". */
const nameWords = (name: string) => words(name.replace(/\([^)]*\)/g, ""));

const has = (name: string[], said: string) => name.some((word) => same(said, word));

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
