const API_BASE = String(
  window.ResiHubApi?.BASE_URL || window.API_BASE || "https://api.hubcollective.ca",
).replace(/\/+$/, "");
const CONTENT_ENDPOINT = `${API_BASE}/api/admin/content`;
const FESTIVALS_ENDPOINT = `${API_BASE}/api/admin/festivals`;

const login = document.getElementById("adminLogin");
const loginForm = document.getElementById("adminLoginForm");
const keyInput = document.getElementById("adminKey");
const panel = document.getElementById("adminPanel");
const message = document.getElementById("adminMessage");
const contentList = document.getElementById("contentList");
const festivalForm = document.getElementById("festivalForm");
const festivalDialog = document.getElementById("festivalDialog");
const contentDialog = document.getElementById("contentDialog");

let adminKey = "";
let inventory = [];
let festivals = { fixed: [], annual: [] };
let editingFestivalIndex = null;
let editingFestivalGroup = "";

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
  const filtered = inventory.filter((item) =>
    `${item.title} ${item.path} ${item.type}`.toLowerCase().includes(query),
  );
  contentList.replaceChildren();
  if (!filtered.length) {
    contentList.textContent = "No matching content.";
    return;
  }

  filtered.forEach((item) => {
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
    contentList.append(row);
  });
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
  contentList.replaceChildren();
  document.getElementById("adminLogout").hidden = true;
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
