// src/lib/emailAuth.js  -  email + password helpers for Firebase Auth (pure JS, no JSX).
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  updateProfile,
  signOut,
} from "firebase/auth";
import { auth } from "./firebase";

// Always the real website, so it also works from the iPhone app (whose own address is not an authorized domain).
const ACTION = { url: "https://snaprium.com/login" }; // password reset: back to the login page
const VERIFY_ACTION = { url: "https://snaprium.com/?verified=1" }; // email confirmed: straight into the app
const MAIL_API = "https://snaprium.com/api/daily-room"; // the same route that already carries the push actions

export const MIN_PASSWORD = 8;
export const COOLDOWN_S = 60;
const SENT_KEY = "snaprium_verifyMailSentAt";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const cleanEmail = (v) => String(v || "").trim().toLowerCase();
export const cleanName = (v) => String(v || "").replace(/\s+/g, " ").trim();
export const isValidEmail = (v) => EMAIL_RE.test(cleanEmail(v));

// A password account whose email link has not been opened yet. Google and Apple accounts are never in this state.
// It always looks at the real Firebase account, so it does not depend on what other app code keeps about the user.
export function needsVerification(u) {
  if (!u) return false;
  const real = auth.currentUser && auth.currentUser.uid === u.uid ? auth.currentUser : u;
  if (real.emailVerified) return false;
  return (real.providerData || []).some((p) => p.providerId === "password");
}

// Remembers when the last verification email went out, so the resend button cools down even after a refresh.
export function markVerifyMailSent() {
  try {
    sessionStorage.setItem(SENT_KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
}
function clearVerifyMailMark() {
  try {
    sessionStorage.removeItem(SENT_KEY);
  } catch {
    /* ignore */
  }
}
export function verifyCooldownLeft() {
  try {
    const t = Number(sessionStorage.getItem(SENT_KEY) || 0);
    if (!t) return 0;
    const left = COOLDOWN_S - Math.floor((Date.now() - t) / 1000);
    return left > 0 ? left : 0;
  } catch {
    return 0;
  }
}

const WRONG_LOGIN = "Incorrect email or password. If you signed up with Google or Apple, use that button instead.";
const MESSAGES = {
  "auth/invalid-email": "That email address doesn't look right.",
  "auth/missing-email": "Enter your email address.",
  "auth/missing-password": "Enter your password.",
  "auth/invalid-credential": WRONG_LOGIN,
  "auth/invalid-login-credentials": WRONG_LOGIN,
  "auth/wrong-password": WRONG_LOGIN,
  "auth/user-not-found": WRONG_LOGIN,
  "auth/user-disabled": "This account has been disabled. Contact support if you think this is a mistake.",
  "auth/email-already-in-use":
    "An account with this email already exists. Log in instead, or use Google or Apple if that is how you signed up.",
  "auth/weak-password": `Choose a stronger password (at least ${MIN_PASSWORD} characters).`,
  "auth/too-many-requests": "Too many attempts. Please wait a few minutes and try again.",
  "auth/network-request-failed": "No connection. Check your internet and try again.",
  "auth/operation-not-allowed": "Email sign-in isn't available right now. Please use Google or Apple.",
  "auth/requires-recent-login": "Please log in again and try once more.",
};

export function friendlyAuthError(err) {
  return MESSAGES[err?.code] || "Something went wrong. Please try again.";
}

// Sends our own branded "Confirm your email" message. If that does not work for any reason, Firebase's own
// email goes out instead, so the person is never stuck.
async function sendVerificationMail(u) {
  try {
    const token = await u.getIdToken();
    const r = await fetch(MAIL_API, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: "mail:verify" }),
    });
    if (r.ok || r.status === 429) return; // 429 = one was sent a moment ago
    throw new Error(`status ${r.status}`);
  } catch (err) {
    console.warn("[email-auth] branded email failed, using Firebase's", err?.message);
    await sendEmailVerification(u, VERIFY_ACTION);
  }
}

// Creates the account and sends the verification email. The person stays signed in, and the app shows the
// "Verify your email" screen until the link is opened. Returns { sent }.
export async function signUpWithEmail({ name, email, password }) {
  const cred = await createUserWithEmailAndPassword(auth, cleanEmail(email), password);
  markVerifyMailSent();
  let sent = true;
  try {
    await updateProfile(cred.user, { displayName: cleanName(name) });
    await sendVerificationMail(cred.user);
  } catch (err) {
    console.warn("[email-auth] verification email", err?.code, err?.message);
    sent = false;
    clearVerifyMailMark();
  }
  return { sent };
}

// { status: "ok", user } or { status: "unverified" } (they stay signed in and the app shows the verify screen).
export async function loginWithEmail(email, password) {
  const cred = await signInWithEmailAndPassword(auth, cleanEmail(email), password);
  const u = cred.user;
  if (needsVerification(u)) {
    try {
      await u.reload();
    } catch {
      /* ignore */
    }
    if (!u.emailVerified) return { status: "unverified" };
  }
  return { status: "ok", user: u };
}

// Sends the verification email again to whoever is signed in right now.
export async function resendToCurrentUser() {
  const u = auth.currentUser;
  if (!u) throw new Error("not signed in");
  await sendVerificationMail(u);
  markVerifyMailSent();
}

// Older helper kept so existing imports keep working: signs in, resends, signs out.
export async function resendVerification(email, password) {
  const cred = await signInWithEmailAndPassword(auth, cleanEmail(email), password);
  try {
    if (cred.user.emailVerified) return { status: "verified" };
    await sendVerificationMail(cred.user);
    markVerifyMailSent();
    return { status: "sent" };
  } finally {
    await signOut(auth);
  }
}

// Never reveals whether the email has an account.
export async function sendReset(email) {
  const e = cleanEmail(email);
  try {
    const r = await fetch(MAIL_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "mail:reset", email: e }),
    });
    if (r.ok || r.status === 429) return;
    throw new Error(`status ${r.status}`);
  } catch (err) {
    console.warn("[email-auth] branded reset email failed, using Firebase's", err?.message);
    try {
      await sendPasswordResetEmail(auth, e, ACTION);
    } catch (e2) {
      if (e2?.code === "auth/user-not-found") return;
      throw e2;
    }
  }
}