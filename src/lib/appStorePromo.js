// src/lib/appStorePromo.js  -  decides when to offer the App Store banner on the website (pure JS).
// Shows only for iPhone visitors in a browser, after they have spent a few seconds on the site.
import { useCallback, useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";

export const APP_STORE_URL = "https://apps.apple.com/app/id6814171428";
const KEY = "snaprium_appPromoHiddenUntil";
const HIDE_DAYS = 14;
const SHOW_AFTER_MS = 10000; // 10 seconds on the site
const RETRY_MS = 2000; // if they are typing at that moment, look again a little later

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

function hiddenNow() {
  try {
    return Number(localStorage.getItem(KEY) || 0) > Date.now();
  } catch {
    return false;
  }
}

function hideForTwoWeeks() {
  try {
    localStorage.setItem(KEY, String(Date.now() + HIDE_DAYS * 24 * 60 * 60 * 1000));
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
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!isIphone() || isInsideApp() || hiddenNow()) return undefined;

    let timer = null;
    const tryShow = () => {
      if (document.visibilityState !== "visible" || isTyping()) {
        timer = setTimeout(tryShow, RETRY_MS); // tab in the background or typing: wait a little and look again
        return;
      }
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