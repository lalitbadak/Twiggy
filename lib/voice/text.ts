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
