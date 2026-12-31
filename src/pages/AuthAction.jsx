// src/pages/AuthAction.jsx  -  the page Firebase email links open (confirm email, reset password).
import React, { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { applyActionCode, confirmPasswordReset, verifyPasswordResetCode } from "firebase/auth";
import { auth } from "../lib/firebase";
import { MIN_PASSWORD } from "../lib/emailAuth";
import "../styles/auth-email.css";

const MESSAGES = {
  "auth/expired-action-code": "This link has expired. Log in and we'll send you a new one.",
  "auth/invalid-action-code":
    "This link is no longer valid. It may have been used already. If you already confirmed your email, just log in.",
  "auth/user-disabled": "This account has been disabled. Contact support if you think this is a mistake.",
  "auth/user-not-found": "We couldn't find this account anymore.",
  "auth/weak-password": `Choose a stronger password (at least ${MIN_PASSWORD} characters).`,
  "auth/network-request-failed": "No connection. Check your internet and try again.",
};
const msg = (err) => MESSAGES[err?.code] || "Something went wrong. Please try again.";

function Shell({ children }) {
  const navigate = useNavigate();
  return (
    <div className="auth-container">
      <button type="button" className="auth-home-link" onClick={() => navigate("/")}>← Home</button>
      {children}
    </div>
  );
}

function Failed({ text }) {
  return (
    <Shell>
      <h1>Link problem</h1>
      <p>{text}</p>
      <p className="em-switch"><Link to="/login">Go to log in</Link></p>
    </Shell>
  );
}

function ConfirmEmail({ code }) {
  const navigate = useNavigate();
  const [state, setState] = useState("ready"); // ready | working | done
  const [error, setError] = useState("");

  const confirm = async () => {
    if (state === "working") return;
    setState("working");
    setError("");
    try {
      await applyActionCode(auth, code);

      // Wait until Firebase has restored any saved session in this browser.
      try {
        if (typeof auth.authStateReady === "function") await auth.authStateReady();
      } catch {
        /* ignore */
      }

      const u = auth.currentUser;
      if (u) {
        // Same browser as the sign-up: refresh the account so it says "verified", then restart the app
        // on the home page so it starts with the fresh signed-in state.
        try {
          await u.reload();
          await u.getIdToken(true);
        } catch {
          /* ignore */
        }
        window.location.replace("/?verified=1");
        return;
      }

      // A different browser (for example the one the mail app opened): there is no session to continue.
      setState("done");
    } catch (err) {
      console.error("[auth-action] verify", err?.code, err?.message);
      setError(msg(err));
      setState("ready");
    }
  };

  if (state === "done") {
    return (
      <Shell>
        <h1>Email confirmed</h1>
        <p>Your email is verified. You can log in now.</p>
        <button type="button" className="em-submit" onClick={() => navigate("/login", { replace: true })}>Log in</button>
      </Shell>
    );
  }
  return (
    <Shell>
      <h1>Confirm your email</h1>
      <p>Tap the button to finish creating your Snaprium account.</p>
      {error && <p className="error-message" role="alert">{error}</p>}
      <button type="button" className="em-submit" onClick={confirm} disabled={state === "working"}>
        {state === "working" ? "Confirming…" : "Confirm my email"}
      </button>
      {error && <p className="em-switch"><Link to="/login">Go to log in</Link></p>}
    </Shell>
  );
}

function ResetPassword({ code }) {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [checking, setChecking] = useState(true);
  const [bad, setBad] = useState("");
  const [password, setPassword] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    let off = false;
    verifyPasswordResetCode(auth, code)
      .then((e) => !off && setEmail(e))
      .catch((err) => !off && setBad(msg(err)))
      .finally(() => !off && setChecking(false));
    return () => {
      off = true;
    };
  }, [code]);

  const submit = async (e) => {
    e.preventDefault();
    if (working) return;
    if (password.length < MIN_PASSWORD) {
      setError(`Use at least ${MIN_PASSWORD} characters for your password.`);
      return;
    }
    setWorking(true);
    setError("");
    try {
      await confirmPasswordReset(auth, code, password);
      setDone(true);
    } catch (err) {
      console.error("[auth-action] reset", err?.code, err?.message);
      setError(msg(err));
    } finally {
      setWorking(false);
    }
  };

  if (checking) return <Shell><p>One moment…</p></Shell>;
  if (bad) return <Failed text={bad} />;
  if (done) {
    return (
      <Shell>
        <h1>Password updated</h1>
        <p>You can log in with your new password now.</p>
        <button type="button" className="em-submit" onClick={() => navigate("/login", { replace: true })}>Log in</button>
      </Shell>
    );
  }
  return (
    <Shell>
      <h1>Choose a new password</h1>
      <p>For {email}</p>
      <form className="em-form" onSubmit={submit} noValidate>
        <div className="em-field">
          <label className="em-label" htmlFor="aa-pw">New password</label>
          <input
            id="aa-pw"
            className="em-input"
            type="password"
            autoComplete="new-password"
            autoCapitalize="none"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={working}
          />
          <span className="em-hint">At least {MIN_PASSWORD} characters.</span>
        </div>
        {error && <p className="error-message" role="alert">{error}</p>}
        <button type="submit" className="em-submit" disabled={working}>{working ? "Saving…" : "Save password"}</button>
      </form>
    </Shell>
  );
}

export default function AuthAction() {
  const [params] = useSearchParams();
  const mode = params.get("mode");
  const code = params.get("oobCode");

  if (!code) return <Failed text="This link is incomplete. Open it again from your email." />;
  if (mode === "verifyEmail") return <ConfirmEmail code={code} />;
  if (mode === "resetPassword") return <ResetPassword code={code} />;
  return <Failed text="This link isn't supported. Log in to continue." />;
}