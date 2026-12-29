import { afterEach, describe, expect, it, vi } from "vitest";
import { budgetChange, readBudget } from "@/lib/genie/budget";
import {
  clausesAsking,
  isCleanYes,
  namesDish,
  namesInOrder,
  readAllergies,
  readApproval,
  readDiet,
  readOrdinal,
  readSwap,
  wantsPreview,
  saysName,
  saysNoOrder,
  saysQuantity,
  withoutGrammar,
  words,
  type Change,
} from "@/lib/genie/intent";
import { MAX_MESSAGE } from "@/lib/genie/http";
import { genieModel } from "@/lib/genie/model";

describe("isCleanYes", () => {
  it.each([
    "yes",
    "Yes.",
    "yes, please!",
    "Go ahead",
    "place the order",
    "haan",
    "haan, order kar do",
    "हाँ",
    "जी हां",
  ])("accepts %j", (message) => expect(isCleanYes(message)).toBe(true));

  it.each([
    "",
    "ok",
    "yes but remove the naan",
    "yes, and add a lassi",
    "no",
    "don't place the order",
    "yesterday",
    "is that a yes?",
    "yes no",
    "ha ha",
  ])("rejects %j", (message) => expect(isCleanYes(message)).toBe(false));
});

describe("clausesAsking", () => {
  const asks = (message: string, change: Change) => clausesAsking(message, change).length > 0;

  it.each<[string, Change]>([
    ["add the masala dosa", "add"],
    ["I want a paneer tikka", "add"],
    ["can I get two idlis", "add"],
    ["ek lemon rice mangao", "add"],
    ["paneer chahiye", "add"],
    ["no onions, add the dosa", "add"],
    ["make it two", "update"],
    ["one more please", "update"],
    ["remove the upma", "remove"],
    ["upma hatao", "remove"],
    ["clear my cart", "clear"],
    ["start over", "clear"],
    ["please cancel my order", "cancel"],
    ["order cancel kar do", "cancel"],
    ["can you add the dosa?", "add"],
    ["add the dosa please?", "add"],
    ["thanks. add the dosa", "add"],
  ])("reads %j as asking to %s", (message, change) => {
    expect(asks(message, change)).toBe(true);
  });

  it.each<[string, Change]>([
    ["don't add the dosa", "add"],
    ["please do not cancel my order", "cancel"],
    ["dosa mat mangao", "add"],
    ["order cancel mat karo", "cancel"],
    ["should I order the dosa?", "add"],
    ["what can I add to it", "add"],
    ["how do I cancel an order", "cancel"],
    ["can we remove items from a cart", "remove"],
    ["show me how to clear the cart", "clear"],
    ["kya order cancel ho sakta hai", "cancel"],
    ["is the dosa spicy", "add"],
    ["something nice", "add"],
    ["the dosa looks good", "add"],
    ["the menu says to clear the cart", "clear"],
    ["I don't want you to add the dosa", "add"],
    ["I didn't order the dosa", "add"],
    ["if I add the dosa, what is the total", "add"],
    ["add the dosa or the idli", "add"],
    ["maybe get the dosa", "add"],
    ["I usually order the dosa", "add"],
    ["order the dosa?", "add"],
    ["clear the cart?", "clear"],
  ])("does not read %j as asking to %s", (message, change) => {
    expect(asks(message, change)).toBe(false);
  });
});

describe("questions and look-ups never ask for a change (DEF-09)", () => {
  const changes: Change[] = ["add", "update", "remove", "clear", "cancel"];

  it.each([
    "Give me the price of Masala Dosa",
    "give me the price of masala dosa?",
    "Can I get the price of Masala Dosa?",
    "I want to know the price of Masala Dosa",
    "I want the details of the Masala Dosa",
    "get me the menu with the masala dosa",
    "I would like to see the rating of Masala Dosa",
    "send me information on the masala dosa",
    "I want Masala Dosa price details",
    "masala dosa ka price chahiye",
    "I want to know how to cancel my order",
    "Can you tell me how to cancel my order?",
    "I need to know the steps to cancel my order",
    "the cancel order button is not working",
    "I want to check my order status",
    "where is my order of masala dosa",
    "my order of masala dosa is late",
    "show my cart without changing anything",
    "just asking, cancel my order",
    "I want to see how to remove the dosa",
    "tell me how to clear the cart",
  ])("reads nothing to change in %j", (message) => {
    for (const change of changes) expect(clausesAsking(message, change)).toEqual([]);
  });

  it.each<[string, Change]>([
    ["give me a masala dosa", "add"],
    ["get me two masala dosas", "add"],
    ["I would like to order the masala dosa", "add"],
    ["I want to place an order for masala dosa", "add"],
    ["add the masala dosa and tell me the total", "add"],
    ["I want to cancel my order", "cancel"],
    ["cancel my order, it costs too much", "cancel"],
    ["remove the dosa, the price is too high", "remove"],
  ])("still reads %j as asking to %s", (message, change) => {
    expect(clausesAsking(message, change).length).toBeGreaterThan(0);
  });
});

describe("readAllergies (P36)", () => {
  it.each<[string, string[]]>([
    ["my friend has a dairy allergy", ["dairy"]],
    ["no peanuts for this order", ["peanut"]],
    ["she is allergic to prawns and sesame", ["shellfish", "sesame"]],
    ["keep it nut free", ["peanut", "tree_nut"]],
    ["peanut se allergy hai", ["peanut"]],
    ["no peanuts, soy or dairy please", ["peanut", "soy", "dairy"]],
    ["dairy, peanut and soy allergy", ["soy", "peanut", "dairy"]],
    ["he is lactose intolerant", ["dairy"]],
    ["someone here has a kiwi allergy", ["kiwi"]],
    ["is this safe for a peanut allergy?", ["peanut"]],
    ["show me desserts, no peanuts please", ["peanut"]],
    ["I'm celiac", ["gluten"]],
    ["my friend is coeliac", ["gluten"]],
    ["he has coeliac disease", ["gluten"]],
    ["one of us is a celiac", ["gluten"]],
    ["is the upma safe for someone with celiac disease?", ["gluten"]],
  ])("reads %j", (message, words) => {
    expect(readAllergies(message)?.add.sort()).toEqual(words.sort());
  });

  it.each([
    "add the masala dosa",
    "no, milk please",
    "is the dosa dairy free?",
    "show me gluten free options",
    "I'm not allergic to dairy",
    "she doesn't have a peanut allergy",
    "he has no peanut allergy",
    "dairy is no problem",
    "no budget",
    "no onions, add the dosa",
    "I'm not celiac",
    "she isn't a coeliac",
    "he doesn't have celiac disease",
  ])("finds nothing to avoid in %j", (message) => {
    expect(readAllergies(message)).toBeNull();
  });

  it.each<[string, string[] | "all"]>([
    ["remove the dairy restriction", ["dairy"]],
    ["forget the peanut allergy", ["peanut"]],
    ["dairy is fine now", ["dairy"]],
    ["clear the allergy restrictions", "all"],
    ["no more restrictions", "all"],
    ["remove the celiac restriction", ["gluten"]],
  ])("reads %j as lifting", (message, lift) => {
    expect(readAllergies(message)).toEqual({ add: [], lift });
  });

  it.each([
    "don't remove the dairy restriction",
    "should I remove the dairy restriction?",
    "can dairy be fine now?",
  ])("lifts nothing on %j", (message) => {
    expect(readAllergies(message)?.lift ?? []).toEqual([]);
  });
});

describe("namesDish", () => {
  const masala = { dish_id: "a", name: "Mysore Masala Dosa" };
  const plain = { dish_id: "b", name: "Plain Dosa" };
  const rice = { dish_id: "c", name: "Lemon Rice (Regular)" };
  const named = (message: string, dish = masala, known = [masala, plain, rice]) =>
    namesDish(words(message), dish, known);

  it("takes the full name, without the part in brackets", () => {
    expect(named("add the mysore masala dosa", masala, [])).toBe(true);
    expect(named("two lemon rices", rice, [])).toBe(true);
  });

  it("takes words that fit only one dish the user has seen", () => {
    expect(named("add the masala one")).toBe(true);
    expect(named("add the dosa")).toBe(false);
    expect(named("add the masala one", masala, [])).toBe(false);
  });

  it("takes 'it' only when there is one dish it can mean", () => {
    expect(named("add it", masala, [masala])).toBe(true);
    expect(named("add it", masala, [masala, plain])).toBe(false);
    expect(named("add it", masala, [])).toBe(false);
  });

  it("ignores a dish the user names to avoid it", () => {
    expect(named("add rice without the masala", masala)).toBe(false);
    expect(named("anything but not mysore masala dosa", masala)).toBe(false);
  });

  it("does not match a different dish", () => {
    expect(named("add a paneer roll", masala, [masala])).toBe(false);
  });

  it("does not take a short name from inside a longer one", () => {
    const short = { dish_id: "d", name: "Masala Dosa (Regular)" };
    const menu = [masala.name, short.name];
    expect(namesDish(words("add the mysore masala dosa"), short, [], menu)).toBe(false);
    expect(namesDish(words("add the mysore masala dosa"), masala, [], menu)).toBe(true);
    expect(namesDish(words("add the masala dosa"), short, [], menu)).toBe(true);
    expect(namesDish(words("add the masala dosa"), masala, [], menu)).toBe(false);
  });
});

describe("saysName and saysQuantity", () => {
  it("finds a whole name in a reply", () => {
    const reply = words("1. Mysore Masala Dosa, ₹343. 2. Rava Upmas, ₹199.");
    expect(saysName(reply, "Mysore Masala Dosa")).toBe(true);
    expect(saysName(reply, "Rava Upma")).toBe(true);
    expect(saysName(reply, "Masala Chai")).toBe(false);
  });

  it.each<[string, number]>([
    ["add 6 dosas", 6],
    ["add two dosas", 2],
    ["do dosa mangao", 2],
    ["ek aur dosa", 1],
    ["twelve dosas please", 12],
  ])("reads %j as %i", (message, quantity) => {
    expect(saysQuantity(message, quantity, "Masala Dosa")).toBe(true);
  });

  it.each<[string, number]>([
    ["do it", 2],
    ["add one more", 1],
    ["add that one", 1],
    ["a dosa under 300", 300],
    ["dosa in 30 minutes", 30],
    ["dosa for ₹343", 343],
    ["add dosas", 2],
  ])("does not read %j as %i", (message, quantity) => {
    expect(saysQuantity(message, quantity, "Masala Dosa")).toBe(false);
  });
});

describe("budgetChange", () => {
  it.each<[string, number]>([
    ["something under ₹300", 300],
    ["below 300 please", 300],
    ["budget 300", 300],
    ["max ₹300", 300],
    ["my max is 350", 350],
    ["within 300", 300],
    ["within ₹300 and in 30 minutes", 300],
    ["my budget is Rs. 450", 450],
    ["a budget of 1,500 for dinner", 1500],
    ["keep it under 2k", 2000],
    ["no more than 400 rupees", 400],
    ["raise my budget to 600", 600],
    ["increase my budget from 300 to 500", 500],
    ["300 ke andar kuch mangao", 300],
    ["₹250 tak", 250],
    ["500 budget", 500],
    ["under ₹80", 80],
    ["under 500, actually make it under 300", 300],
    ["forget the budget, under 700", 700],
  ])("reads %j as ₹%i", (message, rupees) => expect(budgetChange(message)).toBe(rupees));

  it.each([
    "add the dosa at 8",
    "deliver it at 8 pm",
    "dinner at 8:30",
    "before 9 tonight",
    "order 2 dosas",
    "max 2 dosas",
    "order 150 dosas",
    "for 4 people",
    "arrives within 30 minutes",
    "in under 45",
    "under 30 mins",
    "within 1 hour",
    "within 500 meters",
    "below 500 calories",
    "rating above 4",
    "under 200 each",
    "budget 300 per person",
    "8 baje tak",
    "the dosa is ₹343, add it",
    "show budget friendly places",
    "no more spice",
  ])("finds no budget in %j", (message) => expect(budgetChange(message)).toBeNull());

  it.each([
    "no budget",
    "no budget limit",
    "forget the budget",
    "remove my price limit",
    "without a budget",
    "budget hata do",
    "budget is no issue",
    "price doesn't matter",
    "any price is fine",
    "under 300... actually, forget the budget",
  ])("reads %j as dropping the budget", (message) => {
    expect(budgetChange(message)).toBe("clear");
  });

  it.each(["don't remove my budget", "is there no budget limit?"])(
    "keeps the budget after %j",
    (message) => expect(budgetChange(message)).toBeNull(),
  );
});

describe("budgets written in Devanagari", () => {
  it.each<[string, number]>([
    ["300 के अंदर", 300],
    ["300 के अन्दर कुछ खाना है", 300],
    ["तीन सौ रुपये के अंदर", 300],
    ["500 तक", 500],
    ["३०० के भीतर", 300],
    ["₹250 तक", 250],
    ["दो सौ पचास रुपए तक", 250],
    ["डेढ़ सौ के अंदर", 150],
    ["साढ़े तीन सौ से कम", 350],
    ["पौने दो सौ तक", 175],
    ["सवा सौ रुपये से नीचे", 125],
    ["बारह सौ तक", 1200],
    ["एक हज़ार तक", 1000],
    ["ढाई हजार के अंदर", 2500],
    ["दो हज़ार पाँच सौ तक", 2500],
    ["पचास रुपये के अंदर", 50],
    ["बजट 300", 300],
    ["मेरा बजट तीन सौ रुपये है", 300],
    ["मेरा बजट है सिर्फ़ दो सौ", 200],
    ["पांच सौ का बजट है", 500],
    ["अंडर 300 कुछ वेज", 300],
    ["दो पनीर टिक्का, तीन सौ के अंदर।", 300],
  ])("reads %j as ₹%i", (message, rupees) => expect(budgetChange(message)).toBe(rupees));

  it.each([
    "दो पनीर टिक्का",
    "दो पनीर टिक्का प्लीज। मुझे peanut allergy है",
    "दो पनीर टिक्का ऐड करो",
    "तीन सौ ग्राम पनीर",
    "8 बजे तक",
    "रात आठ बजे तक पहुंचा दो",
    "साढ़े आठ बजे तक",
    "8:30 तक",
    "30 मिनट के अंदर",
    "तीस मिनट के अंदर",
    "दो सौ मीटर के अंदर",
    "अंडर 30 मिनट",
    "अंडर 500 कैलोरी",
    "चार लोगों के लिए",
    "कम से कम 300",
    "बजट दो लोगों का",
  ])("finds no budget in %j", (message) => expect(budgetChange(message)).toBeNull());

  it.each(["बजट हटा दो", "कोई बजट नहीं", "नो बजट", "बजट की कोई बात नहीं"])(
    "does not drop a standing budget on %j",
    (message) => expect(readBudget(message, 300)).toMatchObject({ stored: 300, cap: 300 }),
  );

  it("treats a standing budget as it does in English", () => {
    expect(readBudget("500 तक कुछ दो", 300)).toMatchObject({ stored: 300, cap: 300 });
    expect(readBudget("200 के अंदर कुछ", 300)).toMatchObject({ stored: 300, cap: 200 });
    expect(readBudget("बजट 500 कर दो", 300)).toMatchObject({ stored: 500, cap: 500 });
  });
});

describe("readBudget while ₹300 stands", () => {
  it.each([
    "add something for 500",
    "dish for 500",
    "something under 500",
    "500 tak kuch do",
    "find a dosa under 500 and tell me the total",
    "keep the dosa and add something under 500",
  ])(
    "keeps it after %j",
    (message) => expect(readBudget(message, 300)).toMatchObject({ stored: 300, cap: 300 }),
  );

  it.each<[string, number]>([
    ["set my budget to 500", 500],
    ["raise the budget to 500", 500],
    ["change budget to 500", 500],
    ["update my budget to 500", 500],
    ["budget 500", 500],
    ["max 500", 500],
    ["500 budget", 500],
    ["keep it under 200", 200],
    ["make it under 500", 500],
    ["under 500 in total", 500],
    ["forget the budget, under 700", 700],
  ])("replaces it on %j", (message, rupees) =>
    expect(readBudget(message, 300)).toMatchObject({ stored: rupees, cap: rupees }),
  );

  it("lets a lower price cap one message only", () => {
    expect(readBudget("something under 200", 300)).toMatchObject({ stored: 300, cap: 200 });
  });

  it("reads any price as the budget when none stands", () => {
    expect(readBudget("a dosa under 500", null)).toMatchObject({ stored: 500, cap: 500 });
  });

  it("says when a message dropped it", () => {
    expect(readBudget("No budget. Add 12 biryanis", 300)).toEqual({
      stored: null,
      cap: null,
      cleared: true,
    });
  });
});

describe("genieModel", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is null without both a key and a model name", () => {
    vi.stubEnv("OPENROUTER_API_KEY", "");
    vi.stubEnv("OPENROUTER_MODEL", "some/model");
    expect(genieModel()).toBeNull();
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubEnv("OPENROUTER_MODEL", "");
    expect(genieModel()).toBeNull();
  });

  it("is the named OpenRouter model", () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubEnv("OPENROUTER_MODEL", "some/model");
    expect(genieModel()).toMatchObject({ modelId: "some/model" });
  });
});

describe("readApproval (DEF-06)", () => {
  const swap = ["remove_from_cart", "add_to_cart"];

  it.each([
    "yes",
    "Yes, place it now",
    "Yes, go ahead",
    "I confirm the existing order",
    "Sure, do it.",
    "YES PLACE IT NOW!",
    "ok, go ahead and place the order please",
    "haan ji, kar do",
  ])("takes %j as a yes to an order", (message) => {
    expect(readApproval(message, "order")).toMatchObject({ noOrder: false });
  });

  it.each([
    "",
    "ok",
    "no",
    "yes but make it spicy",
    "yes, add a lassi too",
    "place it later",
    "not now",
    "don't go ahead",
    "should I confirm?",
    "yes, cancel it",
    "do the swap",
    "yes, show preview",
  ])("does not take %j as a yes to an order", (message) => {
    expect(readApproval(message, "order")).toBeNull();
  });

  it.each([
    "Yes, do the swap but do not place the order",
    "yes, make the swap, but do NOT place the order",
    "do the swap without placing the order",
    "swap it but don't checkout",
    "haan, lekin order mat karo",
    "yes don't place the order",
  ])("reads %j as the swap alone", (message) => {
    expect(readApproval(message, swap)).toEqual({ noOrder: true, preview: false });
  });

  it.each(["go ahead with the swap", "yes please proceed with the replacement"])(
    "takes %j as a yes to a swap",
    (message) => {
      expect(readApproval(message, swap)).toEqual({ noOrder: false, preview: false });
    },
  );

  it("takes no new request for a yes", () => {
    expect(readApproval("yes, swap it with idli", swap)).toBeNull();
  });

  it.each([
    "yes, show me the preview but don't place the order",
    "do the swap and checkout but do not place the order",
  ])("reads %j as a preview without an order", (message) => {
    expect(readApproval(message, swap)).toEqual({ noOrder: true, preview: true });
  });

  it("fits the verb to what was offered", () => {
    expect(readApproval("yes, place it", ["cancel_order"])).toBeNull();
    expect(readApproval("order kar do", ["cancel_order"])).toBeNull();
    expect(readApproval("yes, cancel my order", ["cancel_order"])).not.toBeNull();
    expect(readApproval("yes, cancel it", ["add_to_cart"])).toBeNull();
    expect(readApproval("yes, remove it", ["add_to_cart"])).toBeNull();
    expect(readApproval("yes, don't remove anything", swap)).toBeNull();
  });
});

describe("readSwap (DEF-05)", () => {
  it.each<[string, string, string]>([
    ["swap my dosa for idli", "my dosa", "idli"],
    ["replace the dosa with idli sambar", "the dosa", "idli sambar"],
    ["replace with fruit custard", "", "fruit custard"],
    ["swap out the dosa for idli", "the dosa", "idli"],
    ["swap in idli for the dosa", "the dosa", "idli"],
    ["switch the dosa to idli sambar", "the dosa", "idli sambar"],
    ["add idli instead of the dosa", "the dosa", "add idli"],
    ["instead of the dosa add idli", "the dosa", "add idli"],
    ["dosa ki jagah idli", "dosa", "idli"],
    ["can you replace my cart with custard?", "my cart", "custard"],
  ])("reads %j", (message, out, into) => {
    expect(readSwap(message)).toEqual({ out: words(out), into: words(into) });
  });

  it.each([
    "should I swap dosa for idli?",
    "can I replace the dosa?",
    "how to replace an item",
    "don't replace the dosa",
    "maybe swap it for idli",
    "swap dosa for idli or vada",
    "what can I swap it with",
    "add an idli",
    "just asking, replace means what",
    "switch to idli sambar",
    "switch to Hindi",
  ])("sees no swap asked for in %j", (message) => {
    expect(readSwap(message)).toBeNull();
  });
});

describe("saysNoOrder", () => {
  it.each([
    "swap the dosa for idli, show preview, don't place the order",
    "show the preview but don't checkout",
    "show me the preview without ordering",
    "preview dikhao, order mat karo",
    "don't place the order yet — swap the paneer for veg biryani and show a new preview",
  ])("is true for %j", (message) => expect(saysNoOrder(message)).toBe(true));

  it.each([
    "show the preview",
    "checkout",
    "yes, place the order",
    "don't order the paneer, add idli and checkout",
    "why don't you order it",
  ])("is false for %j", (message) => expect(saysNoOrder(message)).toBe(false));
});

describe("wantsPreview (DEF-08)", () => {
  it.each([
    "replace the dosa with idli and show preview",
    "add idli and checkout",
    "swap it, then show me the preview",
    "add the dosa and place the order",
    "Don't place the order yet — swap the paneer for veg biryani and show a new preview",
    "don't order it - show me the preview",
  ])("is true for %j", (message) => expect(wantsPreview(message)).toBe(true));

  it.each([
    "add idli",
    "add idli, don't checkout",
    "add idli, I'll checkout later",
    "how do I checkout",
    "show the preview without changing anything",
    "add idli — don't checkout",
  ])("is false for %j", (message) => expect(wantsPreview(message)).toBe(false));
});

describe("a place in a list (DEF-05)", () => {
  it.each<[string, number | null]>([
    ["add the first one", 0],
    ["add the second one please", 1],
    ["order option 3", 2],
    ["pehla wala add karo", 0],
    ["add the first two", null],
    ["add a first class thali", null],
    ["add two", null],
  ])("reads %j", (message, at) => expect(readOrdinal(words(message))).toBe(at));

  it.each(["give me the price of the first one", "give me option 2 details"])(
    "asks for no change in %j",
    (message) => expect(clausesAsking(message, "add")).toEqual([]),
  );

  it("follows the text, and takes the longer of two names", () => {
    const said = words("Try the Mysore Masala Dosa, or the Idli Sambar");
    const names = ["Idli Sambar", "Masala Dosa (Regular)", "Mysore Masala Dosa"];
    expect(namesInOrder(said, names)).toEqual(["mysore masala dosa", "idli sambar"]);
  });
});

describe("Hinglish allergies", () => {
  it.each([
    ["moongfali se allergy hai", ["peanut"]],
    ["mujhe mungfali ki allergy hai", ["peanut"]],
    ["moongfali allergy hai", ["peanut"]],
    ["peanut ki allergy hai", ["peanut"]],
    ["bina moongfali ke", ["peanut"]],
    ["singdana mat dalna", ["peanut"]],
    ["sing dana se allergy", ["peanut"]],
    ["doodh nahi chalta", ["dairy"]],
    ["dudh bhi bilkul nahi chalta", ["dairy"]],
    ["dahi mat daalo", ["dairy"]],
    ["bina paneer ke", ["dairy"]],
    ["avoid makkhan", ["dairy"]],
    ["ghee mana hai", ["dairy"]],
    ["main malai nahi khata", ["dairy"]],
    ["kaju aur badam se allergy hai", ["tree_nut"]],
    ["allergy hai kaju se", ["tree_nut"]],
    ["gehu ki allergy", ["gluten"]],
    ["atta mat dalo", ["gluten"]],
    ["bina maida ke", ["gluten"]],
    ["ande nahi khati", ["egg"]],
    ["jhinga aur machli nahi chalta", ["shellfish", "fish"]],
    ["bina moongfali aur kaju ke kuch dikhao", ["peanut", "tree_nut"]],
    ["allergic to sesame and moongfali", ["sesame", "peanut"]],
    ["mere dost ko moongfali se allergy hai", ["peanut"]],
    ["til ki allergy hai", ["til"]],
    ["akhrot se allergy hai", ["tree_nut"]],
    ["pista mat dalna", ["tree_nut"]],
    ["mujhe pista ki allergy hai", ["tree_nut"]],
  ])("records %j", (message, add) => {
    expect(readAllergies(message)).toEqual({ add, lift: [] });
  });

  it.each([
    "ek paneer tikka add kar do",
    "paneer wala kuch dikhao",
    "paneer tikka mat dalna",
    "bina mirch wala paneer add karo",
    "paneer nahi mila abhi tak",
    "doodh chalta hai",
    "matter paneer add karo",
    "standard thali lao",
    "paneer is ok now",
    "no paneer please",
    "rice without ghee",
    "bina pyaaz lehsun paneer tikka dikhao",
    "moongfali se allergy nahi hai",
    "mujhe doodh se koi allergy nahi hai",
    "meri allergy hai",
    "pista kulfi chahiye",
  ])("records nothing for %j", (message) => {
    expect(readAllergies(message)).toBeNull();
  });

  it.each([
    "paneer tikka chahiye, bina moongfali ke",
    "bina moongfali, paneer tikka add karo",
    "bina moongfali aur paneer tikka add karo",
    "bina moongfali aur paneer bhi add karo",
    "bina moongfali aur paneer ke sath dosa",
  ])("blocks peanuts and not the paneer asked for: %j", (message) => {
    expect(readAllergies(message)).toEqual({ add: ["peanut"], lift: [] });
  });

  it("lifts with the same words as an English allergy", () => {
    expect(readAllergies("remove moongfali allergy")?.lift).toContain("peanut");
    expect(readAllergies("remove the doodh restriction")?.lift).toContain("dairy");
  });
});

describe("Devanagari allergies", () => {
  it.each([
    ["मुझे मूंगफली से एलर्जी है", ["peanut"]],
    ["मूँगफली की एलर्जी है", ["peanut"]],
    ["सिंग दाना से एलर्जी है", ["peanut"]],
    ["मूंगफली से एलर्जिक हूं", ["peanut"]],
    ["मुझे पीनट एलर्जी है", ["peanut"]],
    ["peanut की एलर्जी है", ["peanut"]],
    ["दूध नहीं चलता", ["dairy"]],
    ["बिना पनीर के", ["dairy"]],
    ["अंडा मत डालना", ["egg"]],
    ["काजू और बादाम से एलर्जी है", ["tree_nut"]],
    ["अखरोट से एलर्जी है", ["tree_nut"]],
    ["पिस्ता मत डालना", ["tree_nut"]],
    ["गेहूँ से एलर्जी है।", ["gluten"]],
    ["मछली मना है", ["fish"]],
    ["तिल से एलर्जी है", ["तिल"]],
    ["मुझे मूंगफली से एलर्जी है। पनीर टिक्का ऐड करो", ["peanut"]],
    ["पनीर टिक्का चाहिए, बिना मूंगफली के", ["peanut"]],
    ["बिना मूंगफली और पनीर टिक्का ऐड करो", ["peanut"]],
  ])("records %j", (message, add) => {
    expect(readAllergies(message)).toEqual({ add, lift: [] });
  });

  it.each([
    "एक पनीर टिक्का ऐड कर दो",
    "पनीर टिक्का मत डालना",
    "पनीर टिक्का चाहिए",
    "दूध चलता है",
    "क्या पनीर है?",
    "दूध से कोई एलर्जी नहीं है",
    "मुझे एलर्जी है",
    "मुझे बहुत एलर्जी है",
    "मुझे फूड एलर्जी है",
    "धूल से एलर्जी है",
    "खाने की चीज़ों से एलर्जी है",
  ])("records nothing for %j", (message) => {
    expect(readAllergies(message)).toBeNull();
  });

  it("can add an allergy and never lift one", () => {
    expect(readAllergies("मूंगफली की एलर्जी हटा दो")).toEqual({ add: ["peanut"], lift: [] });
  });
});

// Speech to text may write the English in a Hinglish sentence in Devanagari.
describe("English words written in Devanagari", () => {
  it.each<[string, string[]]>([
    ["नो पीनट्स प्लीज", ["peanut"]],
    ["विदाउट पीनट्स", ["peanut"]],
    ["विथाउट डेयरी", ["dairy"]],
    ["पीनट फ्री", ["peanut"]],
    ["डेयरी फ्री कुछ दिखाओ", ["dairy"]],
    ["नो डेयरी", ["dairy"]],
    ["स्किप पीनट्स", ["peanut"]],
    ["मुझे नट एलर्जी है", ["peanut", "tree_nut"]],
    ["मुझे ट्री नट एलर्जी है", ["tree_nut"]],
    ["शेलफिश एलर्जी है", ["shellfish"]],
    ["मुझे शेलफ़िश से एलर्जी है", ["shellfish"]],
    ["प्रॉन्स से एलर्जी है", ["shellfish"]],
    ["सीफूड अलर्जी है", ["fish", "shellfish"]],
    ["लैक्टोज इंटॉलरेंट हूँ", ["dairy"]],
    ["नो मिल्क, नो एग्स", ["dairy", "egg"]],
    ["आई एम अलर्जिक टू पीनट्स", ["peanut"]],
    ["नो पीनट्स और डेयरी", ["dairy", "peanut"]],
    ["पनीर टिक्का ऐड करो, नो कैशू", ["tree_nut"]],
    ["no पीनट्स", ["peanut"]],
  ])("records %j", (message, add) => {
    const read = readAllergies(message);
    expect(read?.add.toSorted()).toEqual(add);
    expect(read?.lift).toEqual([]);
  });

  it.each([
    "टू पनीर टिक्का ऐड करो",
    "टू मिल्क शेक",
    "एक फिश करी चाहिए",
    "प्रॉन बिरयानी ऐड कर दो",
    "वालनट ब्राउनी",
    "नट क्रंच आइसक्रीम",
    "क्रैब मसाला दिखाओ",
    "फ्री डिलीवरी है क्या",
    "पनीर टिक्का फ्री मिलेगा",
    "नो प्रॉब्लम",
    "नो स्पाइसी प्लीज",
    "विदाउट अनियन",
    "नो पनीर",
    "नौ पनीर टिक्का",
    "वेज बिरयानी और बटर नान",
    "नो एलर्जी",
    "मुझे कोई एलर्जी नहीं है",
  ])("records nothing for %j", (message) => {
    expect(readAllergies(message)).toBeNull();
  });

  it("does not read two of a dish as an allergy to it", () => {
    expect(readAllergies("पीनट एलर्जी है, टू पनीर टिक्का ऐड करो")).toEqual({
      add: ["peanut"],
      lift: [],
    });
  });

  it.each(["नो एलर्जी", "नो पीनट एलर्जी", "मूंगफली फ्री, नो प्रॉब्लम", "विदाउट रिस्ट्रिक्शन"])(
    "lifts nothing in %j, even with something to lift",
    (message) => {
      expect(readAllergies(message, ["peanut", "dairy"])?.lift ?? []).toEqual([]);
    },
  );
});

describe("a diet asked for in Hinglish", () => {
  it.each([
    ["bina pyaaz lehsun", "jain"],
    ["bina pyaz lasun wala khana", "jain"],
    ["bina lehsun aur pyaaz", "jain"],
    ["pyaaz lehsun mat dalna", "jain"],
    ["sirf veg dikhao", "veg"],
    ["shuddh shakahari khana", "veg"],
    ["sirf veg nahi chahiye", null],
    ["sirf non veg", null],
    ["bina pyaaz", null],
    ["show me veg options", null],
  ])("reads %j as %s", (message, diet) => {
    expect(readDiet(message)).toBe(diet);
  });
});

describe("odd input", () => {
  const readers = [
    readAllergies,
    readDiet,
    wantsPreview,
    readSwap,
    (message: string) => readApproval(message, "order"),
    (message: string) => readBudget(message, null),
    (message: string) => clausesAsking(message, "add"),
  ];

  it.each([
    ["nothing", ""],
    ["spaces", "   \n\t "],
    ["symbols", "!!! ??? ,,, ... \u0000 <script>${}[]()*+^|\\"],
    ["Devanagari", "मुझे मूंगफली से एलर्जी है। बिना प्याज़ लहसुन!"],
    ["emoji", "🥜🚫 allergy 🍕🍕🍕"],
    ["a very long word", "a".repeat(20_000)],
    ["repeated cues", "bina ".repeat(1_000)],
    ["repeated fillers", "bina " + "koi ".repeat(4_000) + "x"],
    ["repeated foods", "moongfali aur ".repeat(300)],
    ["repeated particles", "moongfali " + "ki ".repeat(4_000)],
    ["half a diet", "bina pyaaz ".repeat(500)],
    ["repeated Devanagari", "मूंगफली से एलर्जी ".repeat(300)],
    ["a very long Devanagari word", "म".repeat(20_000)],
    ["repeated dandas and joiners", "।\u200d".repeat(5_000)],
  ])("is read without a crash: %s", (_name, message) => {
    for (const read of readers) expect(() => read(message)).not.toThrow();
  });

  it.each(["peanut allergy ", "x se allergy ", "मूंगफली से एलर्जी ", "paneer aur ", ", "])(
    "reads the longest message the chat takes quickly: %j",
    (unit) => {
      const message = unit.repeat(MAX_MESSAGE).slice(0, MAX_MESSAGE);
      const started = performance.now();
      for (const read of readers) read(message);
      expect(performance.now() - started).toBeLessThan(1_000);
    },
  );
});

describe("every allergen in a Hinglish list", () => {
  it.each<[string, string[]]>([
    ["til aur jhinga se allergy hai", ["sesame", "shellfish"]],
    ["jhinga aur til se allergy hai", ["sesame", "shellfish"]],
    ["sesame aur jhinga se allergy hai", ["sesame", "shellfish"]],
    ["moongfali aur til ki allergy hai", ["peanut", "sesame"]],
    ["sarson aur anda nahi chalta", ["egg", "mustard"]],
    ["moongfali, mirch aur jhinga se allergy hai", ["mirch", "peanut", "shellfish"]],
    ["doodh, anda, jhinga se allergy hai", ["dairy", "egg", "shellfish"]],
    ["moongfali se aur jhinga se allergy hai", ["peanut", "shellfish"]],
    ["mujhe allergy hai kaju aur badam se", ["tree_nut"]],
    ["mujhe allergy hai doodh aur anda se", ["dairy", "egg"]],
    ["allergy hai til aur jhinga dono se", ["sesame", "shellfish"]],
    ["doodh aur anda dono se allergy hai", ["dairy", "egg"]],
    ["moongfali aur jhinga, dono se allergy hai", ["peanut", "shellfish"]],
    ["bina mirch aur jhinga ke", ["shellfish"]],
    ["bina moongfali aur til ke, paneer tikka add karo", ["peanut", "sesame"]],
    ["paneer add karo aur jhinga se allergy hai", ["shellfish"]],
    ["paneer tikka aur jhinga se allergy hai", ["shellfish"]],
    ["तिल और झींगा से एलर्जी है", ["sesame", "shellfish"]],
    ["तिल, मूंगफली और दूध से एलर्जी है", ["dairy", "peanut", "sesame"]],
    ["मुझे तिल और झींगा दोनों से एलर्जी है", ["sesame", "shellfish"]],
    ["सरसों और काजू मत डालना", ["mustard", "tree_nut"]],
  ])("records all of %j", (message, expected) => {
    const read = readAllergies(message);
    expect(read?.add.toSorted()).toEqual(expected);
    expect(read?.lift).toEqual([]);
  });

  it.each([
    "paneer aur naan add karo",
    "paneer aur naan, mirch mat dalna",
    "paneer chahiye, mirch aur pyaaz mat dalna",
    "moongfali aur jhinga se allergy nahi hai",
    "moongfali aur jhinga chalta hai",
    "moongfali aur til dikhao",
    "til aur jhinga wala kuch dikhao",
    "kya bina moongfali aur til ke kuch milega",
    "aur, aur, aur se allergy nahi",
  ])("records nothing for %j", (message) => {
    expect(readAllergies(message)).toBeNull();
  });

  it("adds nothing to a request that lifts", () => {
    const read = readAllergies("moongfali aur til ki allergy hata do");
    expect(read).toEqual({ add: [], lift: ["peanut", "sesame"] });
  });

  it("leaves a denied English name recorded, as before", () => {
    expect(readAllergies("peanut allergy nahi hai")).toEqual({ add: ["peanut"], lift: [] });
  });

  it.each(["til aur ", "moongfali, mirch aur ", "jhinga aur til se ", ", aur ", "allergy hai "])(
    "reads a list as long as the chat takes, quickly: %j",
    (unit) => {
      const message = unit.repeat(MAX_MESSAGE).slice(0, MAX_MESSAGE);
      const started = performance.now();
      expect(() => readAllergies(message)).not.toThrow();
      expect(performance.now() - started).toBeLessThan(1_000);
      expect(() => readAllergies(unit.repeat(2_000))).not.toThrow();
    },
  );
});

describe("every allergen in an English list", () => {
  it.each<[string, string[]]>([
    ["peanut and sesame allergy", ["peanut", "sesame"]],
    ["sesame and peanut allergy", ["peanut", "sesame"]],
    ["no sesame or peanuts", ["peanut", "sesame"]],
    ["I have a peanut and sesame allergy", ["peanut", "sesame"]],
    ["cant eat sesame, mustard or peanuts", ["mustard", "peanut", "sesame"]],
    ["no sesame, no peanuts", ["peanut", "sesame"]],
    ["peanut & sesame allergy", ["peanut", "sesame"]],
    ["peanut/sesame allergy", ["peanut", "sesame"]],
    ["allergic to sesame and also to peanuts", ["peanut", "sesame"]],
    ["peanut and sesame free", ["peanut", "sesame"]],
    ["peanut and sesame allergy, remove the paneer", ["peanut", "sesame"]],
    ["no onion or peanuts", ["peanut"]],
    ["no paneer or peanuts", ["peanut"]],
    ["no peanuts and paneer tikka", ["peanut"]],
  ])("records all of %j", (message, expected) => {
    const read = readAllergies(message);
    expect(read?.add.toSorted()).toEqual(expected);
    expect(read?.lift).toEqual([]);
  });

  it.each([
    "I love peanut and sesame chicken",
    "no problem with peanut and sesame",
    "peanut and sesame are not a problem",
    "im not allergic to peanut and sesame",
    "no, add the sesame and peanut chikki",
    "do you have sesame or peanut chikki?",
    "show me dishes without sesame or peanuts",
    "no need to worry about peanuts or sesame",
    "no spice and paneer",
    "remove the peanut and sesame allergy",
    "moongfali aur til allergy remove karo",
  ])("records nothing for %j", (message) => {
    expect(readAllergies(message)).toBeNull();
  });

  it.each(["peanut and sesame ", "no sesame, no peanuts ", "sesame & ", "nuts/", "no onion or "])(
    "reads a list as long as the chat takes, quickly: %j",
    (unit) => {
      const message = unit.repeat(MAX_MESSAGE).slice(0, MAX_MESSAGE);
      const started = performance.now();
      expect(() => readAllergies(message)).not.toThrow();
      expect(performance.now() - started).toBeLessThan(1_000);
      expect(() => readAllergies(unit.repeat(2_000))).not.toThrow();
    },
  );
});

describe("a dish removed by someone with an allergy", () => {
  it.each([
    "sesame allergy, remove the paneer",
    "sesame allergy remove the paneer",
    "remove the paneer I have a sesame allergy",
    "remove the paneer because of my sesame allergy",
    "drop the idli im allergic to sesame",
  ])("still records sesame: %j", (message) => {
    expect(readAllergies(message)).toEqual({ add: ["sesame"], lift: [] });
  });

  it("lifts when the verb acts on the allergy", () => {
    expect(readAllergies("remove my sesame allergy")).toEqual({ add: [], lift: ["sesame"] });
    expect(readAllergies("remove the sesame restriction")).toEqual({ add: [], lift: ["sesame"] });
  });

  it.each([
    "sesame allergy remove karo",
    "forget about my sesame allergy",
    "remove sesame from my allergies",
  ])("adds nothing to %j", (message) => {
    expect(readAllergies(message)).toBeNull();
  });

  it.each(["remove the ", "allergy remove do ", "sesame allergy remove "])(
    "reads the longest message the chat takes quickly: %j",
    (unit) => {
      const message = unit.repeat(MAX_MESSAGE).slice(0, MAX_MESSAGE);
      const started = performance.now();
      expect(() => readAllergies(message)).not.toThrow();
      expect(performance.now() - started).toBeLessThan(1_000);
    },
  );
});

describe("one English allergy named alone", () => {
  it.each([
    ["no sesame", "sesame"],
    ["no mustard", "mustard"],
    ["no celery", "celery"],
    ["no sesame please", "sesame"],
    ["hold the mustard", "mustard"],
    ["sesame free", "sesame"],
  ])("records %j", (message, allergen) => {
    expect(readAllergies(message)).toEqual({ add: [allergen], lift: [] });
  });

  it.each([
    "no problem with sesame",
    "sesame is not a problem",
    "im not allergic to sesame",
    "I love sesame chicken",
    "no, sesame chicken please",
    "show me dishes without sesame",
    "do you have sesame chikki?",
    "bina til",
    "til",
  ])("records nothing for %j", (message) => {
    expect(readAllergies(message)).toBeNull();
  });
});

describe("words about allergies that are not allergens (F01)", () => {
  it.each([
    "keep my saved allergy restrictions",
    "use my existing allergy settings",
    "what are my current allergy restrictions",
    "I'm allergic to the same things as before",
    "I have a new allergy",
    "show me dishes for my usual allergies",
    "please keep allergy info in mind",
  ])("records nothing for %j", (message) => expect(readAllergies(message)).toBeNull());
});

describe("adding and removing exactly what is said (F02)", () => {
  it.each<[string, string[], string[], string[]]>([
    ["remove only the saved restriction and avoid tree_nut for this order", ["saved"], ["tree_nut"], ["saved"]],
    ["remove only saved and add temporary tree_nut", ["saved"], ["tree_nut"], ["saved"]],
    ["remove saved", ["saved"], [], ["saved"]],
    ["stop avoiding peanut", ["peanut"], [], ["peanut"]],
    ["stop avoiding tree nuts and dairy", ["tree_nut", "dairy"], [], ["tree_nut", "dairy"]],
    ["stop avoiding sesame", [], [], ["sesame"]],
    ["remove tree nut from my exclusions", ["tree_nut"], [], ["tree_nut"]],
    ["add tree_nut to the exclusions", [], ["tree_nut"], []],
  ])("reads %j", (message, current, add, lift) => {
    expect(readAllergies(message, current)).toEqual({ add, lift });
  });

  it.each<[string, string[]]>([
    ["remove the peanut chikki", ["peanut"]],
    ["remove egg", ["egg"]],
    ["remove the paneer", ["dairy"]],
    ["don't stop avoiding peanut", []],
  ])("does not lift for %j", (message, current) => {
    expect(readAllergies(message, current)?.lift ?? []).toEqual([]);
  });
});

describe("a Hinglish removal lifts only what it names", () => {
  it.each<[string, string[]]>([
    ["moongfali ki allergy hata do", ["peanut"]],
    ["peanut ki allergy hata do", ["peanut"]],
    ["moongfali wali restriction hata de", ["peanut"]],
    ["til ki allergy hata do", ["sesame"]],
    ["kiwi ki allergy hata do", ["kiwi"]],
    ["moongfali, til aur doodh ki allergy hata do", ["peanut", "sesame", "dairy"]],
    ["no doodh, moongfali ki allergy hata do", ["peanut"]],
  ])("%j", (message, lift) => expect(readAllergies(message)).toEqual({ add: [], lift }));

  it.each(["allergy hata do", "meri allergy hata do", "saari allergy hata do"])(
    "%j names no food, so it lifts every one",
    (message) => expect(readAllergies(message)).toEqual({ add: [], lift: "all" }),
  );
});

describe("an English removal that names the food after the noun", () => {
  it.each<[string, string[]]>([
    ["remove the allergy to peanut", ["peanut"]],
    ["can you remove my allergy to peanuts?", ["peanut"]],
    ["clear the allergy for peanuts and soy", ["peanut", "soy"]],
    ["remove the restriction on sesame", ["sesame"]],
    ["delete the allergy to kiwi", ["kiwi"]],
    ["remove the allergy peanut", ["peanut"]],
    ["remove the allergy to peanut and add a dosa", ["peanut"]],
    ["remove the allergy to peanut and keep dairy", ["peanut"]],
  ])("%j", (message, lift) => expect(readAllergies(message)).toEqual({ add: [], lift }));

  it.each([
    "remove the allergy to peanut, dairy stays",
    "remove the allergy to peanut, i am allergic to dairy",
  ])("%j keeps dairy", (message) =>
    expect(readAllergies(message)).toEqual({ add: ["dairy"], lift: ["peanut"] }),
  );

  it.each([
    "remove the allergy",
    "remove the restrictions for this order",
    "remove the allergy restrictions for now",
  ])("%j names no food, so it lifts every one", (message) =>
    expect(readAllergies(message)).toEqual({ add: [], lift: "all" }),
  );

  it("lifts nothing when told not to", () => {
    const read = readAllergies("do not remove the allergy to peanut");
    expect(read).toEqual({ add: ["peanut"], lift: [] });
  });
});

describe("only a plain reset lifts every exclusion", () => {
  it.each([
    "remove all allergies",
    "please clear all my restrictions",
    "can you reset this order's restrictions?",
    "reset order-only exclusions",
    "saari allergy hata do",
    "I have no allergies",
  ])("%j is one", (message) => expect(readAllergies(message)?.lift).toBe("all"));

  it.each([
    "remove all allergies except dairy",
    "remove all restrictions but keep dairy",
    "reset my restrictions and show me dosas",
    "remove the allergy for my friend",
  ])("%j lifts nothing", (message) =>
    expect(readAllergies(message)).toEqual({ add: [], lift: [], kept: true }),
  );
});

describe("a new allergy named beside a removal is recorded", () => {
  it.each<[string, string, string]>([
    ["remove the allergy to peanut, I am allergic to sesame", "sesame", "peanut"],
    ["remove the allergy to peanut and I am allergic to kiwi", "kiwi", "peanut"],
    ["I am allergic to sesame, remove the allergy to peanut", "sesame", "peanut"],
    ["remove the peanut allergy, my friend has a sesame allergy", "sesame", "peanut"],
    ["moongfali ki allergy hata do, mujhe sesame se allergy hai", "sesame", "peanut"],
    ["stop avoiding peanut, I'm allergic to mustard", "mustard", "peanut"],
  ])("%j", (message, add, lift) =>
    expect(readAllergies(message)).toEqual({ add: [add], lift: [lift] }),
  );

  it("records it beside a reset too", () => {
    const read = readAllergies("remove all allergies I am allergic to sesame");
    expect(read).toEqual({ add: ["sesame"], lift: [], kept: true });
  });
});

describe("talk about settings, and grammar, is never an allergy (TW-02)", () => {
  const SAVED = ["peanut", "dairy"];
  const LIVE =
    "Bengaluru mein Biryani Express 31 se 1 Fruit Custard (Special) add karo. Is order ka " +
    "budget ₹300 hai. Mere saved diet aur allergies follow karo, aur order preview dikhao. " +
    "Abhi order place mat karna.";

  it.each([
    LIVE,
    "Mere saved diet aur allergies follow karo.",
    "Meri diet aur allergy ka dhyan rakhna.",
    "Follow my existing diet and allergies.",
    "Meri current allergies kya hain?",
    "Respect all my saved restrictions.",
    "मेरी पुरानी एलर्जी का ध्यान रखना।",
    "Do not change my allergies.",
    "meri diet allergies follow karo",
    "diet + allergies follow karo",
    "meri diet plus allergies dekhna",
    "meri diet aur apni allergies",
    "diet ke saath allergies bhi dekhna",
    "my dietary allergies",
    "dhyan rakhna allergy ka",
    "follow karo allergies",
    "consider allergies",
    "wahi allergies",
    "jo allergies hain unka dhyan rakhna",
    "uski allergy ka dhyan",
    "profile me allergies dekho",
    "profile mein allergies dekho",
    "lekin allergies ka dhyan",
    "but allergies matter",
    "also allergies check karo",
    "note allergies",
    "meri diet ya allergy badlo mat",
    "diet par allergy ka dhyan",
    "डाइट और एलर्जी का ध्यान रखना",
    "डाइट की एलर्जी",
    "सब से एलर्जी",
    "लेकिन एलर्जी का ध्यान रखना",
  ])("records nothing from %j", (message) => {
    expect(readAllergies(message, SAVED)).toBeNull();
  });

  it.each<[string, string[]]>([
    ["Mujhe peanut aur dairy se allergy hai.", ["dairy", "peanut"]],
    ["Mere dost ko sesame se allergy hai.", ["sesame"]],
    ["Mujhe gluten ya peanut nahi chahiye.", ["gluten", "peanut"]],
    ["मुझे दूध और मूंगफली से एलर्जी है।", ["dairy", "peanut"]],
    ["I am allergic to sesame and dairy.", ["dairy", "sesame"]],
    ["My friend is allergic to kiwi for this order only.", ["kiwi"]],
    ["sesame and kiwi allergy", ["kiwi", "sesame"]],
    ["til se allergy hai", ["til"]],
    ["mujhe aam se allergy hai", ["aam"]],
    ["mujhe dal se allergy hai", ["dal"]],
    ["baingan ki allergy hai", ["baingan"]],
    ["I have a strawberry allergy", ["strawberry"]],
    ["I am allergic to both peanuts and dairy", ["dairy", "peanut"]],
    ["I am allergic to either egg or soy", ["egg", "soy"]],
    ["I am allergic to both sesame and kiwi", ["kiwi", "sesame"]],
    ["I am allergic to diet coke", ["coke"]],
    ["I am allergic to sab nuts", ["peanut", "tree_nut"]],
    ["I am allergic to sesame aur kiwi", ["kiwi", "sesame"]],
    ["I am allergic to sesame ya kiwi", ["kiwi", "sesame"]],
  ])("still reads %j", (message, add) => {
    expect(readAllergies(message)?.add.sort()).toEqual(add);
  });

  it.each<[string, string, string]>([
    ["Remove peanut but keep dairy.", "peanut", "dairy"],
    ["remove dairy but keep the peanut allergy", "dairy", "peanut"],
  ])("%j takes off only the first", (message, gone, stays) => {
    const read = readAllergies(message, SAVED);
    expect(read?.lift).toEqual([gone]);
    expect(read?.add).not.toContain(gone);
    expect(read?.lift).not.toContain(stays);
  });

  it("reads no removal where what is kept is a dish, or nothing is on the list", () => {
    expect(readAllergies("remove the egg but keep the fish curry", ["egg", "fish"])).toBeNull();
    expect(readAllergies("Remove peanut but keep dairy.")).toBeNull();
  });

  it("drops grammar stored before the fix, and keeps every food", () => {
    const stored = ["aur", "ya", "diet", "डाइट", "सब", "sesame", "kiwi", "peanut", "aam", "dal"];
    expect(withoutGrammar(stored)).toEqual(["sesame", "kiwi", "peanut", "aam", "dal"]);
  });
});

describe("a stated allergy is not dropped for saying how much of it (TW-02B)", () => {
  it.each<[string, string[]]>([
    ["I am allergic to all nuts", ["peanut", "tree_nut"]],
    ["Avoid all nuts in this order", ["peanut", "tree_nut"]],
    ["No nuts please", ["peanut", "tree_nut"]],
    ["I am allergic to any nuts", ["peanut", "tree_nut"]],
    ["I am allergic to all the nuts", ["peanut", "tree_nut"]],
    ["I am allergic to every nut", ["peanut", "tree_nut"]],
    ["I am allergic to all kinds of nuts", ["peanut", "tree_nut"]],
    ["allergic to all types of nuts", ["peanut", "tree_nut"]],
    ["allergic to some nuts", ["peanut", "tree_nut"]],
    ["avoid every kind of nut", ["peanut", "tree_nut"]],
    ["I am allergic to peanuts", ["peanut"]],
    ["I am allergic to all peanuts", ["peanut"]],
    ["I am allergic to tree nuts", ["tree_nut"]],
    ["I am allergic to all tree nuts", ["tree_nut"]],
    ["no peanuts", ["peanut"]],
    ["tree nut allergy", ["tree_nut"]],
    ["I am allergic to all dairy", ["dairy"]],
    ["I am allergic to all kinds of kiwi", ["kiwi"]],
    ["I am allergic to coconut", ["coconut"]],
  ])("%j", (message, add) => {
    expect(readAllergies(message)?.add.sort()).toEqual(add);
  });

  it.each(["I like nutty flavor", "no coconut"])("records nothing from %j", (message) => {
    expect(readAllergies(message)).toBeNull();
  });
});

describe("every food listed before the word allergy is recorded (TW-02B)", () => {
  it.each<[string, string[]]>([
    ["kiwi aur sesame se allergy hai", ["kiwi", "sesame"]],
    ["Mujhe sesame, kiwi aur mustard se allergy hai", ["kiwi", "mustard", "sesame"]],
    ["peanut aur sesame se allergy hai", ["peanut", "sesame"]],
    ["sesame aur peanut se allergy hai", ["peanut", "sesame"]],
    ["kiwi aur peanut se allergy hai", ["kiwi", "peanut"]],
    ["kiwi ya mango se allergy hai", ["kiwi", "mango"]],
    ["mujhe kiwi aur kaju se allergy hai", ["kiwi", "tree_nut"]],
    ["mere dost ko kiwi aur mango se allergy hai", ["kiwi", "mango"]],
    ["kiwi, mango se allergy hai", ["kiwi", "mango"]],
    ["I have a kiwi and mango allergy", ["kiwi", "mango"]],
    ["kiwi and a mango allergy", ["kiwi", "mango"]],
    ["kiwi, mango and peanut allergy", ["kiwi", "mango", "peanut"]],
    ["kiwi, mango allergies", ["kiwi", "mango"]],
    ["कीवी और आम से एलर्जी है", ["आम", "कीवी"]],
  ])("%j", (message, add) => {
    expect(readAllergies(message)?.add.sort()).toEqual(add);
  });

  it.each([
    "add dosa and peanut allergy hai",
    "one dosa and peanut allergy",
    "add one masala dosa, peanut allergy",
    "Masala dosa, peanut allergy",
    "Biryani, peanut allergy",
    "paneer tikka add karo aur peanut se allergy hai",
    "mere saved diet aur peanut allergy ka dhyan rakhna",
    "mera budget aur peanut se allergy yaad rakhna",
    "I am veg, and peanut allergy",
    "thanks, peanut se allergy hai",
  ])("records only the peanut from %j", (message) => {
    expect(readAllergies(message)?.add).toEqual(["peanut"]);
  });

  it("records no word for older and newer settings", () => {
    expect(readAllergies("mere purane aur naye allergies")).toBeNull();
  });

  it("adds no food to a list that is denied", () => {
    const read = readAllergies("I don't have a kiwi or mango allergy");
    expect(read?.add ?? []).not.toContain("kiwi");
  });
});

describe("an allergy named after the word (TW-02C)", () => {
  it.each<[string, string[]]>([
    ["my allergy is nuts", ["peanut", "tree_nut"]],
    ["my allergies are all nuts", ["peanut", "tree_nut"]],
    ["my allergies are peanuts and dairy", ["dairy", "peanut"]],
    ["allergies: peanut", ["peanut"]],
    ["allergy: peanut, dairy", ["dairy", "peanut"]],
    ["Allergies: gluten, dairy, and shellfish", ["dairy", "gluten", "shellfish"]],
    ["allergies: sesame", ["sesame"]],
    ["allergy: kiwi, peanut", ["kiwi", "peanut"]],
    ["meri allergy peanut hai", ["peanut"]],
    ["meri allergy dairy aur peanut hai", ["dairy", "peanut"]],
    ["mere allergies dairy aur peanut hain", ["dairy", "peanut"]],
    ["meri allergy peanut hai aur dairy bhi", ["dairy", "peanut"]],
    ["meri allergy hai peanut", ["peanut"]],
    ["मेरी एलर्जी मूंगफली है", ["peanut"]],
    ["my allergy is to peanuts", ["peanut"]],
    ["my allergy is sesame", ["sesame"]],
    ["my allergies are kiwi and peanuts", ["kiwi", "peanut"]],
    ["my allergy is peanut, can you add a dosa?", ["peanut"]],
    ["my allergy is peanut and add paneer tikka", ["peanut"]],
    ["meri allergy peanut hai aur paneer tikka add karo", ["peanut"]],
    ["my allergy is peanut, not dairy", ["peanut"]],
    ["my allergy is peanut and dairy is fine", ["peanut"]],
    ["my allergy is peanut, help", ["peanut"]],
    ["allergies: passion fruit, peanut", ["passion fruit", "peanut"]],
    ["allergies: kiwi, passion fruit", ["kiwi", "passion fruit"]],
    ["my allergies are kiwi fruit and peanuts", ["kiwi fruit", "peanut"]],
  ])("records %j", (message, add) => {
    expect(readAllergies(message)?.add.sort()).toEqual(add);
  });

  it.each([
    "my allergy is acting up",
    "my allergy is severe",
    "my allergy is mild",
    "my allergy is bad",
    "my allergy is worse",
    "my allergy is better",
    "my allergy is gone",
    "my allergy is fine",
    "my allergies are saved",
    "my allergies are saved in my profile",
    "my allergies are already in my profile",
    "my allergies are already set",
    "my allergies are unchanged",
    "my allergies are in my profile",
    "what are my allergies?",
    "meri allergy kya hai?",
    "meri allergy kya hai",
    "do my allergies include peanuts?",
    "is my allergy list: peanut?",
    "allergies: none",
    "allergies: nil",
    "allergies: n/a",
    "my allergy is not dairy",
    "no allergies",
    "meri allergy ka dhyan rakhna",
    "meri saved diet aur allergy follow karo",
    "allergy: carry medicine",
    "my allergy is acting up, paneer tikka please",
    "my allergies are acting up and dairy is fine",
    "my allergies are getting worse, help",
  ])("records nothing from %j", (message) => {
    expect(readAllergies(message)?.add ?? []).toEqual([]);
  });
});
