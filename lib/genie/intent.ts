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
    if (ABOUT.test(through) || INFO_NEXT.test(text.slice(through.length + 1))) return false;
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

// Allergies and avoidances the user names for this order (P36).

/** The allergens a word or two stands for: "prawns", "tree nuts". Empty if it names none. */
function allergensCalled(phrase: string): string[] {
  const found = normalizeAllergens([phrase]);
  return found.every(isKnownAllergen) ? found : [];
}

interface Mention {
  start: number;
  end: number;
  allergens: string[];
}

function mentionsIn(tokens: string[]): Mention[] {
  const found: Mention[] = [];
  for (let i = 0; i < tokens.length; ) {
    const pair = i + 1 < tokens.length ? allergensCalled(`${tokens[i]} ${tokens[i + 1]}`) : [];
    const allergens = pair.length > 0 ? pair : allergensCalled(tokens[i]);
    const end = i + (pair.length > 0 ? 2 : 1);
    if (allergens.length > 0) found.push({ start: i, end, allergens });
    i = end;
  }
  return found;
}

const BETWEEN = new Set(["any", "the", "a", "an", "added", "of", "more", "other", "extra"]);
const ALLERGIC_TO = /(?:allergic|allergy|intolerant|sensitive|allergic reaction) to$/;
const AVOID_BEFORE =
  /(?:^| )(?:no|without|avoid|avoiding|exclude|excluding|skip|bina|hold|cant eat|cannot eat|cant have|cannot have|cant take|doesnt eat|dont eat|does not eat|do not eat)$/;
const ALLERGY_AFTER = /^(?:se )?(?:allergy|allergies|allergic|allergen|intolerance|intolerant)\b/;
const AVOID_AFTER = /^(?:free|mat|nahi|nahin)\b/;
const NOT_A_PROBLEM = /^(?:is |are )?(?:no |not an? )?(?:problem|issue|issues)\b/;
/** "not allergic to...", "doesnt have a...": says there is no allergy. */
const DENIED =
  /(?:^| )(?:not|isnt|arent|never|no longer|(?:dont|doesnt|do not|does not) have(?: a| an| any)?|(?:have|has|got|having) no)$/;
const MEDICAL = /allerg|intoleran/;

/** Words that sit where an allergen would, and are not one. */
const NOT_A_FOOD = new Set([
  ...["a", "an", "the", "food", "severe", "bad", "mild", "serious", "strong", "slight", "major"],
  ...["minor", "big", "terrible", "some", "any", "all", "my", "his", "her", "their", "our", "your"],
  ...["has", "have", "had", "got", "is", "am", "are", "with", "and", "or", "of", "no", "not"],
  ...["for", "this", "that", "these", "those", "order", "friend", "i", "we", "he", "she", "they"],
  ...["im", "hes", "shes", "were", "it", "them", "anything", "something", "everything", "certain"],
  ...["many", "dust", "pollen", "pet", "cat", "dog", "seasonal", "skin", "latex", "drug", "se"],
  ...["food", "foods", "stuff", "things", "allergy", "allergies", "allergic", "about", "what"],
]);

/** Allergens named to be avoided, among those the catalog tracks. */
function avoidedIn(tokens: string[], mentions: Mention[]): boolean[] {
  const accepted = mentions.map(({ start, end }) => {
    let at = start;
    while (at > 0 && BETWEEN.has(tokens[at - 1])) at -= 1;
    const before = tokens.slice(0, at).join(" ");
    const after = tokens.slice(end).join(" ");
    if (NOT_A_PROBLEM.test(after)) return false;
    if (ALLERGIC_TO.test(before)) return !DENIED.test(before.replace(ALLERGIC_TO, "").trim());
    if (ALLERGY_AFTER.test(after)) return !DENIED.test(before);
    if (AVOID_AFTER.test(after)) return !DENIED.test(before);
    return AVOID_BEFORE.test(before) && !DENIED.test(before.replace(AVOID_BEFORE, "").trim());
  });

  // Lists: "no peanuts, soy or dairy" forwards, "dairy, peanut and soy allergy" backwards.
  const gap = (from: number, to: number) => tokens.slice(from, to);
  const joins = (words: string[]) =>
    words.length > 0 && words.every((word) => [",", "and", "or", "nor", "no", "any"].includes(word));
  for (let i = 1; i < mentions.length; i += 1) {
    if (accepted[i - 1] && joins(gap(mentions[i - 1].end, mentions[i].start))) accepted[i] = true;
  }
  const listed = new Set<number>();
  for (let i = mentions.length - 2; i >= 0; i -= 1) {
    const between = gap(mentions[i].end, mentions[i + 1].start);
    if (!accepted[i + 1] || !joins(between)) continue;
    const and = between.includes("and") || between.includes("or");
    if (and || listed.has(i + 1)) {
      accepted[i] = true;
      listed.add(i);
    }
  }
  return accepted;
}

/** Allergies the catalog has no data on, such as sesame. Only clear allergy wording counts. */
function otherAllergies(tokens: string[], mentions: Mention[]): string[] {
  const known = new Set(
    mentions.flatMap(({ start, end }) => Array.from({ length: end - start }, (_, i) => start + i)),
  );
  const food = (i: number) =>
    i >= 0 && i < tokens.length && !known.has(i) && !NOT_A_FOOD.has(tokens[i]) && tokens[i] !== ",";
  const found: string[] = [];
  tokens.forEach((token, i) => {
    const before = tokens.slice(0, i).join(" ");
    if (token === "to" && ALLERGIC_TO.test(`${before} to`)) {
      if (DENIED.test(`${before} to`.replace(ALLERGIC_TO, "").trim())) return;
      // Walks a list: "prawns and sesame", "sesame, mustard and celery".
      let at = i + 1;
      let joiner: string | undefined;
      for (;;) {
        while (["the", "a", "an", "any", "all"].includes(tokens[at])) at += 1;
        // A later unknown word counts only where the list clearly goes on or ends.
        const listed =
          joiner === undefined ||
          (joiner === ","
            ? [",", "and", "or"].includes(tokens[at + 1])
            : [undefined, ","].includes(tokens[at + 1]));
        if (food(at) && listed) found.push(tokens[at]);
        else if (!known.has(at)) return;
        at += 1;
        while (known.has(at)) at += 1;
        joiner = tokens[at];
        if (joiner !== "and" && joiner !== "or" && joiner !== ",") return;
        at += 1;
      }
    } else if (/^(?:allergy|allergies|intolerance)$/.test(token) && food(i - 1)) {
      if (!DENIED.test(tokens.slice(0, i - 1).join(" "))) found.push(tokens[i - 1]);
    }
  });
  return found;
}

const LIFT_VERB = /(?:^| )(?:remove|clear|forget|drop|lift|ignore|reset|cancel|delete)(?: the| my| that| this| those| all)?$/;
const LIFT_NOUN = /^(?:allergy|allergies|allergen|restriction|restrictions)\b/;
const FINE_NOW = /^(?:is|are) (?:ok|okay|fine|allowed)(?: now| again| after all)\b/;
const LIFT_ALL =
  /\b(?:(?:remove|clear|forget|drop|lift|ignore|reset|cancel|delete) (?:(?:the|my|that|this|those|these|all|any) ){0,2}(?:(?:temporary|order|allergy|allergen) )?(?:restriction|restrictions|allergies)|(?:remove|clear|forget|drop|lift|ignore|reset|delete) (?:the |my |that )?allergy|no (?:more )?(?:allergies|restrictions)|(?:allergy|restriction) hata (?:do|de))\b/;

export interface Allergies {
  add: string[];
  lift: string[] | "all";
}

/**
 * What the message says to avoid, or to stop avoiding, for this order. Adding is the safe side,
 * so it is read generously. Lifting needs clear words, and a question never does it.
 */
export function readAllergies(message: string): Allergies | null {
  const add = new Set<string>();
  const lift = new Set<string>();
  let liftAll = false;

  for (const sentence of lower(message).match(/[^.!?\n]+[.!?\n]*/g) ?? []) {
    const tokens: string[] = sentence.match(/[\p{L}\p{M}\p{N}]+|,/gu) ?? [];
    const asked = sentence.includes("?") && !POLITE.test(words(sentence).join(" "));
    const medical = MEDICAL.test(sentence);
    const mentions = mentionsIn(tokens);
    const lifting = new Set<number>();

    const said = words(sentence).join(" ");
    const liftsAll = said.match(LIFT_ALL);
    const negated = (end: number) =>
      tokens.slice(Math.max(0, end - 6), end).some((word) => NEGATORS.has(word) && word !== "no");

    if (!asked) {
      if (liftsAll && !clausesOf(sentence).some((clause) => clause.includes("dont"))) {
        liftAll = true;
      }
      mentions.forEach(({ start, end, allergens }, i) => {
        const before = tokens.slice(0, start).join(" ");
        const after = tokens.slice(end).join(" ");
        const dropped = LIFT_VERB.test(before) && LIFT_NOUN.test(after) && !negated(start);
        if (dropped || FINE_NOW.test(after)) {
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

    // A question or a browse ("show me gluten free options") restricts nothing by itself.
    const avoided = avoidedIn(tokens, mentions);
    mentions.forEach(({ start, allergens }, i) => {
      if (!avoided[i] || lifting.has(i)) return;
      const clauseStart = tokens.lastIndexOf(",", start) + 1;
      const question = asked || isQuestion(tokens.slice(clauseStart).filter((t) => t !== ","));
      if (question && !medical) return;
      for (const allergen of allergens) add.add(allergen);
    });
    if (medical && !liftsAll && lifting.size === 0 && !/\b(?:remove|clear|forget|drop|lift)\b/.test(said)) {
      for (const word of otherAllergies(tokens, mentions)) add.add(word);
    }
  }

  const lifted = [...lift].filter((word) => !add.has(word));
  if (add.size === 0 && lifted.length === 0 && !liftAll) return null;
  return { add: [...add], lift: liftAll ? "all" : lifted };
}
