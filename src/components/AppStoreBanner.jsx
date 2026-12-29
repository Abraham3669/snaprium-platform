// src/components/AppStoreBanner.jsx  -  "Get the app" card for iPhone visitors on the website.
import { APP_STORE_URL, useAppStorePromo } from "../lib/appStorePromo";
import "../styles/app-store-banner.css";

// Same square app icon the site already uses (the apple-touch-icon in index.html).
const LOGO = "/assets/icons/icon-192.webp";

export default function AppStoreBanner() {
  const { show, dismiss, opened } = useAppStorePromo();
  if (!show) return null;

  return (
    <aside className="asb" role="complementary" aria-label="Get the Snaprium app">
      <button type="button" className="asb-x" onClick={dismiss} aria-label="Close">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
        </svg>
      </button>
      <div className="asb-head">
        <img className="asb-icon" src={LOGO} alt="" />
        <div className="asb-copy">
          <strong>Enjoying Snaprium?</strong>
          <span>Get the app for a smoother experience.</span>
        </div>
      </div>
      <div className="asb-actions">
        <a className="asb-get" href={APP_STORE_URL} onClick={opened}>Get the App</a>
        <button type="button" className="asb-web" onClick={dismiss}>Continue on Web</button>
      </div>
    </aside>
  );
}