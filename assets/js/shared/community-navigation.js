(function initCommunityNavigation() {
  "use strict";

  const SEEN_URGENT_KEY = "hubcollective:seen-urgent:v1";
  const FOLLOW_PREFIX = "hubcollective:community-follow:v1:";
  const notificationLink = document.querySelector(".civic-notification-trigger");
  const countBadge = document.querySelector("[data-urgent-count]");
  const searchHint = document.querySelector(".civic-search-trigger kbd");
  const wikiLink = document.querySelector('.civic-top-nav a[href*="#wiki-directory"]');
  const communitiesLink = document.querySelector('.civic-top-nav a[href*="#community-directory"]');

  if (searchHint) searchHint.textContent = /Mac|iPhone|iPad/.test(navigator.platform || "") ? "⌘K" : "Ctrl K";
  if (location.hash === "#wiki-directory" && wikiLink && communitiesLink) {
    wikiLink.classList.add("is-active");
    wikiLink.setAttribute("aria-current", "page");
    communitiesLink.classList.remove("is-active");
    communitiesLink.removeAttribute("aria-current");
  }

  const seedElement = document.getElementById("civicSeedData");
  if (!seedElement || !countBadge || !notificationLink) return;

  try {
    const seed = JSON.parse(seedElement.textContent || "{}");
    const followedIds = (seed.hubs || [])
      .filter((hub) => localStorage.getItem(`${FOLLOW_PREFIX}${hub.id}`) === "true")
      .map((hub) => hub.id);
    const preferences = JSON.parse(localStorage.getItem("hubcollective:notification-preferences:v1") || "{}");
    const seen = new Set(JSON.parse(localStorage.getItem(SEEN_URGENT_KEY) || "[]"));
    const unread = (seed.posts || []).filter((post) => {
      const expiry = new Date(post.pinnedUntilUtc || post.expiresAt || "").getTime();
      const severity = String(post.priority || "").toLowerCase();
      const urgent = ["urgent", "high", "critical"].includes(severity);
      const muted = preferences.hubs && preferences.hubs[post.hubId] === "muted";
      return urgent && Number.isFinite(expiry) && expiry > Date.now() &&
        followedIds.includes(post.hubId) && !muted && !seen.has(post.id);
    });

    if (unread.length) {
      countBadge.textContent = unread.length > 99 ? "99+" : String(unread.length);
      countBadge.hidden = false;
      notificationLink.setAttribute("aria-label", `${unread.length} unread urgent ${unread.length === 1 ? "alert" : "alerts"}`);
    } else {
      countBadge.hidden = true;
      notificationLink.setAttribute("aria-label", "Notifications");
    }

    notificationLink.addEventListener("click", () => {
      try {
        localStorage.setItem(SEEN_URGENT_KEY, JSON.stringify([
          ...seen,
          ...unread.map((post) => post.id),
        ]));
      } catch (error) {
        console.error("Could not save read urgent alerts.", error);
      }
    });
  } catch (error) {
    console.error("Could not calculate unread urgent alerts.", error);
    countBadge.hidden = true;
  }
})();
