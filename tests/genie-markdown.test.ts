// How a Genie reply is shown (DEF-20): its Markdown, and one line for calls that read the same.
import type { UIMessage } from "ai";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown, Message } from "@/components/genie-screen";

const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));
/** The words alone, without the elements. */
const shown = (markup: string) => markup.replace(/<[^>]+>/g, " ");

describe("assistant Markdown", () => {
  it("renders bold, italic and inline code", () => {
    const out = html("**Masala Dosa** is *mild*, id `D0001`, __fresh__.");
    expect(out).toContain('<strong class="font-semibold">Masala Dosa</strong>');
    expect(out).toContain("<em>mild</em>");
    expect(out).toMatch(/<code[^>]*>D0001<\/code>/);
    expect(out).toContain(">fresh</strong>");
    expect(shown(out)).not.toMatch(/\*|`|__/);
  });

  it("renders numbered lists with their details, and bullet lists", () => {
    const out = html(
      "Picks:\n\n1. **Dosa** – ₹272\n   - 19 min\n\n2. **Paneer** – ₹272\n\n- veg\n- peanut-free",
    );
    expect(out).toMatch(/<ol start="1"[^>]*><li>.*Dosa.*<br\/>19 min<\/li><li>.*Paneer/);
    expect(out).toMatch(/<ul[^>]*><li>veg<\/li><li>peanut-free<\/li><\/ul>/);
    expect(out.match(/<ol/g)).toHaveLength(1);
    expect(shown(out)).not.toContain("*");
  });

  it("keeps a list's own numbering after a break in it", () => {
    expect(html("3. Vada\n\nSpicy.\n\n4. Idli")).toMatch(/<ol start="3".*<ol start="4"/);
  });

  it("keeps line breaks and shows headings without their marks", () => {
    const out = html("## Your order\nDosa\nVada");
    expect(out).toContain("Your order</strong><br/>Dosa<br/>Vada");
    expect(out).not.toContain("#");
  });

  it("hides a marker that has no partner yet", () => {
    expect(shown(html("Here is **Masala Do"))).toContain("Here is Masala Do");
    expect(shown(html("***Very*** good"))).not.toContain("*");
  });

  it("leaves sums and underscored words as they are", () => {
    expect(shown(html("2 * 3 = 6, see order_id and __init"))).toContain(
      "2 * 3 = 6, see order_id and __init",
    );
  });

  it("shows markup and links as text, never as elements", () => {
    const out = html(
      '<img src=x onerror="alert(1)">\n**<script>alert(1)</script>**\n[x](javascript:alert(1))',
    );
    expect(out).not.toMatch(/<(img|script|a)\b/);
    expect(out).toContain("&lt;img");
    expect(out).toContain("&lt;script&gt;");
  });
});

describe("tables and links (F-11)", () => {
  it("shows a table as one plain line a row", () => {
    const out = html(
      "Your order:\n\n| Dish | Price |\n|:-----|------:|\n| **Dosa** | ₹272 |\n| Vada | ₹90 |",
    );
    expect(out).toContain('Dish · Price<br/><strong class="font-semibold">Dosa</strong> · ₹272');
    expect(out).toContain("₹272<br/>Vada · ₹90");
    expect(out).not.toMatch(/\||---/);
  });

  it("does the same for a table with no outer bars, and for one still arriving", () => {
    expect(html("Dish | Price\n--- | ---\nDosa | ₹272")).toBe(
      "<p>Dish · Price<br/>Dosa · ₹272</p>",
    );
    expect(html("| Dish | Price |\n|---|---|\n| Do")).toBe("<p>Dish · Price<br/>Do</p>");
  });

  it("shows a link or image as its words alone", () => {
    const out = html(
      "See [Green Cafe 77](https://example.com/r/(77)) and ![a dosa](http://x.test/d.png).",
    );
    expect(out).toBe("<p>See Green Cafe 77 and a dosa.</p>");
  });

  it("leaves a bar in a sentence, brackets and a rule as they are", () => {
    expect(shown(html("₹272 | 19 min"))).toContain("₹272 | 19 min");
    expect(shown(html("[veg] (mild)"))).toContain("[veg] (mild)");
    expect(shown(html("Done\n\n---"))).toContain("---");
  });
});

describe("tool traces", () => {
  const search = (toolCallId: string, total_restaurants: number) => ({
    type: "tool-search_restaurants",
    toolCallId,
    state: "output-available",
    input: {},
    output: { total_restaurants },
  });
  const reply = (...parts: object[]) =>
    renderToStaticMarkup(
      createElement(Message, {
        message: { id: "m", role: "assistant", parts } as UIMessage,
        writing: false,
      }),
    );

  it("shows calls that read the same as one line with a count", () => {
    const out = reply(search("1", 3), search("2", 3), search("3", 5));
    expect(out.match(/data-testid="tool-trace"/g)).toHaveLength(2);
    expect(shown(out)).toContain("3 found");
    expect(out).toContain("(×2)");
    expect(out).toContain("5 found");
  });

  it("gives a single call no count", () => {
    expect(reply(search("1", 3))).not.toContain("×");
  });
});
