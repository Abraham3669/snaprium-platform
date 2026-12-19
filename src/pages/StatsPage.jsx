// src/pages/StatsPage.jsx  -  your numbers: totals, best post, and every post's views / Sparks / replies (/stats)
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { fetchPostsBy, countFollowers } from "../lib/feed";
import { kindLabel } from "../lib/topics";
import { timeAgo } from "../lib/feedRank";
import { stripMarkdown } from "../lib/richText";
import { clampText } from "../lib/linkify";
import { BackIcon } from "../components/feed/Icons";
import { FeedSkeleton } from "./FeedHome";
import "../styles/feed.css";

const SORTS = [
  ["new", "Newest"],
  ["views", "Most viewed"],
  ["sparks", "Most Sparked"],
  ["replies", "Most replies"],
];

const n = (v) => Number(v) || 0;
const fmt = (v) => n(v).toLocaleString();
const created = (p) => p.createdAt?.toMillis?.() || 0;

// Reads all of your posts, 30 at a time (up to 300).
async function loadAll(uid) {
  let all = [];
  let cursor = null;
  for (let i = 0; i < 10; i += 1) {
    const r = await fetchPostsBy(uid, 30, cursor);
    all = all.concat(r.posts);
    if (r.done || !r.cursor) break;
    cursor = r.cursor;
  }
  return all;
}

function Inner({ uid }) {
  const navigate = useNavigate();
  const [posts, setPosts] = useState(undefined); // undefined = loading, null = could not load
  const [followers, setFollowers] = useState(null);
  const [sort, setSort] = useState("new");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let off = false;
    setPosts(undefined);
    loadAll(uid)
      .then((l) => !off && setPosts(l))
      .catch(() => !off && setPosts(null));
    countFollowers(uid).then((c) => !off && setFollowers(c));
    return () => {
      off = true;
    };
  }, [uid, attempt]);

  const totals = useMemo(() => {
    const list = posts || [];
    const views = list.reduce((s, p) => s + n(p.viewCount), 0);
    const sparks = list.reduce((s, p) => s + n(p.sparkCount), 0);
    const replies = list.reduce((s, p) => s + n(p.replyCount), 0);
    const best = list.reduce((b, p) => (n(p.viewCount) > n(b?.viewCount) ? p : b), null);
    return {
      count: list.length,
      views,
      sparks,
      replies,
      best: best && n(best.viewCount) > 0 ? best : null,
      avgViews: list.length ? Math.round(views / list.length) : 0,
      engagement: views > 0 ? (((sparks + replies) / views) * 100).toFixed(1) : null,
    };
  }, [posts]);

  const sorted = useMemo(() => {
    const list = [...(posts || [])];
    if (sort === "views") list.sort((a, b) => n(b.viewCount) - n(a.viewCount) || created(b) - created(a));
    else if (sort === "sparks") list.sort((a, b) => n(b.sparkCount) - n(a.sparkCount) || created(b) - created(a));
    else if (sort === "replies") list.sort((a, b) => n(b.replyCount) - n(a.replyCount) || created(b) - created(a));
    else list.sort((a, b) => created(b) - created(a));
    return list;
  }, [posts, sort]);

  const back = () => (window.history.length > 1 ? navigate(-1) : navigate("/"));
  const preview = (p) => clampText(stripMarkdown(p.text || "").replace(/\s+/g, " ").trim(), 90) || (p.media?.length ? "Picture or video post" : "Post");

  return (
    <div className="fd-page single st-page">
      <div className="fd-main">
        <button type="button" className="fd-back" onClick={back}><BackIcon /> Back</button>
        <div className="st-body">
          <h1 className="st-title">Your stats</h1>
          <p className="fd-muted">See how your posts are doing.</p>

          {posts === undefined && <p className="fd-end">Loading…</p>}

          {posts === null && (
            <div className="fd-empty">
              <strong>Couldn't load your stats</strong>
              <p>Check your connection and try again.</p>
              <button type="button" className="fd-btn primary" onClick={() => setAttempt((a) => a + 1)}>Try again</button>
            </div>
          )}

          {posts && posts.length === 0 && (
            <div className="fd-empty">
              <strong>No posts yet</strong>
              <p>Your numbers show up here after your first post.</p>
              <button type="button" className="fd-btn primary" onClick={() => navigate("/")}>Go to the feed</button>
            </div>
          )}

          {posts && posts.length > 0 && (
            <>
              <div className="st-grid">
                <div className="st-card"><span>Posts</span><strong>{fmt(totals.count)}</strong></div>
                <div className="st-card"><span>Views</span><strong>{fmt(totals.views)}</strong></div>
                <div className="st-card"><span>Sparks</span><strong>{fmt(totals.sparks)}</strong></div>
                <div className="st-card"><span>Replies</span><strong>{fmt(totals.replies)}</strong></div>
                <div className="st-card"><span>Followers</span><strong>{followers === null ? "–" : fmt(followers)}</strong></div>
              </div>

              <div className="st-panel">
                <h2 className="fd-h2 st-h2">Insights</h2>
                <div className="st-insights">
                  <div><span>Average views per post</span><strong>{fmt(totals.avgViews)}</strong></div>
                  <div><span>Engagement (Sparks + replies per view)</span><strong>{totals.engagement === null ? "–" : `${totals.engagement}%`}</strong></div>
                </div>
                {totals.best && (
                  <button type="button" className="st-best" onClick={() => navigate(`/post/${totals.best.id}`)}>
                    <span className="st-best-label">Most viewed post</span>
                    <span className="st-best-text">{preview(totals.best)}</span>
                    <span className="fd-meta">{fmt(totals.best.viewCount)} views · {fmt(totals.best.sparkCount)} Sparks · {fmt(totals.best.replyCount)} replies</span>
                  </button>
                )}
              </div>

              <h2 className="fd-h2 st-h2">Your posts</h2>
              <div className="st-sorts" role="tablist" aria-label="Sort posts">
                {SORTS.map(([id, label]) => (
                  <button key={id} type="button" role="tab" aria-selected={sort === id} className={`fd-chip small ${sort === id ? "on" : ""}`} onClick={() => setSort(id)}>
                    {label}
                  </button>
                ))}
              </div>

              <ul className="st-list">
                {sorted.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="st-row" onClick={() => navigate(`/post/${p.id}`)}>
                      <span className="st-row-text">{preview(p)}</span>
                      <span className="fd-meta">{kindLabel(p.kind) ? `${kindLabel(p.kind)} · ` : ""}{timeAgo(p.createdAt)}</span>
                      <span className="st-row-nums">
                        <span><strong>{fmt(p.viewCount)}</strong> views</span>
                        <span><strong>{fmt(p.sparkCount)}</strong> Sparks</span>
                        <span><strong>{fmt(p.replyCount)}</strong> replies</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {posts.length >= 300 && <p className="fd-end">Showing your 300 newest posts.</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function StatsPage() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  if (loading && !user) return <FeedSkeleton />;
  if (!user) {
    return (
      <div className="fd-page single">
        <div className="fd-main">
          <div className="fd-empty">
            <strong>Sign in to see your stats</strong>
            <p>Your numbers are only visible to you.</p>
            <button type="button" className="fd-btn primary" onClick={() => navigate("/login")}>Sign in</button>
          </div>
        </div>
      </div>
    );
  }
  return <Inner uid={user.uid} />;
}