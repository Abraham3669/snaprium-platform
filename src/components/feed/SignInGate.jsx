// src/components/feed/SignInGate.jsx
// What a signed-out visitor sees when they try to do something that needs an account.
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { rememberReturn } from "../../lib/returnTo";

export const GATE_TEXT = {
  spark: "Create an account to Spark posts you find helpful and show appreciation to their authors.",
  reply: "Create an account to join discussions and exchange ideas with other learners.",
  follow: "Create an account to follow interesting people and keep up with what they share.",
  save: "Create an account to save interesting posts and revisit them anytime.",
  post: "Create an account to share your knowledge, ideas, and what you're learning.",
  ask: "Create an account to ask questions and get answers from the community.",
  default: "Create an account to participate and connect with curious people.",
};

export function useGoAuth() {
  const navigate = useNavigate();
  return (to) => {
    rememberReturn(window.location.pathname + window.location.search);
    navigate(to);
  };
}

export default function SignInGate({ action, onClose }) {
  const goAuth = useGoAuth();
  useEffect(() => {
    const k = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return createPortal(
    <div className="fd-modal-back center" onClick={onClose}>
      <div className="fd-dialog" role="dialog" aria-modal="true" aria-labelledby="fd-gate-title" onClick={(e) => e.stopPropagation()}>
        <h3 id="fd-gate-title">Join Snaprium</h3>
        <p>{GATE_TEXT[action] || GATE_TEXT.default}</p>
        <div className="fd-dialog-actions stack">
          <button type="button" className="fd-btn primary" onClick={() => goAuth("/signup")}>Create account</button>
          <button type="button" className="fd-btn" onClick={() => goAuth("/login")}>Log in</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// A compact banner for the top of the feed (phone) and the side column (computer).
export function GuestBanner({ compact = false }) {
  const goAuth = useGoAuth();
  return (
    <section className={`fd-guest ${compact ? "compact" : ""}`} aria-label="Join Snaprium">
      <h3>The social network built for learning.</h3>
      <p>Discover interesting ideas, share what you know, ask questions, and connect with curious people.</p>
      <div className="fd-guest-actions">
        <button type="button" className="fd-btn primary" onClick={() => goAuth("/signup")}>Sign up</button>
        <button type="button" className="fd-btn" onClick={() => goAuth("/login")}>Log in</button>
      </div>
    </section>
  );
}