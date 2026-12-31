import React, { useState, useEffect, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithCredential,
  GoogleAuthProvider,
  OAuthProvider,
  onAuthStateChanged,
} from "firebase/auth";
import { auth, googleProvider, isStandaloneApp } from "../lib/firebase";
import { Capacitor } from "@capacitor/core";
import { FirebaseAuthentication } from "@capacitor-firebase/authentication";
import { useAuth } from "../context/AuthContext";
import { ensureUserDocument } from "../lib/userProfile";
import { needsVerification } from "../lib/emailAuth";
import EmailAuthForm from "../components/EmailAuthForm";

const appleProvider = new OAuthProvider("apple.com");

function isPackagedOrStandaloneWeb() {
  if (typeof window === "undefined") return false;
  if (Capacitor.isNativePlatform()) return false;

  const ref = document.referrer || "";
  const ua = navigator.userAgent || "";

  const standalone =
    isStandaloneApp() ||
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: windows-app)").matches ||
    window.matchMedia("(display-mode: minimal-ui)").matches ||
    window.navigator.standalone === true;

  const msStore = /app-info:\/\/platform\/microsoft-store/i.test(ref);
  const windows = /Windows|Win64|Win32/i.test(ua);

  return standalone || msStore || (windows && standalone);
}

export default function Login() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [checkingRedirect, setCheckingRedirect] = useState(true);
  const [emailStage, setEmailStage] = useState("form"); // which screen the email form is showing
  const emailBusy = useRef(false); // true while the email form is signing someone in or out

  // 1. Handle return from signInWithRedirect + extra safety for Edge WebView2 / MSIX
  useEffect(() => {
    let cancelled = false;
    let unsub = null;

    async function handleRedirect() {
      // The iPhone app never uses redirect sign-in, so skip the check there
      if (Capacitor.isNativePlatform()) {
        if (!cancelled) setCheckingRedirect(false);
        return;
      }
      try {
        if (auth.authStateReady) {
          await auth.authStateReady();
        }

        // Must run once on every load after Google redirect
        const result = await getRedirectResult(auth);
        const firebaseUser = result?.user || auth.currentUser;

        // An email account that has not confirmed yet is left signed in: the app shows its "Verify your email"
        // screen, which refreshes the state by itself and lets the person in once the link has been opened.
        if (firebaseUser && !needsVerification(firebaseUser)) {
          await ensureUserDocument(firebaseUser);
          // Force token so AuthContext / Firestore see a real session
          await firebaseUser.getIdToken(true);
          if (!cancelled) {
            navigate("/", { replace: true });
          }
          return;
        }
      } catch (err) {
        console.error("Redirect sign-in error", err?.code, err?.message);
        if (!cancelled) {
          setError(err?.message || "Sign-in failed after Google redirect");
        }
      } finally {
        if (!cancelled) {
          setCheckingRedirect(false);
        }
      }
    }

    handleRedirect();

    // Extra safety net – catches cases where session is restored via onAuthStateChanged
    unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser && !cancelled && !emailBusy.current && !needsVerification(firebaseUser)) {
        try {
          await ensureUserDocument(firebaseUser);
          navigate("/", { replace: true });
        } catch (e) {
          console.error("ensureUserDocument failed", e);
        }
      }
    });

    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
  }, [navigate]);

  // 2. Normal navigation once AuthContext has the user
  useEffect(() => {
    if (user && !authLoading && !loading && !checkingRedirect && !needsVerification(user)) {
      navigate("/", { replace: true });
    }
  }, [user, authLoading, loading, checkingRedirect, navigate]);

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setError("");

    let usedRedirect = false;

    try {
      // Capacitor native (iOS / Android)
      if (Capacitor.isNativePlatform()) {
        const result = await FirebaseAuthentication.signInWithGoogle();
        const idToken = result.credential?.idToken;
        if (!idToken) throw new Error("No Google idToken from native sign-in");
        const credential = GoogleAuthProvider.credential(idToken);
        const userCredential = await signInWithCredential(auth, credential);
        await ensureUserDocument(userCredential.user);
        await userCredential.user.getIdToken(true);
        navigate("/", { replace: true });
        return;
      }

      // Try popup first (works better under Edge Tracking Prevention / Store)
      // Fall back to redirect only when popup is blocked or unsupported
      try {
        const result = await signInWithPopup(auth, googleProvider);
        if (!result?.user) {
          throw new Error("Google popup closed without a user session");
        }
        await ensureUserDocument(result.user);
        await result.user.getIdToken(true);
        navigate("/", { replace: true });
        return;
      } catch (popupErr) {
        console.warn("Popup failed, using redirect", popupErr?.code, popupErr?.message);

        const shouldFallback =
          popupErr?.code === "auth/popup-blocked" ||
          popupErr?.code === "auth/popup-closed-by-user" ||
          popupErr?.code === "auth/operation-not-supported-in-this-environment" ||
          popupErr?.code === "auth/cancelled-popup-request" ||
          /getContext|popup|blocked|closed|opener|COOP|storage|timeout/i.test(
            popupErr?.message || ""
          );

        if (shouldFallback) {
          usedRedirect = true;
          await signInWithRedirect(auth, googleProvider);
          return;
        }
        throw popupErr;
      }
    } catch (err) {
      console.error("Google sign-in", err?.code, err?.message);
      setError(err?.message || "Google sign-in failed");
    } finally {
      if (!usedRedirect) {
        setLoading(false);
      }
    }
  };

  // Sign in with Apple (iOS app only)
  const handleAppleSignIn = async () => {
    setLoading(true);
    setError("");
    try {
      const result = await FirebaseAuthentication.signInWithApple();
      const idToken = result.credential?.idToken;
      const rawNonce = result.credential?.nonce;
      if (!idToken) throw new Error("No Apple idToken from native sign-in");
      const credential = appleProvider.credential({ idToken, rawNonce });
      const userCredential = await signInWithCredential(auth, credential);
      await ensureUserDocument(userCredential.user);
      await userCredential.user.getIdToken(true);
      navigate("/", { replace: true });
    } catch (err) {
      const text = `${err?.code || ""} ${err?.message || ""}`;
      // User closed the Apple sheet: not an error worth showing
      if (/cancel/i.test(text)) return;
      console.error("Apple sign-in", err?.code, err?.message);
      setError(err?.message || "Apple sign-in failed");
    } finally {
      setLoading(false);
    }
  };

  // Email + password: the form verifies the account, then hands the signed-in user here
  const handleEmailSuccess = async (firebaseUser) => {
    await ensureUserDocument(firebaseUser);
    await firebaseUser.getIdToken(true);
    navigate("/", { replace: true });
  };

  // Show loading while we check for a pending redirect result
  if (authLoading || checkingRedirect) {
    return (
      <div className="auth-container">
        <p>Signing you in...</p>
      </div>
    );
  }

  return (
    <div className="auth-container">
      <button
        type="button"
        className="auth-home-link"
        onClick={() => navigate("/")}
      >
        ← Home
      </button>
      <h1>Welcome Back</h1>
      <p>Sign in to continue to Snaprium</p>

      {emailStage === "form" && (
        <>
          {Capacitor.getPlatform() === "ios" && (
            <button
              type="button"
              onClick={handleAppleSignIn}
              disabled={loading}
              className="btn-apple"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                width: "100%",
                marginBottom: 12,
                background: "#000",
                color: "#fff",
                borderRadius: 8,
                padding: "12px 16px",
                border: "1px solid var(--border)",
                cursor: "pointer",
                fontSize: "1rem",
              }}
            >
              {loading ? "Connecting..." : (
                <>
                  <svg width="18" height="18" viewBox="0 0 384 512" fill="#fff" aria-hidden="true">
                    <path d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z"/>
                  </svg>
                  <span>Continue with Apple</span>
                </>
              )}
            </button>
          )}

          <button
            onClick={handleGoogleSignIn}
            disabled={loading}
            className="btn-google"
          >
            {loading ? (
              "Connecting..."
            ) : (
              <>
                <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
                  <path
                    fill="#FFC107"
                    d="M43.611 20.083H42V20H24v8h11.303C33.654 32.657 29.239 36 24 36c-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.277 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"
                  />
                  <path
                    fill="#FF3D00"
                    d="M6.306 14.691l6.571 4.819C14.655 16.108 18.961 13 24 13c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.277 4 24 4c-7.682 0-14.318 4.337-17.694 10.691z"
                  />
                  <path
                    fill="#4CAF50"
                    d="M24 44c5.177 0 9.86-1.977 13.409-5.192l-6.19-5.238C29.143 35.091 26.715 36 24 36c-5.218 0-9.621-3.317-11.283-7.946l-6.522 5.025C9.532 39.556 16.227 44 24 44z"
                  />
                  <path
                    fill="#1976D2"
                    d="M43.611 20.083H42V20H24v8h11.303c-.793 2.239-2.231 4.166-4.084 5.57l.003-.002 6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"
                  />
                </svg>
                <span>Continue with Google</span>
              </>
            )}
          </button>
        </>
      )}

      {error && <p className="error-message">{error}</p>}

      <EmailAuthForm
        mode="login"
        busyRef={emailBusy}
        disabled={loading}
        onSuccess={handleEmailSuccess}
        onStage={setEmailStage}
      />

      {emailStage === "form" && (
        <p className="auth-link">
          Don't have an account? <Link to="/signup">Sign up</Link>
        </p>
      )}
    </div>
  );
}