// src/components/feed/Composer.jsx  -  "Share something" window
// The text box is now a live editor: bold, headings, lists, quotes, code and links show formatted RIGHT WHERE YOU TYPE
// (no preview step). Pasted formatted text keeps its formatting. What is saved and posted is still plain markdown text,
// so the feed (RichText) and the 'text' field in the database keep working exactly as before.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "react-toastify";
import { useNavigate } from "react-router-dom";
import { isClean, FILTER_MESSAGE } from "../../lib/contentFilter";
import { POST_KINDS, TOPICS } from "../../lib/topics";
import { LIMITS, checkPostInput, compressPostImage, createPost } from "../../lib/feed";
import { useMyHandle } from "../../lib/handles";
import { VIDEO_ENABLED, prepareVideo, uploadVideo, deleteVideoFiles, formatDuration } from "../../lib/video";
import { HAS_FORMATTING, htmlToMarkdown, markdownToHtml, parseBlocks } from "../../lib/richText";
import Avatar from "./Avatar";
import HandleDialog from "./HandleDialog";
import { CloseIcon, ImageIcon } from "./Icons";

const VideoIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2" y="6" width="14" height="12" rx="2.5" />
    <path d="M22 8.5v7l-6-3.5z" />
  </svg>
);

// small toolbar icons
const Ico = ({ children }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const ListUlIcon = () => (<Ico><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" /></Ico>);
const ListOlIcon = () => (<Ico><path d="M10 6h10M10 12h10M10 18h10" /><path d="M4 5l1.5-1v4M3.5 13.5c0-1 2.5-1 2.5 0.2 0 1-2.5 1.8-2.5 2.8h2.7M3.5 19.5h2.2l-1 1.2c1 0 1.3.5 1.3 1 0 .8-.8 1.1-1.6 1.1-.4 0-.8-.1-1-.3" /></Ico>);
const QuoteIcon = () => (<Ico><path d="M6 17V9a4 4 0 0 1 4-4M14 17V9a4 4 0 0 1 4-4" /><path d="M5 17h2M13 17h2" /></Ico>);
const CodeIcon = () => (<Ico><path d="M8 7l-5 5 5 5M16 7l5 5-5 5" /></Ico>);
const LinkIcon = () => (<Ico><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1" /></Ico>);

const DRAFT_KEY = "snaprium_feed_draft_v1";
const loadDraft = () => {
  try {
    return JSON.parse(localStorage.getItem(DRAFT_KEY) || "null") || {};
  } catch {
    return {};
  }
};

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const cmd = (name, value = null) => {
  try {
    return document.execCommand(name, false, value);
  } catch {
    return false;
  }
};
const state = (name) => {
  try {
    return document.queryCommandState(name);
  } catch {
    return false;
  }
};
const placeCaretEnd = (el) => {
  const r = document.createRange();
  r.selectNodeContents(el);
  r.collapse(false);
  const s = window.getSelection();
  s.removeAllRanges();
  s.addRange(r);
};

function TbBtn({ cls = "", on, label, onClick, children }) {
  return (
    <button
      type="button"
      className={`fd-tb-btn ${cls} ${on ? "on" : ""}`}
      aria-label={label}
      title={label}
      aria-pressed={!!on}
      onMouseDown={(e) => e.preventDefault()} // keep the selection inside the editor
      onClick={onClick}
    >
      {children}
    </button>
  );
}


// The message shown after posting: "Posted" and a View button that opens the new post.
// (react-toastify passes closeToast into it.)
function PostedToast({ onView, closeToast }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14 }}>
      <span style={{ fontWeight: 600 }}>Posted</span>
      <button
        type="button"
        onClick={() => {
          closeToast?.();
          onView();
        }}
        style={{ border: 0, background: "none", padding: "4px 2px", color: "inherit", fontWeight: 800, fontSize: "0.95rem", textDecoration: "underline", textUnderlineOffset: 3, cursor: "pointer", fontFamily: "inherit" }}
      >
        View
      </button>
    </div>
  );
}

// defaultKind "post" = a normal post (nothing picked). Only the Ask button opens it on "question".
export default function Composer({ user, defaultKind = "post", onClose, onPosted }) {
  const draft = useRef(loadDraft()).current;
    const navigate = useNavigate();
  const [kind, setKind] = useState(defaultKind || "post");
  const [text, setText] = useState(draft.text || ""); // markdown, same as before
  const [empty, setEmpty] = useState(!String(draft.text || "").trim());
  const [active, setActive] = useState({ bold: false, italic: false, strike: false, block: "", list: "" });
  const [topics, setTopics] = useState(draft.topics || []);
  const [images, setImages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [clip, setClip] = useState(null); // a prepared video (only when VIDEO_ENABLED)
  const [prep, setPrep] = useState(null); // { pct } while a video is being prepared
  const [upPct, setUpPct] = useState(null); // 0..1 while the video uploads
  const [hint, setHint] = useState(""); // why Post did not go through, shown right under the text
  const [askHandle, setAskHandle] = useState(false);
  const mine = useMyHandle(user?.uid);
  const askRef = useRef(false);
  askRef.current = askHandle;
  const fileRef = useRef(null);
  const videoRef = useRef(null);
  const areaRef = useRef(null); // the live editor (a contentEditable div)

  // Put the saved draft into the editor once, then focus it with the caret at the end.
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    cmd("defaultParagraphSeparator", "p");
    if (draft.text) el.innerHTML = markdownToHtml(draft.text);
    el.focus();
    placeCaretEnd(el);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const k = (e) => e.key === "Escape" && !busy && !askRef.current && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [busy, onClose]);

  // Keep what you typed if you close the window by accident.
  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ text, topics }));
    } catch {}
  }, [text, topics]);

  // ---------- editor <-> markdown ----------
  const sync = () => {
    const el = areaRef.current;
    if (!el) return;
    const plain = el.textContent.replace(/\u200b/g, "").trim();
    setEmpty(!plain);
    setText(plain ? htmlToMarkdown(el.innerHTML) : "");
    setHint("");
  };

  // Which buttons light up for the place where the caret is.
  const readActive = () => {
    const el = areaRef.current;
    const sel = window.getSelection();
    if (!el || !sel || !sel.rangeCount || !el.contains(sel.anchorNode)) return;
    const n = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
    const blk = n && n.closest("h1,h2,h3,blockquote,pre");
    const lst = n && n.closest("ul,ol");
    const block = blk && el.contains(blk) ? blk.tagName.toLowerCase() : "";
    setActive({
      bold: !block.startsWith("h") && state("bold"),
      italic: state("italic"),
      strike: state("strikeThrough"),
      block,
      list: lst && el.contains(lst) ? lst.tagName.toLowerCase() : "",
    });
  };

  useEffect(() => {
    document.addEventListener("selectionchange", readActive);
    return () => document.removeEventListener("selectionchange", readActive);
  }, []);

  const run = (fn) => {
    areaRef.current?.focus();
    fn();
    sync();
    readActive();
  };

  const toggleHeading = (n) => run(() => cmd("formatBlock", active.block === `h${n}` ? "<p>" : `<h${n}>`));
  const toggleQuote = () => run(() => (active.block === "blockquote" ? cmd("outdent") : cmd("formatBlock", "<blockquote>")));
  const toggleCode = () =>
    run(() => {
      const sel = window.getSelection();
      const n = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
      const inCode = n && n.closest("code");
      if (active.block === "pre") return cmd("formatBlock", "<p>");
      if (inCode) {
        const t = document.createTextNode(inCode.textContent);
        inCode.replaceWith(t);
        return sel.collapse(t, t.length);
      }
      if (sel.isCollapsed || sel.toString().includes("\n")) return cmd("formatBlock", "<pre>");
      cmd("insertHTML", `<code>${esc(sel.toString())}</code>`);
    });

  const addLink = () => {
    const el = areaRef.current;
    const sel = window.getSelection();
    const saved = sel.rangeCount && el.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
    const label = saved ? saved.toString() : "";
    let url = (window.prompt("Link address", "https://") || "").trim();
    if (!url || url === "https://") return;
    if (!/^(https?:\/\/|mailto:)/i.test(url)) url = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(url) ? `mailto:${url}` : `https://${url}`;
    el.focus();
    if (saved) {
      sel.removeAllRanges();
      sel.addRange(saved);
    }
    if (label) cmd("createLink", url);
    else cmd("insertHTML", `<a href="${esc(url)}">${esc(url)}</a>`);
    sync();
  };

  // Paste: formatted text from websites, Docs, Word, Notes... keeps its bold, headings, lists and links.
  // Plain text that is written in markdown (**bold**, # Title, - item) is formatted straight away too.
  const onPaste = (e) => {
    e.preventDefault();
    const cd = e.clipboardData;
    if (!cd) return;
    const html = cd.getData("text/html");
    const plain = cd.getData("text/plain");
    const md = html && HAS_FORMATTING.test(html) ? htmlToMarkdown(html) : plain;
    if (!md) return;
    const blocks = parseBlocks(md);
    let out = markdownToHtml(md);
    if (blocks.length === 1 && blocks[0].t === "p") out = out.replace(/^<p>/, "").replace(/<\/p>$/, "");
    cmd("insertHTML", out);
    sync();
  };

  // Type "# ", "## ", "### ", "- ", "* ", "1. " or "> " at the start of a line and it turns into that format.
  const onKeyDown = (e) => {
    const el = areaRef.current;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      addLink();
      return;
    }
    if (e.key !== " " || e.ctrlKey || e.metaKey || e.altKey) return;
    const sel = window.getSelection();
    if (!sel.rangeCount || !sel.isCollapsed) return;
    let blk = sel.anchorNode;
    if (!blk || blk === el) return;
    while (blk && blk.parentNode !== el) blk = blk.parentNode;
    if (!blk || blk.nodeName === "PRE" || blk.nodeName === "UL" || blk.nodeName === "OL") return;
    const r = document.createRange();
    r.selectNodeContents(blk);
    r.setEnd(sel.anchorNode, sel.anchorOffset);
    const before = r.toString();
    if ((blk.textContent || "") !== before) return;
    let apply = null;
    if (/^#{1,3}$/.test(before)) apply = () => cmd("formatBlock", `<h${before.length}>`);
    else if (/^[-*•]$/.test(before)) apply = () => cmd("insertUnorderedList");
    else if (/^\d+[.)]$/.test(before)) apply = () => cmd("insertOrderedList");
    else if (before === ">") apply = () => cmd("formatBlock", "<blockquote>");
    if (!apply) return;
    e.preventDefault();
    sel.removeAllRanges();
    sel.addRange(r);
    cmd("delete");
    apply();
    sync();
    readActive();
  };

  const toggleTopic = (id) =>
    setTopics((cur) => (cur.includes(id) ? cur.filter((t) => t !== id) : cur.length >= LIMITS.topics ? cur : [...cur, id]));

  const onFiles = async (e) => {
    const files = [...(e.target.files || [])].slice(0, LIMITS.images - images.length);
    e.target.value = "";
    if (!files.length) return;
    setAdding(true);
    try {
      const done = [];
      for (const f of files) done.push(await compressPostImage(f));
      setImages((cur) => [...cur, ...done].slice(0, LIMITS.images));
    } catch (err) {
      toast.error(err?.message || "Could not add the picture");
    } finally {
      setAdding(false);
    }
  };

  const onVideo = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setHint("");
    setPrep({ pct: 0 });
    try {
      const c = await prepareVideo(f, { onProgress: (p) => setPrep({ pct: p }) });
      setClip(c);
      if (c.reencoded && c.silent) toast.info("Your video was shortened and made smaller. Sound may not be included in this copy.");
    } catch (er) {
      toast.error(er?.message || "Could not add the video");
    } finally {
      setPrep(null);
    }
  };

  const err = checkPostInput({ kind, text, media: clip ? [clip] : images });
  const left = LIMITS.text - text.length;

  const submit = async (skipHandle = false) => {
    if (busy) return;
    if (err) {
      setHint(err);
      areaRef.current?.focus();
      return;
    }
    if (!isClean(text)) return setHint(FILTER_MESSAGE);
    // Everyone who posts has a username, so people can find them. The first time, ask for it, then carry on posting.
    if (skipHandle !== true && mine.ready && !mine.handle) return setAskHandle(true);
    setHint("");
    setBusy(true);
    let uploaded = null;
    try {
      if (clip) {
        setUpPct(0);
        uploaded = await uploadVideo(clip, user.uid, { onProgress: (p) => setUpPct(p) });
      }
      const post = await createPost({ user, kind, text, topics, media: uploaded ? [uploaded] : images });
      try {
        localStorage.removeItem(DRAFT_KEY);
      } catch {}
           onPosted?.(post);
      onClose();
      toast.success(<PostedToast onView={() => navigate(`/post/${post.id}`)} />, { autoClose: 6000, closeOnClick: false });
    } catch (e) {
      console.warn("[post]", e?.code || "", e?.message || e);
      if (uploaded) deleteVideoFiles([uploaded]); // do not leave an unused file behind
      setUpPct(null);
      const code = String(e?.code || "");
      const denied = /permission|insufficient/i.test(code + " " + String(e?.message || ""));
      setHint(
        /^storage\//.test(code)
          ? "Could not upload the video. Please check your connection and try again."
          : denied
          ? "Could not post right now. Please try again in a moment."
          : e?.message || "Could not post. Please try again."
      );
      setBusy(false);
    }
  };

  const placeholder =
    kind === "question" ? "What are you stuck on? Add enough detail that people can help."
    : kind === "log" ? "What did you study or practise today?"
    : kind === "resource" ? "What helped you, and why?"
    : kind === "insight" ? "What did you just learn or figure out?"
    : "Share something you learned, or ask a question";

  return (
    <>
    {createPortal(
    <div className="fd-modal-back" onClick={busy ? undefined : onClose}>
      <div className="fd-modal" role="dialog" aria-modal="true" aria-labelledby="fd-comp-title" onClick={(e) => e.stopPropagation()}>
        <div className="fd-modal-head">
          <h2 id="fd-comp-title">New post</h2>
          <button type="button" className="fd-icon-btn" aria-label="Close" onClick={onClose} disabled={busy}><CloseIcon /></button>
        </div>

        <div className="fd-kinds" role="radiogroup" aria-label="Kind of post">
          {POST_KINDS.map((k) => (
            <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} className={`fd-chip ${kind === k.id ? "on" : ""}`} onClick={() => setKind(kind === k.id ? "post" : k.id)} title={k.hint}>
              {k.label}
            </button>
          ))}
        </div>

        <div className="fd-tb" role="toolbar" aria-label="Text formatting">
          <div className="fd-tb-group">
            <TbBtn cls="fd-tb-b" label="Bold (Ctrl+B)" on={active.bold} onClick={() => run(() => cmd("bold"))}>B</TbBtn>
            <TbBtn cls="fd-tb-i" label="Italic (Ctrl+I)" on={active.italic} onClick={() => run(() => cmd("italic"))}>I</TbBtn>
            <TbBtn cls="fd-tb-s" label="Strikethrough" on={active.strike} onClick={() => run(() => cmd("strikeThrough"))}>S</TbBtn>
          </div>
          <span className="fd-tb-sep" />
          <div className="fd-tb-group">
            <TbBtn label="Big heading" on={active.block === "h1"} onClick={() => toggleHeading(1)}>H1</TbBtn>
            <TbBtn label="Heading" on={active.block === "h2"} onClick={() => toggleHeading(2)}>H2</TbBtn>
            <TbBtn label="Small heading" on={active.block === "h3"} onClick={() => toggleHeading(3)}>H3</TbBtn>
          </div>
          <span className="fd-tb-sep" />
          <div className="fd-tb-group">
            <TbBtn label="Bulleted list" on={active.list === "ul"} onClick={() => run(() => cmd("insertUnorderedList"))}><ListUlIcon /></TbBtn>
            <TbBtn label="Numbered list" on={active.list === "ol"} onClick={() => run(() => cmd("insertOrderedList"))}><ListOlIcon /></TbBtn>
            <TbBtn label="Quote" on={active.block === "blockquote"} onClick={toggleQuote}><QuoteIcon /></TbBtn>
          </div>
          <span className="fd-tb-sep" />
          <div className="fd-tb-group">
            <TbBtn label="Code" on={active.block === "pre"} onClick={toggleCode}><CodeIcon /></TbBtn>
            <TbBtn label="Link (Ctrl+K)" onClick={addLink}><LinkIcon /></TbBtn>
          </div>
        </div>

        <div className="fd-compose-row">
          <Avatar name={user?.displayName} photo={mine.card?.photoURL || (user?.photoURL && user.photoURL.length < 400 ? user.photoURL : "")} size={40} />
          <div className="fd-editor-wrap">
            {empty && <div className="fd-editor-ph" aria-hidden="true">{placeholder}</div>}
            <div
              ref={areaRef}
              className="fd-editor"
              contentEditable
              suppressContentEditableWarning
              role="textbox"
              aria-multiline="true"
              aria-label="Post text"
              spellCheck
              onInput={sync}
              onPaste={onPaste}
              onKeyDown={onKeyDown}
              onKeyUp={readActive}
              onMouseUp={readActive}
            />
          </div>
        </div>

        {hint && <p className="fd-compose-hint" role="alert">{hint}</p>}

        {images.length > 0 && (
          <div className={`fd-thumbs n${images.length}`}>
            {images.map((m, i) => (
              <div
                className="fd-thumb"
                key={i}
                style={images.length === 1 && m.w && m.h ? { aspectRatio: String(Math.min(2.4, Math.max(0.75, m.w / m.h))) } : undefined}
              >
                <img src={m.url} alt="" />
                <button type="button" aria-label="Remove picture" onClick={() => setImages((c) => c.filter((_, j) => j !== i))}><CloseIcon /></button>
              </div>
            ))}
          </div>
        )}

        {clip && (
          <div className="fd-thumbs n1">
            <div className="fd-thumb" style={{ aspectRatio: String(Math.min(2.4, Math.max(0.56, clip.w && clip.h ? clip.w / clip.h : 16 / 9))) }}>
              <img src={clip.poster} alt="" />
              <span className="fd-vbadge">{formatDuration(clip.dur)}</span>
              <button type="button" aria-label="Remove video" onClick={() => setClip(null)} disabled={busy}><CloseIcon /></button>
            </div>
          </div>
        )}
        {prep && <p className="fd-vprog" role="status">Preparing your video… {Math.round((prep.pct || 0) * 100)}%. Keep this window open.</p>}

        <div className="fd-topic-pick">
          <span className="fd-label">Topics <em>(up to {LIMITS.topics})</em></span>
          <div className="fd-chips">
            {TOPICS.map((t) => (
              <button key={t.id} type="button" aria-pressed={topics.includes(t.id)} className={`fd-chip small ${topics.includes(t.id) ? "on" : ""}`} onClick={() => toggleTopic(t.id)}>
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="fd-modal-foot">
          <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={onFiles} />
          <button type="button" className="fd-icon-btn wide" onClick={() => fileRef.current?.click()} disabled={busy || adding || !!clip || !!prep || images.length >= LIMITS.images} aria-label="Add a picture">
            <ImageIcon /> <span>{adding ? "Adding…" : "Picture"}</span>
          </button>
          {VIDEO_ENABLED && (
            <>
              <input ref={videoRef} type="file" accept="video/*" hidden onChange={onVideo} />
              <button type="button" className="fd-icon-btn wide" onClick={() => videoRef.current?.click()} disabled={busy || adding || !!prep || !!clip || images.length > 0} aria-label="Add a video">
                <VideoIcon /> <span>{prep ? "Preparing…" : "Video"}</span>
              </button>
            </>
          )}
          <span className="fd-spacer" />
          <span className={`fd-count ${left < 100 ? "warn" : ""}`}>{left}</span>
          <button type="button" className="fd-btn primary" onClick={() => submit()} disabled={busy || !!prep}>
            {busy ? (upPct !== null ? `Uploading ${Math.round(upPct * 100)}%` : "Posting…") : "Post"}
          </button>
        </div>
      </div>
    </div>,
    document.body
    )}
    {askHandle && (
        <HandleDialog
          user={user}
          onClose={() => setAskHandle(false)}
          onDone={() => {
            mine.refresh();
            setAskHandle(false);
            setTimeout(() => submit(true), 0);
          }}
        />
    )}
    </>
  );
}