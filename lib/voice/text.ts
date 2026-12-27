// What a reply sounds like read aloud. Pure, so it is tested without a browser.

/** Chrome goes silent part way through a long utterance, so none is longer than this. */
const LONGEST_CHUNK = 170;

const EMOJI = /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*/gu;

/** One line without its Markdown, links, addresses and emojis. */
const plain = (line: string) =>
  line
    .replace(/!?\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, "$1")
    .replace(/(?:https?:\/\/|www\.)\S*[^\s.,!?;:)\]]/g, " ")
    .replace(/^\s*(?:(?:#{1,6}|>|[-*+•])\s+)+/, "")
    .replace(/₹\s*/g, "rupees ")
    .replace(EMOJI, " ")
    .replace(/[*`#]|~~/g, "")
    .replace(/_+/g, " ")
    // A table row's outer bars, then what separates its cells.
    .replace(/^\s*\||\|\s*$/g, "")
    .replace(/[|·•]/g, ", ")
    .replace(/\s+/g, " ")
    .replace(/ ([.,!?;:।])/g, "$1")
    .trim();

/** The words of a reply alone. Each line ends as a sentence, so a list isn't read in one go. */
export function speakable(reply: string): string {
  return reply
    .split(/\r?\n/)
    .map(plain)
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
    .map((line) => (/[.!?:;,।]$/.test(line) ? line : `${line}.`))
    .join(" ");
}

/** A natural voice is billed by the character, so no more than this is sent to it. */
export const LONGEST_SPOKEN = 350;

/** Dish, restaurant, order and confirmation ids, with an "ID:" label. The noun before it stays. */
const IDS =
  /(?:(?:\b|_)id\b\s?[:#]?\s?)?[`*]{0,3}\b(?:[DR]\d{3,4}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\b[`*]{0,3}/gi;
/** Brackets left with nothing in them, or with only what the id was of. */
const EMPTIED = /[([][\s,;/|·-]*(?:(?:dish|restaurant|order)[\s,;/|·-]*)?[)\]]/gi;

/** No longer than `longest`, cut after a sentence where one ends late enough, else at a space. */
export function clip(text: string, longest = LONGEST_SPOKEN): string {
  if (text.length <= longest) return text;
  const head = text.slice(0, longest + 1);
  const sentence = Math.max(...[". ", "! ", "? ", "। "].map((end) => head.lastIndexOf(end)));
  if (sentence >= longest / 2) return head.slice(0, sentence + 1);
  const space = head.lastIndexOf(" ");
  return space > 0 ? head.slice(0, space) : text.slice(0, longest);
}

/** What the natural voice is given: the words of a reply, without ids, and not too many. */
export function forSpeech(reply: string): string {
  return clip(speakable(reply.replace(IDS, "").replace(EMPTIED, "")));
}

/** Sentences packed into pieces no longer than `longest`. A longer sentence breaks at a space. */
export function chunks(text: string, longest = LONGEST_CHUNK): string[] {
  const hard = new RegExp(`.{1,${longest}}`, "gsu");
  const pieces = text
    .split(/(?<=[.!?।])\s+/)
    .flatMap((sentence) => (sentence.length > longest ? sentence.split(/\s+/) : [sentence]))
    .flatMap((piece) => piece.trim().match(hard) ?? []);

  const found: string[] = [];
  for (const piece of pieces) {
    const last = found.at(-1);
    if (last !== undefined && last.length + 1 + piece.length <= longest) {
      found[found.length - 1] = `${last} ${piece}`;
    } else {
      found.push(piece);
    }
  }
  return found;
}

/** An Indian English voice, a natural one first. Undefined leaves the browser's own default. */
export function pickVoice<V extends { name: string; lang: string }>(
  voices: readonly V[],
): V | undefined {
  const indian = voices.filter((voice) => /^en[-_]in$/i.test(voice.lang));
  return indian.find((voice) => /google|natural/i.test(voice.name)) ?? indian[0];
}
