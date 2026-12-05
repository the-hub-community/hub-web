(function initProgressiveIdentity() {
  "use strict";

  const SESSION_KEY = "hubcollective:account-session:v1";
  const ENDPOINT = window.ResiHubApi?.ENDPOINTS?.communityPosts;

  function getActorId() {
    const key = "hubcollective:anonymous-actor:v1";
    let id = localStorage.getItem(key);
    if (!/^[a-f0-9]{32}$/i.test(id || "")) {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
      localStorage.setItem(key, id);
    }
    return id;
  }

  function readPins() {
    try {
      const pins = JSON.parse(localStorage.getItem("resihub_favorites") || "[]");
      return pins.filter((pin) => pin && typeof pin.url === "string").map((pin) => pin.url);
    } catch {
      return [];
  }
  }

  function readFollows() {
    return Object.keys(localStorage)
      .filter((key) => key.startsWith("hubcollective:community-follow:v1:")
        && localStorage.getItem(key) === "true")
      .map((key) => key.slice("hubcollective:community-follow:v1:".length));
  }

  function readPreferences() {
    try {
      return JSON.parse(localStorage.getItem("hubcollective:notification-preferences:v1") || "{}");
    } catch {
      return {};
    }
  }

  function deviceState() {
    return {
      pins: readPins(),
      follows: readFollows(),
      notificationPreferences: readPreferences(),
    };
  }

  function applyState(state) {
    if (!state || typeof state !== "object") return;
    try {
      if (Array.isArray(state.pins)) {
        const known = JSON.parse(localStorage.getItem("resihub_favorites") || "[]");
        const merged = new Map(
          Array.isArray(known)
            ? known.filter((pin) => pin && typeof pin.url === "string").map((pin) => [pin.url, pin])
            : [],
        );
        state.pins.forEach((url) => {
          if (!merged.has(url)) {
            merged.set(url, { type: "page", title: url, community: "Hub Collective", url });
          }
        });
        localStorage.setItem("resihub_favorites", JSON.stringify(Array.from(merged.values())));
      }
      if (Array.isArray(state.follows)) {
        state.follows.forEach((hubId) => {
          localStorage.setItem(`hubcollective:community-follow:v1:${hubId}`, "true");
        });
      }
      if (state.notificationPreferences) {
        localStorage.setItem(
          "hubcollective:notification-preferences:v1",
          JSON.stringify(state.notificationPreferences),
        );
      }
    } catch (error) {
      console.error("Could not merge cloud state.", error);
    }
  }

  function createModal() {
    if (document.getElementById("progressiveIdentityDialog")) return;
    const dialog = document.createElement("dialog");
    dialog.id = "progressiveIdentityDialog";
    dialog.className = "progressive-identity";
    dialog.setAttribute("aria-labelledby", "progressiveIdentityTitle");
    dialog.innerHTML = `
      <form method="dialog" class="progressive-identity__form">
        <header>
          <p class="progressive-identity__eyebrow">Cloud Sync</p>
          <h2 id="progressiveIdentityTitle">Keep your community with you</h2>
        </header>
        <p>Use a secure Magic Link to merge pins, followed hubs, and notification preferences across devices.</p>
        <label for="progressiveIdentityEmail">Email address</label>
        <input id="progressiveIdentityEmail" name="email" type="email" autocomplete="email" maxlength="254" required>
        <p class="progressive-identity__status" role="status" aria-live="polite"></p>
        <footer>
          <button type="button" class="btn btn--secondary" data-identity-close>Not now</button>
          <button type="submit" class="btn btn--primary" value="send">Send secure link</button>
        </footer>
      </form>`;
    dialog.querySelector("[data-identity-close]").addEventListener("click", () => dialog.close());
    dialog.querySelector("form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const status = dialog.querySelector(".progressive-identity__status");
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      status.textContent = "Sending a secure sign-in link\u2026";
      try {
        if (!ENDPOINT) throw new Error("Cloud Sync is unavailable.");
        const response = await fetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Accept": "application/json" },
          body: JSON.stringify({
            action: "account-magic-request",
            email: form.elements.email.value,
            actor_id: getActorId(),
            deviceState: deviceState(),
          }),
        });
        const payload = await response.json();
        if (!response.ok || !payload.success) throw new Error(payload.error || "Could not send sign-in link.");
        status.textContent = payload.message;
        form.elements.email.disabled = true;
        submit.hidden = true;
      } catch (error) {
        status.textContent = error.message || "Could not send sign-in link.";
        submit.disabled = false;
      }
    });
    document.body.append(dialog);
  }

  async function syncSession() {
    let session;
    try {
      session = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    } catch {
      session = null;
    }
    if (!session?.sessionToken || !ENDPOINT) return;
    try {
      const response = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({
          action: "account-sync",
          sessionToken: session.sessionToken,
          state: deviceState(),
        }),
      });
      const payload = await response.json();
      if (response.ok && payload.success) applyState(payload.state);
      else localStorage.removeItem(SESSION_KEY);
    } catch (error) {
      console.warn("Cloud Sync could not run.", error);
    }
  }

  window.ResiHubIdentity = Object.freeze({
    offerMerge() {
      createModal();
      const dialog = document.getElementById("progressiveIdentityDialog");
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
      dialog.querySelector("#progressiveIdentityEmail")?.focus();
    },
    getActorId,
    getDeviceState: deviceState,
    applyState,
  });

  document.querySelectorAll('[href*="#cloud-sync"], [data-cloud-sync]').forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      window.ResiHubIdentity.offerMerge();
    });
  });

  void syncSession();
})();
