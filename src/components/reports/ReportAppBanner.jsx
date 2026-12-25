import { API_URL } from "../../services/api";

const ANDROID_PACKAGE = "com.gini.myhealthgenie";
const DOWNLOAD_URL = `${API_URL}/app`;

const androidAppUrl = (token) => {
  const fallback = encodeURIComponent(
    `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}`,
  );
  return `intent://scribe.ginihealth.com/r/${token}#Intent;scheme=https;package=${ANDROID_PACKAGE};S.browser_fallback_url=${fallback};end`;
};

export default function ReportAppBanner({ token = null }) {
  const canOpenApp = token && /Android/i.test(navigator.userAgent);
  return (
    <aside className="rl-app" aria-label="My Gini app">
      <p className="rl-app__text">
        <strong>See all your reports in My Gini</strong>
        Your reports, prescriptions and visits in one place. Free to download.
      </p>
      <div className="rl-app__acts">
        {canOpenApp ? (
          <a className="rl-btn" href={androidAppUrl(token)}>
            Open in app
          </a>
        ) : null}
        <a className="rl-btn rl-btn--primary" href={DOWNLOAD_URL}>
          Download the app
        </a>
      </div>
    </aside>
  );
}
