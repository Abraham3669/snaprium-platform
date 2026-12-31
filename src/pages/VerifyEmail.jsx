// src/pages/VerifyEmail.jsx  -  full-screen "Verify your email" page. It holds the person here until the link is opened.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { signOut } from "firebase/auth";
import { auth } from "../lib/firebase";
import { useAuth } from "../context/AuthContext";
import { friendlyAuthError, resendToCurrentUser, verifyCooldownLeft } from "../lib/emailAuth";
import "../styles/auth-email.css";

const POLL_MS = 3000;
const SHOW_CHECK_LINK_MS = 30000; // the "check again" link only appears after the email has had time to arrive

export default function VerifyEmail({ email, onVerified }) {
  const navigate = useNavigate();
  const { recheckAuth } = useAuth();
  const [cooldown, setCooldown] = useState(() => verifyCooldownLeft());
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [showCheck, setShowCheck] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const busy = useRef(false);
  const done = useRef(false);

  // Looks at Firebase for the latest state. When the email is confirmed, refreshes the session and lets the app in.
  const check = useCallback(
    async (manual) => {
      const u = auth.currentUser;
      if (!u || done.current || busy.current) return;
      busy.current = true;
      if (manual) {
        setChecking(true);
        setMsg("");
        setError("");
      }
      try {
        await u.reload();
        if (u.emailVerified) {
          done.current = true;
          try {
            await u.getIdToken(true); // so the server rules see the verified email
          } catch (e) {
            done.current = false;
            throw e;
          }
          recheckAuth(); // the app now loads the profile and signs them in
          onVerified(u.uid);
          return;
        }
        if (manual) setMsg("Not confirmed yet. Open the link in your email, then come back to this page.");
      } catch (err) {
        if (manual) setError(friendlyAuthError(err));
      } finally {
        busy.current = false;
        if (manual) setChecking(false);
      }
    },
    [onVerified, recheckAuth]
  );

  // Checks every few seconds, and the moment they come back to this tab or window.
  useEffect(() => {
    check(false);
    const t = setInterval(() => check(false), POLL_MS);
    const onBack = () => {
      if (document.visibilityState === "visible") check(false);
    };
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
    };
  }, [check]);

  useEffect(() => {
    const t = setTimeout(() => setShowCheck(true), SHOW_CHECK_LINK_MS);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const resend = async () => {
    if (sending || cooldown > 0) return;
    setSending(true);
    setMsg("");
    setError("");
    try {
      await resendToCurrentUser();
      setCooldown(verifyCooldownLeft());
      setMsg("Verification email sent. Check your inbox and spam folder.");
    } catch (err) {
      console.error("[verify] resend", err?.code, err?.message);
      setError(friendlyAuthError(err));
    } finally {
      setSending(false);
    }
  };

  const wrongEmail = async () => {
    try {
      await signOut(auth);
    } catch {
      /* ignore */
    }
    navigate("/signup", { replace: true });
  };

  const logOut = async () => {
    try {
      await signOut(auth);
    } catch {
      /* ignore */
    }
    navigate("/login", { replace: true });
  };

  return (
    <div className="auth-container">
      <div className="em-card">
        <div className="em-mail-icon" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <path d="M3 7l9 6 9-6" />
          </svg>
        </div>
        <h1 className="em-title big">Verify your email</h1>
        <p>
          We sent a link to <strong className="em-email">{email}</strong>. Open it to activate your account. This page
          continues on its own once you do.
        </p>
        <p className="em-hint">Can't find it? Check your spam or promotions folder.</p>

        <p className="em-waiting" role="status" aria-live="polite">
          <span className="em-spin" aria-hidden="true" />
          Waiting for you to confirm…
        </p>

        {error && <p className="error-message" role="alert">{error}</p>}
        {msg && <p className="em-info">{msg}</p>}

        <button type="button" className="em-secondary" onClick={resend} disabled={sending || cooldown > 0}>
          {sending ? "Sending…" : cooldown > 0 ? `Resend in ${cooldown}s` : "Resend email"}
        </button>

        {showCheck && (
          <button type="button" className="em-link small" onClick={() => check(true)} disabled={checking}>
            {checking ? "Checking…" : "Already confirmed? Check again"}
          </button>
        )}

        <button type="button" className="em-link" onClick={wrongEmail}>Wrong email? Sign up again</button>
        <button type="button" className="em-link" onClick={logOut}>Log out</button>
      </div>
    </div>
  );
}