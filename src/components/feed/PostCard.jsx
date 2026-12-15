// src/components/feed/PostCard.jsx
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import { Capacitor } from "@capacitor/core";
import Avatar from "./Avatar";
import { CloseIcon, ReplyIcon, SaveIcon, ShareIcon, SparkIcon } from "./Icons";
import { useFeed } from "./FeedContext";
import { kindLabel, topicLabel } from "../../lib/topics";
import { timeAgo } from "../../lib/feedRank";
import { deletePost, markSeen, recordView, hasViewed, noteViews, knownViews } from "../../lib/feed";
import { formatDuration } from "../../lib/video";
import { clampText, needsClamp } from "../../lib/linkify";
import RichText, { closeMarkers, stripMarkdown } from "../../lib/richText";

const SITE = "https://snaprium.com";

// View counts: only the author of a post sees how many views it has (like Medium). Views are still counted for
// everyone in the background, so the author's number stays right. To show the number to every reader again,
// change this to true. Nothing else needs to change.
const SHOW_VIEWS_TO_EVERYONE = false;

// Phones are narrow: the buttons in the action row get a tighter fit there so the views fit beside them.
function useNarrow(q = "(max-width: 600px)") {
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia(q).matches);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;
    const m = window.matchMedia(q);
    const on = () => setNarrow(m.matches);
    on();
    if (m.addEventListener) m.addEventListener("change", on);
    else m.addListener(on);
    return () => {
      if (m.removeEventListener) m.removeEventListener("change", on);
      else m.removeListener(on);
    };
  }, []);
  return narrow;
}

// 1,234 -> 1.2K   1,500,000 -> 1.5M
function shortCount(n) {
  if (n < 1000) return String(n);
  if (n < 1000000) return `${(n / 1000).toFixed(n < 10000 ? 1 : 0).replace(/\.0$/, "")}K`;
  return `${(n / 1000000).toFixed(n < 10000000 ? 1 : 0).replace(/\.0$/, "")}M`;
}

const PlayIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l13-7.5z" /></svg>
);

// A short video: shows its cover picture with a play button, and loads the file only when someone taps it
// (so scrolling past a video costs nothing). Plays inline on iPhone and in every browser.
// The video box has the video's own shape and a capped height (see .fd-vpost in feed.css), like on X: a tall phone
// video is a compact portrait box that fits the screen, a wide one fills the card. Nothing is stretched or cropped.
function VideoPlayer({ m }) {
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const vref = useRef(null);
  const ratio = Math.min(2.4, Math.max(0.56, m.w && m.h ? m.w / m.h : 16 / 9));
  const shape = { "--r": String(ratio) };

  useEffect(() => {
    const v = vref.current;
    if (!playing || !v) return;
    const p = v.play();
    if (p && p.catch) {
      p.catch(() => {
        // some browsers only allow sound after a tap on the video itself: start it muted, the controls bring the sound back
        v.muted = true;
        const q = v.play();
        if (q && q.catch) q.catch(() => {});
      });
    }
  }, [playing]);

  if (failed) {
    return (
      <div className="fd-video fd-vpost" style={shape}>
        {m.poster && <img className="fd-video-poster" src={m.poster} alt="" />}
        <p className="fd-video-failed">This video can't be played on this device.</p>
      </div>
    );
  }
  return (
    <div className="fd-video fd-vpost" style={shape}>
      {playing ? (
        <video
          ref={vref}
          src={m.url}
          poster={m.poster}
          controls
          playsInline
          preload="auto"
          onError={() => setFailed(true)}
          onPlay={(e) => {
            // only one video plays at a time
            document.querySelectorAll(".fd-video video").forEach((x) => {
              if (x !== e.currentTarget) x.pause();
            });
          }}
        />
      ) : (
        <button type="button" className="fd-video-play" aria-label="Play video" onClick={() => setPlaying(true)}>
          {m.poster && <img src={m.poster} alt="" />}
          <span className="fd-video-btn"><PlayIcon /></span>
          {m.dur > 0 && <span className="fd-vbadge">{formatDuration(m.dur)}</span>}
        </button>
      )}
    </div>
  );
}
const CLAMP = 240; // characters shown before "Show more"
const CLAMP_LINES = 5; // ...or this many lines, whichever comes first

function Lightbox({ src, onClose }) {
  useEffect(() => {
    const k = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return createPortal(
    <div className="fd-lightbox" role="dialog" aria-modal="true" onClick={onClose}>
      <button type="button" className="fd-lightbox-x" aria-label="Close" onClick={onClose}><CloseIcon /></button>
      <img src={src} alt="" onClick={(e) => e.stopPropagation()} />
    </div>,
    document.body
  );
}

function DeleteDialog({ onCancel, onConfirm }) {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const k = (e) => e.key === "Escape" && !busy && onCancel();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [busy, onCancel]);
  return createPortal(
    <div className="fd-modal-back center" onClick={busy ? undefined : onCancel}>
      <div className="fd-dialog" role="alertdialog" aria-modal="true" aria-labelledby="fd-del-title" onClick={(e) => e.stopPropagation()}>
        <h3 id="fd-del-title">Delete this post?</h3>
        <p>It will be removed for everyone, together with its replies. This can't be undone.</p>
        <div className="fd-dialog-actions">
          <button type="button" className="fd-btn" onClick={onCancel} disabled={busy}>Cancel</button>
          <button
            type="button"
            className="fd-btn danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onConfirm();
              setBusy(false);
            }}
          >
            {busy ? "Deleting…" : "Delete"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * One post.
 *   post       the post document
 *   profile    { displayName, photoURL } current name and photo of the author (optional, falls back to the stored name)
 *   expanded   post page: full text, no "open" click, counters follow the live post
 *   onRemoved  called after the post was deleted or hidden so the list can drop it
 */
export default function PostCard({ post, profile, expanded = false, onRemoved, trackSeen = false }) {
  const feed = useFeed();
  const navigate = useNavigate();
  const narrow = useNarrow();
  const tiny = useNarrow("(max-width: 380px)"); // small phones: big counts lose the word "views" so the row never squeezes
  const ref = useRef(null);
  const [menu, setMenu] = useState(false);
  const [more, setMore] = useState(false);
  const [zoom, setZoom] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const mine = post.uid === feed.me;
  const name = profile?.displayName || post.authorName || "Member";
  const photo = profile?.photoURL || "";
  const isSparked = feed.sparked.has(post.id);
  const sparks = Math.max(0, (post.sparkCount || 0) + (expanded ? 0 : feed.delta[post.id] || 0));
  // Views: what the post says, but never less than 1 for a signed-in person looking at it (their own view is counted)
  const views = Math.max(post.viewCount || 0, knownViews(post.id), feed.me ? 1 : 0);
  useEffect(() => {
    noteViews(post.id, post.viewCount || 0);
  }, [post.id, post.viewCount]);
  const isSaved = feed.saved.ids.has(post.id);
  const isFollowing = feed.following.has(post.uid);
  const long = !expanded && needsClamp(post.text, CLAMP, CLAMP_LINES);
  // closeMarkers shuts any **, ~~, ` or ``` that the cut-off left open, so "Show more" never shows broken formatting
  const text = long && !more ? closeMarkers(clampText(post.text, CLAMP, CLAMP_LINES)) : post.text;
  const open = () => navigate(`/post/${post.id}`);
  // Tapping anywhere on the card (not on a button, menu or picture) opens the post with its replies, like Twitter.
  const openFromCard = (e) => {
    if (e.target.closest("button, a, textarea, input, video, .fd-menu, .fd-confirm")) return;
    if (window.getSelection && String(window.getSelection()).length > 0) return; // they were selecting text
    open();
  };
  // Reply: on the feed it opens the post with the reply box ready to type in; on the post page it jumps to the box.
  const goReply = () => {
    if (!expanded) return navigate(`/post/${post.id}?reply=1`);
    if (feed.guest) return feed.requireAuth("reply");
    const box = document.querySelector(".fd-main > .fd-replybox textarea");
    box?.scrollIntoView({ behavior: "smooth", block: "center" });
    box?.focus({ preventScroll: true });
  };
  const openAuthor = () => navigate(mine ? "/profile" : `/u/${post.uid}`);

  // "Seen": it was on screen for a moment. Next refresh it sinks, so the feed keeps feeling new.
  useEffect(() => {
    if (!trackSeen || !ref.current || typeof IntersectionObserver === "undefined") return undefined;
    let timer = 0;
    let since = 0; // when it came on screen
    const DWELL = 250; // ms on screen that count as "seen" (a quick scroll past still counts)
    const done = () => {
      clearTimeout(timer);
      since = 0;
      markSeen([post.id]);
    };
    const io = new IntersectionObserver(
      ([e]) => {
        const on = e.isIntersecting && e.intersectionRect && e.intersectionRect.height >= 80;
        if (on) {
          if (!since) {
            since = Date.now();
            timer = setTimeout(done, DWELL);
          }
        } else if (since) {
          // it left the screen: seen if it was there long enough (the timer may not have fired yet)
          if (Date.now() - since >= DWELL) done();
          else {
            clearTimeout(timer);
            since = 0;
          }
        }
      },
      { threshold: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1] }
    );
    io.observe(ref.current);
    return () => {
      clearTimeout(timer);
      io.disconnect();
    };
  }, [trackSeen, post.id]);

  // A view: a signed-in person had the post on screen for a second (or opened it). Each person counts once per post.
  useEffect(() => {
    if (!feed.me || post._local || !post.id) return undefined;
    if (hasViewed(feed.me, post.id)) return undefined;
    let timer = 0;
    if (expanded) {
      timer = setTimeout(() => recordView(feed.me, post.id), 1000);
      return () => clearTimeout(timer);
    }
    if (!ref.current || typeof IntersectionObserver === "undefined") return undefined;
    const io = new IntersectionObserver(
      ([e]) => {
        const need = Math.min(120, (e.boundingClientRect?.height || 0) * 0.6);
        const on = e.isIntersecting && e.intersectionRect && e.intersectionRect.height >= need;
        if (on) {
          if (!timer) timer = setTimeout(() => recordView(feed.me, post.id), 1000);
        } else if (timer) {
          clearTimeout(timer);
          timer = 0;
        }
      },
      { threshold: [0, 0.25, 0.5, 0.75, 1] }
    );
    io.observe(ref.current);
    return () => {
      clearTimeout(timer);
      io.disconnect();
    };
  }, [feed.me, post.id, post._local, expanded]);

  useEffect(() => {
    if (!menu) return undefined;
    const close = (e) => {
      if (!e.target.closest?.(".fd-menu-wrap")) setMenu(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [menu]);

  const share = async () => {
    const url = `${SITE}/post/${post.id}`;
    try {
      if (navigator.share && (Capacitor.isNativePlatform() || /Mobi|Android/i.test(navigator.userAgent))) {
        await navigator.share({ title: "Snaprium", text: stripMarkdown(post.text).slice(0, 100), url });
        return;
      }
      await navigator.clipboard.writeText(url);
      toast.success("Link copied");
    } catch (err) {
      if (err?.name !== "AbortError") toast.error("Could not share");
    }
  };

  const remove = async () => {
    try {
      await deletePost(post.id, post.media);
      setConfirmDelete(false);
      toast.success("Post deleted");
      onRemoved?.(post.id);
    } catch {
      toast.error("Could not delete. Please try again.");
    }
  };

  const hide = async () => {
    setMenu(false);
    try {
      await feed.prefs.hidePost(post.id);
      toast.info("Post hidden. You won't see it again.");
      onRemoved?.(post.id);
    } catch {
      toast.error("Could not hide. Please try again.");
    }
  };

  // phones: slimmer buttons that never break their label onto two lines
  const tight = narrow ? { padding: "8px 8px", gap: 4, whiteSpace: "nowrap" } : undefined;
  const waiting = post.kind === "question" && !post.answered;
  const media = Array.isArray(post.media) ? post.media : [];

  return (
    <article
      className={`fd-card ${expanded ? "expanded" : "openable"}`}
      ref={ref}
      aria-label={`Post by ${name}`}
      onClick={expanded ? undefined : openFromCard}
    >
      <div className="fd-card-row">
      <Avatar name={name} photo={photo} size={42} onClick={openAuthor} />
      <div className="fd-card-col">
      <header className="fd-card-head">
        <div className="fd-who">
          <button type="button" className="fd-name" onClick={openAuthor}>{name}</button>
          <span className="fd-meta">
            {profile?.handle ? `@${profile.handle} · ` : ""}{timeAgo(post.createdAt)}
            {post._local ? " · posting…" : ""}
          </span>
        </div>
        {!mine && !isFollowing && (
          <button type="button" className="fd-follow" onClick={() => feed.toggleFollow(post.uid)}>Follow</button>
        )}
        {feed.me && (
          <span className="fd-menu-wrap">
            <button type="button" className="fd-icon-btn" aria-label="More options" aria-expanded={menu} onClick={() => setMenu((v) => !v)}>
              <span className="fd-dots" aria-hidden="true"><i /><i /><i /></span>
            </button>
            {menu && (
              <div className="fd-menu" role="menu">
                {mine ? (
                  <button type="button" role="menuitem" className="danger" onClick={() => { setMenu(false); setConfirmDelete(true); }}>Delete post</button>
                ) : (
                  <>
                    {isFollowing && <button type="button" role="menuitem" onClick={() => { setMenu(false); feed.toggleFollow(post.uid); }}>Unfollow {name}</button>}
                    <button type="button" role="menuitem" onClick={hide}>Hide this post</button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenu(false);
                        feed.openReport({ kind: "post", contentId: post.id, contentUid: post.uid, contentName: name, preview: stripMarkdown(post.text) });
                      }}
                    >
                      Report
                    </button>
                    <button type="button" role="menuitem" className="danger" onClick={() => { setMenu(false); feed.openBlock({ uid: post.uid, name, photo }); }}>
                      Block {name}
                    </button>
                  </>
                )}
              </div>
            )}
          </span>
        )}
      </header>

      <div className="fd-tags">
        {kindLabel(post.kind) && <span className={`fd-kind k-${post.kind}`}>{kindLabel(post.kind)}</span>}
        {(post.topics || []).map((t) => (
          <span key={t} className="fd-topic">{topicLabel(t)}</span>
        ))}
        {waiting && <span className="fd-waiting">Waiting for an answer</span>}
        {post.kind === "question" && post.answered && <span className="fd-answered">Answered</span>}
      </div>

      <div className="fd-body">
        {text && <div className="fd-text fd-rich"><RichText text={text} /></div>}
        {long && (
          <button type="button" className="fd-more" onClick={() => setMore((v) => !v)}>
            {more ? "Show less" : "Show more"}
          </button>
        )}
        {media.length > 0 && media[0].type === "video" && <VideoPlayer m={media[0]} />}
        {media.length > 0 && media[0].type !== "video" && (
          <div className={`fd-media n${media.length}`}>
            {media.map((m, i) => (
              <button
                type="button"
                key={i}
                className={`fd-media-item ${m.w && m.h ? "" : "noratio"}`}
                style={media.length === 1 && m.w && m.h ? { aspectRatio: String(Math.min(2.4, Math.max(0.75, m.w / m.h))) } : undefined}
                onClick={() => setZoom(m.url)}
                aria-label="View picture"
              >
                <img src={m.url} alt="" loading="lazy" />
              </button>
            ))}
          </div>
        )}
      </div>

      {confirmDelete && <DeleteDialog onCancel={() => setConfirmDelete(false)} onConfirm={remove} />}

      <footer className="fd-actions">
        <button
          type="button"
          className={`fd-act spark ${isSparked ? "on" : ""}`}
          aria-pressed={isSparked}
          aria-label="Spark: this was helpful"
          title="Spark: this was helpful"
          onClick={() => feed.toggleSpark(post)}
          style={tight}
        >
          <SparkIcon filled={isSparked} />
          <span>Spark</span>
          {sparks > 0 && <span>{sparks}</span>}
        </button>
        <button type="button" className="fd-act" aria-label={`Replies: ${post.replyCount || 0}`} onClick={goReply} style={tight}>
          <ReplyIcon />
          <span>{post.replyCount > 0 ? post.replyCount : post.kind === "question" ? "Answer" : "Reply"}</span>
        </button>
        {(mine || SHOW_VIEWS_TO_EVERYONE) && views > 0 && (
          <span
            className="fd-views"
            title={`${views.toLocaleString()} view${views === 1 ? "" : "s"}`}
            style={{ display: "inline-flex", alignItems: "center", fontSize: narrow ? "0.8rem" : "0.88rem", fontWeight: 700, color: "var(--text-secondary)", whiteSpace: "nowrap", padding: narrow ? "8px 4px" : "8px 10px" }}
          >
            {tiny && views >= 100 ? (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
                {shortCount(views)}
              </span>
            ) : (
              <>{shortCount(views)} {views === 1 ? "view" : "views"}</>
            )}
          </span>
        )}
        <span className="fd-spacer" />
        <button type="button" className={`fd-act icon ${isSaved ? "on" : ""}`} aria-pressed={isSaved} aria-label="Save" onClick={() => feed.toggleSave(post.id)} style={narrow ? { padding: 6 } : undefined}>
          <SaveIcon filled={isSaved} />
        </button>
        <button type="button" className="fd-act icon" aria-label="Share" onClick={share} style={narrow ? { padding: 6 } : undefined}>
          <ShareIcon />
        </button>
      </footer>
      </div>
      </div>
      {zoom && <Lightbox src={zoom} onClose={() => setZoom("")} />}
    </article>
  );
}