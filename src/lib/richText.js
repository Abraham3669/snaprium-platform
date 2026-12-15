import { createElement as h, Fragment } from "react";
import LinkedText from "./linkify";
import "../styles/rich-text.css";
const SAFE_URL = /^(https?:\/\/|mailto:)/i;
const INLINE_SRC = "(https?:\\/\\/[^\\s]+)|(`[^`\\n]+`)|\\*\\*(\\S(?:[\\s\\S]*?\\S)?)\\*\\*|__(\\S(?:[\\s\\S]*?\\S)?)__|~~(\\S(?:[\\s\\S]*?\\S)?)~~|\\[([^\\]\\n]+)\\]\\(([^\\s)]+)\\)|\\*(?!\\*)(\\S(?:[^*\\n]*?\\S)?)\\*|\\b_(\\S(?:[^_\\n]*?\\S)?)_\\b";
function inline(src, depth = 0) {
  const out = [];
  const re = new RegExp(INLINE_SRC, "g");
  let last = 0;
  let n = 0;
  let m;
  const plain = (t) => t && out.push(h(Fragment, { key: n++ }, h(LinkedText, { text: t })));
  while (m = re.exec(src)) {
    plain(src.slice(last, m.index));
    last = re.lastIndex;
    const deep = depth >= 3;
    if (m[1]) plain(m[1]);
    else if (m[2]) out.push(h("code", { key: n++, className: "fd-rt-code" }, m[2].slice(1, -1)));
    else if (m[3] || m[4]) out.push(h("strong", { key: n++ }, deep ? m[3] || m[4] : inline(m[3] || m[4], depth + 1)));
    else if (m[5]) out.push(h("s", { key: n++ }, deep ? m[5] : inline(m[5], depth + 1)));
    else if (m[6]) {
      if (SAFE_URL.test(m[7])) out.push(h("a", { key: n++, className: "fd-ext", href: m[7], target: "_blank", rel: "noopener noreferrer nofollow" }, m[6]));
      else plain(m[0]);
    } else if (m[8] || m[9]) out.push(h("em", { key: n++ }, deep ? m[8] || m[9] : inline(m[8] || m[9], depth + 1)));
  }
  plain(src.slice(last));
  return out;
}
function parseBlocks(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let para = [];
  let i = 0;
  const flush = () => {
    if (para.length) blocks.push({ t: "p", text: para.join("\n") });
    para = [];
  };
  const BUL = /^\s*[-*•]\s+(.*)$/;
  const NUM = /^\s*(\d+)[.)]\s+(.*)$/;
  while (i < lines.length) {
    const line = lines[i];
    let m;
    if (/^\s*```/.test(line)) {
      flush();
      const code = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
      i++;
      blocks.push({ t: "code", text: code.join("\n") });
      continue;
    }
    if (!line.trim()) {
      flush();
      i++;
      continue;
    }
    if (m = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/)) {
      flush();
      blocks.push({ t: "h", level: Math.min(3, m[1].length), text: m[2] });
      i++;
      continue;
    }
    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      flush();
      blocks.push({ t: "hr" });
      i++;
      continue;
    }
    if (BUL.test(line)) {
      flush();
      const items = [];
      while (i < lines.length && BUL.test(lines[i])) items.push(lines[i++].match(BUL)[1]);
      blocks.push({ t: "ul", items });
      continue;
    }
    if (NUM.test(line)) {
      flush();
      const start = parseInt(line.match(NUM)[1], 10);
      const items = [];
      while (i < lines.length && NUM.test(lines[i])) items.push(lines[i++].match(NUM)[2]);
      blocks.push({ t: "ol", items, start });
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush();
      const q = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ""));
      blocks.push({ t: "quote", text: q.join("\n") });
      continue;
    }
    para.push(line);
    i++;
  }
  flush();
  return blocks;
}
function RichText({ text }) {
  return h(Fragment, null, parseBlocks(text).map((b, i) => {
    switch (b.t) {
      case "h":
        return h("div", { key: i, className: `fd-rt-h fd-rt-h${b.level}`, role: "heading", "aria-level": b.level + 2 }, inline(b.text));
      case "ul":
        return h("ul", { key: i, className: "fd-rt-list" }, b.items.map((x, j) => h("li", { key: j }, inline(x))));
      case "ol":
        return h("ol", { key: i, className: "fd-rt-list", start: b.start }, b.items.map((x, j) => h("li", { key: j }, inline(x))));
      case "quote":
        return h("blockquote", { key: i, className: "fd-rt-quote" }, inline(b.text));
      case "code":
        return h("pre", { key: i, className: "fd-rt-pre" }, h("code", null, b.text));
      case "hr":
        return h("hr", { key: i, className: "fd-rt-hr" });
      default:
        return h("p", { key: i, className: "fd-rt-p" }, inline(b.text));
    }
  }));
}
function closeMarkers(s) {
  let t = String(s || "");
  if ((t.match(/```/g) || []).length % 2) return t + "\n```";
  if ((t.replace(/\*\*|~~/g, "").match(/`/g) || []).length % 2) t += "`";
  for (const m of ["**", "~~"]) if ((t.split(m).length - 1) % 2) t += m;
  return t;
}
function stripMarkdown(s) {
  return String(s || "").replace(/```/g, "").replace(/^\s{0,3}#{1,6}\s+/gm, "").replace(/^\s*>\s?/gm, "").replace(/^\s*[-*•]\s+/gm, "").replace(/!?\[([^\]\n]+)\]\([^)\s]*\)/g, "$1").replace(/(\*\*|__|~~)(\S(?:[\s\S]*?\S)?)\1/g, "$2").replace(/\*(?!\*)(\S(?:[^*\n]*?\S)?)\*/g, "$1").replace(/\b_(\S(?:[^_\n]*?\S)?)_\b/g, "$1").replace(/`([^`\n]+)`/g, "$1");
}
const HAS_FORMATTING = /<(?:strong|b|em|i|h[1-6]|ul|ol|li|a|blockquote|pre|code|s|del|strike)[\s>]|font-weight:\s*(?:bold|[6-9]00)|font-style:\s*italic/i;
const wrap = (mark, s) => {
  const x = s.match(/^(\s*)([\s\S]*?)(\s*)$/);
  return x[2] ? x[1] + mark + x[2] + mark + x[3] : s;
};
function walk(node) {
  if (node.nodeType === 3) return node.nodeValue.replace(/\s+/g, " ");
  if (node.nodeType !== 1) return "";
  const tag = node.tagName.toLowerCase();
  const kids = () => [...node.childNodes].map(walk).join("");
  const st = node.style || {};
  const fw = String(st.fontWeight || "");
  const heavy = fw === "bold" || fw === "bolder" || parseInt(fw, 10) >= 600;
  switch (tag) {
    case "script":
    case "style":
    case "head":
    case "meta":
    case "img":
    case "svg":
      return "";
    case "br":
      return "\n";
    case "hr":
      return "\n\n---\n\n";
    case "strong":
      return wrap("**", kids());
    case "b":
      return fw === "normal" || fw === "400" ? kids() : wrap("**", kids());
    case "em":
    case "i":
      return wrap("*", kids());
    case "s":
    case "del":
    case "strike":
      return wrap("~~", kids());
    case "code":
      return node.parentElement && node.parentElement.tagName.toLowerCase() === "pre" ? node.textContent : wrap("`", kids());
    case "pre":
      return "\n\n```\n" + node.textContent.replace(/\n$/, "") + "\n```\n\n";
    case "a": {
      const href = node.getAttribute("href") || "";
      const label = kids();
      return SAFE_URL.test(href) && label.trim() && label.trim() !== href ? `[${label.trim()}](${href})` : label;
    }
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6":
      return "\n\n" + "#".repeat(Math.min(3, Number(tag[1]))) + " " + kids().trim() + "\n\n";
    case "ul":
    case "ol": {
      let n = 0;
      const items = [...node.children].filter((c) => c.tagName.toLowerCase() === "li").map((li) => {
        n++;
        const body = walk(li).replace(/\s*\n+\s*/g, " ").trim();
        return (tag === "ol" ? `${n}. ` : "- ") + body;
      });
      return "\n\n" + items.join("\n") + "\n\n";
    }
    case "li":
      return kids();
    case "blockquote":
      return "\n\n" + kids().trim().split("\n").map((l) => "> " + l).join("\n") + "\n\n";
    case "p":
    case "table":
    case "section":
    case "article":
      return "\n\n" + kids().trim() + "\n\n";
    case "div":
    case "tr":
      return "\n" + kids() + "\n";
    case "span": {
      let s = kids();
      if (st.fontStyle === "italic") s = wrap("*", s);
      if (heavy) s = wrap("**", s);
      return s;
    }
    default:
      return kids();
  }
}
function htmlToMarkdown(html) {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  return walk(doc.body).replace(/\u00a0/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ---- markdown -> HTML, used by the live editor to show your text formatted while you edit ----
const escHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function inlineHtml(src, depth = 0) {
  const re = new RegExp(INLINE_SRC, "g");
  const deep = depth >= 3;
  const rec = (t) => (deep ? escHtml(t) : inlineHtml(t, depth + 1));
  let out = "";
  let last = 0;
  let m;
  while (m = re.exec(src)) {
    out += escHtml(src.slice(last, m.index));
    last = re.lastIndex;
    if (m[1]) out += escHtml(m[1]);
    else if (m[2]) out += `<code>${escHtml(m[2].slice(1, -1))}</code>`;
    else if (m[3] || m[4]) out += `<strong>${rec(m[3] || m[4])}</strong>`;
    else if (m[5]) out += `<s>${rec(m[5])}</s>`;
    else if (m[6]) out += SAFE_URL.test(m[7]) ? `<a href="${escHtml(m[7])}">${escHtml(m[6])}</a>` : escHtml(m[0]);
    else if (m[8] || m[9]) out += `<em>${rec(m[8] || m[9])}</em>`;
  }
  return out + escHtml(src.slice(last));
}
function markdownToHtml(md) {
  return parseBlocks(md).map((b) => {
    switch (b.t) {
      case "h":
        return `<h${b.level}>${inlineHtml(b.text)}</h${b.level}>`;
      case "ul":
        return `<ul>${b.items.map((x) => `<li>${inlineHtml(x)}</li>`).join("")}</ul>`;
      case "ol":
        return `<ol start="${b.start || 1}">${b.items.map((x) => `<li>${inlineHtml(x)}</li>`).join("")}</ol>`;
      case "quote":
        return `<blockquote>${inlineHtml(b.text).replace(/\n/g, "<br>")}</blockquote>`;
      case "code":
        return `<pre><code>${escHtml(b.text)}</code></pre>`;
      case "hr":
        return "<hr>";
      default:
        return `<p>${inlineHtml(b.text).replace(/\n/g, "<br>")}</p>`;
    }
  }).join("");
}
export {
  HAS_FORMATTING,
  closeMarkers,
  RichText as default,
  htmlToMarkdown,
  markdownToHtml,
  parseBlocks,
  stripMarkdown
};