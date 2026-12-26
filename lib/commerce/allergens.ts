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
  [["gluten"], ["wheat"]],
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

// A Map, so that words such as "constructor" are not mistaken for entries.
const SYNONYMS = new Map<string, readonly Allergen[]>(
  OTHER_WORDS.flatMap(([allergens, words]) => words.map((word) => [word, allergens] as const)),
);

export function isKnownAllergen(value: string): value is Allergen {
  return (ALLERGENS as readonly string[]).includes(value);
}

/** Applies synonyms and removes repeats. Unrecognised words are kept, never dropped. */
export function normalizeAllergens(values: readonly string[]): string[] {
  const result = new Set<string>();
  for (const value of values) {
    const word = value.trim().toLowerCase();
    if (!word) continue;
    // "tree-nuts", "tree_nuts" and "tree  nuts" all read as "tree nuts".
    const spaced = word.replace(/[\s_-]+/g, " ");
    for (const allergen of SYNONYMS.get(spaced) ?? [word]) result.add(allergen);
  }
  return [...result];
}
