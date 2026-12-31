// src/lib/appStorePromo.js  -  decides when to offer the App Store banner on the website (pure JS).
// Shows only for iPhone visitors in a browser, after they have spent a few seconds on the site.
// Once shown it never comes back during the same visit, and after a dismiss it stays away for two weeks.
import { useCallback, useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";

export const APP_STORE_URL = "https://apps.apple.com/app/id6814171428";
const KEY = "snaprium_appPromoHiddenUntil";
const SHOWN_KEY = "snaprium_appPromoShown";
const COOKIE = "snaprium_app_promo";
const HIDE_DAYS = 14;
const SHOW_AFTER_MS = 20000; // 20 seconds on the site
const RETRY_MS = 2000; // if they are typing at that moment, look again a little later

// Kept in memory too, so even a re-mount of the banner in the same page can never bring it back.
let dismissedThisLoad = false;
let shownThisLoad = false;

function isIphone() {
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPod/i.test(navigator.userAgent || "");
}

function isInsideApp() {
  try {
    if (Capacitor.isNativePlatform()) return true;
  } catch {
    /* ignore */
  }
  if (typeof document !== "undefined" && document.documentElement.classList.contains("native-app")) return true;
  // an installed home-screen web app: the person already "has" it
  return typeof window !== "undefined" && (window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true);
}

// The latest "hidden until" time found in any of the places it is saved.
function readHiddenUntil() {
  let best = 0;
  try {
    best = Math.max(best, Number(localStorage.getItem(KEY) || 0));
  } catch {
    /* ignore */
  }
  try {
    best = Math.max(best, Number(sessionStorage.getItem(KEY) || 0));
  } catch {
    /* ignore */
  }
  try {
    const m = document.cookie.match(new RegExp(`(?:^|; )${COOKIE}=(\\d+)`));
    if (m) best = Math.max(best, Number(m[1]));
  } catch {
    /* ignore */
  }
  return best;
}

function hiddenNow() {
  return dismissedThisLoad || readHiddenUntil() > Date.now();
}

function hideForTwoWeeks() {
  dismissedThisLoad = true;
  const until = Date.now() + HIDE_DAYS * 24 * 60 * 60 * 1000;
  try {
    localStorage.setItem(KEY, String(until));
  } catch {
    /* ignore */
  }
  try {
    sessionStorage.setItem(KEY, String(until));
  } catch {
    /* ignore */
  }
  try {
    const secure = typeof location !== "undefined" && location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${COOKIE}=${until}; max-age=${HIDE_DAYS * 24 * 60 * 60}; path=/; SameSite=Lax${secure}`;
  } catch {
    /* ignore */
  }
}

// It already appeared earlier in this browser session (even if it was never dismissed)
function shownEarlierThisSession() {
  try {
    return sessionStorage.getItem(SHOWN_KEY) === "1";
  } catch {
    return false;
  }
}
function markShownThisSession() {
  shownThisLoad = true;
  try {
    sessionStorage.setItem(SHOWN_KEY, "1");
  } catch {
    /* ignore */
  }
}

// true while the person is typing (keyboard open), so the banner never covers it
function isTyping() {
  const el = typeof document !== "undefined" ? document.activeElement : null;
  if (!el) return false;
  const tag = (el.tagName || "").toLowerCase();
  return tag === "input" || tag === "textarea" || el.isContentEditable === true;
}

export function useAppStorePromo() {
  // If the banner is already on screen and this component is rebuilt, keep it showing instead of starting over
  const [show, setShow] = useState(() => shownThisLoad && !hiddenNow());

  useEffect(() => {
    if (!isIphone() || isInsideApp() || hiddenNow()) return undefined;
    if (shownThisLoad) return undefined; // already visible, nothing to schedule
    if (shownEarlierThisSession()) return undefined; // once per visit is enough

    let timer = null;
    const tryShow = () => {
      if (hiddenNow()) return;
      if (document.visibilityState !== "visible" || isTyping()) {
        timer = setTimeout(tryShow, RETRY_MS); // tab in the background or typing: wait a little and look again
        return;
      }
      markShownThisSession();
      setShow(true);
    };
    timer = setTimeout(tryShow, SHOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  // "Continue on Web" and the cross: hide it for two weeks
  const dismiss = useCallback(() => {
    setShow(false);
    hideForTwoWeeks();
  }, []);

  // "Get the App": the link opens the App Store; also hide it so it is not waiting when they come back
  const opened = useCallback(() => {
    setShow(false);
    hideForTwoWeeks();
  }, []);

  return { show, dismiss, opened };
}