/** What a profile may declare. */
export const ALLERGENS = [
  "gluten",
  "tree_nut",
  "peanut",
  "dairy",
  "soy",
  "egg",
  "shellfish",
  // No dish is tagged fish. The Step 3 engine has to match it by dish name (docs/SPEC.md, P22).
  "fish",
] as const;

export type Allergen = (typeof ALLERGENS)[number];

// Other words people use. Plurals are spelled out, because trimming a final "s"
// would damage other words.
const OTHER_WORDS: ReadonlyArray<readonly [readonly Allergen[], readonly string[]]> = [
  [["peanut", "tree_nut"], ["nut", "nuts"]],
  [
    ["peanut"],
    ["peanuts", "pea nut", "pea nuts", "groundnut", "groundnuts", "ground nut", "ground nuts"],
  ],
  [
    ["tree_nut"],
    [
      "tree nut",
      "tree nuts",
      "treenut",
      "treenuts",
      "almond",
      "almonds",
      "cashew",
      "cashews",
      "cashew nut",
      "cashew nuts",
      "cashewnut",
      "cashewnuts",
      "walnut",
      "walnuts",
      "pistachio",
      "pistachios",
    ],
  ],
  [["dairy"], ["milk", "lactose"]],
  [["gluten"], ["wheat", "celiac", "celiacs", "coeliac", "coeliacs"]],
  [["gluten"], ["celiac disease", "coeliac disease"]],
  [["soy"], ["soya", "soybean", "soybeans", "soy bean", "soy beans", "soya bean", "soya beans"]],
  [["egg"], ["eggs"]],
  [
    ["shellfish"],
    [
      "shellfishes",
      "shell fish",
      "prawn",
      "prawns",
      "shrimp",
      "shrimps",
      "crab",
      "crabs",
      "lobster",
      "lobsters",
    ],
  ],
  [["fish"], ["fishes"]],
  [["shellfish", "fish"], ["seafood", "sea food"]],
];

// Every word we recognise, the allergen names included, with "_" read as a space.
// A Map, so that words such as "constructor" are not mistaken for entries.
const KNOWN = new Map<string, readonly Allergen[]>([
  ...ALLERGENS.map((name) => [name.replace("_", " "), [name]] as const),
  ...OTHER_WORDS.flatMap(([allergens, words]) =>
    words.map((word) => [word, allergens] as const),
  ),
]);

/**
 * The allergens named inside a phrase such as "peanut allergy" (P26). Two-word names are
 * tried first, so "tree nut allergy" means tree nuts and not every nut.
 */
function allergensWithin(phrase: string): Allergen[] {
  const words = phrase.split(/[^a-z0-9]+/).filter(Boolean);
  const found: Allergen[] = [];
  for (let i = 0; i < words.length; ) {
    const pair = KNOWN.get(`${words[i]} ${words[i + 1]}`);
    found.push(...(pair ?? KNOWN.get(words[i]) ?? []));
    i += pair ? 2 : 1;
  }
  return found;
}

export function isKnownAllergen(value: string): value is Allergen {
  return (ALLERGENS as readonly string[]).includes(value);
}

/**
 * Applies synonyms and removes repeats. An unrecognised entry is kept, never dropped, and
 * any allergen named inside it is added as well.
 */
export function normalizeAllergens(values: readonly string[]): string[] {
  const result = new Set<string>();
  for (const value of values) {
    const word = value.trim().toLowerCase();
    if (!word) continue;
    // "tree-nuts", "tree_nuts" and "tree  nuts" all read as "tree nuts".
    const spaced = word.replace(/[\s_-]+/g, " ");
    for (const allergen of KNOWN.get(spaced) ?? [word, ...allergensWithin(spaced)]) {
      result.add(allergen);
    }
  }
  return [...result];
}
