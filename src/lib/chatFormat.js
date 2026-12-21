// src/lib/chatFormat.js  -  turns a chat message into formatted, safe React elements (no HTML is ever injected).
// Pure JavaScript (no JSX), so it can live in lib.
import { createElement as h, Fragment } from "react";

const INLINE_SRC =
  "(`[^`\\n]+`)|(\\*\\*[^*\\n]+?\\*\\*)|(~~[^~\\n]+?~~)|(\\*[^*\\s][^*\\n]*?\\*)|(\\b_[^_\\s][^_\\n]*?_\\b)|(https?:\\/\\/[^\\s<]+|www\\.[^\\s<]+)";

function splitUrl(raw) {
  let url = raw;
  let tail = "";
  for (;;) {
    const c = url.slice(-1);
    const unbalanced = c === ")" && (url.match(/\(/g) || []).length < (url.match(/\)/g) || []).length;
    if (/[.,!?;:'"\]}]/.test(c) || unbalanced) {
      tail = c + tail;
      url = url.slice(0, -1);
    } else break;
  }
  return { url, tail };
}

function inline(text, base) {
  const re = new RegExp(INLINE_SRC, "g"); // a fresh one each time, because this function calls itself
  const out = [];
  let last = 0;
  let n = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const k = `${base}-${n++}`;
    if (m[1]) out.push(h("code", { key: k, className: "dm-code" }, tok.slice(1, -1)));
    else if (m[2]) out.push(h("strong", { key: k }, inline(tok.slice(2, -2), k)));
    else if (m[3]) out.push(h("del", { key: k }, inline(tok.slice(2, -2), k)));
    else if (m[4] || m[5]) out.push(h("em", { key: k }, inline(tok.slice(1, -1), k)));
    else {
      const { url, tail } = splitUrl(tok);
      const href = /^https?:\/\//i.test(url) ? url : `https://${url}`;
      out.push(h("a", { key: k, href, target: "_blank", rel: "noopener noreferrer", className: "cc-link" }, url));
      if (tail) out.push(tail);
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const UL = /^\s*[-*•–]\s+(.*)$/;
const OL = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const FENCE = /^\s*```/;
const startsBlock = (l) => UL.test(l) || OL.test(l) || QUOTE.test(l) || FENCE.test(l);

export function renderChatText(raw) {
  const lines = String(raw || "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let i = 0;
  let key = 0;

  // a list goes on across blank lines when the next real line is another item (pasted lists often have them)
  const takeList = (re) => {
    const items = [];
    while (i < lines.length) {
      const m = lines[i].match(re);
      if (m) {
        items.push(m);
        i += 1;
        continue;
      }
      let j = i;
      while (j < lines.length && !lines[j].trim()) j += 1;
      if (j > i && j < lines.length && re.test(lines[j])) {
        i = j;
        continue;
      }
      break;
    }
    return items;
  };

  while (i < lines.length) {
    const line = lines[i];

    if (FENCE.test(line)) {
      const code = [];
      i += 1;
      while (i < lines.length && !FENCE.test(lines[i])) code.push(lines[i++]);
      i += 1; // closing fence
      blocks.push(h("pre", { key: key++, className: "dm-pre" }, h("code", null, code.join("\n"))));
      continue;
    }

    if (!line.trim()) {
      i += 1;
      continue;
    }

    if (UL.test(line)) {
      const items = takeList(UL);
      const k = key++;
      blocks.push(
        h("ul", { key: k, className: "dm-list" }, items.map((m, n) => h("li", { key: n }, inline(m[1], `u${k}-${n}`))))
      );
      continue;
    }

    if (OL.test(line)) {
      const items = takeList(OL);
      const k = key++;
      blocks.push(
        h(
          "ol",
          { key: k, className: "dm-list", start: Number(items[0][1]) || 1 },
          items.map((m, n) => h("li", { key: n }, inline(m[2], `o${k}-${n}`)))
        )
      );
      continue;
    }

    if (QUOTE.test(line)) {
      const q = [];
      while (i < lines.length && QUOTE.test(lines[i])) q.push(lines[i++].match(QUOTE)[1]);
      const k = key++;
      blocks.push(
        h(
          "blockquote",
          { key: k, className: "dm-quote" },
          q.map((l, n) => h(Fragment, { key: n }, n > 0 ? h("br") : null, inline(l, `q${k}-${n}`)))
        )
      );
      continue;
    }

    const para = [];
    while (i < lines.length && lines[i].trim() && (para.length === 0 || !startsBlock(lines[i]))) para.push(lines[i++]);
    const k = key++;
    blocks.push(
      h(
        "p",
        { key: k },
        para.map((l, n) => h(Fragment, { key: n }, n > 0 ? h("br") : null, inline(l, `p${k}-${n}`)))
      )
    );
  }
  return blocks;
}

// Ctrl/Cmd+B and +I: wraps the selected text (or puts the marks around the cursor).
export function wrapSelection(el, mark) {
  const { selectionStart: s, selectionEnd: e, value } = el;
  return {
    value: value.slice(0, s) + mark + value.slice(s, e) + mark + value.slice(e),
    start: s + mark.length,
    end: e + mark.length,
  };
}