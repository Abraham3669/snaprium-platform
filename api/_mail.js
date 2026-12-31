// api/_mail.js   (the underscore keeps Vercel from counting it as its own function)
//
// Called from api/daily-room.js whenever the request body has action "mail:verify" or "mail:reset".
//
//   { action: "mail:verify" }            sends the branded "Confirm your email" message to the signed-in person
//                                        (Firebase ID token in the Authorization header). Only for their own,
//                                        still unverified email + password account. At most once every 45 seconds.
//   { action: "mail:reset", email }      sends the branded "Reset your password" message. No sign-in needed.
//                                        Always answers ok, so it never reveals whether an account exists.
//
// Environment variables (Vercel):
//   RESEND_API_KEY      API key from resend.com
//   MAIL_FROM           optional, defaults to "Snaprium <noreply@mail.snaprium.com>"
//   MAIL_REPLY_TO       optional, for example support@snaprium.com
//   FIREBASE_SERVICE_ACCOUNT (already used by your other api files)

import { createHash } from "node:crypto";
import { initializeApp, getApps, cert, applicationDefault } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

const SITE = "https://snaprium.com";
const COOLDOWN_MS = 45 * 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function setCors(req, res) {
  const origin = req.headers.origin || "*";
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With, Accept");
  res.setHeader("Vary", "Origin");
}

// Same start-up as api/_push.js
function getAdminApp() {
  if (getApps().length) return getApps()[0];

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT || process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (raw) {
    let json;
    try {
      json = JSON.parse(raw);
    } catch {
      json = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
    }
    if (json.private_key) json.private_key = json.private_key.replace(/\\n/g, "\n");
    return initializeApp({ credential: cert(json) });
  }

  if (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
    return initializeApp({
      credential: cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n"),
      }),
    });
  }

  return initializeApp({ credential: applicationDefault() });
}

// Turns Firebase's long action link into a link on snaprium.com (our own /auth/action page).
function siteLink(firebaseLink) {
  const u = new URL(firebaseLink);
  const mode = u.searchParams.get("mode") || "";
  const code = u.searchParams.get("oobCode") || "";
  return `${SITE}/auth/action?mode=${encodeURIComponent(mode)}&oobCode=${encodeURIComponent(code)}`;
}

const esc = (s) =>
  String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const firstName = (displayName) => String(displayName || "").trim().split(/\s+/)[0] || "";

function renderEmail({ name, heading, intro, button, link, outro }) {
  const hi = name ? `Hi ${esc(name)},` : "Hi,";
  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f4f4f7;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f7;padding:32px 16px;">
  <tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:16px;padding:32px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
      <tr><td style="font-size:20px;font-weight:700;padding-bottom:20px;">Snaprium</td></tr>
      <tr><td style="font-size:22px;font-weight:700;padding-bottom:12px;">${esc(heading)}</td></tr>
      <tr><td style="font-size:16px;line-height:1.5;padding-bottom:8px;">${hi}</td></tr>
      <tr><td style="font-size:16px;line-height:1.5;padding-bottom:24px;">${esc(intro)}</td></tr>
      <tr><td style="padding-bottom:24px;">
        <a href="${esc(link)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:16px;padding:14px 28px;border-radius:12px;">${esc(button)}</a>
      </td></tr>
      <tr><td style="font-size:14px;line-height:1.5;color:#6b7280;padding-bottom:20px;">${esc(outro)}</td></tr>
      <tr><td style="font-size:12px;line-height:1.5;color:#9ca3af;border-top:1px solid #e5e7eb;padding-top:16px;">
        Button not working? Copy this link into your browser:<br><span style="word-break:break-all;">${esc(link)}</span>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
  const text = `${name ? `Hi ${name},` : "Hi,"}\n\n${intro}\n\n${button}: ${link}\n\n${outro}\n\nSnaprium`;
  return { html, text };
}

async function sendMail({ to, subject, html, text }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("RESEND_API_KEY is not set");
  const payload = {
    from: process.env.MAIL_FROM || "Snaprium <noreply@mail.snaprium.com>",
    to: [to],
    subject,
    html,
    text,
  };
  if (process.env.MAIL_REPLY_TO) payload.reply_to = process.env.MAIL_REPLY_TO;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!r.ok) throw new Error(`Resend ${r.status}`);
}

export async function handleMail(req, res) {
  setCors(req, res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Method not allowed" });

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  const action = String(body.action || "").replace(/^mail:/, "");

  /* ---------- "Confirm your email" for the signed-in person ---------- */
  if (action === "verify") {
    let ref = null;
    try {
      const app = getAdminApp();
      const header = req.headers.authorization || "";
      const idToken = header.startsWith("Bearer ") ? header.slice(7) : "";
      if (!idToken) return res.status(401).json({ ok: false, error: "Sign in required" });

      let decoded;
      try {
        decoded = await getAuth(app).verifyIdToken(idToken);
      } catch {
        return res.status(401).json({ ok: false, error: "Sign in required" });
      }

      const user = await getAuth(app).getUser(decoded.uid);
      const isPassword = (user.providerData || []).some((p) => p.providerId === "password");
      if (!user.email || user.emailVerified || !isPassword) return res.status(200).json({ ok: true, skipped: "not-needed" });

      const db = getFirestore(app);
      ref = db.collection("mailSends").doc(`verify_${user.uid}`);
      const snap = await ref.get();
      const last = snap.exists ? Number(snap.data().at || 0) : 0;
      if (Date.now() - last < COOLDOWN_MS) return res.status(429).json({ ok: false, error: "Cooldown" });
      await ref.set({ at: Date.now() });

      const fbLink = await getAuth(app).generateEmailVerificationLink(user.email, { url: `${SITE}/?verified=1` });
      const link = siteLink(fbLink);
      const { html, text } = renderEmail({
        name: firstName(user.displayName),
        heading: "Confirm your email",
        intro: "Welcome to Snaprium. Tap the button below to confirm your email address and finish setting up your account.",
        button: "Confirm email",
        link,
        outro: "If you didn't create this account, you can safely ignore this email.",
      });
      await sendMail({ to: user.email, subject: "Confirm your email for Snaprium", html, text });
      return res.status(200).json({ ok: true });
    } catch (err) {
      console.error("[mail] verify failed", err?.code, err?.message);
      if (ref) ref.delete().catch(() => {});
      return res.status(500).json({ ok: false, error: "Could not send" });
    }
  }

  /* ---------- "Reset your password" (no sign-in needed) ---------- */
  if (action === "reset") {
    const email = String(body.email || "").trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return res.status(200).json({ ok: true }); // same answer for everything

    let ref = null;
    try {
      const app = getAdminApp();
      const db = getFirestore(app);
      ref = db.collection("mailSends").doc(`reset_${createHash("sha256").update(email).digest("hex").slice(0, 32)}`);
      const snap = await ref.get();
      const last = snap.exists ? Number(snap.data().at || 0) : 0;
      if (Date.now() - last < COOLDOWN_MS) return res.status(200).json({ ok: true });
      await ref.set({ at: Date.now() });

      let user = null;
      try {
        user = await getAuth(app).getUserByEmail(email);
      } catch (err) {
        if (err?.code === "auth/user-not-found") return res.status(200).json({ ok: true });
        throw err;
      }
      const fbLink = await getAuth(app).generatePasswordResetLink(email, { url: `${SITE}/login` });
      const link = siteLink(fbLink);
      const { html, text } = renderEmail({
        name: firstName(user.displayName),
        heading: "Reset your password",
        intro: "We received a request to reset the password for your Snaprium account. Tap the button below to choose a new one.",
        button: "Reset password",
        link,
        outro: "If you didn't ask for this, you can ignore this email. Your password won't change.",
      });
      await sendMail({ to: email, subject: "Reset your Snaprium password", html, text });
      return res.status(200).json({ ok: true });
    } catch (err) {
      console.error("[mail] reset failed", err?.code, err?.message);
      if (ref) ref.delete().catch(() => {});
      return res.status(200).json({ ok: true });
    }
  }

  return res.status(400).json({ ok: false, error: "Unknown action" });
}