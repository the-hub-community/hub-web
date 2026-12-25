const API_BASE = String(
  window.ResiHubApi?.BASE_URL || window.API_BASE || "https://api.hubcollective.ca",
).replace(/\/+$/, "");
const CONTENT_ENDPOINT = `${API_BASE}/api/admin/content`;
const FESTIVALS_ENDPOINT = `${API_BASE}/api/admin/festivals`;
const PAGE_DATA_ENDPOINT = `${API_BASE}/api/admin/page-data`;
const COMMUNITY_POSTS_ENDPOINT = `${API_BASE}/api/admin/community-posts`;

const login = document.getElementById("adminLogin");
const loginForm = document.getElementById("adminLoginForm");
const keyInput = document.getElementById("adminKey");
const panel = document.getElementById("adminPanel");
const message = document.getElementById("adminMessage");
const contentList = document.getElementById("contentList");
const festivalForm = document.getElementById("festivalForm");
const festivalDialog = document.getElementById("festivalDialog");
const contentDialog = document.getElementById("contentDialog");
const communityPostDialog = document.getElementById("communityPostDialog");
const communityPostForm = document.getElementById("communityPostForm");

let adminKey = "";
let inventory = [];
let pageKeyResults = null;
let festivals = { fixed: [], annual: [] };
let editingFestivalIndex = null;
let editingFestivalGroup = "";
let pageDataSnapshot = null;
let editingCommunityPost = null;

function setMessage(text, isError = false) {
  message.textContent = text;
  message.classList.toggle("is-error", isError);
}

async function adminFetch(endpoint, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set("Accept", "application/json");
  headers.set("X-Admin-Key", adminKey);
  if (options.body) headers.set("Content-Type", "application/json");

  const response = await fetch(endpoint, { ...options, headers });
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Admin API returned an invalid response.");
  }
  if (!response.ok) {
    if (response.status === 401) logout();
    throw new Error(payload.error || "Admin request failed.");
  }
  return payload;
}

async function loadDashboard() {
  setMessage("Loading admin content...");
  const result = await adminFetch(CONTENT_ENDPOINT);
  inventory = result.items;
  festivals = result.festivals;
  populateCommunityFilter();
  document.getElementById("wikiCount").textContent = result.counts.pages;
  document.getElementById("broadcastCount").textContent = result.counts.broadcasts;
  document.getElementById("noticeCount").textContent = result.counts.notices;
  document.getElementById("festivalCount").textContent = result.counts.festivals;
  renderContent();
  renderFestivals();
  login.hidden = true;
  panel.hidden = false;
  document.getElementById("adminLogout").hidden = false;
  setMessage("Loaded content from main.");
}

function renderContent() {
  const query = document.getElementById("contentSearch").value.trim().toLowerCase();
  const community = document.getElementById("communityFilter").value;
  const stream = document.getElementById("streamFilter").value;
  const source = pageKeyResults === null ? inventory : pageKeyResults;
  const filtered = source.filter((item) => {
    const itemCommunity = item.path.split("/")[1] || "";
    return (
      `${item.title} ${item.path} ${item.type} ${item.pageKey || ""}`.toLowerCase().includes(query) &&
      (!community || itemCommunity === community) &&
      (!stream || item.type === stream)
    );
  });
  contentList.replaceChildren();
  if (!filtered.length) {
    contentList.textContent = "No matching content.";
    return;
  }

  const categories = [
    ["wiki", "Wiki pages"],
    ["broadcast", "Broadcasts"],
    ["notice", "Notices"],
  ];
  categories.forEach(([type, heading]) => {
    const items = filtered.filter((item) => item.type === type);
    if (!items.length) return;
    const category = document.createElement("section");
    category.className = "admin-content-category";
    const title = document.createElement("h3");
    title.textContent = `${heading} (${items.length})`;
    category.append(title);
    items.forEach((item) => category.append(createContentRow(item)));
    contentList.append(category);
  });
}

function createContentRow(item) {
  const row = document.createElement("article");
  row.className = "admin-content-row";
  const details = document.createElement("div");
  details.className = "admin-content-row__details";
  const title = document.createElement("strong");
  title.textContent = item.title;
  const path = document.createElement("code");
  path.textContent = item.path;
  const type = document.createElement("span");
  type.className = "admin-content-row__type";
  type.textContent = item.type;
  details.append(title, path, type);
  if (item.pageKey) {
    const pageKey = document.createElement("code");
    pageKey.textContent = `page_key: ${item.pageKey}`;
    details.append(pageKey);
  }

  const actions = document.createElement("div");
  actions.className = "admin-actions";
  const edit = document.createElement("button");
  edit.className = "btn btn--secondary";
  edit.type = "button";
  edit.textContent = "Edit";
  edit.addEventListener("click", () => openContentEditor(item));
  const remove = document.createElement("button");
  remove.className = "btn btn--danger";
  remove.type = "button";
  remove.textContent = "Delete";
  remove.addEventListener("click", () => deleteContent(item));
  actions.append(edit, remove);
  row.append(details, actions);
  return row;
}

function populateCommunityFilter() {
  const filter = document.getElementById("communityFilter");
  const selected = filter.value;
  filter.replaceChildren(new Option("All communities", ""));
  const communities = [...new Set(
    inventory.map((item) => item.path.split("/")[1]).filter(Boolean),
  )].sort((left, right) => left.localeCompare(right));
  communities.forEach((community) => {
    filter.add(new Option(community.replace(/[-_]+/g, " "), community));
  });
  filter.value = communities.includes(selected) ? selected : "";
}

async function findContentByPageKey(event) {
  event.preventDefault();
  const pageKey = document.getElementById("contentPageKeySearch").value.trim();
  if (!pageKey) {
    pageKeyResults = null;
    renderContent();
    return;
  }
  try {
    setMessage(`Searching for page key ${pageKey}...`);
    const query = new URLSearchParams({ page_key: pageKey });
    const result = await adminFetch(`${CONTENT_ENDPOINT}?${query}`);
    pageKeyResults = result.items;
    renderContent();
    setMessage(`Found ${result.items.length} page(s) for ${pageKey}.`);
  } catch (error) {
    setMessage(error.message, true);
  }
}

function renderCommunityPosts(posts, truncated) {
  const list = document.getElementById("communityPostList");
  list.replaceChildren();
  if (!posts.length) {
    list.textContent = "No matching community posts.";
    return;
  }
  posts.forEach((post) => {
    const row = document.createElement("article");
    row.className = "admin-content-row";
    const details = document.createElement("div");
    details.className = "admin-content-row__details";
    const fields = document.createElement("div");
    fields.className = "admin-community-post-fields";
    const titleField = document.createElement("div");
    titleField.className = "admin-community-post-field";
    const titleLabel = document.createElement("span");
    titleLabel.textContent = "Title";
    const title = document.createElement("strong");
    title.textContent = post.title || "(untitled)";
    titleField.append(titleLabel, title);
    const pageKeyField = document.createElement("div");
    pageKeyField.className = "admin-community-post-field";
    const pageKeyLabel = document.createElement("span");
    pageKeyLabel.textContent = "Page key";
    const pageKey = document.createElement("code");
    pageKey.textContent = post.pageKey || "(not set)";
    pageKeyField.append(pageKeyLabel, pageKey);
    fields.append(titleField, pageKeyField);
    const meta = document.createElement("span");
    meta.className = "admin-content-row__type";
    meta.textContent = `${post.type || "post"} · ${post.hub || "Community"}`;
    const id = document.createElement("code");
    id.textContent = `id: ${post.id}`;
    details.append(fields, meta, id);

    const actions = document.createElement("div");
    actions.className = "admin-actions";
    const edit = document.createElement("button");
    edit.className = "btn btn--secondary";
    edit.type = "button";
    edit.textContent = "Edit";
    edit.addEventListener("click", () => openCommunityPostEditor(post));
    const remove = document.createElement("button");
    remove.className = "btn btn--danger";
    remove.type = "button";
    remove.textContent = "Delete";
    remove.addEventListener("click", () => deleteCommunityPost(post));
    actions.append(edit, remove);
    row.append(details, actions);
    list.append(row);
  });
  if (truncated) {
    const note = document.createElement("p");
    note.textContent = "Showing the first 100 matches. Refine the search to see other posts.";
    list.append(note);
  }
}

async function searchCommunityPosts(query = document.getElementById("communityPostSearch").value.trim()) {
  if (query.length < 2 || query.length > 120) {
    setCommunityPostMessage("Enter 2 to 120 characters to search.", true);
    return false;
  }
  setCommunityPostMessage("Searching Cloudflare community posts...");
  try {
    const field = document.getElementById("communityPostSearchField").value;
    const params = new URLSearchParams({ q: query, field });
    const result = await adminFetch(`${COMMUNITY_POSTS_ENDPOINT}?${params}`);
    renderCommunityPosts(result.posts, result.truncated);
    setCommunityPostMessage(
      `Found ${result.total} community post(s)${result.truncated ? "; showing first 100." : "."}`,
    );
    return true;
  } catch (error) {
    setCommunityPostMessage(error.message, true);
    return false;
  }
}

function setCommunityPostMessage(text, isError = false) {
  const status = document.getElementById("communityPostMessage");
  status.textContent = text;
  status.classList.toggle("is-error", isError);
}

function openCommunityPostEditor(post) {
  editingCommunityPost = post;
  document.getElementById("communityPostDialogTitle").textContent = `Edit ${post.title || "community post"}`;
  document.getElementById("communityPostDialogId").textContent =
    `ID: ${post.id} · ${post.type || "post"} · ${post.hub || "Community"}`;
  communityPostForm.elements.title.value = post.title || "";
  communityPostForm.elements.summary.value = post.summary || "";
  communityPostForm.elements.details.value = post.details || "";
  communityPostForm.elements.category.value = post.category || "";
  communityPostForm.elements.wikiCategory.value = post.wikiCategory || "";
  communityPostForm.elements.tags.value = (post.tags || []).join(", ");
  communityPostForm.elements.image.value = post.image || "";
  communityPostDialog.showModal();
}

communityPostForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!editingCommunityPost) return;
  const fields = communityPostForm.elements;
  const changes = {
    title: fields.title.value,
    summary: fields.summary.value,
    details: fields.details.value,
    category: fields.category.value,
    wikiCategory: fields.wikiCategory.value,
    tags: fields.tags.value.split(",").map((tag) => tag.trim()).filter(Boolean),
    image: fields.image.value,
  };
  const post = editingCommunityPost;
  try {
    setCommunityPostMessage(`Saving ${post.id} to Cloudflare...`);
    await adminFetch(COMMUNITY_POSTS_ENDPOINT, {
      method: "PUT",
      body: JSON.stringify({
        id: post.id,
        expectedUpdatedAt: post.updatedAt || "",
        changes,
      }),
    });
    communityPostDialog.close();
    editingCommunityPost = null;
    document.getElementById("communityPostSearch").value = post.id;
    document.getElementById("communityPostSearchField").value = "id";
    if (await searchCommunityPosts(post.id)) {
      setCommunityPostMessage(`Saved community post ${post.id}.`);
    }
  } catch (error) {
    setCommunityPostMessage(error.message, true);
  }
});

async function deleteCommunityPost(post) {
  const confirmed = window.confirm(
    `Permanently delete "${post.title}" (${post.id}) from CommunityPostStore? This removes only the post; related comments and reactions remain.`,
  );
  if (!confirmed) return;
  try {
    setCommunityPostMessage(`Deleting ${post.id} from Cloudflare...`);
    await adminFetch(COMMUNITY_POSTS_ENDPOINT, {
      method: "DELETE",
      body: JSON.stringify({
        id: post.id,
        expectedUpdatedAt: post.updatedAt || "",
      }),
    });
    const query = document.getElementById("communityPostSearch").value.trim();
    if (query.length >= 2) await searchCommunityPosts(query);
    setCommunityPostMessage(`Deleted community post ${post.id}.`);
  } catch (error) {
    setCommunityPostMessage(error.message, true);
  }
}

function renderPageData(result) {
  pageDataSnapshot = result;
  const results = document.getElementById("pageDataResults");
  const comments = document.getElementById("pageComments");
  const reactions = document.getElementById("pageReactions");
  comments.replaceChildren();
  reactions.replaceChildren();
  results.hidden = false;

  const commentSummary = document.createElement("p");
  commentSummary.textContent = result.comments.exists
    ? `${result.comments.count} comment(s) across ${result.comments.files.length} file(s).`
    : "No comment records found.";
  comments.append(commentSummary);
  if (result.comments.exists) {
    const paths = document.createElement("div");
    paths.className = "admin-page-data-record";
    result.comments.files.forEach((file) => {
      const path = document.createElement("code");
      path.textContent = file.path;
      paths.append(path);
    });
    const remove = document.createElement("button");
    remove.className = "btn btn--danger";
    remove.type = "button";
    remove.textContent = "Delete comments";
    remove.addEventListener("click", () => deletePageData("comments"));
    paths.append(remove);
    comments.append(paths);
  }

  const counts = result.reactions.counts;
  const reactionSummary = document.createElement("p");
  reactionSummary.textContent = `Likes: ${counts.like}; dislikes: ${counts.dislike}.`;
  reactions.append(reactionSummary);
  if (result.reactions.exists) {
    const remove = document.createElement("button");
    remove.className = "btn btn--danger";
    remove.type = "button";
    remove.textContent = "Delete Cloudflare reactions";
    remove.addEventListener("click", () => deletePageData("reactions"));
    reactions.append(remove);
  }
}

async function searchPageData() {
  const values = {
    community_key: document.getElementById("pageDataCommunity").value.trim(),
    stream: document.getElementById("pageDataStream").value,
    page_key: document.getElementById("pageDataPageKey").value.trim(),
  };
  const query = new URLSearchParams(values);
  setPageDataMessage(`Searching ${values.page_key}...`);
  document.getElementById("pageDataResults").hidden = true;
  try {
    const result = await adminFetch(`${PAGE_DATA_ENDPOINT}?${query}`);
    renderPageData(result);
    setPageDataMessage(`Found data for ${result.page_key} in ${result.community_key}.`);
    return true;
  } catch (error) {
    setPageDataMessage(error.message, true);
    return false;
  }
}

async function deletePageData(storage) {
  const result = pageDataSnapshot;
  if (!result) return;
  const description = storage === "comments"
    ? "comments"
    : "all Cloudflare reactions";
  if (!window.confirm(`Delete ${description} for page key "${result.page_key}"? This cannot be undone.`)) {
    return;
  }
  const payload = {
    storage,
    community_key: result.community_key,
    stream: result.stream,
    page_key: result.page_key,
  };
  if (storage === "comments") payload.files = result.comments.files;
  try {
    setPageDataMessage(`Deleting ${description}...`);
    await adminFetch(PAGE_DATA_ENDPOINT, {
      method: "DELETE",
      body: JSON.stringify(payload),
    });
    if (await searchPageData()) {
      setPageDataMessage(`Deleted ${description} for ${result.page_key}.`);
    }
  } catch (error) {
    setPageDataMessage(error.message, true);
  }
}

function setPageDataMessage(text, isError = false) {
  const status = document.getElementById("pageDataMessage");
  status.textContent = text;
  status.classList.toggle("is-error", isError);
}

function renderFestivals() {
  renderFestivalGroup("fixed", document.getElementById("fixedFestivals"));
  renderFestivalGroup("annual", document.getElementById("annualFestivals"));
}

function renderFestivalGroup(group, container) {
  container.replaceChildren();
  festivals[group].forEach((festival, index) => {
    const row = document.createElement("article");
    row.className = "admin-festival-row";
    const details = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = festival.title;
    const date = document.createElement("span");
    date.textContent = festival.date || `${festival.start} - ${festival.end}`;
    const eyebrow = document.createElement("small");
    eyebrow.textContent = festival.eyebrow;
    details.append(title, date, eyebrow);

    const actions = document.createElement("div");
    actions.className = "admin-actions";
    const edit = document.createElement("button");
    edit.className = "btn btn--secondary";
    edit.type = "button";
    edit.textContent = "Edit";
    edit.addEventListener("click", () => openFestivalEditor(group, index));
    const remove = document.createElement("button");
    remove.className = "btn btn--danger";
    remove.type = "button";
    remove.textContent = "Delete";
    remove.addEventListener("click", () => deleteFestival(group, index, festival));
    actions.append(edit, remove);
    row.append(details, actions);
    container.append(row);
  });
}

async function openContentEditor(item) {
  try {
    setMessage(`Loading ${item.path}...`);
    const query = new URLSearchParams({ path: item.path });
    const result = await adminFetch(`${CONTENT_ENDPOINT}?${query}`);
    document.getElementById("contentDialogTitle").textContent = item.title;
    document.getElementById("contentDialogPath").textContent = item.path;
    document.getElementById("pageMarkdown").value = result.content;
    document.getElementById("contentForm").dataset.expectedSha = result.sha;
    contentDialog.showModal();
    setMessage("");
  } catch (error) {
    setMessage(error.message, true);
  }
}

async function deleteContent(item) {
  if (!window.confirm(`Delete "${item.title}" from main? This cannot be undone here.`)) return;
  try {
    setMessage(`Deleting ${item.path}...`);
    await adminFetch(CONTENT_ENDPOINT, {
      method: "DELETE",
      body: JSON.stringify({ path: item.path, expectedSha: item.sha }),
    });
    await loadDashboard();
    setMessage(`Deleted ${item.path} from main.`);
  } catch (error) {
    setMessage(error.message, true);
  }
}

function openFestivalEditor(group = "fixed", index = null) {
  editingFestivalGroup = group;
  editingFestivalIndex = index;
  festivalForm.reset();
  festivalForm.elements.group.value = group;
  festivalForm.elements.group.disabled = index !== null;
  const existing = index === null ? null : festivals[group][index];
  document.getElementById("festivalDialogTitle").textContent = existing
    ? "Edit festival"
    : "Add festival";
  festivalForm.elements.dateMode.value = existing?.start ? "range" : "single";
  festivalForm.elements.date.value = existing?.date || "";
  festivalForm.elements.start.value = existing?.start || "";
  festivalForm.elements.end.value = existing?.end || "";
  festivalForm.elements.title.value = existing?.title || "";
  festivalForm.elements.eyebrow.value = existing?.eyebrow || "";
  festivalForm.elements.subtitle.value = existing?.subtitle || "";
  festivalForm.elements.theme.value = existing?.theme || "";
  festivalForm.elements.decoration.value = existing?.decoration || "";
  updateFestivalDateFields();
  festivalDialog.showModal();
}

function updateFestivalDateFields() {
  const group = festivalForm.elements.group.value;
  const isRange = festivalForm.elements.dateMode.value === "range";
  const datePattern = group === "fixed"
    ? "[0-9]{2}-[0-9]{2}"
    : "[0-9]{4}-[0-9]{2}-[0-9]{2}";
  const placeholder = group === "fixed" ? "MM-DD" : "YYYY-MM-DD";
  const date = festivalForm.elements.date;
  const start = festivalForm.elements.start;
  const end = festivalForm.elements.end;
  date.placeholder = placeholder;
  start.placeholder = placeholder;
  end.placeholder = placeholder;
  date.pattern = datePattern;
  start.pattern = datePattern;
  end.pattern = datePattern;
  date.required = !isRange;
  start.required = isRange;
  end.required = isRange;
  document.getElementById("festivalSingleDate").hidden = isRange;
  document.getElementById("festivalDateRange").hidden = !isRange;
}

function closeDialogs() {
  document.querySelectorAll(".admin-dialog").forEach((dialog) => dialog.close());
}

function logout() {
  adminKey = "";
  keyInput.value = "";
  panel.hidden = true;
  login.hidden = false;
  pageKeyResults = null;
  pageDataSnapshot = null;
  editingCommunityPost = null;
  contentList.replaceChildren();
  document.getElementById("communityPostList").replaceChildren();
  document.getElementById("pageDataResults").hidden = true;
  document.getElementById("adminLogout").hidden = true;
  closeDialogs();
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  adminKey = keyInput.value.trim();
  keyInput.value = "";
  try {
    await loadDashboard();
  } catch (error) {
    logout();
    setMessage(error.message, true);
  }
});

document.getElementById("adminLogout").addEventListener("click", () => {
  logout();
  setMessage("Logged out.");
});
document.getElementById("contentSearch").addEventListener("input", renderContent);
document.getElementById("pageKeySearchForm").addEventListener("submit", findContentByPageKey);
document.getElementById("communityFilter").addEventListener("change", renderContent);
document.getElementById("streamFilter").addEventListener("change", renderContent);
document.getElementById("pageDataSearchForm").addEventListener("submit", (event) => {
  event.preventDefault();
  searchPageData();
});
document.getElementById("communityPostSearchForm").addEventListener("submit", (event) => {
  event.preventDefault();
  searchCommunityPosts();
});
document.getElementById("addFestival").addEventListener("click", () => openFestivalEditor());
document.getElementById("festivalGroup").addEventListener("change", updateFestivalDateFields);
document.getElementById("festivalDateMode").addEventListener("change", updateFestivalDateFields);
document.querySelectorAll("[data-close-dialog]").forEach((button) => {
  button.addEventListener("click", closeDialogs);
});

document.getElementById("contentForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const path = document.getElementById("contentDialogPath").textContent;
  const content = document.getElementById("pageMarkdown").value;
  const expectedSha = event.currentTarget.dataset.expectedSha;
  try {
    setMessage(`Saving ${path} to main...`);
    await adminFetch(CONTENT_ENDPOINT, {
      method: "PUT",
      body: JSON.stringify({ path, content, expectedSha }),
    });
    closeDialogs();
    await loadDashboard();
    setMessage(`Saved ${path} to main.`);
  } catch (error) {
    setMessage(error.message, true);
  }
});

festivalForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const fields = festivalForm.elements;
  const group = fields.group.value;
  const eventData = {
    title: fields.title.value,
    eyebrow: fields.eyebrow.value,
    subtitle: fields.subtitle.value,
    theme: fields.theme.value,
    decoration: fields.decoration.value,
  };
  if (fields.dateMode.value === "range") {
    eventData.start = fields.start.value;
    eventData.end = fields.end.value;
  } else {
    eventData.date = fields.date.value;
  }
  const payload = { group, festival: eventData };
  if (editingFestivalIndex !== null && editingFestivalGroup === group) {
    payload.index = editingFestivalIndex;
    payload.expectedFestival = festivals[group][editingFestivalIndex];
  }

  try {
    setMessage("Saving festival schedule to main...");
    await adminFetch(FESTIVALS_ENDPOINT, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    closeDialogs();
    await loadDashboard();
    setMessage("Festival schedule saved to main.");
  } catch (error) {
    setMessage(error.message, true);
  }
});

async function deleteFestival(group, index, festival) {
  if (!window.confirm(`Delete "${festival.title}" from main? This cannot be undone here.`)) return;
  try {
    setMessage(`Deleting ${festival.title}...`);
    await adminFetch(FESTIVALS_ENDPOINT, {
      method: "DELETE",
      body: JSON.stringify({ group, index, expectedFestival: festival }),
    });
    await loadDashboard();
    setMessage(`Deleted ${festival.title} from main.`);
  } catch (error) {
    setMessage(error.message, true);
  }
}
