// src/lib/plainText.js
//
// Turns text written with formatting marks into plain, readable text, for the small previews that cannot show
// formatting: the "Waiting for an answer" list, notification subtext, and anywhere else a post or reply is shown
// as one plain line. The post itself is never changed.
//
//   **bold**  __bold__  *italic*  _italic_  ~~strike~~  `code`  ```code block```
//   # headings   > quotes   - list items   [link text](https://...)   ![picture](...)
//   $math$  $$math$$  \(math\)  \[math\]   (turned into readable text: x² a₂₀₂₇ ≤ ≥ … ½ and so on)
//
//   plainText("**Jevons paradox** In 1865, ...")  ->  "Jevons paradox In 1865, ..."
//   plainText(text, 120)                          ->  the same, cut at a word near 120 characters with "…"

const SUB = { 0: "₀", 1: "₁", 2: "₂", 3: "₃", 4: "₄", 5: "₅", 6: "₆", 7: "₇", 8: "₈", 9: "₉", "+": "₊", "-": "₋" };
const SUP = { 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", "+": "⁺", "-": "⁻", n: "ⁿ", i: "ⁱ" };

const SYMBOLS = {
  dots: "…", ldots: "…", cdots: "…", vdots: "⋮", ddots: "⋱",
  le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", equiv: "≡", sim: "∼",
  times: "×", cdot: "·", div: "÷", pm: "±", mp: "∓",
  infty: "∞", pi: "π", theta: "θ", alpha: "α", beta: "β", gamma: "γ", delta: "δ", lambda: "λ", mu: "μ", sigma: "σ", omega: "ω",
  sum: "∑", prod: "∏", int: "∫", partial: "∂", nabla: "∇",
  to: "→", rightarrow: "→", leftarrow: "←", Rightarrow: "⇒", Leftrightarrow: "⇔", implies: "⇒", iff: "⇔",
  in: "∈", notin: "∉", subset: "⊂", cup: "∪", cap: "∩", forall: "∀", exists: "∃", emptyset: "∅",
  mid: "|", ldotp: ".", degree: "°", circ: "°",
};

const mapAll = (s, table) => [...s].every((c) => table[c] !== undefined) ? [...s].map((c) => table[c]).join("") : "";

// One piece of math (without its $ marks) -> readable text
function mathToText(src) {
  let s = String(src);
  s = s.replace(/\\text(?:bf|it|rm)?\s*\{([^{}]*)\}/g, "$1").replace(/\\mathrm\s*\{([^{}]*)\}/g, "$1");
  s = s.replace(/\\(?:left|right|big|Big|bigg|Bigg)\b\s*/g, "");
  for (let i = 0; i < 3; i += 1) {
    s = s.replace(/\\d?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, a, b) => `${/^\w+$/.test(a) ? a : `(${a})`}/${/^\w+$/.test(b) ? b : `(${b})`}`);
    s = s.replace(/\\sqrt\s*\{([^{}]*)\}/g, (_, a) => (/^\w+$/.test(a) ? `√${a}` : `√(${a})`));
  }
  s = s.replace(/\\([a-zA-Z]+)/g, (m, name) => (SYMBOLS[name] !== undefined ? SYMBOLS[name] : name));
  s = s.replace(/\\[,;:! ]/g, " ").replace(/\\([%&#$_{}])/g, "$1");
  // subscripts and superscripts: a_{2027} -> a₂₀₂₇, x^2 -> x², x^{n+1} -> x^(n+1)
  s = s.replace(/_\{([^{}]*)\}/g, (_, c) => mapAll(c, SUB) || (c.length === 1 ? `_${c}` : `_(${c})`));
  s = s.replace(/_([0-9])/g, (_, c) => SUB[c]);
  s = s.replace(/\^\{([^{}]*)\}/g, (_, c) => mapAll(c, SUP) || (c.length === 1 ? `^${c}` : `^(${c})`));
  s = s.replace(/\^([0-9])/g, (_, c) => SUP[c]);
  return s.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Plain readable text from formatted text. `max` (optional) cuts it near that many characters, at a word, with "…".
 */
export function plainText(input, max = 0) {
  let s = String(input ?? "");
  if (!s) return "";
  s = s.replace(/\r\n?/g, "\n");

  // math first, so its _ and ^ marks are not mistaken for formatting
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, m) => mathToText(m));
  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_, m) => mathToText(m));
  s = s.replace(/\\\(([\s\S]+?)\\\)/g, (_, m) => mathToText(m));
  // $...$ (not prices: "$5 and $10" is left alone because the first piece would end with a space)
  s = s.replace(/\$(?=\S)([^$\n]*?\S)\$(?!\d)/g, (_, m) => mathToText(m));

  // code, pictures and links
  s = s.replace(/```[a-zA-Z0-9_-]*\n?([\s\S]*?)```/g, "$1");
  s = s.replace(/`([^`\n]+)`/g, "$1");
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  s = s.replace(/\[([^\]]+)\]\((?:[^()\s]|\([^()\s]*\))+\)/g, "$1");

  // line starts: headings, quotes, list items
  s = s.replace(/^[ \t]*#{1,6}[ \t]+/gm, "");
  s = s.replace(/^[ \t]*>[ \t]?/gm, "");
  s = s.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/gm, "");

  // bold, italic, strike
  s = s.replace(/\*\*\*([^\n]+?)\*\*\*/g, "$1");
  s = s.replace(/\*\*([^\n]+?)\*\*/g, "$1");
  s = s.replace(/__([^\n]+?)__/g, "$1");
  s = s.replace(/~~([^\n]+?)~~/g, "$1");
  s = s.replace(/(^|[\s(])\*(?=\S)([^*\n]*?\S)\*(?=$|[\s).,!?:;])/g, "$1$2");
  s = s.replace(/(^|[\s(])_(?=\S)([^_\n]*?\S)_(?=$|[\s).,!?:;])/g, "$1$2");
  // marks left over when the text was cut in the middle of a bold or strike-through part
  s = s.replace(/\*\*|~~/g, "");

  s = s.replace(/\\([*_`~#>[\]()$\\])/g, "$1");
  s = s.replace(/\s+/g, " ").trim();

  if (max > 0 && s.length > max) {
    const cut = s.slice(0, max);
    const at = cut.lastIndexOf(" ");
    s = `${(at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,.;:!?-]+$/, "")}…`;
  }
  return s;
}

export default plainText;