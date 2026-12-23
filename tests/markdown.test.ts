import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { excerpt, Markdown, markdownText, safeHref, safeImageSrc } from "@/modules/content/shared/markdown";

const html = (source: string) => renderToStaticMarkup(createElement(Markdown, { source }));

describe("markdown", () => {
  it("renders headings, paragraphs, emphasis, code and links", () => {
    expect(html("# Title\n\n## Sub\n\n### Small")).toBe('<h2 id="title">Title</h2><h2 id="sub">Sub</h2><h3 id="small">Small</h3>');
    expect(html("A **bold**, *italic*, ~~gone~~ and `code` line.")).toBe("<p>A <strong>bold</strong>, <em>italic</em>, <del>gone</del> and <code>code</code> line.</p>");
    expect(html("***both***")).toBe("<p><strong><em>both</em></strong></p>");
    expect(html("*a **b** c*")).toBe("<p><em>a <strong>b</strong> c</em></p>");
    expect(html("snake_case_name stays")).toBe("<p>snake_case_name stays</p>");
    expect(html("[Products](/products) and [site](https://example.com \"Title\")")).toBe('<p><a href="/products">Products</a> and <a href="https://example.com" title="Title">site</a></p>');
    expect(html("See https://example.com/a_b. Or <mailto:hi@example.com>")).toBe('<p>See <a href="https://example.com/a_b">https://example.com/a_b</a>. Or <a href="mailto:hi@example.com">hi@example.com</a></p>');
  });

  it("allows balanced parentheses in link addresses", () => {
    expect(html("[Gate](https://en.wikipedia.org/wiki/Gate_(fence)).")).toBe('<p><a href="https://en.wikipedia.org/wiki/Gate_(fence)">Gate</a>.</p>');
  });

  it("keeps single line breaks and splits paragraphs on blank lines", () => {
    expect(html("one\ntwo\n\nthree")).toBe("<p>one<br/>two</p><p>three</p>");
  });

  it("renders lists, nested lists, quotes, rules and code blocks", () => {
    expect(html("- a\n- b\n  - c\n\n1. one\n2. two")).toBe("<ul><li>a</li><li>b<ul><li>c</li></ul></li></ul><ol><li>one</li><li>two</li></ol>");
    expect(html("3. three\n4. four")).toBe('<ol start="3"><li>three</li><li>four</li></ol>');
    expect(html("- a\n\n- b")).toBe("<ul><li><p>a</p></li><li><p>b</p></li></ul>");
    expect(html("> quoted\n> text\n\n---")).toBe("<blockquote><p>quoted<br/>text</p></blockquote><hr/>");
    expect(html("```js\nconst a = '<b>';\n```")).toBe('<pre><code class="language-js">const a = &#x27;&lt;b&gt;&#x27;;</code></pre>');
    expect(html("2024. was a good year")).toBe('<ol start="2024"><li>was a good year</li></ol>');
    expect(html("We grew in\n2024. It was good")).toBe("<p>We grew in<br/>2024. It was good</p>");
  });

  it("never renders HTML from the source", () => {
    const out = html('<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">\n\n**<b>x</b>**');
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<b>");
    expect(out).toContain("&lt;script&gt;");
  });

  it("drops unsafe link and image targets", () => {
    expect(html("[click](javascript:alert(1))")).toBe("<p>click</p>");
    expect(html("[click](JaVaScRiPt:alert)")).toBe("<p>click</p>");
    expect(html("[click](data:text/html;base64,xx)")).toBe("<p>click</p>");
    expect(html("![pic](http://example.com/a.png)")).toBe("<p>pic</p>");
    expect(html("![pic](https://example.com/a.png)")).toBe('<p><img src="https://example.com/a.png" alt="pic" loading="lazy" decoding="async"/></p>');
    expect(safeHref(" java\u0001script:x")).toBeNull();
    expect(safeHref("tel:+37060000000")).toBe("tel:+37060000000");
    expect(safeHref("#section")).toBe("#section");
    expect(safeImageSrc("//evil.example/x.png")).toBeNull();
    expect(safeImageSrc("/brand/logo.svg")).toBe("/brand/logo.svg");
  });

  it("gives headings unique ids and never reuses the skip-link target", () => {
    expect(html("## Main\n\n## Same\n\n## Same")).toBe('<h2 id="main-2">Main</h2><h2 id="same">Same</h2><h2 id="same-2">Same</h2>');
  });

  it("extracts plain text for summaries", () => {
    expect(markdownText("## Hello\n\nA [link](/x) and **bold**.\n\n- one\n- two")).toBe("Hello A link and bold. one two");
    expect(excerpt("word ".repeat(100), 20)).toBe("word word word word…");
  });

  it("numbers repeated headings with the first free id", () => {
    const ids = (source: string) => [...html(source).matchAll(/ id="([^"]+)"/gu)].map((match) => match[1]);
    expect(ids("# a\n# a\n# a")).toEqual(["a", "a-2", "a-3"]);
    expect(ids("# a\n# a-2\n# a\n# a-2\n# a\n> # a")).toEqual(["a", "a-2", "a-3", "a-2-2", "a-4", "a-5"]);
    expect(ids("# a\n# a\n# a-2\n# a-3\n# a")).toEqual(["a", "a-2", "a-2-2", "a-3", "a-4"]);
    expect(ids("# !\n# section\n# ?")).toEqual(["section", "section-2", "section-3"]);
    expect(ids("# e\u0301\u0323a\u05c1\u0301b")).toEqual(["ea-b"]);
  });

  it("reads closing marks, code spans and brackets on long or odd lines", () => {
    expect(html("## a ## b ##  ")).toBe('<h2 id="a-b">a ## b</h2>');
    expect(html("# a#")).toBe('<h2 id="a">a</h2>');
    expect(html("# #")).toBe("<p># #</p>");
    expect(html("####### a")).toBe("<p>####### a</p>");
    expect(html("~~~~ js x\n~~~\n~~~~")).toBe('<pre><code class="language-js">~~~</code></pre>');
    expect(html("```a`b")).toBe("<p>```a`b</p>");
    expect(html("a   \nb \\\nc")).toBe("<p>a<br/>b<br/>c</p>");
    expect(html("``a ` b`` `c")).toBe("<p><code>a ` b</code> `c</p>");
    expect(html("\\`a` b`")).toBe("<p>`a<code> b</code></p>");
    expect(html("[[a] [b](/b) \\[c](/c)")).toBe('<p><a href="/c">[a] [b](/b) [c</a></p>');
    // The outer brackets ask for their address first, further on than the inner link's.
    expect(html('[a [b](/b "t") c](d e)')).toBe('<p>[a <a href="/b" title="t">b</a> c](d e)</p>');
    expect(html("[a [b\\] c]](/d (e) f) [g](/h(i) [j](</k l> \"m\")")).toBe('<p>[a [b] c]](/d (e) f) [g](/h(i) <a href="/k l" title="m">j</a></p>');
    expect(html(`[${"a".repeat(498)}](/b)`)).toContain("<a href");
    expect(html(`[${"a".repeat(499)}](/b)`)).not.toContain("<a href");
    expect(html("See https://example.com/a_).*, ok")).toBe('<p>See <a href="https://example.com/a">https://example.com/a</a>_).*, ok</p>');
  });

  /** `part` over and over between `before` and `after`, `length` characters in all. */
  const fill = (part: string, before = "", after = "") => (length: number) => before + part.repeat(Math.ceil(length / part.length)).slice(0, length - before.length - after.length) + after;
  /** Runs of 1, 2, 3 … times `char`, so no two runs match. */
  const growingRuns = (char: string) => (length: number) => {
    let out = "";
    for (let size = 1; out.length < length; size++) out += `${char.repeat(size)} `;
    return out.slice(0, length);
  };

  it.each<[string, (length: number) => string]>([
    ["the same heading", fill("# a\n")],
    ["headings that look numbered", fill("# a\n# a-2\n")],
    ["a heading with a gap of spaces", fill(" ", "# a", "b")],
    ["a heading with # inside", fill(" #", "# a", "b")],
    ["a heading with stacked accents", fill("\u0301\u0323", "# a", "b")],
    ["a heading with stacked vowel points", fill("\u05c1\u05b0", "# a", "b")],
    ["a code fence line that is text", fill(" ", "```", "`")],
    ["a tilde line that is text", fill("~", "~~~", "`")],
    ["a list line with a line separator", fill(" ", "-", "\u2028")],
    ["a gap of spaces before a line break", fill(" ", "a", "b\nc")],
    ["list items", fill("- a\n")],
    ["blank lines in a list", fill("- a\n\n\n\n  b\n")],
    ["nested markers", fill("> - ", "", "deep")],
    ["code fences", fill("- ```\n")],
    ["open brackets", fill("[", "", "]")],
    ["open links", fill("[a](")],
    ["open <links>", fill("[a](<", "", ">")],
    ["open images", fill("![a](")],
    ["open link titles", fill('[a](b "')],
    ["open code spans of every length", growingRuns("`")],
    ["backticks", fill("`")],
    ["an address with closing brackets", fill(`https://a.b/${")".repeat(1_950)}b `)],
    ["open <addresses>", fill("<https://a")],
    ["open *", fill("*a ")],
    ["open _", fill("_x ")],
    ["open ~~", fill("~~")],
    ["open marks of every kind", fill("*a [b](c `d **e ~~f _g ![h](<i https://j ")],
  ])("takes time in proportion to the text: %s", { timeout: 120_000 }, (_name, make) => {
    // CPU time, so a busy machine does not count. Four times the text may take eight times as long
    // (quadratic work takes sixteen); 25 ms are free, which absorbs the noise of short runs.
    let limit = 25;
    for (const length of [1_500, 6_000, 25_000, 100_000]) {
      const source = make(length);
      expect(source).toHaveLength(length);
      let ms = Number.POSITIVE_INFINITY;
      for (let attempt = 0; attempt < 4 && ms > limit; attempt++) {
        const before = process.cpuUsage();
        html(source);
        const { user, system } = process.cpuUsage(before);
        ms = Math.min(ms, (user + system) / 1_000);
      }
      expect(ms, `CPU ms for ${length} characters`).toBeLessThanOrEqual(limit);
      limit = 8 * ms + 25;
    }
  });
});
