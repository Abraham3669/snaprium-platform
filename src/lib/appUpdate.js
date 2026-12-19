// src/lib/appUpdate.js  -  tells the iPhone app when a newer version is live on the App Store.
// It asks Apple's public lookup which version is live, compares it with the installed version, and remembers "Later".
// Only runs inside the iPhone app. Web and PC always load the newest site, so they never need it.
import { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Browser } from "@capacitor/browser";

export const BUNDLE_ID = "com.snaprium.app";
export const APPLE_ID = "6814171428";

// FORCE AN UPDATE: put a version here (for example "1.4.0") and every phone running an OLDER version sees the message
// without a "Later" button. Leave it as "" for a normal, skippable message.
export const MIN_SUPPORTED_VERSION = "";

// TESTING: put a high version here (for example "99.0.0") to pretend the App Store has a newer version, so you can see
// the message on your phone or in the simulator. Set it back to "" before you ship.
export const TEST_STORE_VERSION = "99.0.0";

const native = Capacitor.isNativePlatform();
const DISMISS_KEY = "snaprium_update_dismissed_v1";
const REMIND_AFTER = 3 * 24 * 60 * 60 * 1000; // "Later" hides the message for 3 days
const CHECK_EVERY = 30 * 60 * 1000; // at most one store check every 30 minutes

// "1.10.2" newer than "1.9.0"? Compares number by number.
function isNewer(a, b) {
  const x = String(a || "").split(".").map((n) => parseInt(n, 10) || 0);
  const y = String(b || "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

async function lookup(url) {
  try {
    const r = await CapacitorHttp.get({ url }); // native request: no browser CORS limits
    return typeof r.data === "string" ? JSON.parse(r.data) : r.data;
  } catch {
    const r = await fetch(url);
    return r.json();
  }
}

// The version number live on the App Store, or "" if it could not be found.
async function fetchStoreVersion() {
  for (const country of ["", "&country=gh"]) {
    try {
      const data = await lookup(`https://itunes.apple.com/lookup?bundleId=${BUNDLE_ID}${country}&t=${Date.now()}`);
      const hit = data?.results?.[0];
      if (hit?.version) return String(hit.version);
    } catch {}
  }
  return "";
}

function readDismissed() {
  try {
    return JSON.parse(localStorage.getItem(DISMISS_KEY) || "null") || {};
  } catch {
    return {};
  }
}

/** { info, update, later }. info is null when there is nothing to show, otherwise { store, installed, required }. */
export function useAppUpdate() {
  const [info, setInfo] = useState(null);
  const last = useRef(0);

  const check = useCallback(async () => {
    if (!native) return;
    if (Date.now() - last.current < CHECK_EVERY) return;
    last.current = Date.now();
    try {
      const { version: installed } = await App.getInfo();
      const store = TEST_STORE_VERSION || (await fetchStoreVersion());
      if (!store || !isNewer(store, installed)) return setInfo(null);
      const required = !!MIN_SUPPORTED_VERSION && isNewer(MIN_SUPPORTED_VERSION, installed);
      const d = readDismissed();
      if (!required && d.version === store && Date.now() - (d.at || 0) < REMIND_AFTER) return;
      setInfo({ store, installed, required });
    } catch (err) {
      console.warn("[update check]", err?.message || err);
    }
  }, []);

  useEffect(() => {
    if (!native) return undefined;
    check();
    let handle = null;
    let gone = false;
    App.addListener("appStateChange", ({ isActive }) => {
      if (isActive) check();
    }).then((h) => {
      if (gone) h.remove();
      else handle = h;
    });
    return () => {
      gone = true;
      handle?.remove();
    };
  }, [check]);

  const update = useCallback(async () => {
    try {
      // Asks iOS itself to open the App Store app on your Snaprium page
      await App.openUrl({ url: `itms-apps://apps.apple.com/app/id${APPLE_ID}` });
    } catch {
      // Backup: opens the App Store page in a browser window inside the app
      try {
        await Browser.open({ url: `https://apps.apple.com/app/id${APPLE_ID}` });
      } catch {}
    }
  }, []);

  const later = useCallback(() => {
    try {
      localStorage.setItem(DISMISS_KEY, JSON.stringify({ version: info?.store || "", at: Date.now() }));
    } catch {}
    setInfo(null);
  }, [info]);

  return { info, update, later };
}