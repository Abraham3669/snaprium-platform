// src/components/UpdateBanner.jsx  -  "A new version is available" message inside the iPhone app.
import { Capacitor } from "@capacitor/core";
import { useAppUpdate } from "../lib/appUpdate";
import "../styles/update-banner.css";

const native = Capacitor.isNativePlatform();

export default function UpdateBanner() {
  const { info, update, later } = useAppUpdate();
  if (!native || !info) return null;
  return (
    <div className="upd-banner" role="status" aria-live="polite">
      <span className="upd-ico" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 4v11M7 11l5 5 5-5M5 20h14" />
        </svg>
      </span>
      <span className="upd-text">
        <strong>{info.required ? "Please update Snaprium" : "A new version is available"}</strong>
        <span>{info.required ? "This version is no longer supported." : `Version ${info.store} is ready on the App Store.`}</span>
      </span>
      <span className="upd-actions">
        {!info.required && <button type="button" className="upd-later" onClick={later}>Later</button>}
        <button type="button" className="upd-go" onClick={update}>Update</button>
      </span>
    </div>
  );
}