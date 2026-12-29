// src/lib/appStorePromo.js  -  decides when to offer the App Store banner on the website (pure JS).
import { useCallback, useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";

export const APP_STORE_URL = "https://apps.apple.com/app/id6814171428";
const KEY = "snaprium_appPromoHiddenUntil";
const HIDE_DAYS = 14;
const SHOW_DELAY_MS = 1500;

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

export function useAppStorePromo() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!isIphone() || isInsideApp() || hiddenNow()) return undefined;
    const t = setTimeout(() => setShow(true), SHOW_DELAY_MS);
    return () => clearTimeout(t);
  }, []);

  // "Continue on Web" and the cross: hide it for two weeks
  const dismiss = useCallback(() => {
    setShow(false);
    try {
      localStorage.setItem(KEY, String(Date.now() + HIDE_DAYS * 24 * 60 * 60 * 1000));
    } catch {
      /* ignore */
    }
  }, []);

  // "Get the App": the link opens the App Store; also hide it so it is not waiting when they come back
  const opened = useCallback(() => {
    setShow(false);
    try {
      localStorage.setItem(KEY, String(Date.now() + HIDE_DAYS * 24 * 60 * 60 * 1000));
    } catch {
      /* ignore */
    }
  }, []);

  return { show, dismiss, opened };
}