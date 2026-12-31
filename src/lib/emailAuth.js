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
const ACTION = { url: "https://snaprium.com/login" };

export const MIN_PASSWORD = 8;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const cleanEmail = (v) => String(v || "").trim().toLowerCase();
export const cleanName = (v) => String(v || "").replace(/\s+/g, " ").trim();
export const isValidEmail = (v) => EMAIL_RE.test(cleanEmail(v));

// A password account whose email link has not been opened yet. Google and Apple accounts are never in this state.
export function needsVerification(u) {
  if (!u || u.emailVerified) return false;
  return (u.providerData || []).some((p) => p.providerId === "password");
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
};

export function friendlyAuthError(err) {
  return MESSAGES[err?.code] || "Something went wrong. Please try again.";
}

// Creates the account, sends the verification email, then signs out again until the email is verified.
// Returns { sent }: false means the account exists but the email could not be sent (they can resend from the log in page).
export async function signUpWithEmail({ name, email, password }) {
  const cred = await createUserWithEmailAndPassword(auth, cleanEmail(email), password);
  let sent = true;
  try {
    await updateProfile(cred.user, { displayName: cleanName(name) });
    await sendEmailVerification(cred.user, ACTION);
  } catch (err) {
    console.warn("[email-auth] verification email", err?.code, err?.message);
    sent = false;
  } finally {
    await signOut(auth);
  }
  return { sent };
}

// { status: "ok", user } or { status: "unverified" } (already signed out again).
export async function loginWithEmail(email, password) {
  const cred = await signInWithEmailAndPassword(auth, cleanEmail(email), password);
  const u = cred.user;
  if (needsVerification(u)) {
    try {
      await u.reload();
    } catch {
      /* ignore */
    }
    if (!u.emailVerified) {
      await signOut(auth);
      return { status: "unverified" };
    }
  }
  return { status: "ok", user: u };
}

// { status: "sent" } or { status: "verified" } (they verified in the meantime and can just log in).
export async function resendVerification(email, password) {
  const cred = await signInWithEmailAndPassword(auth, cleanEmail(email), password);
  try {
    if (cred.user.emailVerified) return { status: "verified" };
    await sendEmailVerification(cred.user, ACTION);
    return { status: "sent" };
  } finally {
    await signOut(auth);
  }
}

// Never reveals whether the email has an account.
export async function sendReset(email) {
  try {
    await sendPasswordResetEmail(auth, cleanEmail(email), ACTION);
  } catch (err) {
    if (err?.code === "auth/user-not-found") return;
    throw err;
  }
}