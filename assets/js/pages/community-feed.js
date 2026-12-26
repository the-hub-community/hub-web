(function () {
  "use strict";

  const STORAGE_KEY = "hubcollective-community-posts-v1";
  const ONBOARDING_KEY = "hubcollective-onboarding:v1";
  const CATEGORY_VISITS_KEY = "hubcollective-category-visits:v1";
  const CATEGORY_DEFINITIONS = [
    { id: "deals", name: "Deals", icon: "fa-tags", description: "Local offers and finds" },
    { id: "events", name: "Events", icon: "fa-calendar-days", description: "What's happening nearby" },
    { id: "food", name: "Food", icon: "fa-utensils", description: "Places to eat and share" },
    { id: "movies", name: "Movies", icon: "fa-film", description: "Films, shows and watch lists" },
    { id: "education", name: "Education", icon: "fa-graduation-cap", description: "Learning and school resources" },
    { id: "stocks", name: "Stocks", icon: "fa-chart-line", description: "Markets, portfolios and analysis" },
    { id: "reviews", name: "Reviews", icon: "fa-star", description: "Community and individual reviews" },
    { id: "travel", name: "Travel", icon: "fa-plane", description: "Guides, trips and travel tips" },
    { id: "notices", name: "Notices", icon: "fa-bullhorn", description: "Important neighborhood updates" },
    { id: "more", name: "More", icon: "fa-compass", description: "More community topics" },
  ];
  const CITY_NAMES = ["Mississauga", "North York", "Noida", "Bangalore", "Delhi", "Pune"];
  const LOCATION_CITY_COORDINATES = [
    { name: "Mississauga", latitude: 43.589, longitude: -79.6441 },
    { name: "North York", latitude: 43.7615, longitude: -79.4111 },
    { name: "Noida", latitude: 28.5355, longitude: 77.391 },
    { name: "Bangalore", latitude: 12.9716, longitude: 77.5946 },
    { name: "Delhi", latitude: 28.6139, longitude: 77.209 },
    { name: "Pune", latitude: 18.5204, longitude: 73.8567 },
  ];
  const CATEGORY_IDS = new Set(CATEGORY_DEFINITIONS.map((category) => category.id));
  const seedEl = document.getElementById("civicSeedData");
  const feedPageTitle = document.title;
  const replyCountRequests = new Set();
  let replyCountObserver = null;
  let seed = { hubs: [], posts: [] };
  try { seed = JSON.parse(seedEl?.textContent || '{"hubs":[],"posts":[]}'); } catch (_) {}
  const seedPostById = new Map();
  (seed.posts || []).forEach((post) => {
    if (post.id) seedPostById.set(String(post.id), post);
    if (post.pageKey) seedPostById.set(String(post.pageKey), post);
  });
  const seedWikiByPageKey = new Map((seed.wikis || [])
    .filter((wiki) => wiki.pageKey)
    .map((wiki) => [String(wiki.pageKey), wiki]));
  const seedReviews = Array.isArray(seed.reviews) ? seed.reviews : [];
  const seedPageUrlByKey = new Map((seed.pageUrls || [])
    .filter((page) => page.pageKey && page.url)
    .map((page) => [String(page.pageKey), decodeText(page.url)]));

  let posts = [];
  let communitySyncPromise = Promise.resolve();
  let hubs = (seed.hubs || []).map((hub) => ({
    ...hub,
    name: decodeText(hub.name),
    purpose: decodeText(hub.purpose),
    category: CATEGORY_IDS.has(hub.category) ? hub.category : "",
  }));
  let activeHub = "all";
  let activeType = "all";
  let activeSort = "latest";
  let userLocationCity = "";
  let locationRequestPending = false;
  let weatherRequestId = 0;
  let topWindowDays = 7;
  const initialParams = new URLSearchParams(location.search);
  let activeCategory = CATEGORY_IDS.has(initialParams.get("category")) ? initialParams.get("category") : "";
  let activeCity = initialParams.get("city") || "";
  let searchText = "";
  let siteSearchIndexPromise = null;
  let siteSearchRequestId = 0;
  let composerContextCategory = "";
  let savedOnly = new URLSearchParams(location.search).get("saved") === "1";
  let selectedPostType = "update";
  let publishedPostId = null;
  const onboardingDialog = document.getElementById("newcomerOnboarding");

  function load() {
    let removedSamplePosts = false;
    let addedSeedPosts = false;
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (Array.isArray(saved)) {
        posts = saved.filter((post) => {
          if (isSamplePost(post)) removedSamplePosts = true;
          return !isSamplePost(post);
        });
      }
    } catch (error) {
      console.error("Could not load saved community posts.", error);
      showPersistenceWarning(error, false);
    }
    if (!posts.length) {
      posts = (seed.posts || []).map(normalizeSeedPost);
    } else {
      const currentSeedPosts = new Map((seed.posts || [])
        .map((post) => [String(post.id), post]));
      posts = posts.map((post) => {
        const id = String(post.id || "");
        const currentSeed = currentSeedPosts.get(id);
        if (!currentSeed) return post;
        currentSeedPosts.delete(id);
        const merged = { ...post, ...currentSeed };
        ["upvotes", "replies", "saved", "voted", "pinned", "resolved"].forEach((key) => {
          if (post[key] !== undefined) merged[key] = post[key];
        });
        return merged;
      });
      const savedIds = new Set(posts.map((post) => String(post.id || "")));
      const newSeedPosts = Array.from(currentSeedPosts.values())
        .filter((post) => !savedIds.has(String(post.id)));
      addedSeedPosts = newSeedPosts.length > 0;
      posts = [...newSeedPosts.map(normalizeSeedPost), ...posts];
    }
    posts = posts
      .map((post) => normalizeSeedPost(post))
      .filter((post) => !isSamplePost(post) && isPostWithinVisibilityWindow(post));
    if (removedSamplePosts || addedSeedPosts) persist();
    if (activeCity) {
      activeCity = availableCities().find((city) => city.toLowerCase() === activeCity.toLowerCase()) || "";
    }
  }

  function isRecent(value) {
    const age = Date.now() - new Date(value).getTime();
    return age >= 0 && age <= 7 * 86400000;
  }

  const BROADCAST_VISIBILITY_MS = 5 * 24 * 60 * 60 * 1000;
  const NOTICE_VISIBILITY_MS = 48 * 60 * 60 * 1000;

  function parseTimestamp(value) {
    if (value instanceof Date) return value.getTime();
    if (typeof value === "number") return value;
    const text = String(value ?? "").trim();
    if (!text) return NaN;
    const normalized = text.replace(
      /^(\d{4}-\d{2}-\d{2})[ ](\d{2}:\d{2}:\d{2})(?:\s*(Z|[+-]\d{2}:?\d{2}))?$/i,
      (_, date, time, zone = "") => {
        const isoZone = zone && zone.toUpperCase() !== "Z" && !zone.includes(":")
          ? `${zone.slice(0, 3)}:${zone.slice(3)}`
          : zone;
        return `${date}T${time}${isoZone}`;
      },
    );
    return new Date(normalized).getTime();
  }

  function isPostWithinVisibilityWindow(post) {
    if (!post) return false;
    const now = Date.now();
    const explicitExpiries = [post.expiresAt, post.pinnedUntilUtc, post.eventEndAt]
      .filter(Boolean)
      .map(parseTimestamp);
    if (explicitExpiries.some((expiry) => !Number.isFinite(expiry) || expiry <= now)) return false;

    if (["events", "deals"].includes(post.category)) {
      const activityEndAt = parseEventEndAt(post);
      if (activityEndAt !== null && activityEndAt <= now) return false;
    }

    if (!["broadcast", "notification"].includes(post.type) || explicitExpiries.length) return true;
    const createdAt = parseTimestamp(post.createdAt);
    if (!Number.isFinite(createdAt)) return false;
    const expiresAt = createdAt + (
      post.type === "notification" ? NOTICE_VISIBILITY_MS : BROADCAST_VISIBILITY_MS
    );
    return expiresAt > now;
  }

  function parseEventEndAt(post) {
    const text = `${post.title || ""} ${post.summary || ""} ${post.details || ""}`;
    const monthNames = "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";
    const pattern = new RegExp(
      `\\b(${monthNames})\\s+(\\d{1,2})(?:\\s*(?:-|–|to)\\s*(?:(?:Mon(?:day)?|Tue(?:sday)?|Wed(?:nesday)?|Thu(?:rsday)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)\\s+)?(${monthNames})?\\s*(\\d{1,2}))?(?:,?\\s*(20\\d{2}))?`,
      "i",
    );
    const match = text.match(pattern);
    if (!match) return null;
    const endMonth = match[3] || match[1];
    const endDay = Number(match[4] || match[2]);
    const createdYear = new Date(post.createdAt).getFullYear();
    let year = Number(match[5]) || (Number.isFinite(createdYear) ? createdYear : new Date().getFullYear());
    if (!match[5]) {
      const startMonthIndex = new Date(`${match[1]} 1, ${year}`).getMonth();
      const endMonthIndex = new Date(`${endMonth} 1, ${year}`).getMonth();
      if (endMonthIndex < startMonthIndex) year += 1;
    }
    const date = new Date(`${endMonth} ${endDay}, ${year} 23:59:59`);
    const timestamp = date.getTime();
    return Number.isFinite(timestamp) ? timestamp : null;
  }

  function normalizeSeedPost(post) {
    const source = decodeText(post.source);
    const imageFromSource = source.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i)?.[1] ||
      source.match(/{%\s*include\s+media-figure\.html\b[^%]*?\bsrc=["']([^"']+)["'][^%]*%}/i)?.[1];
    const rawStatus = String(post.status || "").toLowerCase();
    const title = readableText(post.title);
    const topic = `${title} ${readableText(post.summary)}`.toLowerCase();
    const isRetailDeal = /\bamazon appliances\b|\bflipkart\b|\bajio winterwear\b|\bblack friday\b|\bhay!\s*offer\b/i.test(topic);
    const isEvent = post.category !== "deals" &&
      /\bchristmas market\b|\bchristmas in the village\b|\bseasons christmas show\b|\bfestival of trees\b|\blight up the port\b|\bsanta claus parade\b|\byuvan shankar raja\b|\bsufi qawwali\b|\bdastkari haat\b|\bconcert\b|\bparade\b|\bfestival\b|\bmarket\b/i.test(topic);
    const normalizedType = isRetailDeal
      ? "listing"
      : post.type === "evergreen" ? "wiki" : post.type;
    const pageKey = decodeText(post.pageKey || post.page_key || post.id);
    const seedPost = seedPostById.get(String(post.id)) || seedPostById.get(pageKey);
    const seedWiki = seedWikiByPageKey.get(pageKey);
    const pageUrl = [
      post.pageUrl,
      seedPost?.pageUrl,
      seedWiki?.url,
      seedPageUrlByKey.get(pageKey),
    ].map(decodeText).find((candidate) => {
      if (!candidate) return false;
      try {
        return new URL(candidate, window.location.href).origin === window.location.origin;
      } catch {
        return false;
      }
    }) || "";
    const communitySlug = pageUrl
      ? new URL(pageUrl, window.location.href).pathname.match(
        /^\/content\/([^/]+)\//,
      )?.[1]
      : "";
    const communityKey = decodeText(
      post.communityKey ||
      post.community_key ||
      post.hubId ||
      seedWiki?.communityKey ||
      seedWiki?.community_key ||
      (communitySlug ? `comm-${communitySlug}` : ""),
    );
    const replies = Array.isArray(post.replies) ? post.replies : [];
    const suppliedReplyCount = post.replyCount ?? post.reply_count;
    const parsedReplyCount = Number(suppliedReplyCount);
    const hasSuppliedReplyCount = Number.isSafeInteger(parsedReplyCount) &&
      suppliedReplyCount !== null && suppliedReplyCount !== "";
    const hasExternalComments = Boolean(
      pageKey &&
      communityKey &&
      (post.pageUrl || seedPost?.pageUrl || ["wiki", "guide-update"].includes(normalizedType)),
    );
    return {
      ...post,
      type: normalizedType,
      title,
      publicSlug: slugifyPost(decodeText(post.publicSlug || post.public_slug)) ||
        createPostSlug(title, decodeText(post.hub), post.createdAt),
      summary: readableText(post.summary).replace(/\s+/g, " ").trim(),
      details: readableText(post.source || post.details),
      hub: readableText(post.hub),
      category: isRetailDeal ? "deals" : isEvent ? "events" : resolvePrimaryCategory(post),
      listingType: isRetailDeal ? "Local Deals" : post.listingType,
      city: resolvePostCity(post),
      pageKey,
      pageUrl,
      communityKey,
      author: decodeText(post.author),
      source: readableText(source),
      image: decodeText(post.image || imageFromSource || ""),
      priority: String(post.priority || "").toLowerCase() === "high" ||
        String(post.priority || "").toLowerCase() === "critical" ? "Urgent" : post.priority,
      status: normalizedType === "listing"
        ? ["sold", "claimed"].includes(rawStatus) ? "Claimed"
          : ["pending", "reserved"].includes(rawStatus) ? "Pending" : "Available"
        : post.status || "Active",
      upvotes: Number(post.upvotes) || 0,
      replies,
      replyCount: hasExternalComments
        ? null
        : hasSuppliedReplyCount
          ? Math.max(0, parsedReplyCount, replies.length)
          : replies.length,
      saved: Boolean(post.saved),
      pinned: post.pinned === undefined
        ? seedPost?.pinned === true
        : post.pinned === true,
      resolved: post.resolved === true,
      canResolve: Boolean(post.canResolve),
      canEdit: Boolean(post.canEdit),
      voted: Boolean(post.voted),
      facts: Object.fromEntries(Object.entries(post.facts || {}).map(([label, value]) => [readableText(label), readableText(value)])),
    };
  }

  function decodeText(value) {
    const textarea = document.createElement("textarea");
    textarea.innerHTML = String(value ?? "");
    return textarea.value;
  }

  function slugifyPost(value) {
    return String(value || "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 140)
      .replace(/-+$/g, "");
  }

  function legacyPostSlug(post) {
    return slugifyPost(`${post.title}-${post.hub}-${String(post.createdAt || "").slice(0, 10)}`);
  }

  function createPostSlug(title, hub, createdAt) {
    const suffix = slugifyPost(String(createdAt || "").slice(0, 23));
    const base = slugifyPost(`${title}-${hub}`);
    if (!suffix) return base;
    const baseLimit = Math.max(1, 140 - suffix.length - 1);
    return `${base.slice(0, baseLimit).replace(/-+$/g, "")}-${suffix}`;
  }

  function readableText(value) {
    let text = String(value ?? "");
    for (let pass = 0; pass < 3; pass += 1) {
      const decoded = decodeText(text);
      if (decoded === text) break;
      text = decoded;
    }
    text = text
      .replace(/{%[\s\S]*?(?:%}|$)/g, " ")
      .replace(/{{[\s\S]*?(?:}|$)/g, " ")
      .replace(/{#[\s\S]*?(?:#}|$)/g, " ")
      .replace(/```(?:[a-z0-9_-]+)?\s*\n[\s\S]*?\n```/gi, " ")
      .replace(/```[\s\S]*$/g, " ")
      .replace(/\n{3,}/g, "\n\n");
    const blockTags = new Set([
      "ADDRESS", "ARTICLE", "BLOCKQUOTE", "DD", "DIV", "DL", "DT",
      "H1", "H2", "H3", "H4", "H5", "H6", "LI", "OL", "P", "SECTION",
      "TABLE", "TR", "UL",
    ]);
    const extractText = (node) => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent || "";
      if (node.nodeType !== Node.ELEMENT_NODE) return "";
      if (["CODE", "IFRAME", "OBJECT", "PRE", "SCRIPT", "STYLE", "SVG"].includes(node.tagName)) return "";
      if (node.tagName === "BR") return "\n";
      const content = Array.from(node.childNodes, extractText).join("");
      return blockTags.has(node.tagName) ? `\n${content}\n` : content;
    };

    for (let pass = 0; pass < 3; pass += 1) {
      const body = new DOMParser().parseFromString(text, "text/html").body;
      const extracted = extractText(body)
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
      const cleaned = extracted
        .replace(/{%[\s\S]*?(?:%}|$)/g, " ")
        .replace(/{{[\s\S]*?(?:}|$)/g, " ")
        .replace(/{#[\s\S]*?(?:#}|$)/g, " ")
        .replace(/```(?:[a-z0-9_-]+)?\s*\n[\s\S]*?\n```/gi, " ")
        .replace(/```[\s\S]*$/g, " ")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
      if (cleaned === text) break;
      text = cleaned;
    }
    return text;
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(posts));
      return true;
    } catch (error) {
      console.error("Could not save community posts on this device.", error);
      showPersistenceWarning(error, false);
      return false;
    }
  }

  function isSamplePost(post) {
    const id = String(post?.id || "");
    return id.startsWith("seed-") ||
      id.startsWith("civic-seed-") ||
      id === "marketplace-solid-wood-entry-bench" ||
      [
        "marketplace-mississauga-bicycle-tune-up",
        "marketplace-winter-coat-mutual-aid",
        "marketplace-community-winter-market-discount",
        "marketplace-north-york-bike-locker-rental",
        "listing-mvlmumn6-6xsvamzr",
      ].includes(id);
  }

  async function postAction(post, action, extra) {
    persist();
    await communitySyncPromise;
    const endpoint = window.ResiHubApi?.ENDPOINTS?.communityPosts;
    if (!endpoint) return;
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ action, id: post.id, actor_id: getActorId(), ...extra }),
      });
      const payload = await response.json();
      if (!response.ok || payload?.success !== true) {
        throw new Error(payload?.error || `Community post update failed (${response.status}).`);
      }
      if (payload.post) {
        const updatedPost = normalizeSeedPost(payload.post);
        posts = posts.map((item) => item.id === updatedPost.id ? updatedPost : item);
        persist();
        render();
      }
    } catch (error) {
      showPersistenceWarning(error);
    }
  }

  function getActorId() {
    const key = "hubcollective:anonymous-actor:v1";
    let id = localStorage.getItem(key);
    if (!/^[a-f0-9]{32}$/i.test(id || "")) {
      const bytes = new Uint8Array(16);
      if (window.crypto?.getRandomValues) window.crypto.getRandomValues(bytes);
      else bytes.forEach((_, index) => { bytes[index] = Math.floor(Math.random() * 256); });
      id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
      localStorage.setItem(key, id);
    }
    return id;
  }

  function showPersistenceWarning(error, deviceSaved = true) {
    const confirmation = document.getElementById("publishConfirmation");
    if (!confirmation) return;
    confirmation.hidden = false;
    confirmation.querySelector("span").textContent = deviceSaved
      ? `Saved on this device. Server sync failed: ${error.message}`
      : `Could not access saved posts on this device: ${error.message}`;
    confirmation.dataset.syncFailed = "true";
  }

  async function syncCommunityPosts() {
    const endpoint = window.ResiHubApi?.ENDPOINTS?.communityPosts;
    if (!endpoint) return;
    try {
      const response = await fetch(`${endpoint}?actor_id=${encodeURIComponent(getActorId())}`, { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error(`Community feed sync failed (${response.status}).`);
      const payload = await response.json();
      if (!Array.isArray(payload.posts)) return;
      const serverPosts = payload.posts.filter((post) => !isSamplePost(post));
      const civicSeedIds = new Set((seed.posts || [])
        .filter((post) => String(post.id || "").startsWith("civic-seed-"))
        .map((post) => String(post.id)));
      const byId = new Map(serverPosts
        .filter((post) => !civicSeedIds.has(String(post.id)))
        .map((post) => [post.id, normalizeSeedPost(post)]));
      posts = posts.map((post) => {
        const serverPost = byId.get(post.id);
        if (!serverPost) return post;

        const currentSeed = seedPostById.get(String(post.id)) ||
          seedPostById.get(String(post.pageKey || ""));
        if (!currentSeed) return serverPost;

        const merged = { ...serverPost, ...currentSeed };
        ["upvotes", "replies", "replyCount", "saved", "voted", "pinned", "resolved", "canResolve", "canEdit"]
          .forEach((key) => {
            if (serverPost[key] !== undefined) merged[key] = serverPost[key];
          });
        return normalizeSeedPost(merged);
      });
      serverPosts.forEach((post) => {
        if (civicSeedIds.has(String(post.id))) return;
        if (!posts.some((item) => item.id === post.id)) posts.unshift(normalizeSeedPost(post));
      });
      posts = posts.filter(isPostWithinVisibilityWindow);
      const storedIds = new Set(serverPosts.map((post) => post.id));
      const missingPosts = posts.filter((post) => !storedIds.has(post.id));
      if (missingPosts.length) {
        for (let index = 0; index < missingPosts.length; index += 25) {
          const migration = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json", "Accept": "application/json" },
            body: JSON.stringify({ action: "seed", posts: missingPosts.slice(index, index + 25) }),
          });
          if (!migration.ok) throw new Error(`Community archive sync failed (${migration.status}).`);
        }
      }
      persist();
      render();
      openLinkedPost();
    } catch (error) {
      showPersistenceWarning(error);
    }
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;",
    })[char]);
  }

  function formattedDetails(value, title) {
    const text = readableText(value);
    const formatter = window.ResiHubContentFormatter;
    if (!formatter) return escapeHtml(text).replace(/\n/g, "<br>");

    let html = formatter.markdownToHtml(text);
    if (!/^\s*```/.test(text)) {
      const codeBlock = new DOMParser().parseFromString(html, "text/html")
        .body.querySelector("pre code");
      if (
        codeBlock &&
        codeBlock.textContent.trim().length > text.trim().length * 0.5
      ) {
        // Rendered wiki indentation can make most prose look like a code block.
        const unindented = text.replace(/^[\t ]+/gm, "");
        if (unindented !== text) {
          const normalizedHtml = formatter.markdownToHtml(unindented);
          const normalized = new DOMParser().parseFromString(normalizedHtml, "text/html");
          if (!normalized.body.querySelector("pre code")) html = normalizedHtml;
        }
      }
    }

    const rendered = new DOMParser().parseFromString(html, "text/html");
    const firstBlock = rendered.body.firstElementChild;
    const normalizedTitle = String(title || "")
      .replace(/\s+/g, " ")
      .trim()
      .toLocaleLowerCase();
    const firstBlockText = firstBlock?.textContent
      .replace(/\s+/g, " ")
      .trim()
      .toLocaleLowerCase();
    if (
      normalizedTitle &&
      firstBlock &&
      /^(H[1-6]|P)$/.test(firstBlock.tagName) &&
      firstBlockText === normalizedTitle
    ) {
      firstBlock.remove();
    }
    return rendered.body.innerHTML;
  }

  const SMALL_HEADING_WORDS = new Set([
    "a", "an", "and", "as", "at", "but", "by", "for", "in", "of", "on", "or",
    "the", "to", "up", "via", "with",
  ]);

  function titleCaseSectionHeading(value) {
    let capitalizeNext = true;
    return String(value).toLocaleLowerCase().split(/(\s+)/).map((token) => {
      if (!token.trim()) return token;
      if (/^[—-]+$/.test(token)) {
        capitalizeNext = true;
        return token;
      }

      const result = capitalizeNext || !SMALL_HEADING_WORDS.has(token)
        ? token.replace(/^[a-z]/, (letter) => letter.toLocaleUpperCase())
        : token;
      capitalizeNext = false;
      return result;
    }).join("");
  }

  function addPageTableOfContents(post, prose) {
    if (!prose || prose.querySelector(".wiki-table-of-contents, .wiki-toc")) return;

    if (["review", "wiki", "evergreen", "guide-update"].includes(post.type)) {
      prose.querySelectorAll("p").forEach((paragraph) => {
        const [child] = paragraph.children;
        if (
          paragraph.children.length !== 1 ||
          !["B", "STRONG"].includes(child.tagName)
        ) return;

        const text = paragraph.textContent.trim();
        const letters = text.replace(/[^a-z]/gi, "");
        if (letters.length < 4 || letters !== letters.toLocaleUpperCase()) return;

        const heading = document.createElement("h2");
        heading.textContent = titleCaseSectionHeading(text);
        paragraph.replaceWith(heading);
      });
    }

    const headings = Array.from(prose.querySelectorAll("h2, h3"))
      .filter((heading) => heading.textContent.trim());
    if (!headings.length) return;

    const headingSet = new Set(headings);
    const usedIds = new Set(Array.from(document.querySelectorAll("[id]"))
      .filter((element) => !headingSet.has(element))
      .map((element) => element.id)
      .filter(Boolean));
    const list = document.createElement("div");
    list.className = "wiki-toc__nav";

    headings.forEach((heading, index) => {
      const text = heading.textContent.trim();
      const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      const baseId = heading.id && !usedIds.has(heading.id)
        ? heading.id
        : `wiki-section-${slug || index + 1}`;
      let id = baseId;
      let suffix = 2;
      while (usedIds.has(id)) id = `${baseId}-${suffix++}`;
      heading.id = id;
      usedIds.add(id);

      const link = document.createElement("a");
      link.className = `wiki-toc__link${heading.tagName === "H3" ? " wiki-toc__link--h3" : ""}`;
      link.href = `#${id}`;
      link.textContent = text;
      list.append(link);
    });

    const nav = document.createElement("nav");
    nav.className = "wiki-toc";
    nav.setAttribute("aria-label", "On this page");
    const title = document.createElement("span");
    title.className = "wiki-toc__label";
    title.textContent = "On this page";
    nav.append(title, list);
    prose.prepend(nav);
  }

  function addFeedCommunityNavigation(post, prose) {
    if (
      post.pageUrl ||
      !prose ||
      prose.querySelector(".wiki-community-nav") ||
      !post.communityKey ||
      !["review", "wiki", "evergreen", "guide-update"].includes(post.type)
    ) return;

    const communityKey = String(post.communityKey).toLowerCase();
    const communitySlug = communityKey.replace(/^comm-/, "");
    if (!communitySlug) return;

    const hub = hubs.find((item) =>
      [item.id, item.name].some((value) => String(value || "").toLowerCase() === communityKey) ||
      slugifyPost(item.name) === communitySlug,
    );
    const baseUrl = (document.body?.dataset.baseurl || "").replace(/\/+$/, "");
    let homeUrl;
    try {
      homeUrl = new URL(hub?.url || `${baseUrl}/content/${communitySlug}/`, window.location.href);
    } catch (error) {
      console.error("Could not create the community home link.", error);
      return;
    }
    if (homeUrl.origin !== window.location.origin) {
      console.error("Community home link must stay on this site.", { communityKey });
      return;
    }

    const communityPages = [];
    const communityPageUrls = new Set();
    const communityPageIds = new Set();
    const pageCandidates = [
      ...(seed.posts || []),
      ...posts,
      post,
    ];
    pageCandidates
      .filter((item) =>
        [item.communityKey, item.hubId].some((key) => String(key || "").toLowerCase() === communityKey) &&
        ["review", "wiki", "evergreen", "guide-update"].includes(item.type) &&
        (item.pageUrl || item.id === post.id),
      )
      .forEach((item) => {
        const url = canonicalPostUrl(item);
        const pageId = String(item.id || item.pageKey || "");
        if (
          !url ||
          url.pathname === homeUrl.pathname ||
          communityPageUrls.has(url.href) ||
          (pageId && communityPageIds.has(pageId))
        ) {
          return;
        }
        communityPageUrls.add(url.href);
        if (pageId) communityPageIds.add(pageId);
        communityPages.push({ post: item, url });
      });
    communityPages.sort((left, right) =>
      left.post.title.localeCompare(right.post.title),
    );
    if (!communityPages.length) return;

    const dialogId = `feed-wiki-pages-${slugifyPost(post.id) || communitySlug}`;
    const nav = document.createElement("nav");
    nav.className = "wiki-community-nav";
    nav.setAttribute("aria-label", "Community pages");

    const homeLink = document.createElement("a");
    homeLink.className = "wiki-community-nav__home";
    homeLink.href = homeUrl.href;
    const homeIcon = document.createElement("i");
    homeIcon.className = "fa-solid fa-house";
    homeIcon.setAttribute("aria-hidden", "true");
    const homeLabel = document.createElement("span");
    homeLabel.textContent = `${hub?.name || post.hub || "Community"} home`;
    homeLink.append(homeIcon, homeLabel);
    nav.append(homeLink);

    const browseButton = document.createElement("button");
    browseButton.className = "wiki-community-nav__browse";
    browseButton.type = "button";
    browseButton.setAttribute("aria-haspopup", "dialog");
    browseButton.setAttribute("aria-controls", dialogId);
    const browseIcon = document.createElement("i");
    browseIcon.className = "fa-solid fa-list";
    browseIcon.setAttribute("aria-hidden", "true");
    const browseLabel = document.createElement("span");
    browseLabel.textContent = "Browse community pages";
    const count = document.createElement("span");
    count.className = "wiki-community-nav__count";
    count.textContent = String(communityPages.length);
    browseButton.append(browseIcon, browseLabel, count);
    nav.append(browseButton);

    const dialog = document.createElement("dialog");
    dialog.className = "wiki-pages-dialog";
    dialog.id = dialogId;
    dialog.setAttribute("aria-labelledby", `${dialogId}-title`);

    const header = document.createElement("div");
    header.className = "wiki-pages-dialog__header";
    const headingBlock = document.createElement("div");
    const eyebrow = document.createElement("p");
    eyebrow.className = "wiki-pages-dialog__eyebrow";
    eyebrow.textContent = hub?.name || post.hub || "Community";
    const heading = document.createElement("h2");
    heading.id = `${dialogId}-title`;
    heading.textContent = "Community pages";
    const pageCount = document.createElement("p");
    pageCount.className = "wiki-pages-dialog__count";
    pageCount.textContent = `${communityPages.length} pages`;
    headingBlock.append(eyebrow, heading, pageCount);

    const closeForm = document.createElement("form");
    closeForm.method = "dialog";
    const closeButton = document.createElement("button");
    closeButton.className = "wiki-pages-dialog__close";
    closeButton.type = "submit";
    closeButton.setAttribute("aria-label", "Close page browser");
    const closeIcon = document.createElement("i");
    closeIcon.className = "fa-solid fa-xmark";
    closeIcon.setAttribute("aria-hidden", "true");
    closeButton.append(closeIcon);
    closeForm.append(closeButton);
    header.append(headingBlock, closeForm);
    dialog.append(header);

    const searchLabel = document.createElement("label");
    searchLabel.className = "wiki-pages-dialog__search-label";
    searchLabel.htmlFor = `${dialogId}-search`;
    searchLabel.textContent = "Search pages";
    const search = document.createElement("div");
    search.className = "wiki-pages-dialog__search";
    const searchIcon = document.createElement("i");
    searchIcon.className = "fa-solid fa-magnifying-glass";
    searchIcon.setAttribute("aria-hidden", "true");
    const searchInput = document.createElement("input");
    searchInput.id = `${dialogId}-search`;
    searchInput.type = "search";
    searchInput.placeholder = "Search by page title";
    searchInput.autocomplete = "off";
    search.append(searchIcon, searchInput);
    dialog.append(searchLabel, search);

    const emptyState = document.createElement("p");
    emptyState.className = "wiki-pages-dialog__empty";
    emptyState.setAttribute("role", "status");
    emptyState.setAttribute("aria-live", "polite");
    emptyState.hidden = true;
    emptyState.textContent = "No pages match your search.";
    dialog.append(emptyState);

    const list = document.createElement("div");
    list.className = "wiki-pages-dialog__list";
    list.setAttribute("aria-label", `Pages in ${hub?.name || post.hub || "community"}`);
    communityPages.forEach(({ post: communityPost, url }) => {
      const link = document.createElement("a");
      link.className = "wiki-pages-dialog__link";
      link.href = url.href;
      link.dataset.searchText = communityPost.title.toLocaleLowerCase();
      const title = document.createElement("span");
      title.textContent = communityPost.title;
      link.append(title);
      if (communityPost.id === post.id) {
        link.setAttribute("aria-current", "page");
        const currentLabel = document.createElement("span");
        currentLabel.className = "wiki-pages-dialog__current";
        currentLabel.textContent = "Current page";
        link.append(currentLabel);
      }
      list.append(link);
    });
    dialog.append(list);
    nav.append(dialog);
    prose.insertBefore(nav, prose.firstChild);
    window.ResiHubWikiReading?.initializePage?.(nav);
  }

  function relativeTime(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "Recently";
    const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
    if (seconds < 60) return "Just now";
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    return `${Math.floor(seconds / 86400)}d ago`;
  }

  function exactTime(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "Recently";
    let timeZone = "";
    try {
      timeZone = localStorage.getItem("hubcollective:timezone") || "";
    } catch (error) {
      console.error("Could not read the selected time zone.", error);
    }
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
      ...(timeZone ? { timeZone } : {}),
    }).format(date);
  }

  function score(post) {
    return post.upvotes * 2 + (post.replyCount ?? post.replies.length) * 3 + (post.saved ? 2 : 0);
  }

  function getFollowedHubIds() {
    const prefix = "hubcollective:community-follow:v1:";
    try {
      return hubs
        .filter((hub) => localStorage.getItem(`${prefix}${hub.id}`) === "true")
        .map((hub) => hub.id);
    } catch (error) {
      console.error("Could not read followed community hubs.", error);
      return [];
    }
  }

  function getScopedHubIds() {
    if (activeHub === "all") return [];
    if (activeHub === "my") return getFollowedHubIds();
    return [activeHub];
  }

  function matchesHubScope(post) {
    if (activeHub === "all") return true;
    return getScopedHubIds().includes(post.hubId);
  }

  function postIsUrgent(post) {
    if (!["broadcast", "notification"].includes(post.type) ||
      !["urgent", "high", "critical"].includes(String(post.priority || "").toLowerCase())) return false;
    const expiry = new Date(post.pinnedUntilUtc || post.expiresAt || "").getTime();
    return Number.isFinite(expiry) && expiry > Date.now();
  }

  function postAgeHours(post) {
    const createdAt = new Date(post.createdAt).getTime();
    return Number.isFinite(createdAt) ? Math.max(0, (Date.now() - createdAt) / 3600000) : Infinity;
  }

  function recentReplies(post) {
    const since = Date.now() - 24 * 3600000;
    return post.replies.filter((reply) => {
      const timestamp = new Date(reply.createdAt || reply.created_at || "").getTime();
      return Number.isFinite(timestamp) && timestamp >= since;
    });
  }

  function latestReplyAt(post) {
    return post.replies.reduce((latest, reply) => {
      const timestamp = new Date(reply.createdAt || reply.created_at || "").getTime();
      return Number.isFinite(timestamp) ? Math.max(latest, timestamp) : latest;
    }, new Date(post.createdAt).getTime() || 0);
  }

  function forYouScore(post) {
    const helpfulVotes = Number(post.upvotes) || 0;
    const replyVelocity = recentReplies(post).length;
    const relevance = (helpfulVotes + replyVelocity * 3) / Math.pow(postAgeHours(post) + 2, 1.5);
    const followed = getFollowedHubIds();
    const selected = getScopedHubIds();
    const affinity = followed.includes(post.hubId) ? 250 : selected.includes(post.hubId) ? 100 : 0;
    return relevance + affinity + (isPostInUserCity(post) ? 300 : 0) + (postIsUrgent(post) ? 1000 : 0);
  }

  function matchesTypeFilter(post) {
    if (activeType === "all") return true;
    if (activeType === "broadcast") {
      return post.type === "notification" ||
        (post.type === "broadcast" && post.category !== "events" && post.category !== "deals");
    }
    if (activeType === "discussion") return ["update", "guide-update"].includes(post.type);
    if (activeType === "event") return post.category === "events";
    if (activeType === "deals") return post.category === "deals";
    if (activeType === "request") {
      return ["ask", "offer"].includes(post.type) ||
        (post.type === "listing" && /wanted|mutual aid|request/i.test(post.listingType || ""));
    }
    return false;
  }

  function lastUpdatedAt(post) {
    const timestamps = [
      post.updatedAt,
      post.updated_at,
      post.lastModifiedAt,
      post.last_modified_at,
      post.lastModified,
      post.last_modified,
      post.lastChecked,
      post.last_checked,
      post.lastVerifiedAt,
      post.last_verified_at,
      post.createdAt,
      post.created_at,
      post.date,
      ...post.replies.flatMap((reply) => [
        reply.updatedAt,
        reply.updated_at,
        reply.createdAt,
        reply.created_at,
      ]),
    ].map((value) => new Date(value).getTime()).filter(Number.isFinite);
    return timestamps.length ? Math.max(...timestamps) : 0;
  }

  function resolvePrimaryCategory(post) {
    const explicit = String(post.category || post.primaryCategory || post.primary_category || "")
      .toLowerCase().replace(/[^a-z]/g, "");
    const aliases = {
      deal: "deals", deals: "deals", offers: "deals", events: "events", event: "events",
      food: "food", movies: "movies", movie: "movies", education: "education",
      stocks: "stocks", stock: "stocks", travel: "travel", notice: "notices",
      notices: "notices", transit: "notices", utilities: "notices", weather: "notices",
      safety: "notices", community: "more", more: "more",
    };
    if (aliases[explicit]) return aliases[explicit];

    const topic = [post.tags, post.category_tags, post.title, post.summary, post.hub]
      .flat()
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    if (/\b(deal|deals|sale|discount|offer|offers|coupon|black friday)\b/.test(topic)) return "deals";
    if (/\b(stock|stocks|stock market|investor|investors|portfolio|portfolios|shares|equity)\b/.test(topic)) return "stocks";
    if (/\b(event|events|festival|parade|concert|fair|market|happening)\b/.test(topic)) return "events";
    if (/\b(food|eat|eats|restaurant|restaurants|recipe|cafe|cafes|grocery|groceries)\b/.test(topic)) return "food";
    if (/\b(movie|movies|film|films|cinema|watching|shows|streaming)\b/.test(topic)) return "movies";
    if (/\b(education|school|schools|learning|course|courses|student|students|kids|cadet|exam|exams)\b/.test(topic)) return "education";
    if (/\b(travel|trip|trips|visa|passport|tourism|itinerary|flight|flights)\b/.test(topic)) return "travel";
    if (post.type === "notification" || /\b(notice|notices|alert|alerts|advisory|advisories|reminder|reminders|closure|closures|sweeping)\b/.test(topic)) return "notices";
    return "more";
  }

  function resolvePostCity(post) {
    const explicit = String(post.city || post.cityTag || post.city_tag || "").trim();
    const explicitCity = CITY_NAMES.find((city) => city.toLowerCase() === explicit.toLowerCase());
    if (explicitCity) return explicitCity;
    if (explicit) return explicit;
    const topic = [post.tags, post.title, post.summary, post.hub, post.pickupArea]
      .flat().filter(Boolean).join(" ").toLowerCase();
    return CITY_NAMES.find((city) => new RegExp(`\\b${city.toLowerCase()}\\b`).test(topic)) || "";
  }

  function availableCities() {
    const known = new Map(CITY_NAMES.map((city) => [city.toLowerCase(), city]));
    posts.forEach((post) => {
      const city = String(post.city || "").trim();
      if (city && !known.has(city.toLowerCase())) known.set(city.toLowerCase(), city);
    });
    const preferred = CITY_NAMES.filter((city) => known.has(city.toLowerCase()));
    const additional = Array.from(known.values())
      .filter((city) => !CITY_NAMES.some((knownCity) => knownCity.toLowerCase() === city.toLowerCase()))
      .sort((a, b) => a.localeCompare(b));
    return [...preferred, ...additional];
  }

  function syncCitySelect(select, selectedCity) {
    if (!select) return;
    const options = ['<option value="">All cities</option>', ...availableCities().map((city) =>
      `<option value="${escapeHtml(city)}">${escapeHtml(city)}</option>`
    )];
    select.innerHTML = options.join("");
    const normalized = availableCities().find((city) => city.toLowerCase() === String(selectedCity || "").toLowerCase()) || "";
    select.value = normalized;
  }

  function nearestSupportedCity(latitude, longitude) {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return "";
    const toRadians = (degrees) => degrees * Math.PI / 180;
    let nearestCity = "";
    let nearestDistance = Infinity;
    LOCATION_CITY_COORDINATES.forEach((city) => {
      const latitudeDelta = toRadians(city.latitude - latitude);
      const longitudeDelta = toRadians(city.longitude - longitude);
      const distance = 2 * Math.asin(Math.sqrt(
        Math.sin(latitudeDelta / 2) ** 2 +
        Math.cos(toRadians(latitude)) * Math.cos(toRadians(city.latitude)) *
        Math.sin(longitudeDelta / 2) ** 2,
      ));
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestCity = city.name;
      }
    });
    return nearestCity;
  }

  function isPostInUserCity(post) {
    return Boolean(userLocationCity && post.city &&
      post.city.toLowerCase() === userLocationCity.toLowerCase());
  }

  function setLocationStatus(message) {
    const status = document.getElementById("locationStatus");
    if (status) status.textContent = message;
  }

  function setWeatherStatus(message) {
    const status = document.getElementById("weatherStatus");
    if (status) status.textContent = message;
  }

  async function loadLocalWeather(latitude, longitude) {
    const requestId = ++weatherRequestId;
    const result = document.getElementById("weatherResult");
    const temperature = document.getElementById("weatherTemperature");
    const description = document.getElementById("weatherDescription");
    setWeatherStatus("Loading local weather…");

    try {
      const location = `${latitude},${longitude}`;
      const response = await fetch(`https://wttr.in/${encodeURIComponent(location)}?format=j1`, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`Weather service returned ${response.status}.`);
      const data = await response.json();
      if (requestId !== weatherRequestId) return;

      const current = data.current_condition?.[0];
      const temperatureC = String(current?.temp_C || "").trim();
      const temperatureF = String(current?.temp_F || "").trim();
      if (!/^-?\d+(?:\.\d+)?$/.test(temperatureC)) {
        throw new Error("Weather service returned invalid conditions.");
      }

      const feelsLikeC = String(current.FeelsLikeC || "").trim();
      const feelsLikeF = String(current.FeelsLikeF || "").trim();
      const condition = String(current.weatherDesc?.[0]?.value || "Conditions unavailable").trim();
      const observedAt = String(current.observation_time || "").trim();
      const area = String(data.nearest_area?.[0]?.areaName?.[0]?.value || "").trim();
      const temperatureLabel = `${temperatureC}°C${/^-?\d+(?:\.\d+)?$/.test(temperatureF) ? ` / ${temperatureF}°F` : ""}`;
      const feelsLikeLabel = /^-?\d+(?:\.\d+)?$/.test(feelsLikeC)
        ? `Feels like ${feelsLikeC}°C${/^-?\d+(?:\.\d+)?$/.test(feelsLikeF) ? ` / ${feelsLikeF}°F` : ""}`
        : "";

      temperature.textContent = temperatureLabel;
      description.textContent = [condition, feelsLikeLabel, observedAt ? `Observed ${observedAt}` : ""]
        .filter(Boolean)
        .join(" · ");
      result.hidden = false;
      setWeatherStatus(area ? `Current conditions near ${area}.` : "Current conditions for your location.");
    } catch (error) {
      if (requestId !== weatherRequestId) return;
      result.hidden = true;
      setWeatherStatus("Weather is temporarily unavailable. Please try again later.");
    }
  }

  function requestUserLocation(selectNearbySort = false) {
    if (!navigator.geolocation) {
      setLocationStatus("Location access is unavailable in this browser.");
      setWeatherStatus("Location access is unavailable in this browser.");
      return;
    }
    if (locationRequestPending) return;

    locationRequestPending = true;
    const locationButton = document.getElementById("requestLocationButton");
    const weatherButton = document.getElementById("requestWeatherLocationButton");
    [locationButton, weatherButton].forEach((button) => {
      if (button) button.disabled = true;
    });
    setLocationStatus("Requesting location access…");
    setWeatherStatus("Requesting location access…");
    navigator.geolocation.getCurrentPosition((position) => {
      userLocationCity = nearestSupportedCity(position.coords.latitude, position.coords.longitude);
      locationRequestPending = false;
      if (locationButton) {
        locationButton.disabled = false;
        locationButton.textContent = "Update my location";
      }
      if (weatherButton) {
        weatherButton.disabled = false;
        weatherButton.textContent = "Refresh weather";
      }
      if (selectNearbySort) activeSort = "nearby";
      setLocationStatus(userLocationCity
        ? `Using ${userLocationCity} as your closest supported area. Nearby events and posts are prioritized. Your precise location is not stored by this site; it is shared with wttr.in for weather.`
        : "Your location was received but could not be matched to a supported area.");
      loadLocalWeather(position.coords.latitude, position.coords.longitude);
      render();
    }, (error) => {
      locationRequestPending = false;
      if (locationButton) locationButton.disabled = false;
      if (weatherButton) weatherButton.disabled = false;
      const message = error.code === error.PERMISSION_DENIED
        ? "Location access was denied. Allow it in your browser settings to see nearby events and posts."
        : error.code === error.POSITION_UNAVAILABLE
          ? "Your location is unavailable right now. Please try again."
          : error.code === error.TIMEOUT
            ? "The location request timed out. Please try again."
            : "Your location could not be determined. Please try again.";
      setLocationStatus(message);
      setWeatherStatus(error.code === error.PERMISSION_DENIED
        ? "Location access was denied. Allow it in your browser settings to see local weather."
        : message);
      if (selectNearbySort) render();
    }, { enableHighAccuracy: false, maximumAge: 600000, timeout: 10000 });
  }

  function categoryForFeed(post) {
    return CATEGORY_IDS.has(post.category) ? post.category : "more";
  }

  function wikiCategory(wiki) {
    if (CATEGORY_IDS.has(wiki.category)) return wiki.category;
    const topic = `${wiki.title || ""} ${wiki.category || ""}`.toLowerCase();
    if (/rockies|india.*canada|travel|itinerar/.test(topic)) return "travel";
    if (/stock|invest/.test(topic)) return "stocks";
    if (/food|recipe|cuisine/.test(topic)) return "food";
    if (/education|course|school|learning/.test(topic)) return "education";
    if (/photography/.test(topic)) return "more";
    return "more";
  }

  function categoryActivity() {
    const categories = CATEGORY_DEFINITIONS.map((category) => {
      const categoryPosts = posts.filter((post) => categoryForFeed(post) === category.id);
      const categoryWikis = (seed.wikis || []).filter((wiki) => wikiCategory(wiki) === category.id && wiki.url);
      const categoryReviews = category.id === "reviews" ? seedReviews : [];
      const categoryHubs = hubs.filter((hub) => (hub.category || "more") === category.id && hub.url);
      const newCount = categoryNewCount(category.id, categoryPosts);
      return {
        ...category,
        count: categoryPosts.length + categoryWikis.length + categoryReviews.length + categoryHubs.length,
        postCount: categoryPosts.length,
        wikiCount: categoryWikis.length,
        reviewCount: categoryReviews.length,
        communityCount: categoryHubs.length,
        newCount,
        posts: categoryPosts,
      };
    }).filter((category) => category.count > 0)
      .sort((a, b) => {
        if (a.id === "more") return b.id === "more" ? 0 : 1;
        if (b.id === "more") return -1;
        const itemCountA = a.postCount || a.wikiCount + a.communityCount;
        const itemCountB = b.postCount || b.wikiCount + b.communityCount;
        return itemCountB - itemCountA || a.name.localeCompare(b.name);
      });
    return { categories };
  }

  function categoryResources(categoryId) {
    if (!categoryId) return [];
    const reviewCards = categoryId === "reviews"
      ? seedReviews.map((review) => resourceCard(review.title, review.summary || "Community review", review.url, "Review"))
      : [];
    const wikiCards = (seed.wikis || [])
      .filter((wiki) => wikiCategory(wiki) === categoryId && wiki.url)
      .map((wiki) => resourceCard(wiki.title, "Community guide", wiki.url, "Wiki guide"));
    const hubCards = hubs
      .filter((hub) => (hub.category || "more") === categoryId && hub.url)
      .map((hub) => resourceCard(hub.name, hub.purpose || "Local updates and shared community knowledge.", hub.url, "Community hub"));
    return [...reviewCards, ...wikiCards, ...hubCards];
  }

  function resourceCard(title, summary, url, label) {
    return `<article class="civic-card civic-resource-card">
      <div class="civic-card__body">
        <div class="civic-card__meta"><span>${escapeHtml(label)}</span></div>
        <h2><a href="${escapeHtml(url)}">${escapeHtml(readableText(title))}</a></h2>
        <p>${escapeHtml(readableText(summary))}</p>
      </div>
    </article>`;
  }

  function categoryNewCount(categoryId, categoryPosts) {
    let visitedAt = 0;
    try {
      const visits = JSON.parse(localStorage.getItem(CATEGORY_VISITS_KEY) || "{}");
      visitedAt = Number(visits[categoryId]) || 0;
    } catch (error) {
      console.error("Could not read category visit history.", error);
    }
    const since = visitedAt || Date.now() - 7 * 86400000;
    return categoryPosts.filter((post) => new Date(post.createdAt).getTime() > since).length;
  }

  function markCategoryVisited(categoryId) {
    try {
      const visits = JSON.parse(localStorage.getItem(CATEGORY_VISITS_KEY) || "{}");
      visits[categoryId] = Date.now();
      localStorage.setItem(CATEGORY_VISITS_KEY, JSON.stringify(visits));
    } catch (error) {
      console.error("Could not save category visit history.", error);
    }
  }

  function filteredPosts() {
    let list = posts.filter((post) =>
      matchesHubScope(post) &&
      (!savedOnly || post.saved) &&
      (activeCategory || activeType === "deals" || (post.type !== "wiki" && post.category !== "deals")) &&
      (!activeCategory || categoryForFeed(post) === activeCategory) &&
      (!activeCity || post.city === activeCity),
    );
    list = list.filter(matchesTypeFilter);
    const query = searchText.toLowerCase();
    if (query) {
      list = list.filter((post) => [
        post.title, post.summary, post.details, post.author, post.hub,
        post.pickupArea, post.tags?.join(" "), post.listingType,
      ].join(" ").toLowerCase().includes(query));
    }
    list.sort((a, b) => {
      if (activeSort === "latest") {
        const createdAtDifference = new Date(b.createdAt || b.date).getTime() -
          new Date(a.createdAt || a.date).getTime();
        return Number.isFinite(createdAtDifference) && createdAtDifference !== 0
          ? createdAtDifference
          : lastUpdatedAt(b) - lastUpdatedAt(a);
      }
      if (activeSort === "urgent") {
        return Number(isPostInUserCity(b)) - Number(isPostInUserCity(a)) ||
          Number(postIsUrgent(b)) - Number(postIsUrgent(a)) ||
          Number(getScopedHubIds().includes(b.hubId)) - Number(getScopedHubIds().includes(a.hubId)) ||
          new Date(b.createdAt) - new Date(a.createdAt);
      }
      if (activeSort === "nearby") {
        return Number(isPostInUserCity(b)) - Number(isPostInUserCity(a)) ||
          new Date(b.createdAt) - new Date(a.createdAt);
      }
      if (activeSort === "discussions") {
        return latestReplyAt(b) - latestReplyAt(a) ||
          recentReplies(b).length - recentReplies(a).length ||
          new Date(b.createdAt) - new Date(a.createdAt);
      }
      if (activeSort === "top") {
        const cutoff = Date.now() - topWindowDays * 86400000;
        const inWindowA = new Date(a.createdAt).getTime() >= cutoff;
        const inWindowB = new Date(b.createdAt).getTime() >= cutoff;
        return Number(inWindowB) - Number(inWindowA) ||
          (inWindowA ? (Number(b.verifiedVotes) || score(b)) - (Number(a.verifiedVotes) || score(a)) : 0) ||
          new Date(b.createdAt) - new Date(a.createdAt);
      }
      return forYouScore(b) - forYouScore(a) ||
        new Date(b.createdAt) - new Date(a.createdAt);
    });
    if (activeSort === "urgent") return list.filter(postIsUrgent);
    if (activeSort === "top") {
      const cutoff = Date.now() - topWindowDays * 86400000;
      return list.filter((post) => new Date(post.createdAt).getTime() >= cutoff);
    }
    return list;
  }

  function loadSiteSearchIndex() {
    if (!siteSearchIndexPromise) {
      const baseUrl = document.body?.dataset.baseurl || "";
      siteSearchIndexPromise = fetch(`${baseUrl}/search-index.json`, {
        headers: { Accept: "application/json" },
      }).then((response) => {
        if (!response.ok) throw new Error(`Search index request failed (${response.status}).`);
        return response.json();
      }).then((entries) => {
        if (!Array.isArray(entries)) throw new Error("Search index response must be an array.");
        return entries;
      }).catch((error) => {
        siteSearchIndexPromise = null;
        throw error;
      });
    }
    return siteSearchIndexPromise;
  }

  function closeSiteSearchResults() {
    const input = document.getElementById("feedSearch");
    const results = document.getElementById("siteSearchResults");
    if (results) results.hidden = true;
    input?.setAttribute("aria-expanded", "false");
  }

  async function updateSiteSearchResults(query) {
    const input = document.getElementById("feedSearch");
    const results = document.getElementById("siteSearchResults");
    if (!input || !results) return;
    const requestId = ++siteSearchRequestId;
    const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    if (!terms.length) {
      closeSiteSearchResults();
      results.replaceChildren();
      return;
    }

    input.setAttribute("aria-expanded", "true");
    results.hidden = false;
    results.classList.add("is-message");
    results.textContent = "Searching all community content…";
    try {
      const entries = await loadSiteSearchIndex();
      if (requestId !== siteSearchRequestId) return;
      const matches = entries.map((entry) => {
        const title = String(entry.title || "");
        const text = String(entry.text || "").replace(/\s+/g, " ").trim();
        const url = String(entry.url || "");
        const searchable = `${title} ${text} ${url}`.toLowerCase();
        if (!terms.every((term) => searchable.includes(term))) return null;
        const normalizedTitle = title.toLowerCase();
        const score = terms.reduce((total, term) =>
          total + (normalizedTitle.includes(term) ? 10 : 0) + (url.toLowerCase().includes(term) ? 5 : 0), 0);
        return { title, text, url, type: entry.type, score };
      }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 7);

      results.replaceChildren();
      if (!matches.length) {
        results.classList.add("is-message");
        results.textContent = "No community content matches this search.";
        return;
      }

      results.classList.remove("is-message");
      matches.forEach((match) => {
        const link = document.createElement("a");
        link.className = "civic-search-result";
        link.href = match.url;
        const title = document.createElement("strong");
        title.textContent = match.title || match.url;
        const type = document.createElement("span");
        type.className = "civic-search-result__type";
        type.textContent = match.type === "listings" ? "Marketplace listing" : "Community page";
        const excerpt = document.createElement("span");
        excerpt.className = "civic-search-result__excerpt";
        excerpt.textContent = match.text.slice(0, 150);
        link.append(type, title, excerpt);
        results.append(link);
      });
    } catch (error) {
      if (requestId !== siteSearchRequestId) return;
      console.error("Could not search community content.", error);
      results.classList.add("is-message");
      results.textContent = "Site search unavailable. Try again shortly.";
    }
  }

  function renderHubs() {
    const mobile = document.getElementById("mobileHubSwitcher");
    if (mobile) {
      const currentScope = activeHub === "my" ? "my" : activeHub;
      mobile.innerHTML = `
        <label class="sr-only" for="mobileHubSelect">Community hub</label>
        <select id="mobileHubSelect" aria-label="Community hub">
          <option value="all" ${currentScope === "all" ? "selected" : ""}>All Global Hubs</option>
          <option value="my" ${currentScope === "my" ? "selected" : ""}>My Collective</option>
          ${hubs.map((hub) => `<option value="${escapeHtml(hub.id)}" ${currentScope === hub.id ? "selected" : ""}>${escapeHtml(hub.name)}</option>`).join("")}
        </select>
      `;
    }
    const scope = document.getElementById("homeScopeSwitcher");
    if (scope) {
      const followed = getFollowedHubIds();
      scope.innerHTML = `<option value="my">My Collective${followed.length ? ` · ${followed.length}` : ""}</option>
        <option value="all">All Global Hubs</option>
        <optgroup label="Local chapters">${hubs.filter((hub) => hub.type === "local").map((hub) =>
          `<option value="${escapeHtml(hub.id)}">${escapeHtml(hub.name)}</option>`).join("")}</optgroup>
        <optgroup label="Global interest collectives">${hubs.filter((hub) => hub.type === "interest").map((hub) =>
          `<option value="${escapeHtml(hub.id)}">${escapeHtml(hub.name)}</option>`).join("")}</optgroup>
        <optgroup label="Regional hubs">${hubs.filter((hub) => hub.type !== "local" && hub.type !== "interest").map((hub) =>
          `<option value="${escapeHtml(hub.id)}">${escapeHtml(hub.name)}</option>`).join("")}</optgroup>`;
      scope.value = activeHub;
    }
    document.querySelectorAll(".civic-top-nav a").forEach((link) => {
      const isSaved = new URL(link.href).searchParams.get("saved") === "1";
      if (link.textContent.trim() === "Saved") link.classList.toggle("is-active", savedOnly && isSaved);
      else if (link.textContent.trim() === "Stream") link.classList.toggle("is-active", !savedOnly);
    });
  }

  function imageHtml(post, type) {
    if (!post.image) return "";
    const className = type === "listing" ? "civic-card__media civic-card__media--listing" : "civic-card__media";
    return `<button type="button" class="${className}" data-open-post="${escapeHtml(post.id)}" aria-label="Open ${escapeHtml(post.title)}">
      <img src="${escapeHtml(post.image)}" alt="${escapeHtml(post.title)}" referrerpolicy="no-referrer" data-fallback="true">
    </button>`;
  }

  function metadataText(post) {
    const typeLabel = {
      broadcast: postIsUrgent(post) ? "Urgent Civic Alert" : "Community Notice",
      notification: postIsUrgent(post) ? "Urgent Community Notice" : "Community Notice",
      listing: "Listing",
      evergreen: "Wiki Guide",
      wiki: "Wiki Guide",
      "guide-update": "Guide Updated",
      update: "Community Update",
      ask: "Neighbor Ask",
      offer: "Neighbor Offer",
    }[post.type];
    const displayLabel = post.category === "events" ? "Community Event" : typeLabel;
    return `${decodeText(post.hub)} · ${displayLabel} · ${relativeTime(post.createdAt)} · ${post.verifiedAt ? "Verified" : "Community"}`;
  }

  function metadata(post) {
    return `<span>${escapeHtml(metadataText(post))}</span>`;
  }

  function card(post) {
    let extra = "";
    if (post.type === "broadcast" && post.effectiveWindow) {
      extra = `<div class="civic-effective-window"><strong>Effective window</strong> ${escapeHtml(post.effectiveWindow)}</div>`;
    }
    if (post.type === "listing") {
      extra = `<div class="civic-listing-row"><strong>${escapeHtml(post.price || "Contact for price")}</strong><span>${escapeHtml(post.listingType || "For Sale")} · ${escapeHtml(post.pickupArea || "Nearby")}</span><em>${escapeHtml(post.status || "Available")}</em></div>`;
    }
    if (post.type === "ask" || post.type === "offer") {
      extra = `<div class="civic-request-state">${post.type === "ask" ? (post.resolved ? "Resolved" : "Open question") : "Community offer"}</div>`;
    }
    if (post.type === "evergreen" || post.type === "wiki" || post.type === "guide-update") {
      const facts = post.facts || {};
      const entries = Object.entries(facts).slice(0, 4);
      extra = entries.length ? `<dl class="civic-key-facts">${entries.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>` :
        `<div class="civic-verified">Verified ${exactTime(post.lastVerifiedAt || post.createdAt)}</div>`;
    }
    const listingMedia = post.type === "listing" ? imageHtml(post, "listing") : "";
    const regularMedia = post.type !== "listing" ? imageHtml(post, "") : "";
    const replyLabel = post.replyCount === 1 ? "Reply" : "Replies";
    const replyCount = post.replyCount === null
      ? ""
      : `<span class="civic-card__reply-count">${post.replyCount}</span>`;
    return `<article class="civic-card civic-card--${escapeHtml(post.type)}">
      ${listingMedia}
      <div class="civic-card__body">
        <div class="civic-card__meta">        ${postIsUrgent(post) ? '<span class="civic-urgent"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><span>Urgent</span></span>' : ""}
          ${metadata(post)}
        </div>
        <h2><button type="button" data-open-post="${escapeHtml(post.id)}">${escapeHtml(readableText(post.title))}</button></h2>
        <p>${escapeHtml(readableText(post.summary))}</p>
        ${regularMedia}
        ${extra}
      </div>
      <footer class="civic-card__footer">
        <button type="button" data-vote="${escapeHtml(post.id)}" class="${post.voted ? "is-active" : ""}" aria-label="${post.voted ? "Remove upvote" : "Upvote post"}" aria-pressed="${post.voted}"><i class="fa-solid fa-arrow-up"></i> ${post.voted ? "Upvoted" : "Upvote"}</button>
        <button type="button" data-replies="${escapeHtml(post.id)}" aria-label="${post.replyCount === null ? "Open replies" : `${post.replyCount} ${replyLabel}`}"><i class="fa-regular fa-comment" aria-hidden="true"></i>${replyCount}<span>${replyLabel}</span></button>
        <button type="button" data-save="${escapeHtml(post.id)}" class="${post.saved ? "is-active" : ""}" aria-pressed="${post.saved}"><i class="fa-${post.saved ? "solid" : "regular"} fa-bookmark"></i> ${post.saved ? "Saved" : "Save"}</button>
        <button type="button" data-open-post="${escapeHtml(post.id)}">Open Thread</button>
      </footer>
    </article>`;
  }

  function categoryLabel(categoryId) {
    return CATEGORY_DEFINITIONS.find((category) => category.id === categoryId)?.name || "More";
  }

  function categoryUrl(categoryId, city) {
    const url = new URL(window.location.href);
    url.pathname = document.body.dataset.baseurl ? `${document.body.dataset.baseurl}/` : "/";
    url.search = "";
    url.hash = "";
    if (categoryId) url.searchParams.set("category", categoryId);
    if (city) url.searchParams.set("city", city);
    return url;
  }

  function renderCategoryNavigation() {
    const activity = categoryActivity();
    const tiles = document.getElementById("categoryTiles");
    const citySelect = document.getElementById("homeCitySelect");
    const mobileCitySelect = document.getElementById("mobileCityFilter");
    const categoryTitle = document.getElementById("categoryHomeTitle");
    const globalStreamHeading = document.getElementById("globalStreamHeading");
    syncCitySelect(citySelect, activeCity);
    syncCitySelect(mobileCitySelect, activeCity);
    document.querySelector("[data-clear-category]").hidden = !activeCategory;
    categoryTitle.textContent = activeCategory ? categoryLabel(activeCategory) : "Browse by category";
    tiles.hidden = Boolean(activeCategory);
    globalStreamHeading.hidden = Boolean(activeCategory);
    tiles.innerHTML = activity.categories.map((category) => {
      const itemMeta = category.postCount
        ? `${category.count} ${category.count === 1 ? "item" : "items"} · ${category.newCount} new`
        : `${category.communityCount} ${category.communityCount === 1 ? "hub" : "hubs"}${category.wikiCount ? ` · ${category.wikiCount} ${category.wikiCount === 1 ? "guide" : "guides"}` : ""}`;
      const selected = activeCategory === category.id;
      return `<button type="button" class="civic-category-tile${selected ? " is-active" : ""}" data-open-category="${category.id}" aria-pressed="${selected}" aria-label="${selected ? "Show all categories" : `Filter by ${escapeHtml(category.name)}. ${escapeHtml(category.description)}. ${escapeHtml(itemMeta)}.`}">
        <span class="civic-category-tile__top"><span class="civic-category-tile__icon"><i class="fa-solid ${category.icon}" aria-hidden="true"></i></span></span>
        <h3>${escapeHtml(category.name)}<i class="fa-solid fa-arrow-right" aria-hidden="true"></i></h3>
        <span class="civic-category-tile__description">${escapeHtml(category.description)}</span>
        <span class="civic-category-tile__count">${escapeHtml(itemMeta)}</span>
      </button>`;
    }).join("");
    document.title = activeCategory ? `${categoryLabel(activeCategory)} | HubCollective` : feedPageTitle;
  }

  function openCategory(categoryId) {
    if (!CATEGORY_IDS.has(categoryId)) return;
    if (!categoryActivity().categories.some((category) => category.id === categoryId)) return;
    activeCategory = activeCategory === categoryId ? "" : categoryId;
    const url = categoryUrl(activeCategory, activeCity);
    history.pushState({ category: activeCategory, city: activeCity }, "", url);
    if (activeCategory) markCategoryVisited(activeCategory);
    showFeedPage();
    render();
    window.scrollTo(0, 0);
  }

  function openHomeFeed() {
    resetFeedFilters();
  }

  function resetFeedFilters() {
    activeHub = "all";
    activeCategory = "";
    activeCity = "";
    activeType = "all";
    activeSort = "latest";
    searchText = "";
    savedOnly = false;
    history.pushState({}, "", categoryUrl("", ""));
    const feedSearch = document.getElementById("feedSearch");
    if (feedSearch) feedSearch.value = "";
    closeSiteSearchResults();
    showFeedPage();
    updateHubBanner();
    render();
  }

  function selectFeedCity(city) {
    activeCity = availableCities().find((availableCity) => availableCity.toLowerCase() === String(city || "").toLowerCase()) || "";
    const url = categoryUrl(activeCategory, activeCity);
    history.pushState({ category: activeCategory, city: activeCity }, "", url);
    render();
  }

  function render() {
    posts = posts.filter(isPostWithinVisibilityWindow);
    renderHubs();
    renderCategoryNavigation();
    document.querySelectorAll("#typeFilter [data-type]").forEach((button) => {
      const active = button.dataset.type === activeType;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    document.querySelectorAll("#sortSwitch [data-sort]").forEach((button) => {
      button.classList.toggle("is-active", button.dataset.sort === activeSort);
      button.setAttribute("aria-pressed", String(button.dataset.sort === activeSort));
    });
    document.getElementById("mobileTypeFilter").value = activeType;
    document.getElementById("mobileSortFilter").value = activeSort;
    const topWindowControl = document.getElementById("topWindowControl");
    const topWindowSelect = document.getElementById("topWindowSelect");
    topWindowControl.hidden = activeSort !== "top";
    topWindowSelect.value = String(topWindowDays);
    const list = filteredPosts();
    const resources = categoryResources(activeCategory);
    const resultCount = resources.length
      ? `${list.length + resources.length} result${list.length + resources.length === 1 ? "" : "s"}`
      : `${list.length} post${list.length === 1 ? "" : "s"}`;
    document.getElementById("resultCount").textContent = activeCity && !resources.length
      ? `${resultCount} in ${activeCity}`
      : resultCount;
    const emptyMessage = document.querySelector("#feedEmpty p");
    emptyMessage.textContent = activeCity
      ? `No posts in ${activeCity} yet. Choose All cities to see the global feed.`
      : "Try another hub or clear current filters.";
    const grid = document.getElementById("feedGrid");
    grid.innerHTML = [...resources, ...list.map(card)].join("");
    document.getElementById("feedEmpty").hidden = list.length + resources.length !== 0;
    observeReplyCounts(grid, list);
    bindImageFallbacks();
    renderPinned();
    renderContextRail();
  }

  function observeReplyCounts(grid, list) {
    replyCountObserver?.disconnect();
    const pending = new Set(list
      .filter((post) => post.replyCount === null && post.pageKey && post.communityKey)
      .map((post) => post.id));
    if (!pending.size) return;

    if (!("IntersectionObserver" in window)) {
      list.filter((post) => pending.has(post.id)).forEach((post) => void loadReplyCount(post));
      return;
    }

    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        observer.unobserve(entry.target);
        const post = posts.find((item) => item.id === entry.target.dataset.replies);
        if (post) void loadReplyCount(post);
      });
    }, { rootMargin: "160px" });
    replyCountObserver = observer;

    grid.querySelectorAll("button[data-replies]").forEach((button) => {
      if (pending.has(button.dataset.replies)) observer.observe(button);
    });
  }

  async function loadReplyCount(post) {
    const endpoint = window.ResiHubApi?.ENDPOINTS?.comments;
    if (!endpoint || !post.pageKey || !post.communityKey) return;
    const requestKey = `${post.communityKey}:${post.pageKey}`;
    if (replyCountRequests.has(requestKey)) return;
    replyCountRequests.add(requestKey);

    try {
      const query = new URLSearchParams({
        page_key: post.pageKey,
        community_key: post.communityKey,
      });
      const response = await fetch(`${endpoint}?${query}`, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`Replies could not load (${response.status}).`);
      const payload = await response.json();
      if (payload?.success !== true || !Number.isSafeInteger(payload.total) || payload.total < 0) {
        throw new Error(payload?.error || "Comments service returned an invalid count.");
      }

      const currentPost = posts.find((item) => item.id === post.id);
      if (!currentPost) return;
      currentPost.replyCount = payload.total;
      persist();
      render();
    } catch (error) {
      console.error(`Could not load reply count for post "${post.id}".`, error);
    }
  }

  function bindImageFallbacks() {
    document.querySelectorAll("img[data-fallback]").forEach((img) => {
      img.addEventListener("error", () => {
        const slot = img.closest(".civic-card__media, .civic-post-image");
        if (slot) {
          slot.classList.add("is-fallback");
          slot.innerHTML = '<span>Photo unavailable</span>';
        }
      }, { once: true });
    });
  }

  function renderPinned() {
    const scopedHubIds = getScopedHubIds();
    const pinned = posts.filter((post) =>
      postIsUrgent(post) &&
      (activeHub === "all" || scopedHubIds.includes(post.hubId)),
    ).sort((a, b) => new Date(a.pinnedUntilUtc || a.expiresAt) - new Date(b.pinnedUntilUtc || b.expiresAt))[0];
    const el = document.getElementById("pinnedBroadcast");
    if (!el) return;
    el.hidden = !pinned;
    if (!pinned) return;
    const expiresAt = exactTime(pinned.pinnedUntilUtc || pinned.expiresAt);
    const pinnedLabel = pinned.type === "notification"
      ? "Urgent Community Notice"
      : "Urgent Civic Alert";
    el.innerHTML = `
      <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
      <div><strong>${pinnedLabel}</strong>
      <span>${escapeHtml(pinned.title)} · ${escapeHtml(pinned.hub)} · Expires ${escapeHtml(expiresAt)}</span></div>
      <button type="button" data-open-post="${escapeHtml(pinned.id)}">Read alert</button>`;
  }

  function renderContextRail() {
    const favoritesElement = document.getElementById("contextFavorites");
    const favoritesEmpty = document.getElementById("contextFavoritesEmpty");
    let favorites = [];
    try {
      const saved = JSON.parse(localStorage.getItem("resihub_favorites") || "[]");
      if (Array.isArray(saved)) favorites = saved.filter((favorite) =>
        favorite && typeof favorite.title === "string" && typeof favorite.url === "string",
      ).slice(0, 5);
    } catch (error) {
      console.error("Could not read pinned favorites for the context rail.", error);
    }
    favoritesElement.innerHTML = favorites.map((favorite) =>
      `<a href="${escapeHtml(favorite.url)}"><strong>${escapeHtml(favorite.title)}</strong><span>${escapeHtml(favorite.community || "Saved")}</span></a>`,
    ).join("");
    favoritesEmpty.hidden = favorites.length > 0;

    const horizon = Date.now() + 7 * 86400000;
    const events = posts.filter((post) => {
      if (post.category !== "events" || !matchesHubScope(post) ||
        (activeCity && post.city !== activeCity)) return false;
      const expiry = new Date(post.expiresAt || post.createdAt).getTime();
      return Number.isFinite(expiry) && expiry >= Date.now() && expiry <= horizon;
    }).sort((a, b) =>
      Number(isPostInUserCity(b)) - Number(isPostInUserCity(a)) ||
      new Date(a.expiresAt || a.createdAt) - new Date(b.expiresAt || b.createdAt),
    ).slice(0, 5);
    const eventsElement = document.getElementById("contextEvents");
    eventsElement.innerHTML = events.map((post) =>
      `<button type="button" data-open-post="${escapeHtml(post.id)}"><strong>${escapeHtml(post.title)}</strong><span>${escapeHtml(post.hub)} · ${relativeTime(post.createdAt)}</span></button>`,
    ).join("");
    const eventsEmpty = document.getElementById("contextEventsEmpty");
    eventsEmpty.textContent = activeCity
      ? `No upcoming events in ${activeCity}.`
      : "No upcoming events in this scope.";
    eventsEmpty.hidden = events.length > 0;

    const wikis = (seed.wikis || []).slice().sort((a, b) =>
      new Date(b.lastVerifiedAt || b.createdAt) - new Date(a.lastVerifiedAt || a.createdAt),
    ).slice(0, 5);
    document.getElementById("contextWikis").innerHTML = wikis.map((wiki) =>
      `<a href="${escapeHtml(wiki.url)}"><strong>${escapeHtml(wiki.title)}</strong><span>Last verified ${relativeTime(wiki.lastVerifiedAt || wiki.createdAt)}</span></a>`,
    ).join("");
  }

  function clearPostPageTheme(page) {
    const addedClasses = (page.dataset.pageThemeClasses || "").split(/\s+/).filter(Boolean);
    document.body.classList.remove(...addedClasses);
    delete page.dataset.pageThemeClasses;
  }

  async function loadPostPageContent(post, page, content) {
    if (!post.pageUrl || post.type === "listing") return;

    try {
      const pageUrl = new URL(post.pageUrl, window.location.href);
      if (pageUrl.origin !== window.location.origin) return;

      const response = await fetch(pageUrl.href, { headers: { Accept: "text/html" } });
      if (!response.ok) throw new Error(`Community page could not load (${response.status}).`);

      const pageDocument = new DOMParser().parseFromString(await response.text(), "text/html");
      const pageContent =
        pageDocument.querySelector("main.main-content .wiki-page.wiki-render") ||
        pageDocument.querySelector("main.main-content .broadcast-page__body") ||
        pageDocument.querySelector(".notification-card");
      if (!pageContent) throw new Error("Community page content was not found.");
      if (page.dataset.postId !== post.id || page.hidden) return;

      clearPostPageTheme(page);
      const pageClasses = Array.from(pageDocument.body.classList)
        .filter((className) => className.startsWith("page-"));
      const addedClasses = pageClasses.filter((className) => !document.body.classList.contains(className));
      document.body.classList.add(...addedClasses);
      if (addedClasses.length) page.dataset.pageThemeClasses = addedClasses.join(" ");

      const preparePageElement = (element) => {
        element.querySelectorAll("script, style, object, embed").forEach((child) => child.remove());
        element.querySelectorAll(".page-share-bottom").forEach((share) => share.remove());
        const textWalker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        const textNodes = [];
        while (textWalker.nextNode()) textNodes.push(textWalker.currentNode);
        textNodes.forEach((textNode) => {
          textNode.textContent = readableText(textNode.textContent);
        });
        element.querySelectorAll("iframe").forEach((frame) => {
          try {
            const url = new URL(frame.getAttribute("src") || "", pageUrl);
            if (
              url.protocol !== "https:" ||
              !["www.youtube.com", "www.youtube-nocookie.com"].includes(url.hostname)
            ) {
              throw new Error("Unsupported embedded video URL.");
            }
            frame.setAttribute("src", url.href);
            frame.setAttribute("title", frame.getAttribute("title") || "Embedded video");
            frame.setAttribute("allowfullscreen", "");
            frame.setAttribute("loading", "lazy");
            frame.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
          } catch {
            frame.remove();
          }
        });
        [element, ...element.querySelectorAll("*")].forEach((child) => {
          Array.from(child.attributes).forEach((attribute) => {
            if (/^on/i.test(attribute.name)) {
              child.removeAttribute(attribute.name);
            } else if (["href", "src", "poster"].includes(attribute.name.toLowerCase())) {
              try {
                const url = new URL(attribute.value, pageUrl);
                if (!["http:", "https:"].includes(url.protocol)) throw new Error("Unsupported URL protocol.");
                child.setAttribute(attribute.name, url.href);
              } catch {
                child.removeAttribute(attribute.name);
              }
            }
          });
        });
        return element;
      };

      const renderedContent = pageContent.cloneNode(true);
      window.ResiHubContentFormatter?.formatLegacyContent(renderedContent);
      preparePageElement(renderedContent);

      const firstHeading = renderedContent.querySelector("h1");
      if (firstHeading?.textContent.trim().toLocaleLowerCase() === post.title.trim().toLocaleLowerCase()) {
        firstHeading.remove();
      }

      const prose = content.querySelector(".civic-detail-prose");
      prose.replaceChildren(renderedContent);
      addPageTableOfContents(post, prose);
      window.ResiHubWikiReading?.initializePage?.(renderedContent);
    } catch (error) {
      console.error("Could not load rendered community page in post view.", error);
    }
  }

  function openPost(id) {
    const post = posts.find((item) => item.id === id);
    if (!post) return;
    const currentUrl = new URL(window.location.href);
    const canonicalUrl = canonicalPostUrl(post);
    if (canonicalUrl && currentUrl.href !== canonicalUrl.href) {
      const currentPost = currentUrl.searchParams.get("post");
      const replaceCurrentId = currentPost === post.id;
      history[replaceCurrentId ? "replaceState" : "pushState"]({ postId: post.id }, "", canonicalUrl);
    }
    showPostPage(post);
  }

  function canonicalPostUrl(post) {
    if (!post.pageUrl) {
      const url = new URL("/", window.location.href);
      const category = categoryForFeed(post);
      if (CATEGORY_IDS.has(category)) url.searchParams.set("category", category);
      if (post.city) url.searchParams.set("city", post.city);
      url.searchParams.set("post", post.publicSlug || createPostSlug(post.title, post.hub, post.createdAt));
      return url;
    }
    try {
      const url = new URL(post.pageUrl, window.location.href);
      if (url.origin !== window.location.origin) return null;
      url.search = "";
      url.hash = "";
      return url;
    } catch (error) {
      console.error("Could not create public URL for community post.", error);
      return null;
    }
  }

  function showPostPage(post) {
    const feed = document.getElementById("civicFeed");
    const page = document.getElementById("postPage");
    const content = document.getElementById("postPageContent");
    clearPostPageTheme(page);
    feed.hidden = true;
    page.hidden = false;
    window.scrollTo(0, 0);
    document.title = `${post.title} | ${post.hub} | The Hub Community`;
    const replyCount = post.replyCount === null ? "…" : post.replyCount;
    page.dataset.postId = post.id;
    const facts = post.facts || {};
    const detailCategory = categoryForFeed(post);
    document.getElementById("postBreadcrumbs").innerHTML =
      `<button type="button" data-home-feed>Home</button><span aria-hidden="true">/</span><button type="button" data-open-category="${detailCategory}">${escapeHtml(categoryLabel(detailCategory))}</button><span aria-hidden="true">/</span><span aria-current="page">${escapeHtml(post.title)}</span>`;
    const related = posts
      .filter((item) => item.id !== post.id && categoryForFeed(item) === detailCategory)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, 3);
    const extraImage = !post.pageUrl && post.image
      ? `<figure class="civic-post-image"><img src="${escapeHtml(post.image)}" alt="${escapeHtml(post.title)}" referrerpolicy="no-referrer" data-fallback="true"></figure>`
      : "";
    content.innerHTML = `
      <article class="civic-post-page__article">
      <header class="civic-post-page__header">
        <div class="civic-detail-meta">${escapeHtml(metadataText(post))}</div>
        <h1 id="postPageTitle">${escapeHtml(post.title)}</h1>
        <p class="civic-detail-author">${escapeHtml(post.author)} · ${escapeHtml(post.authorRole || "Community Member")}</p>
        <p class="civic-detail-reading-time"><i class="fa-regular fa-clock" aria-hidden="true"></i> ${estimatedReadMinutes(post.details || post.summary)} min read</p>
      </header>
      <div class="civic-detail-prose">${formattedDetails(post.details || post.summary, post.title)}</div>
      ${extraImage}
      ${postShareLinks(post)}
      ${detailActions(post)}
      ${post.type === "listing" ? listingDetail(post) : ""}
      ${["evergreen", "wiki", "guide-update"].includes(post.type) ? evergreenDetail(post, facts) : ""}
      <section class="civic-replies">
        <h3>Community replies</h3>
        ${post.type === "ask" ? `<p class="civic-request-state" data-request-state>${post.resolved ? "Resolved" : "Open question"}</p>${post.canResolve ? `<button type="button" class="civic-btn civic-btn--secondary" data-resolve-post="${escapeHtml(post.id)}" aria-pressed="${post.resolved}">${post.resolved ? "Reopen question" : "Mark question resolved"}</button>` : ""}` : ""}
        <span id="replyCount" class="sr-only">${replyCount}</span>
        <p id="pageCommentsStatus" role="status" aria-live="polite"></p>
        <div id="replyList">${[...post.replies].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).map(renderReplyCard).join("") || "<p>No replies yet.</p>"}</div>
        <form id="replyForm" class="civic-reply-form">
          <label><span>Author Name</span><input name="author" maxlength="60" required></label>
          <label><span>Message</span><textarea name="message" maxlength="1000" required rows="3"></textarea></label>
          <button type="submit" class="civic-btn civic-btn--primary">Post Reply</button>
        </form>
      </section>
      </article>
      <section class="civic-related-posts" aria-labelledby="relatedPostsTitle">
        <h2 id="relatedPostsTitle">Related posts in ${escapeHtml(categoryLabel(detailCategory))}</h2>
        <div class="civic-feed-grid">${related.map(card).join("") || "<p>No related posts yet.</p>"}</div>
      </section>`;
    addPageTableOfContents(post, content.querySelector(".civic-detail-prose"));
    addFeedCommunityNavigation(post, content.querySelector(".civic-detail-prose"));
    syncReplyToggles(content.querySelector("#replyList"));
    bindImageFallbacks();
    void loadPostPageContent(post, page, content);
    void loadPageComments(post);
    const listingStatus = content.querySelector("#listingStatus");
    if (listingStatus) {
      listingStatus.addEventListener("change", () => {
        post.status = listingStatus.value;
        persist();
        void postAction(post, "listing-status", { status: post.status });
        render();
      });
    }
    const verifyButton = content.querySelector("#markVerified");
    if (verifyButton) {
      verifyButton.addEventListener("click", () => {
        if (verifyButton.disabled) return;
        post.lastVerifiedAt = new Date().toISOString();
        persist();
        void postAction(post, "verify");
        const verifiedStatus = content.querySelector(".civic-verified");
        if (verifiedStatus) verifiedStatus.textContent = `Last verified ${exactTime(post.lastVerifiedAt)}`;
        verifyButton.disabled = true;
        verifyButton.textContent = "Verified Today";
        render();
      });
    }
    document.getElementById("replyForm").addEventListener("submit", (event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      window.ResiHubIdentity?.offerMerge();
      post.replies.push({
        author: data.get("author").trim(),
        message: data.get("message").trim(),
        createdAt: new Date().toISOString(),
      });
      if (post.replyCount !== null) post.replyCount += 1;
      persist();
      void postAction(post, "reply", {
        author: data.get("author").trim(),
        message: data.get("message").trim(),
      });
      openPost(post.id);
      render();
    });
  }

  function listingDetail(post) {
    return `<div class="civic-listing-controls"><label>Listing Status<select id="listingStatus"><option ${post.status === "Available" ? "selected" : ""}>Available</option><option ${post.status === "Pending" ? "selected" : ""}>Pending</option><option ${post.status === "Claimed" ? "selected" : ""}>Claimed</option></select></label></div>`;
  }

  function evergreenDetail(post, facts) {
    const factsHtml = Object.keys(facts).length
      ? `<dl class="civic-detail-facts">${Object.entries(facts).map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>`
      : "";
    const verifiedDate = post.lastVerifiedAt ? new Date(post.lastVerifiedAt) : null;
    const verifiedToday = verifiedDate && Number.isFinite(verifiedDate.getTime())
      && verifiedDate.toDateString() === new Date().toDateString();
    const verifiedAt = post.lastVerifiedAt
      ? `Last verified ${exactTime(post.lastVerifiedAt)}`
      : "Not verified yet";
    return `${factsHtml}<p class="civic-verified" role="status">${escapeHtml(verifiedAt)}</p><button type="button" class="civic-btn civic-btn--secondary" id="markVerified"${verifiedToday ? " disabled" : ""}>${verifiedToday ? "Verified Today" : "Mark Verified Today"}</button>`;
  }

  function renderReplies(post, importedReplies) {
    const replyList = document.getElementById("replyList");
    const replyCount = document.getElementById("replyCount");
    if (!replyList || !replyCount) return;

    const commentsLoaded = Array.isArray(importedReplies);
    const replies = [...post.replies, ...(importedReplies || [])].sort(
      (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
    );
    if (commentsLoaded || !post.pageKey || !post.communityKey) {
      post.replyCount = replies.length;
    }
    replyCount.textContent = String(replies.length);
    replyList.innerHTML = replies.map(renderReplyCard).join("") || "<p>No replies yet.</p>";
    syncReplyToggles(replyList);
  }

  function renderReplyCard(reply) {
    return `<article><strong>${escapeHtml(reply.author || "Anonymous")}</strong><time>${relativeTime(reply.createdAt)}</time><p class="civic-reply__message">${escapeHtml(reply.message)}</p><button type="button" class="civic-reply__toggle" data-reply-toggle aria-expanded="false" hidden>Show more</button></article>`;
  }

  function syncReplyToggles(replyList) {
    replyList.querySelectorAll(".civic-reply__message").forEach((message) => {
      const toggle = message.nextElementSibling;
      if (!toggle) return;
      toggle.hidden = message.scrollHeight <= message.clientHeight + 1;
    });
  }

  async function loadPageComments(post) {
    const endpoint = window.ResiHubApi?.ENDPOINTS?.comments;
    if (!endpoint || !post.pageKey || !post.communityKey) return;

    const page = document.getElementById("postPage");
    const status = document.getElementById("pageCommentsStatus");
    if (!status) return;
    status.textContent = "Loading existing comments…";
    try {
      const query = new URLSearchParams({
        page_key: post.pageKey,
        community_key: post.communityKey,
      });
      const response = await fetch(`${endpoint}?${query}`, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`Comments could not load (${response.status}).`);
      const payload = await response.json();
      if (payload?.success !== true || !Array.isArray(payload.comments)) {
        throw new Error(payload?.error || "Comments service returned invalid data.");
      }
      if (page.dataset.postId !== post.id) return;

      const replies = payload.comments.map((comment) => ({
        author: comment.author || "Anonymous",
        message: comment.text || "",
        createdAt: comment.submitted_at || comment.createdAt,
      })).filter((comment) => comment.message);
      renderReplies(post, replies);
      render();
      status.textContent = "";
    } catch (error) {
      if (page.dataset.postId === post.id) status.textContent = error.message;
    }
  }

  function postShareLinks(post) {
    const canonicalUrl = canonicalPostUrl(post);
    const shareUrl = canonicalUrl || new URL(window.location.href);
    if (!canonicalUrl) {
      shareUrl.search = "";
      shareUrl.hash = "";
      shareUrl.searchParams.set("post", post.id);
    }
    const encodedUrl = encodeURIComponent(shareUrl.toString());
    const encodedTitle = encodeURIComponent(post.title);
    const links = {
      whatsapp: `https://api.whatsapp.com/send?text=${encodedTitle}%20${encodedUrl}`,
      facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`,
      x: `https://twitter.com/intent/tweet?text=${encodedTitle}&url=${encodedUrl}`,
      linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`,
    };
    return `<section class="civic-social-share" aria-label="Share this post"><span>Share this post</span>
      <a href="${links.whatsapp}" target="_blank" rel="noopener noreferrer" aria-label="Share on WhatsApp"><i class="fa-brands fa-whatsapp" aria-hidden="true"></i></a>
      <a href="${links.facebook}" target="_blank" rel="noopener noreferrer" aria-label="Share on Facebook"><i class="fa-brands fa-facebook-f" aria-hidden="true"></i></a>
      <a href="${links.x}" target="_blank" rel="noopener noreferrer" aria-label="Share on X"><i class="fa-brands fa-x-twitter" aria-hidden="true"></i></a>
      <a href="${links.linkedin}" target="_blank" rel="noopener noreferrer" aria-label="Share on LinkedIn"><i class="fa-brands fa-linkedin-in" aria-hidden="true"></i></a>
    </section>`;
  }

  function estimatedReadMinutes(text) {
    const wordCount = String(text || "").trim().split(/\s+/).filter(Boolean).length;
    return Math.max(1, Math.ceil(wordCount / 200));
  }

  function editPageUrl(post) {
    if (!post.pageUrl) return "";
    try {
      const url = new URL(post.pageUrl, window.location.href);
      if (url.origin !== window.location.origin) return "";
      if (post.type === "listing" && !url.pathname.includes("/content/")) return "";
      url.searchParams.set("edit", "1");
      return url.href;
    } catch (error) {
      console.error("Could not create edit link for community page.", error);
      return "";
    }
  }

  function detailActions(post) {
    const editUrl = editPageUrl(post);
    const editButton = editUrl
      ? `<a class="btn-edit-action" href="${escapeHtml(editUrl)}" aria-label="Edit page"><i class="fa-regular fa-pen-to-square" aria-hidden="true"></i><span>Edit page</span></a>`
      : ["wiki", "evergreen"].includes(post.type)
        ? `<button type="button" class="btn-edit-action" data-edit-community-post="${escapeHtml(post.id)}" aria-haspopup="dialog" aria-controls="editor-panel"><i class="fa-regular fa-pen-to-square" aria-hidden="true"></i><span>Edit page</span></button>`
        : "";
    const reportButton = post.pageKey && post.communityKey
      ? `<div class="ugc-report-wrap" data-ugc-type="wiki" data-ugc-id="${escapeHtml(post.pageKey)}" data-community-key="${escapeHtml(post.communityKey)}" data-page-key="${escapeHtml(post.pageKey)}" data-ugc-text="${escapeHtml((post.details || post.summary).slice(0, 220))}"><button type="button" class="civic-btn civic-btn--secondary report-content-btn" aria-label="Report this page"><i class="fa-solid fa-flag" aria-hidden="true"></i> Report</button></div>`
      : "";
    return editButton || reportButton
      ? `<div class="civic-detail-actions">${editButton}${reportButton}</div>`
      : "";
  }

  function openLinkedPost() {
    const currentUrl = new URL(location.href);
    const postId = currentUrl.searchParams.get("post");
    const post = posts.find((item) =>
      item.id === postId || item.publicSlug === postId || legacyPostSlug(item) === postId,
    ) ||
      posts.find((item) => item.pageUrl && canonicalPostUrl(item)?.pathname === currentUrl.pathname);
    if (!post) {
      activeHub = "all";
      activeType = "all";
      activeSort = "latest";
      searchText = "";
      savedOnly = currentUrl.searchParams.get("saved") === "1";
      const requestedCategory = currentUrl.searchParams.get("category") || "";
      activeCategory = CATEGORY_IDS.has(requestedCategory) ? requestedCategory : "";
      const requestedCity = currentUrl.searchParams.get("city") || "";
      const matchedCity = availableCities().find((city) => city.toLowerCase() === requestedCity.toLowerCase());
      activeCity = matchedCity || "";
      const feedSearch = document.getElementById("feedSearch");
      if (feedSearch) feedSearch.value = "";
      closeSiteSearchResults();
      if (activeCategory) markCategoryVisited(activeCategory);
      updateHubBanner();
      render();
      showFeedPage();
      return;
    }

    const canonicalUrl = canonicalPostUrl(post);
    if (canonicalUrl && currentUrl.href !== canonicalUrl.href) {
      history.replaceState({ postId: post.id }, "", canonicalUrl);
    }
    showPostPage(post);
  }

  function setupActions() {
    window.addEventListener("popstate", openLinkedPost);
    document.addEventListener("click", (event) => {
      if (event.target.closest("[data-clear-category]")) {
        activeCategory = "";
        history.pushState({ city: activeCity }, "", categoryUrl("", activeCity));
        showFeedPage();
        render();
        return;
      }
      const addCategory = event.target.closest("[data-add-category]");
      if (addCategory) {
        event.stopPropagation();
        openComposer(addCategory.dataset.addCategory, activeCity);
        return;
      }
      if (event.target.closest("[data-home-feed]")) {
        openHomeFeed();
        return;
      }
      const categoryTile = event.target.closest("[data-open-category]");
      if (categoryTile) {
        openCategory(categoryTile.dataset.openCategory);
        return;
      }
      const replyToggle = event.target.closest("[data-reply-toggle]");
      if (replyToggle) {
        const message = replyToggle.previousElementSibling;
        if (message) {
          const expanded = replyToggle.getAttribute("aria-expanded") !== "true";
          message.classList.toggle("is-expanded", expanded);
          replyToggle.setAttribute("aria-expanded", String(expanded));
          replyToggle.textContent = expanded ? "Show less" : "Show more";
        }
      }
      const hub = event.target.closest("[data-hub]");
      if (hub) {
        activeHub = hub.dataset.hub;
        updateHubBanner();
        render();
      }
      const vote = event.target.closest("[data-vote]");
      if (vote) toggleVote(vote.dataset.vote);
      const save = event.target.closest("[data-save]");
      if (save) toggleSave(save.dataset.save);
      const open = event.target.closest("[data-open-post]");
      if (open) openPost(open.dataset.openPost);
      const editCommunityPostButton = event.target.closest("[data-edit-community-post]");
      if (editCommunityPostButton) {
        const post = posts.find((item) => item.id === editCommunityPostButton.dataset.editCommunityPost);
        if (!post) {
          showPersistenceWarning(new Error("This community guide is no longer available."));
          return;
        }
        if (typeof window.prepareCommunityPostEdit !== "function") {
          showPersistenceWarning(new Error("The page editor is unavailable. Reload and try again."));
          return;
        }
        window.prepareCommunityPostEdit(post);
        return;
      }
      const replies = event.target.closest("[data-replies]");
      if (replies) openPost(replies.dataset.replies);
      const resolvePostButton = event.target.closest("[data-resolve-post]");
      if (resolvePostButton) {
        const post = posts.find((item) => item.id === resolvePostButton.dataset.resolvePost);
        if (!post || post.type !== "ask" || !post.canResolve) return;
        post.resolved = !post.resolved;
        persist();
        resolvePostButton.setAttribute("aria-pressed", String(post.resolved));
        resolvePostButton.textContent = post.resolved ? "Reopen question" : "Mark question resolved";
        const requestState = document.querySelector("[data-request-state]");
        if (requestState) requestState.textContent = post.resolved ? "Resolved" : "Open question";
        void postAction(post, "resolve", { resolved: post.resolved });
        render();
      }
      if (event.target.closest("[data-share-post-open]")) {
        openComposer(activeCategory, activeCity);
      }
      if (event.target.closest("[data-composer-close]")) closeComposer();
    });

    document.addEventListener("change", (event) => {
      const hubSelect = event.target.closest("#mobileHubSelect");
      if (hubSelect) {
        return;
      }
      if (event.target.closest("#mobileTypeFilter")) {
        activeType = event.target.value;
        render();
        return;
      }
      if (event.target.closest("#mobileSortFilter")) {
        if (event.target.value === "nearby" && !userLocationCity) {
          requestUserLocation(true);
          return;
        }
        activeSort = event.target.value;
        render();
        return;
      }
      if (event.target.closest("#mobileCityFilter")) {
        selectFeedCity(event.target.value);
        return;
      }
      if (event.target.closest("#homeCitySelect")) selectFeedCity(event.target.value);
    });

    const feedSearch = document.getElementById("feedSearch");
    feedSearch?.addEventListener("input", (event) => {
      searchText = event.target.value.trim();
      render();
      void updateSiteSearchResults(searchText);
    });
    feedSearch?.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeSiteSearchResults();
      if (event.key === "Enter") {
        const firstResult = document.querySelector("#siteSearchResults a");
        if (firstResult) {
          event.preventDefault();
          window.location.assign(firstResult.href);
        }
      }
    });
    document.addEventListener("click", (event) => {
      if (!event.target.closest(".civic-header-search-inner")) closeSiteSearchResults();
    });
    document.getElementById("typeFilter").addEventListener("click", (event) => {
      const button = event.target.closest("[data-type]");
      if (!button) return;
      activeType = button.dataset.type;
      document.querySelectorAll("#typeFilter [data-type]").forEach((item) => {
        item.classList.toggle("is-active", item === button);
        item.setAttribute("aria-pressed", String(item === button));
      });
      render();
    });
    document.getElementById("sortSwitch").addEventListener("click", (event) => {
      const button = event.target.closest("[data-sort]");
      if (!button) return;
      if (button.dataset.sort === "nearby" && !userLocationCity) {
        requestUserLocation(true);
        return;
      }
      activeSort = button.dataset.sort;
      document.querySelectorAll("[data-sort]").forEach((item) => {
        item.classList.toggle("is-active", item === button);
        item.setAttribute("aria-pressed", String(item === button));
      });
      render();
    });
    document.getElementById("requestLocationButton").addEventListener("click", () => requestUserLocation());
    document.getElementById("requestWeatherLocationButton").addEventListener("click", () => requestUserLocation());
    document.getElementById("topWindowSelect").addEventListener("change", (event) => {
      topWindowDays = Number(event.target.value) || 7;
      render();
    });
    document.getElementById("homeScopeSwitcher").addEventListener("change", (event) => {
      activeHub = event.target.value;
      activeSort = "latest";
      updateHubBanner();
      render();
    });
    document.getElementById("mobileHubSwitcher").addEventListener("change", (event) => {
      if (!event.target.matches("#mobileHubSelect")) return;
      activeHub = event.target.value;
      activeSort = "latest";
      updateHubBanner();
      render();
    });
    document.getElementById("showAllPosts").addEventListener("click", () => {
      resetFeedFilters();
    });

    document.querySelectorAll("[data-compose-type]").forEach((button) => {
      button.addEventListener("click", () => selectComposerType(button.dataset.composeType));
    });
    document.getElementById("sharePostForm").addEventListener("submit", publishPost);
    document.getElementById("openPublishedPost").addEventListener("click", () => {
      if (publishedPostId) openPost(publishedPostId);
      document.getElementById("publishConfirmation").hidden = true;
    });
    setupComposerEditor();
  }

  function setupComposerEditor() {
    const editor = document.getElementById("composerDetailsEditor");
    const toolbar = document.querySelector("#sharePostForm .editor-toolbar");
    const error = document.getElementById("composerDetailsError");
    if (!editor || !toolbar || !error) return;

    let savedRange = null;
    const saveRange = () => {
      const selection = window.getSelection();
      if (selection?.rangeCount && editor.contains(selection.anchorNode)) {
        savedRange = selection.getRangeAt(0).cloneRange();
      }
    };
    const restoreRange = () => {
      editor.focus();
      const selection = window.getSelection();
      if (savedRange && editor.contains(savedRange.commonAncestorContainer)) {
        selection.removeAllRanges();
        selection.addRange(savedRange);
      } else {
        const range = document.createRange();
        range.selectNodeContents(editor);
        range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    };
    const insertTable = () => {
      restoreRange();
      document.execCommand(
        "insertHTML",
        false,
        "<table><tbody><tr><th>Header</th><th>Header</th></tr><tr><td>Cell</td><td>Cell</td></tr></tbody></table><p><br></p>",
      );
      savedRange = null;
    };
    const sanitizePaste = (html) => {
      const parsed = new DOMParser().parseFromString(html, "text/html");
      const allowed = new Set([
        "A", "B", "BLOCKQUOTE", "BR", "CODE", "DEL", "DIV", "EM",
        "H1", "H2", "H3", "H4", "H5", "H6", "I", "LI", "OL", "P",
        "PRE", "S", "STRIKE", "STRONG", "TABLE", "TBODY", "TD", "TH",
        "THEAD", "TR", "U", "UL",
      ]);
      parsed.body.querySelectorAll("*").forEach((element) => {
        if (!allowed.has(element.tagName)) {
          element.replaceWith(...element.childNodes);
          return;
        }
        Array.from(element.attributes).forEach((attribute) => {
          if (element.tagName !== "A" || attribute.name.toLowerCase() !== "href") {
            element.removeAttribute(attribute.name);
            return;
          }
          try {
            const url = new URL(attribute.value, window.location.href);
            if (!["http:", "https:", "mailto:"].includes(url.protocol)) {
              element.removeAttribute(attribute.name);
            }
          } catch (_) {
            element.removeAttribute(attribute.name);
          }
        });
      });
      return parsed.body.innerHTML;
    };

    toolbar.addEventListener("mousedown", (event) => {
      if (event.target.closest("[data-composer-cmd]")) {
        saveRange();
        event.preventDefault();
      }
    });
    toolbar.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-composer-cmd], [data-composer-ai-format]");
      if (!button) return;
      event.preventDefault();

      if (button.hasAttribute("data-composer-ai-format")) {
        const originalHtml = button.innerHTML;
        button.disabled = true;
        button.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Formatting...';
        try {
          const formatter = window.ResiHubContentFormatter;
          if (!formatter?.formatEditorWithAI) {
            throw new Error("Content formatter is unavailable. Reload and retry.");
          }
          await formatter.formatEditorWithAI(editor);
        } catch (formatError) {
          console.error("Format failed:", formatError);
          alert(formatError.message || "Could not format content.");
        } finally {
          button.innerHTML = originalHtml;
          button.disabled = false;
        }
        return;
      }

      const command = button.dataset.composerCmd;
      if (command === "createLink") {
        const dialog = window.ResiHubLinkDialog;
        if (!dialog?.open) {
          alert("Link editor is unavailable. Reload and retry.");
          return;
        }
        const href = await dialog.open();
        if (!href) {
          savedRange = null;
          return;
        }
        restoreRange();
        document.execCommand("createLink", false, href);
      } else if (command === "insertTable") {
        insertTable();
      } else {
        restoreRange();
        document.execCommand(command, false, null);
      }
      saveRange();
    });
    editor.addEventListener("paste", (event) => {
      event.preventDefault();
      const clipboard = event.clipboardData;
      if (!clipboard) return;
      const html = clipboard.getData("text/html");
      document.execCommand(
        html ? "insertHTML" : "insertText",
        false,
        html ? sanitizePaste(html) : clipboard.getData("text/plain"),
      );
    });
    editor.addEventListener("input", () => {
      const overLimit = (editor.innerText || "").length > 8000;
      error.hidden = !overLimit;
      error.textContent = overLimit
        ? "Content limit is 8,000 characters. Shorten text before publishing."
        : "";
      editor.setAttribute("aria-invalid", String(overLimit));
    });
  }

  function toggleVote(id) {
    const post = posts.find((item) => item.id === id);
    if (!post) return;
    post.voted = !post.voted;
    post.upvotes = Math.max(0, post.upvotes + (post.voted ? 1 : -1));
    persist(); void postAction(post, "vote"); render();
  }

  function toggleSave(id) {
    const post = posts.find((item) => item.id === id);
    if (!post) return;
    post.saved = !post.saved;
    persist(); void postAction(post, "save"); render();
  }

  function updateHubBanner() {
    const eyebrow = document.getElementById("workspaceGreetingEyebrow");
    const title = document.getElementById("workspaceGreetingTitle");
    const subtitle = document.getElementById("workspaceGreetingSubtitle");
    if (activeHub === "all") {
      eyebrow.textContent = "The Hub Collective";
      title.textContent = "One community, worldwide";
      subtitle.textContent = "Local civic information, conversations, and upcoming events.";
      if (typeof window.applyFestivalGreeting === "function") {
        window.applyFestivalGreeting();
      }
      return;
    }
    const hub = hubs.find((item) => item.id === activeHub);
    if (!hub) return;
    eyebrow.textContent = hub.type === "interest" ? "Global interest collective" : "Community hub";
    title.textContent = hub.name;
    subtitle.textContent = hub.purpose;
    if (typeof window.applyFestivalGreeting === "function") {
      window.applyFestivalGreeting();
    }
  }

  function openComposer(requestedCategory = "", requestedCity = "") {
    const dialog = document.getElementById("shareComposer");
    composerContextCategory = requestedCategory || "";
    populateComposerHubs(requestedCity || activeCity);
    if (requestedCategory) document.getElementById("composerCategory").value = requestedCategory;
    else if (activeCategory) document.getElementById("composerCategory").value = activeCategory;
    syncCitySelect(document.getElementById("composerCity"), requestedCity || activeCity);
    if (typeof dialog.showModal === "function") dialog.showModal();
  }

  function closeComposer() {
    document.getElementById("shareComposer").close();
  }

  function populateComposerHubs(city) {
    const select = document.getElementById("composerHub");
    select.innerHTML = hubs.map((hub) => `<option value="${escapeHtml(hub.id)}">${escapeHtml(hub.name)}</option>`).join("");
    if (activeHub !== "all") select.value = activeHub;
    else if (city) {
      const cityHub = hubs.find((hub) => hub.name.toLowerCase().includes(city.toLowerCase()));
      if (cityHub) select.value = cityHub.id;
    }
  }

  function selectComposerType(type) {
    selectedPostType = type;
    document.querySelectorAll("[data-compose-type]").forEach((button) => {
      const active = button.dataset.composeType === type;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    document.getElementById("broadcastFields").hidden = type !== "broadcast";
    document.getElementById("listingFields").hidden = type !== "listing";
    document.getElementById("wikiFields").hidden = type !== "wiki";
  }

  async function publishPost(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const editor = document.getElementById("composerDetailsEditor");
    const detailsField = document.getElementById("composerDetailsValue");
    if (!editor || !detailsField || typeof window.deepCleanHTML !== "function" ||
        typeof window.htmlToMarkdown !== "function") {
      alert("Content editor is unavailable. Reload and retry.");
      return;
    }
    detailsField.value = window.htmlToMarkdown(
      window.deepCleanHTML(editor.innerHTML),
    );
    const data = new FormData(form);
    const hubId = String(data.get("hub") || "");
    const hub = hubs.find((item) => item.id === hubId);
    if (!data.get("headline")?.trim() || !data.get("summary")?.trim()) return;
    if (!data.get("details")?.trim()) {
      const error = document.getElementById("composerDetailsError");
      error.textContent = "Add details before publishing.";
      error.hidden = false;
      editor.focus();
      return;
    }
    if ((editor.innerText || "").length > 8000) {
      const error = document.getElementById("composerDetailsError");
      error.textContent = "Content limit is 8,000 characters. Shorten text before publishing.";
      error.hidden = false;
      editor.focus();
      return;
    }
    const composerError = document.getElementById("composerDetailsError");
    const pinnedUntilValue = String(data.get("pinnedUntilUtc") || "").trim();
    const pinnedUntilDate = pinnedUntilValue ? new Date(pinnedUntilValue) : null;
    const pinnedUntilUtc = pinnedUntilDate && Number.isFinite(pinnedUntilDate.getTime())
      ? pinnedUntilDate.toISOString()
      : "";
    if (selectedPostType === "broadcast" && data.get("priority") === "Urgent") {
      if (!["transit", "utilities", "weather", "safety"].includes(data.get("category"))) {
        composerError.textContent = "Choose Transit, Utilities, Weather, or Safety for an urgent civic alert.";
        composerError.hidden = false;
        document.getElementById("composerCategory").focus();
        return;
      }
      if (!pinnedUntilUtc || new Date(pinnedUntilUtc).getTime() <= Date.now()) {
        composerError.textContent = "Choose a future expiry time for this urgent civic alert.";
        composerError.hidden = false;
        form.elements.namedItem("pinnedUntilUtc").focus();
        return;
      }
    }
    const now = new Date().toISOString();
    const id = `post-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const post = normalizeSeedPost({
      id,
      type: selectedPostType,
      category: data.get("category"),
      city: data.get("city") || "",
      hub: hub?.name || "Community",
      hubId,
      title: data.get("headline").trim(),
      summary: data.get("summary").trim(),
      details: data.get("details").trim(),
      author: data.get("author").trim(),
      authorRole: "Community Member",
      createdAt: now,
      expiresAt: pinnedUntilUtc || (selectedPostType === "broadcast"
        ? new Date(Date.now() + (data.get("priority") === "Urgent" ? 0 : NOTICE_VISIBILITY_MS)).toISOString()
        : selectedPostType === "listing"
          ? new Date(Date.now() + 21 * 86400000).toISOString()
          : ""),
      pinnedUntilUtc,
      wikiCategory: data.get("wikiCategory") || "",
      tags: String(data.get("tags") || "").split(",").map((tag) => tag.trim()).filter(Boolean),
      image: data.get("image")?.trim() || "",
      upvotes: 0,
      replies: [],
      saved: false,
      voted: false,
      status: selectedPostType === "listing" ? "Available" : "Active",
      priority: data.get("priority")?.trim() || "Community Notice",
      effectiveWindow: data.get("effectiveWindow")?.trim() || "",
      listingType: data.get("listingType")?.trim() || "For Sale",
      price: data.get("price")?.trim() || "",
      pickupArea: data.get("pickupArea")?.trim() || "",
      facts: {},
      lastVerifiedAt: now,
      canResolve: selectedPostType === "ask",
      canEdit: selectedPostType === "wiki",
    });
    posts.unshift(post);
    persist();
    activeHub = hubId;
    activeType = "all";
    activeSort = "latest";
    searchText = "";
    if (composerContextCategory) {
      activeCategory = categoryForFeed(post);
      activeCity = post.city || activeCity;
      history.pushState({ category: activeCategory, city: activeCity }, "", categoryUrl(activeCategory, activeCity));
    }
    updateHubBanner();
    closeComposer();
    form.reset();
    document.getElementById("composerDetailsEditor").replaceChildren();
    document.getElementById("composerDetailsEditor").setAttribute("aria-invalid", "false");
    document.getElementById("composerDetailsError").hidden = true;
    document.getElementById("composerDetailsError").textContent = "";
    selectComposerType("update");
    composerContextCategory = "";
    render();
    publishedPostId = id;
    const confirmation = document.getElementById("publishConfirmation");
    confirmation.hidden = false;

    try {
      const endpoint = window.ResiHubApi?.ENDPOINTS?.communityPosts;
      if (!endpoint) return;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ ...post, action: "create", actor_id: getActorId() }),
      });
      const payload = await response.json();
      if (!response.ok || payload?.success !== true) {
        throw new Error(payload?.error || `Post server sync failed (${response.status}).`);
      }
      if (payload.post) {
        const syncedPost = normalizeSeedPost(payload.post);
        posts = posts.map((item) => item.id === syncedPost.id ? syncedPost : item);
        persist();
      }
    } catch (error) {
      showPersistenceWarning(error);
    }
  }

  function showFeedPage() {
    const page = document.getElementById("postPage");
    clearPostPageTheme(page);
    page.hidden = true;
    document.getElementById("civicFeed").hidden = false;
    document.title = activeCategory ? `${categoryLabel(activeCategory)} | HubCollective` : feedPageTitle;
  }

  function setupOnboarding() {
    if (!onboardingDialog) return;
    const form = document.getElementById("newcomerOnboardingForm");
    const hubSelect = document.getElementById("onboardingHub");
    const interestSelect = document.getElementById("onboardingInterest");
    const status = onboardingDialog.querySelector("[data-onboarding-status]");
    hubSelect.innerHTML = `<option value="all">All Global Hubs</option><option value="my">My Collective</option>${hubs.map((hub) =>
      `<option value="${escapeHtml(hub.id)}">${escapeHtml(hub.name)}</option>`
    ).join("")}`;
    hubSelect.value = activeHub;
    interestSelect.value = activeType;

    const markOnboardingSeen = () => {
      try {
        localStorage.setItem(ONBOARDING_KEY, JSON.stringify({ seen: true }));
        return true;
      } catch (error) {
        console.error("Could not save newcomer preferences.", error);
        status.textContent = "Could not save these preferences on this device.";
        return false;
      }
    };

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      activeHub = hubSelect.value;
      activeType = interestSelect.value;
      activeSort = "latest";
      markOnboardingSeen();
      updateHubBanner();
      render();
      onboardingDialog.close();
    });

    onboardingDialog.querySelectorAll("[data-onboarding-skip]").forEach((button) => {
      button.addEventListener("click", () => {
        markOnboardingSeen();
        onboardingDialog.close();
      });
    });

    let seen = false;
    try {
      seen = JSON.parse(localStorage.getItem(ONBOARDING_KEY) || "null")?.seen === true;
    } catch (error) {
      console.error("Could not read newcomer onboarding status.", error);
    }
    if (!seen && typeof onboardingDialog.showModal === "function") {
      onboardingDialog.showModal();
    }
  }

  load();
  setupActions();
  updateHubBanner();
  render();
  setupOnboarding();
  openLinkedPost();
  selectComposerType("update");
  communitySyncPromise = syncCommunityPosts();
})();
