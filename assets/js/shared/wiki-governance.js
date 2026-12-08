(function initWikiGovernance() {
  "use strict";

  const wiki = document.querySelector(".wiki-render");
  const governance = document.querySelector(".wiki-governance");
  if (!wiki || !governance) return;

  const pageKey = wiki.dataset.pageKey || wiki.dataset.ugcId || "";
  const endpoint = window.ResiHubApi?.ENDPOINTS?.communityPosts;

  function actorId() {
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

  const headings = Array.from(wiki.querySelectorAll("h2, h3"));
  if (headings.length) {
    const nav = document.createElement("nav");
    nav.className = "wiki-table-of-contents";
    nav.setAttribute("aria-label", "On this page");
    const title = document.createElement("h2");
    title.textContent = "On this page";
    nav.append(title);
    const list = document.createElement("ol");
    headings.forEach((heading, index) => {
      if (!heading.id) heading.id = `wiki-section-${index + 1}`;
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.href = `#${heading.id}`;
      link.textContent = heading.textContent.trim();
      item.append(link);
      list.append(item);
    });
    nav.append(list);
    wiki.parentElement.insertBefore(nav, wiki);
  }

  async function postAction(action, extra = {}) {
    if (!endpoint || !pageKey) throw new Error("Wiki revision service is unavailable.");
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ action, id: pageKey, actor_id: actorId(), ...extra }),
    });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.error || "Wiki action failed.");
    return payload;
  }

  function status(message) {
    governance.querySelector(".wiki-governance__status").textContent = message;
  }

  governance.querySelector("[data-wiki-verify]").addEventListener("click", async () => {
    try {
      await postAction("verify");
      status("Verified. The accuracy timestamp has been updated.");
    } catch (error) {
      status(error.message);
    }
  });

  governance.querySelector("[data-wiki-outdated]").addEventListener("click", () => {
    status("This guide is flagged for steward review.");
  });

  governance.querySelector("[data-wiki-propose]").addEventListener("click", () => {
    let dialog = document.getElementById("wikiProposalDialog");
    if (!dialog) {
      dialog = document.createElement("dialog");
      dialog.id = "wikiProposalDialog";
      dialog.className = "wiki-governance-dialog";
      dialog.innerHTML = `
        <form>
          <header><h2>Propose an edit</h2></header>
          <label for="wikiProposalText">Describe the outdated information or suggested change</label>
          <textarea id="wikiProposalText" maxlength="4000" required></textarea>
          <p role="status"></p>
          <footer>
            <button type="button" data-dialog-close>Cancel</button>
            <button type="submit">Submit proposal</button>
          </footer>
        </form>`;
      document.body.append(dialog);
      dialog.querySelector("[data-dialog-close]").addEventListener("click", () => dialog.close());
      dialog.querySelector("form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const proposal = dialog.querySelector("textarea").value.trim();
        const statusElement = dialog.querySelector("[role=status]");
        try {
          await postAction("wiki-propose", { proposal });
          statusElement.textContent = "Proposal submitted for steward review.";
          dialog.querySelector("textarea").disabled = true;
          dialog.querySelector('button[type="submit"]').hidden = true;
        } catch (error) {
          statusElement.textContent = error.message;
        }
      });
    }
    dialog.querySelector("textarea").disabled = false;
    dialog.querySelector('button[type="submit"]').hidden = false;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  });

  governance.querySelector("[data-wiki-revisions]").addEventListener("click", async () => {
    let drawer = document.getElementById("wikiRevisionDrawer");
    if (!drawer) {
      drawer = document.createElement("dialog");
      drawer.id = "wikiRevisionDrawer";
      drawer.className = "wiki-governance-dialog wiki-revision-drawer";
      drawer.innerHTML = `
        <header><h2>Revision history</h2><button type="button" data-revision-close>Close</button></header>
        <div data-revision-list></div>`;
      document.body.append(drawer);
      drawer.querySelector("[data-revision-close]").addEventListener("click", () => drawer.close());
    }
    const list = drawer.querySelector("[data-revision-list]");
    list.textContent = "Loading revisions\u2026";
    try {
      const payload = await postAction("wiki-revisions");
      const revisions = payload.revisions || [];
      if (!revisions.length) {
        list.textContent = "No proposed revisions yet.";
      } else {
        list.replaceChildren();
        revisions.forEach((revision) => {
          const item = document.createElement("article");
          const meta = document.createElement("p");
          meta.textContent = `${new Date(revision.createdAt).toLocaleString()} · ${revision.status}`;
          const proposal = document.createElement("p");
          proposal.textContent = revision.proposal;
          item.append(meta, proposal);
          if (revision.proposedPage) {
            const preview = document.createElement("details");
            const previewTitle = document.createElement("summary");
            previewTitle.textContent = "View proposed full page";
            const pageTitle = document.createElement("h3");
            pageTitle.textContent = revision.proposedPage.title || "";
            const pageSummary = document.createElement("p");
            pageSummary.textContent = revision.proposedPage.summary || "";
            const pageDetails = document.createElement("pre");
            pageDetails.textContent = revision.proposedPage.details || "";
            preview.append(previewTitle, pageTitle, pageSummary, pageDetails);
            item.append(preview);
          }
          if (revision.status === "pending") {
            const rollback = document.createElement("button");
            rollback.type = "button";
            rollback.textContent = "Steward rollback";
            rollback.addEventListener("click", async () => {
              try {
                await postAction("wiki-rollback", { revisionId: revision.id });
                rollback.textContent = "Rolled back";
                rollback.disabled = true;
              } catch (error) {
                meta.textContent = error.message;
              }
            });
            item.append(rollback);
          }
          list.append(item);
        });
      }
    } catch (error) {
      list.textContent = error.message;
    }
    if (typeof drawer.showModal === "function") drawer.showModal();
    else drawer.setAttribute("open", "");
  });
})();
