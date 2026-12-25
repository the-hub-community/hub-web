(function initCommunityNavigation() {
  "use strict";

  const SEEN_ALERTS_KEY = "hubcollective:seen-urgent:v1";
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
    const seen = new Set(JSON.parse(localStorage.getItem(SEEN_ALERTS_KEY) || "[]"));
    const now = Date.now();
    const unread = (seed.posts || []).filter((post) => {
      const type = String(post.type || "").toLowerCase();
      if (!["broadcast", "notification"].includes(type)) return false;

      const expiries = [post.expiresAt, post.pinnedUntilUtc, post.eventEndAt]
        .filter(Boolean)
        .map((expiry) => new Date(expiry).getTime());
      const active = expiries.length
        ? expiries.every((expiry) => Number.isFinite(expiry) && expiry > now)
        : new Date(post.createdAt).getTime() +
          (type === "notification" ? 48 : 120) * 60 * 60 * 1000 > now;
      return active && !seen.has(post.id);
    });

    if (unread.length) {
      countBadge.textContent = unread.length > 99 ? "99+" : String(unread.length);
      countBadge.hidden = false;
      notificationLink.setAttribute("aria-label", `${unread.length} unread community ${unread.length === 1 ? "notice" : "notices"}`);
    } else {
      countBadge.hidden = true;
      notificationLink.setAttribute("aria-label", "Notifications");
    }

    notificationLink.addEventListener("click", () => {
      try {
        localStorage.setItem(SEEN_ALERTS_KEY, JSON.stringify([
          ...seen,
          ...unread.map((post) => post.id),
        ]));
      } catch (error) {
        console.error("Could not save read community notices.", error);
      }
    });
  } catch (error) {
    console.error("Could not calculate unread community notices.", error);
    countBadge.hidden = true;
  }
})();
