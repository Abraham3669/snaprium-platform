// src/components/EmailAuthForm.jsx  -  email + password form used on the Log in and Sign up pages.
import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  MIN_PASSWORD,
  cleanEmail,
  cleanName,
  friendlyAuthError,
  isValidEmail,
  loginWithEmail,
  resendVerification,
  sendReset,
  signUpWithEmail,
} from "../lib/emailAuth";
import "../styles/auth-email.css";

const COOLDOWN_S = 60;

function Eye({ off }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
      {off && <path d="M3 3l18 18" />}
    </svg>
  );
}

export default function EmailAuthForm({ mode, busyRef, disabled = false, onSuccess, onStage }) {
  const isSignup = mode === "signup";
  const [view, setView] = useState("form"); // form | forgot | reset-sent | sent
  const [expanded, setExpanded] = useState(!isSignup); // sign up starts collapsed behind "Continue with email"
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [working, setWorking] = useState(false);
  const [unverified, setUnverified] = useState(false);
  const [mailFailed, setMailFailed] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (onStage) onStage(view);
  }, [view]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  // The page ignores "a user just appeared" while this is true, so a half-finished sign-up never slips into the app.
  async function run(task) {
    setWorking(true);
    if (busyRef) busyRef.current = true;
    try {
      await task();
    } catch (err) {
      console.error("[email-auth]", err?.code, err?.message);
      setError(friendlyAuthError(err));
    } finally {
      if (busyRef) busyRef.current = false;
      setWorking(false);
    }
  }

  const validate = () => {
    if (isSignup && cleanName(name).length < 2) return "Enter your name.";
    if (!isValidEmail(email)) return "Enter a valid email address.";
    if (!password) return "Enter your password.";
    if (isSignup && password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters for your password.`;
    return "";
  };

  const submit = (e) => {
    e.preventDefault();
    if (working || disabled) return;
    setError("");
    setInfo("");
    setUnverified(false);
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    run(async () => {
      if (isSignup) {
        const { sent } = await signUpWithEmail({ name, email, password });
        setMailFailed(!sent);
        setCooldown(sent ? COOLDOWN_S : 0);
        setView("sent");
      } else {
        const res = await loginWithEmail(email, password);
        if (res.status === "unverified") {
          setUnverified(true);
          return;
        }
        await onSuccess(res.user);
      }
    });
  };

  const resend = () => {
    if (working || cooldown > 0) return;
    setError("");
    setInfo("");
    run(async () => {
      const res = await resendVerification(email, password);
      if (res.status === "verified") {
        setUnverified(false);
        setInfo("Your email is verified. You can log in now.");
      } else {
        setMailFailed(false);
        setInfo("Verification email sent. Check your inbox and spam folder.");
        setCooldown(COOLDOWN_S);
      }
    });
  };

  const submitReset = (e) => {
    e.preventDefault();
    if (working) return;
    setError("");
    if (!isValidEmail(email)) {
      setError("Enter a valid email address.");
      return;
    }
    run(async () => {
      await sendReset(email);
      setView("reset-sent");
    });
  };

  const backToForm = () => {
    setError("");
    setInfo("");
    setUnverified(false);
    setView("form");
  };

  const resendLabel = cooldown > 0 ? `Resend in ${cooldown}s` : "Resend email";

  // ---- Sign up finished: tell them to check their inbox ----
  if (view === "sent") {
    return (
      <div className="em-card" role="status">
        <h2 className="em-title">Check your inbox</h2>
        <p>
          {mailFailed
            ? `Your account is created, but we couldn't send the verification email to ${cleanEmail(email)}. Tap below to try again.`
            : `We sent a verification link to ${cleanEmail(email)}. Open it, then come back and log in.`}
        </p>
        <p className="em-hint">Can't find it? Check your spam or promotions folder.</p>
        {error && <p className="error-message" role="alert">{error}</p>}
        {info && <p className="em-info">{info}</p>}
        <button type="button" className="em-secondary" onClick={resend} disabled={working || cooldown > 0}>
          {working ? "Please wait…" : resendLabel}
        </button>
        <p className="em-switch">
          <Link to="/login">Go to log in</Link>
        </p>
      </div>
    );
  }

  // ---- Forgot password: link sent ----
  if (view === "reset-sent") {
    return (
      <div className="em-card" role="status">
        <h2 className="em-title">Check your inbox</h2>
        <p>If an account exists for {cleanEmail(email)}, a reset link is on its way. It can take a minute, and may land in spam.</p>
        <button type="button" className="em-secondary" onClick={backToForm}>Back to log in</button>
      </div>
    );
  }

  // ---- Forgot password: ask for the email ----
  if (view === "forgot") {
    return (
      <form className="em-form" onSubmit={submitReset} noValidate>
        <h2 className="em-title">Reset your password</h2>
        <p className="em-hint">Enter your email and we'll send you a link to choose a new password.</p>
        <div className="em-field">
          <label className="em-label" htmlFor="em-reset-email">Email</label>
          <input
            id="em-reset-email"
            className="em-input"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={working}
          />
        </div>
        {error && <p className="error-message" role="alert">{error}</p>}
        <button type="submit" className="em-submit" disabled={working}>{working ? "Sending…" : "Send reset link"}</button>
        <button type="button" className="em-link" onClick={backToForm}>Back to log in</button>
      </form>
    );
  }

  // ---- Sign up, collapsed: one button until the person taps it ----
  if (isSignup && !expanded) {
    return (
      <>
        <div className="em-divider"><span>or</span></div>
                <button type="button" className="em-email-btn" onClick={() => setExpanded(true)} disabled={disabled}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <path d="M3 7l9 6 9-6" />
          </svg>
          <span>Continue with email</span>
        </button>
      </>
    );
  }

  // ---- Main form ----
  return (
    <>
      <div className="em-divider"><span>or</span></div>
      <form className="em-form" onSubmit={submit} noValidate>
        {isSignup && (
          <div className="em-field">
            <label className="em-label" htmlFor="em-name">Name</label>
            <input
              id="em-name"
              className="em-input"
              type="text"
              autoComplete="name"
              autoCapitalize="words"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={working || disabled}
            />
          </div>
        )}

        <div className="em-field">
          <label className="em-label" htmlFor="em-email">Email</label>
          <input
            id="em-email"
            className="em-input"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={working || disabled}
          />
        </div>

        <div className="em-field">
          <div className="em-labelrow">
            <label className="em-label" htmlFor="em-password">Password</label>
            {!isSignup && (
              <button type="button" className="em-link small" onClick={() => { setError(""); setInfo(""); setUnverified(false); setView("forgot"); }}>
                Forgot password?
              </button>
            )}
          </div>
          <div className="em-pw">
            <input
              id="em-password"
              className="em-input"
              type={showPw ? "text" : "password"}
              autoComplete={isSignup ? "new-password" : "current-password"}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={working || disabled}
            />
            <button type="button" className="em-eye" onClick={() => setShowPw((s) => !s)} aria-label={showPw ? "Hide password" : "Show password"}>
              <Eye off={showPw} />
            </button>
          </div>
          {isSignup && <span className="em-hint">At least {MIN_PASSWORD} characters.</span>}
        </div>

        {error && <p className="error-message" role="alert">{error}</p>}
        {info && <p className="em-info" role="status">{info}</p>}

        {unverified && (
          <div className="em-notice" role="status">
            <strong>Verify your email to continue</strong>
            <span>We sent a link to {cleanEmail(email)}. Open it, then log in again.</span>
            <button type="button" className="em-link small" onClick={resend} disabled={working || cooldown > 0}>
              {resendLabel === "Resend email" ? "Resend verification email" : resendLabel}
            </button>
          </div>
        )}

        <button type="submit" className="em-submit" disabled={working || disabled}>
          {working ? "Please wait…" : isSignup ? "Create account" : "Log in"}
        </button>
      </form>
    </>
  );
}