// Anonymous counting, from the browser. What can be counted is in stats-events.js.
//
// Nothing is stored in the browser except a note that this tab's visit was counted, and nothing identifies anyone: no cookie, no ID, no address. A count is sent to this
// site's own address (/api/e), never to another host. If the browser sends Do Not Track or Global Privacy Control, nothing is sent at all. Counting must never get in
// the way of a page, so every failure is swallowed. This is for the pages with the site's menu and the editors, not for the overlays (they are at their weight cap).

import { downloadSourceOf, encodeEvent, labelsValid, overlayOf, pageOf, platformOf, refOf } from "./stats-events.js";

const ENDPOINT = "/api/e";

/** The visitor's own setting: Do Not Track or Global Privacy Control means nothing is sent. */
export function optedOut(browser = globalThis.navigator) {
  return browser?.doNotTrack === "1" || browser?.doNotTrack === "yes" || browser?.globalPrivacyControl === true;
}

/** Counts one event. Quietly does nothing for a visitor who opted out, or for labels the list does not allow. */
export function count(event, first, second = "") {
  try {
    if (typeof navigator === "undefined" || !labelsValid(event, first, second) || optedOut()) return;
    const body = encodeEvent(event, first, second);
    if (navigator.sendBeacon?.(ENDPOINT, body)) return;
    void fetch(ENDPOINT, { method: "POST", body, keepalive: true, credentials: "omit" }).catch(() => undefined);
  } catch { /* a counter must never break the page it is counting */ }
}

/** The overlay link was copied on this page (when this page is an editor). */
export function countCopy(link = "") {
  const overlay = overlayOf(location.pathname);
  if (overlay) count("link_copied", overlay, platformOf(link));
}

/** Someone clicked a Frills Plus feature preview or button. */
export function countPlus(feature) {
  count("plus_interest", feature, pageOf(location.pathname));
}

/** Someone clicked an outbound PC Helper link (Microsoft Store or GitHub source; .exe and .sha256 downloads are counted server-side by the Worker). */
export function countHelper(target) {
  count("helper_download", target, downloadSourceOf(document.referrer, location.host, new URLSearchParams(location.search).get("ref") ?? ""));
}

const transportsSeen = new Set();
/** Anonymous Helper-vs-Relay TikTok transport count, once per tab session (honours DNT/GPC, never sends usernames). */
export function countTransport(kind) {
  if (transportsSeen.has(kind)) return;
  transportsSeen.add(kind);
  try {
    const key = "frills:transport:" + kind;
    if (sessionStorage.getItem(key) === "1") return;
    sessionStorage.setItem(key, "1");
  } catch { /* storage blocked */ }
  count("tiktok_transport", kind, pageOf(location.pathname));
}

const promptsSeen = new Set();
/** A Frills Plus prompt was seen ("shown") or clicked. "Shown" counts once per moment for each tab session, however often the page redraws the prompt, so it means people, not redraws. */
export function countPrompt(moment, step) {
  if (step === "shown") {
    if (promptsSeen.has(moment)) return;
    promptsSeen.add(moment);
    try {
      const key = "frills:prompt:" + moment;
      if (sessionStorage.getItem(key) === "1") return;
      sessionStorage.setItem(key, "1");
    } catch { /* storage can be blocked: then it counts once for each page load, which is only a bit too many */ }
  }
  count("plus_prompt", moment, step);
}

let counted = false;
/** A new visit, once per tab session: the page it started on and where it came from. */
function visit() {
  try {
    if (counted || typeof document === "undefined") return;
    counted = true;
    if (sessionStorage.getItem("frills:visit") === "1") return;
    sessionStorage.setItem("frills:visit", "1");
  } catch { /* storage can be blocked: then every page load is a visit, which is only a bit too many */ }
  count("visit", pageOf(location.pathname), refOf(document.referrer, location.host, new URLSearchParams(location.search).get("ref") ?? ""));
}
visit();
