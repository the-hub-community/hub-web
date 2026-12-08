import {
  i18nText,
  normalizeEditorHtml,
  normalizeYoutubeUrl,
} from "./transformers.js";

let previousActiveElement = null;
let trapFocusHandler = null;
let pageScrollLock = null;
let drawerKeyboardTrackingInitialized = false;
let drawerCaretScrollScheduled = false;
let draftSaveVersion = 0;

function fileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error("Could not save draft image."));
    reader.readAsDataURL(file);
  });
}

async function fileFromDraft(media) {
  if (!media?.dataUrl || typeof media.dataUrl !== "string") return null;
  const response = await fetch(media.dataUrl);
  if (!response.ok) throw new Error("Could not restore a saved draft image.");
  const blob = await response.blob();
  if (!blob.size || !blob.type.startsWith("image/")) {
    throw new Error("A saved draft image is empty or invalid.");
  }
  return new File([blob], media.name || "draft-image", {
    type: media.type || blob.type || "image/jpeg",
  });
}

function keepDrawerCaretVisible() {
  const viewport = window.visualViewport;
  const editorPanel = document.getElementById("editor-panel");
  const scrollArea = document.getElementById("drawer-edit-view");
  const editor = document.activeElement?.closest?.(".editor-area");
  if (
    !viewport ||
    !editorPanel?.classList.contains("is-open") ||
    !editor ||
    !scrollArea ||
    !window.matchMedia("(max-width: 768px)").matches ||
    drawerCaretScrollScheduled
  ) {
    return;
  }

  drawerCaretScrollScheduled = true;
  requestAnimationFrame(() => {
    drawerCaretScrollScheduled = false;
    const selection = window.getSelection();
    if (!selection?.rangeCount) return;
    const caret = selection.getRangeAt(0).getBoundingClientRect();
    if (!caret.height && !caret.width) return;

    const areaBounds = scrollArea.getBoundingClientRect();
    const visibleTop = Math.max(areaBounds.top, viewport.offsetTop + 64);
    const visibleBottom = Math.min(
      areaBounds.bottom - 88,
      viewport.offsetTop + viewport.height - 16,
    );
    if (caret.bottom > visibleBottom) {
      scrollArea.scrollTop += caret.bottom - visibleBottom;
    } else if (caret.top < visibleTop) {
      scrollArea.scrollTop += caret.top - visibleTop;
    }
  });
}

function initDrawerKeyboardTracking() {
  if (drawerKeyboardTrackingInitialized || !window.visualViewport) return;
  drawerKeyboardTrackingInitialized = true;
  window.visualViewport.addEventListener("resize", keepDrawerCaretVisible);
  window.visualViewport.addEventListener("scroll", keepDrawerCaretVisible);
  document.addEventListener("input", keepDrawerCaretVisible);
  document.addEventListener("focusin", keepDrawerCaretVisible);
}

function getDraftKey() {
  const communityPostId = document.getElementById("drawer-form")?.dataset.communityPostId;
  if (communityPostId) return `editor-draft-community-post-${communityPostId}`;
  return `editor-draft-${document.body?.dataset?.pageKey || "global"}`;
}

function clearLegacyGlobalDraft() {
  localStorage.removeItem("editor-draft");
  localStorage.removeItem("editor-draft-global");
  const currentKey = getDraftKey();
  for (let i = localStorage.length - 1; i >= 0; i -= 1) {
    const key = localStorage.key(i);
    if (
      key?.startsWith("editor-draft-") &&
      !key.startsWith("editor-draft-community-post-") &&
      key !== currentKey
    ) {
      localStorage.removeItem(key);
    }
  }
}

function lockPageScroll() {
  if (pageScrollLock) return;

  const body = document.body;
  const scrollY = window.scrollY;
  const styleProperties = ["position", "top", "left", "right", "width", "overflow"];
  pageScrollLock = {
    scrollY,
    styles: Object.fromEntries(
      styleProperties.map((property) => [property, body.style[property]]),
    ),
  };
  document.documentElement.classList.add("editor-drawer-open");
  body.classList.add("editor-drawer-open");
  body.style.position = "fixed";
  body.style.top = `-${scrollY}px`;
  body.style.left = "0";
  body.style.right = "0";
  body.style.width = "100%";
  body.style.overflow = "hidden";
}

function unlockPageScroll() {
  if (!pageScrollLock) return;

  const { scrollY, styles } = pageScrollLock;
  pageScrollLock = null;
  document.documentElement.classList.remove("editor-drawer-open");
  document.body.classList.remove("editor-drawer-open");
  Object.entries(styles).forEach(([property, value]) => {
    document.body.style[property] = value;
  });
  window.scrollTo(0, scrollY);
}

function mountSectionImagePicker(section) {
  const pickerEl = section?.querySelector('[data-role="image-picker"]');
  if (!pickerEl) {
    console.error("[Editor] image picker container not found");
    return;
  }
  if (!window.ResiHubImagePicker) {
    console.error("[Editor] image picker module unavailable");
    return;
  }
  window.ResiHubImagePicker.mount(pickerEl);
}

function showUndoToast(message, undoCallback) {
  document.querySelector(".undo-toast")?.remove();
  const toast = document.createElement("div");
  toast.className = "undo-toast";
  toast.innerHTML = `<span>${message}</span><button type="button">Undo</button>`;
  toast.querySelector("button").addEventListener("click", () => {
    undoCallback();
    toast.remove();
  });
  document.body.appendChild(toast);
  setTimeout(() => {
    if (document.body.contains(toast)) {
      toast.classList.add("fade-out");
      setTimeout(() => toast.remove(), 300);
    }
  }, 5000);
}

function trapFocus(element) {
  if (trapFocusHandler)
    document.removeEventListener("keydown", trapFocusHandler);
  const getFocusableElements = () =>
    Array.from(
      element.querySelectorAll(
        'a[href], area[href], button, input, select, textarea, [contenteditable="true"], [tabindex]:not([tabindex="-1"])',
      ),
    ).filter(
      (candidate) =>
        !candidate.disabled &&
        candidate.tabIndex >= 0 &&
        !candidate.closest("[inert]") &&
        candidate.getClientRects().length > 0,
    );

  trapFocusHandler = function (e) {
    if (e.key === "Escape") {
      togglePanel();
      return;
    }
    if (e.key !== "Tab") return;
    const focusableEls = getFocusableElements();
    if (focusableEls.length === 0) return;
    const firstFocusableEl = focusableEls[0];
    const lastFocusableEl = focusableEls[focusableEls.length - 1];
    if (e.shiftKey) {
      if (
        document.activeElement === firstFocusableEl ||
        !element.contains(document.activeElement)
      ) {
        lastFocusableEl.focus();
        e.preventDefault();
      }
    } else {
      if (
        document.activeElement === lastFocusableEl ||
        !element.contains(document.activeElement)
      ) {
        firstFocusableEl.focus();
        e.preventDefault();
      }
    }
  };
  document.addEventListener("keydown", trapFocusHandler);
}

export function addSectionToDrawer(
  text = "",
  video = "",
  align = "center",
  image = "",
  videoAlign = "center",
) {
  const container = document.getElementById("drawer-sections-container");
  const template = document.getElementById("drawer-section-template");
  if (!container || !template) return;

  const clone = template.content.cloneNode(true);
  const editor = clone.querySelector(".editor-area");
  const videoInput = clone.querySelector(".video-input");
  const videoAlignSelect = clone.querySelector(".video-align-select");
  const mediaCol = clone.querySelector(".section-media");
  const toolbarShell = clone.querySelector(".rich-toolbar-shell");

  if (editor) editor.innerHTML = text;
  if (videoInput) videoInput.value = video;
  if (videoAlignSelect) videoAlignSelect.value = videoAlign;
  if (toolbarShell)
    toolbarShell.open = !window.matchMedia("(max-width: 768px)").matches;

  if (mediaCol && image) {
    const imagePath = image;
    const renderLoadedState = () => {
      mediaCol.querySelector(".existing-image-removed-row")?.remove();
      mediaCol.querySelector(".existing-image-loaded-row")?.remove();
      const indicatorRow = document.createElement("div");
      indicatorRow.className = "existing-image-loaded-row";
      const indicator = document.createElement("div");
      indicator.className = "existing-image-indicator";
      indicator.textContent = i18nText(
        "messages.existing_image_loaded",
        "✓ Existing Image Loaded",
      );
      const removeImageBtn = document.createElement("button");
      removeImageBtn.type = "button";
      removeImageBtn.className = "existing-image-remove-btn";
      removeImageBtn.textContent = i18nText(
        "messages.remove_existing_image",
        "Remove Existing Image",
      );
      removeImageBtn.addEventListener("click", renderRemovedState);
      indicatorRow.append(indicator, removeImageBtn);
      mediaCol.prepend(indicatorRow);
      let hidden = mediaCol.querySelector(".existing-image-path");
      if (!hidden) {
        hidden = document.createElement("input");
        hidden.type = "hidden";
        hidden.className = "existing-image-path";
        mediaCol.appendChild(hidden);
      }
      hidden.value = imagePath;
      hidden.dataset.align = ["left", "right"].includes(align)
        ? align
        : "center";
    };
    const renderRemovedState = () => {
      mediaCol.querySelector(".existing-image-loaded-row")?.remove();
      mediaCol.querySelector(".existing-image-path")?.remove();
      const removedRow = document.createElement("div");
      removedRow.className = "existing-image-removed-row";
      const removedNote = document.createElement("div");
      removedNote.className = "existing-image-removed-note";
      removedNote.textContent = i18nText(
        "messages.existing_image_removed_save",
        "Existing image removed. Save to apply this change.",
      );
      const undoBtn = document.createElement("button");
      undoBtn.type = "button";
      undoBtn.className = "existing-image-undo-btn";
      undoBtn.textContent = i18nText("messages.undo", "Undo");
      undoBtn.addEventListener("click", renderLoadedState);
      removedRow.append(removedNote, undoBtn);
      mediaCol.prepend(removedRow);
    };
    renderLoadedState();
  }

  const sectionElement = clone.querySelector(".drawer-section-card");

  sectionElement.querySelectorAll(".btn-move").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const dir = e.currentTarget.dataset.dir;
      const container = document.getElementById("drawer-sections-container");
      if (dir === "up" && sectionElement.previousElementSibling)
        container.insertBefore(
          sectionElement,
          sectionElement.previousElementSibling,
        );
      else if (dir === "down" && sectionElement.nextElementSibling)
        container.insertBefore(
          sectionElement.nextElementSibling,
          sectionElement,
        );
    });
  });

  sectionElement
    .querySelector(".btn-remove-sec")
    .addEventListener("click", (e) => {
      const section = e.currentTarget.closest(".drawer-section-card");
      const parent = section.parentNode;
      const nextSibling = section.nextElementSibling;
      section.remove();
      showUndoToast("Section deleted.", () => {
        if (nextSibling) parent.insertBefore(section, nextSibling);
        else parent.appendChild(section);
      });
    });

  const aiBtn = sectionElement.querySelector(".btn-ai-format");
  const editorArea = sectionElement.querySelector(".editor-area");
  if (aiBtn && editorArea) {
    aiBtn.addEventListener("click", async () => {
      const originalIcon = aiBtn.innerHTML;
      aiBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
      aiBtn.disabled = true;
      try {
        const formatter = window.ResiHubContentFormatter;
        const title = document.getElementById("title")?.value || "";
        const templateId = /\bdeals?\b/i.test(title) ? "deals" : undefined;
        if (!formatter?.formatEditorWithAI) {
          throw new Error("Content formatter is unavailable. Reload and retry.");
        }
        await formatter.formatEditorWithAI(editorArea, templateId);
      } catch (err) {
        console.error("Format failed:", err);
        window.ResiHubSubmissionProgress?.error(
          "Formatting failed",
          err.message || "Could not format content.",
        );
      } finally {
        aiBtn.innerHTML = originalIcon;
        aiBtn.disabled = false;
      }
    });
  }

  container.appendChild(clone);
  mountSectionImagePicker(container.lastElementChild);
  if (typeof window.applyTranslations === "function")
    window.applyTranslations(container);
}

export async function saveDraft() {
  const saveVersion = ++draftSaveVersion;
  const sections = document.querySelectorAll(
    "#drawer-sections-container .drawer-section-card",
  );
  const draft = {
    condo: document.getElementById("condo")?.value || "",
    title: document.getElementById("title")?.value || "",
    summary: document.getElementById("community-post-summary")?.value || "",
    image: document.getElementById("community-post-image")?.value || "",
    sections: [],
  };

  sections.forEach((sec) => {
    const editor = sec.querySelector(".editor-area");
    const serializedEditor = window.ResiHubEditorInlineMedia?.serialize(editor);
    let editorHtml = serializedEditor?.html || editor?.innerHTML || "";
    let missingInlineImages = 0;
    const inlineMedia = [];
    serializedEditor?.inlineMedia.forEach((media) => {
      const marker = `[[HUB_INLINE_MEDIA:${media.token}]]`;
      let replacement = "";
      if (media.type === "video") {
        const videoId = media.url.match(/[?&]v=([a-zA-Z0-9_-]{6,20})/)?.[1];
        if (videoId) {
          replacement = `<div class="lh-video-container"><iframe src="https://www.youtube.com/embed/${videoId}" title="YouTube video" allowfullscreen></iframe></div>`;
        }
      } else if (media.file instanceof File) {
        inlineMedia.push({
          token: media.token,
          type: media.type,
          align: media.align,
          size: media.size,
          alt: media.alt,
          name: media.file.name,
          mimeType: media.file.type,
          dataUrl: null,
          file: media.file,
        });
      } else {
        inlineMedia.push(media);
      }
      if (replacement) editorHtml = editorHtml.replace(marker, replacement);
    });
    const normalizedContent = normalizeEditorHtml(editorHtml);
    if (normalizedContent) {
      const picker = sec.querySelector('[data-role="image-picker"]');
      const images =
        picker && window.ResiHubImagePicker
          ? window.ResiHubImagePicker.getImages(picker)
          : [];
      draft.sections.push({
        text: normalizedContent,
        video: sec.querySelector(".video-input")?.value || "",
        videoAlign: sec.querySelector(".video-align-select")?.value || "center",
        missingInlineImages,
        align: images.length === 1 ? images[0].align || "center" : "center",
        inlineMedia,
        images: images.map((image) => ({
          id: image.id,
          url: image.url || "",
          alt: image.alt || "",
          align: image.align || "center",
          isLocal: Boolean(image.isLocal && image.file instanceof File),
          ...(image.isLocal && image.file instanceof File
            ? {
                name: image.file.name,
                mimeType: image.file.type,
                dataUrl: null,
                file: image.file,
              }
            : {}),
        })),
      });
    }
  });

  if (draft.title || draft.sections.length > 0) {
    try {
      const mediaFiles = [];
      draft.sections.forEach((section) => {
        section.inlineMedia?.forEach((media) => {
          if (media.file instanceof File) mediaFiles.push(media);
        });
        section.images?.forEach((image) => {
          if (image.file instanceof File) mediaFiles.push(image);
        });
      });
      await Promise.all(
        mediaFiles.map(async (media) => {
          try {
            media.dataUrl = await fileAsDataUrl(media.file);
          } catch (error) {
            media.dataUrl = null;
            media.restoreFailed = true;
            console.error("Could not persist draft media.", error);
          }
          delete media.file;
        }),
      );
      if (saveVersion !== draftSaveVersion) return;
      localStorage.setItem(getDraftKey(), JSON.stringify(draft));
    } catch (error) {
      console.error("Could not save editor draft.", error);
      window.ResiHubSubmissionProgress?.error(
        "Draft could not be saved",
        "Your browser could not store this draft. Keep this page open or download the images before leaving.",
      );
    }
  }
}

export function restoreDraft() {
  const draft = localStorage.getItem(getDraftKey());
  if (!draft) return;

  try {
    const data = JSON.parse(draft);
    if (!data.sections || data.sections.length === 0) return;

    const promptBox = document.createElement("div");
    promptBox.id = "editorDraftRestorePrompt";
    promptBox.className = "undo-toast";
    promptBox.style.bottom = "90px";
    promptBox.innerHTML = `
      <span>You have an unsaved draft. Resume?${data.sections.some((section) => section.missingInlineImages || section.inlineMedia?.some((media) => media.restoreFailed) || section.images?.some((image) => image.restoreFailed)) ? " Some images could not be saved and submission will be blocked until restored." : ""}</span>
      <button id="btn-resume-draft">Resume</button>
      <button id="btn-discard-draft" style="color: #fca5a5;">Discard</button>
    `;
    document.body.appendChild(promptBox);

    document
      .getElementById("btn-resume-draft")
      .addEventListener("click", async () => {
        if (data.title) {
          const titleInput = document.getElementById("title");
          if (titleInput) titleInput.value = data.title;
        }
        if (data.condo) {
          const condoInput = document.getElementById("condo");
          if (condoInput) condoInput.value = data.condo;
        }
        const summaryInput = document.getElementById("community-post-summary");
        if (summaryInput && typeof data.summary === "string") {
          summaryInput.value = data.summary;
        }
        const imageInput = document.getElementById("community-post-image");
        if (imageInput && typeof data.image === "string") {
          imageInput.value = data.image;
        }

        const container = document.getElementById("drawer-sections-container");
        if (container) {
          container.innerHTML = "";
          let restorationFailed = false;
          for (const sec of data.sections) {
            const inlineMedia = await Promise.all(
              (sec.inlineMedia || []).map(async (media) => {
                if (!media.dataUrl) {
                  if (media.file || media.restoreFailed) restorationFailed = true;
                  return media;
                }
                try {
                  return { ...media, file: await fileFromDraft(media) };
                } catch (error) {
                  restorationFailed = true;
                  console.error("Could not restore inline draft media.", error);
                  return media;
                }
              }),
            );
            const images = await Promise.all(
              (sec.images || []).map(async (image) => {
                if (!image.isLocal) return image;
                if (!image.dataUrl) {
                  restorationFailed = true;
                  return image;
                }
                try {
                  const file = await fileFromDraft(image);
                  return {
                    ...image,
                    file,
                    previewUrl: URL.createObjectURL(file),
                  };
                } catch (error) {
                  restorationFailed = true;
                  console.error("Could not restore gallery draft media.", error);
                  return image;
                }
              }),
            );
            addSectionToDrawer(
              normalizeEditorHtml(sec.text || ""),
              sec.video,
              sec.align,
              "",
              sec.videoAlign,
            );
            const section = container.lastElementChild;
            const editor = section?.querySelector(".editor-area");
            const picker = section?.querySelector('[data-role="image-picker"]');
            if (editor && inlineMedia.length) {
              if (!window.ResiHubEditorInlineMedia?.restore(editor, inlineMedia)) {
                restorationFailed = true;
              }
            }
            if (picker && window.ResiHubImagePicker && images.length) {
              window.ResiHubImagePicker.setImages(picker, images);
            }
            if (sec.missingInlineImages || inlineMedia.some((media) => media.restoreFailed)) {
              restorationFailed = true;
            }
          }
          window.ResiHubDraftRestoreFailed = restorationFailed;
          if (restorationFailed) {
            const error = document.getElementById("drawerSubmissionError");
            if (error) {
              error.textContent =
                "Some draft images could not be restored. Re-add them before submitting.";
              error.style.display = "block";
            }
          }
        }
        promptBox.remove();
        if (!document.getElementById("editor-panel")?.classList.contains("is-open")) {
          togglePanel("edit");
        }
      });

    document
      .getElementById("btn-discard-draft")
      .addEventListener("click", () => {
        localStorage.removeItem(getDraftKey());
        promptBox.remove();
      });
  } catch (_) {
    window.ResiHubDraftRestoreFailed = true;
    const error = document.getElementById("drawerSubmissionError");
    if (error) {
      error.textContent =
        "The saved draft could not be restored. It has been kept on this device; reload the page or discard it before continuing.";
      error.style.display = "block";
    }
  }
}

export function prepareEdit() {
  const form = document.getElementById("drawer-form");
  if (form) {
    delete form.dataset.communityPostId;
    delete form.dataset.communityPostMetadata;
  }
  const communityPostFields = document.querySelector("[data-community-post-fields]");
  if (communityPostFields) communityPostFields.hidden = true;

  const wikiContainer = document.querySelector(
    ".wiki-render, .broadcast-page, .notification-card",
  );
  const titleInput = document.getElementById("title");
  const typeInput = document.getElementById("type");
  const sectionsContainer = document.getElementById(
    "drawer-sections-container",
  );

  if (!wikiContainer || !titleInput || !sectionsContainer) return;

  if (typeInput) typeInput.value = "update";
  titleInput.value =
    wikiContainer.querySelector(
      ".broadcast-page__title, .notification-title, h1",
    )?.innerText || "";
  sectionsContainer.innerHTML = "";

  const alertBody = wikiContainer.querySelector(
    ".broadcast-page__body, .notification-screenshot-section",
  );
  const contentBody = wikiContainer.querySelector(".lh-content-body");
  const sections = alertBody
    ? [alertBody]
    : contentBody
      ? Array.from(contentBody.children).filter((element) =>
          element.matches(".lh-section, .lh-image-gallery"),
        )
      : Array.from(wikiContainer.querySelectorAll(".lh-section"));
  const pageText = contentBody?.innerText?.replace(/\s+/g, " ").trim() || "";
  const editableText = sections
    .map((section) => section.querySelector(".lh-text")?.innerText || "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (pageText.length > 100 && editableText.length < pageText.length * 0.8) {
    const message = document.createElement("p");
    message.className = "submission-error-inline";
    message.setAttribute("role", "alert");
    message.textContent =
      "This page did not load completely, so editing is blocked to protect its content. Reload the page and try again.";
    wikiContainer.insertAdjacentElement("beforebegin", message);
    return;
  }
  if (sections.length > 0) {
    sections.forEach((sec) => {
      const editableText = alertBody
        ? sec.cloneNode(true)
        : sec.querySelector(".lh-text")?.cloneNode(true);
      editableText
        ?.querySelectorAll(".lh-directions-link")
        .forEach((link) => link.remove());
      const textHTML = normalizeEditorHtml(editableText?.innerHTML.trim() || "");
      const videoURL = normalizeYoutubeUrl(
        Array.from(sec.querySelectorAll("iframe"))
          .find((iframe) => !iframe.closest(".lh-text"))?.src || "",
      );
      const imageElements = Array.from(
        sec.querySelectorAll("figure.lh-image-container img"),
      ).filter((image) => !image.closest(".lh-text"));
      if (!imageElements.length) {
        const legacyImage = sec.querySelector(
          ".lh-align-left img, .lh-align-center img, .lh-align-right img",
        );
        if (legacyImage && !legacyImage.closest(".lh-text")) {
          imageElements.push(legacyImage);
        }
      }
      const images = imageElements.map((image, index) => {
        const alignment = image.closest(".lh-align-left, .lh-align-right");
        const imageAlign = alignment?.classList.contains("lh-align-left")
          ? "left"
          : alignment?.classList.contains("lh-align-right")
            ? "right"
            : image.closest("figure.lh-image-container")?.dataset.align ||
              "center";
        return {
          id: `existing-${Date.now()}-${index}`,
          url: image.src,
          previewUrl: image.src,
          alt: image.alt || "",
          align: imageAlign,
          isLocal: false,
        };
      });
      const align =
        images.length === 1 && ["left", "right"].includes(images[0].align)
          ? images[0].align
          : "center";
      let videoAlign = "center";
      const sectionVideo = Array.from(sec.querySelectorAll("iframe"))
        .find((iframe) => !iframe.closest(".lh-text"));
      if (sectionVideo?.closest(".lh-align-left")) videoAlign = "left";
      if (sectionVideo?.closest(".lh-align-right")) videoAlign = "right";

      addSectionToDrawer(textHTML, videoURL, align, "", videoAlign);

      const lastSection = sectionsContainer.lastElementChild;
      const pickerEl = lastSection?.querySelector('[data-role="image-picker"]');
      if (pickerEl && window.ResiHubImagePicker) {
        window.ResiHubImagePicker.setImages(pickerEl, images);
      }
    });
  } else {
    addSectionToDrawer("", "", "center", "", "center");
  }

  togglePanel("edit");
}

export function prepareCommunityPostEdit(post) {
  if (!post?.id || !["wiki", "evergreen"].includes(post.type)) {
    console.error("Could not open the editor: this is not a community Wiki guide.");
    return;
  }

  const form = document.getElementById("drawer-form");
  const titleInput = document.getElementById("title");
  const summaryInput = document.getElementById("community-post-summary");
  const imageInput = document.getElementById("community-post-image");
  const sectionsContainer = document.getElementById("drawer-sections-container");
  const communityPostFields = document.querySelector("[data-community-post-fields]");
  const postTitle = String(post.title || "");
  if (!form || !titleInput || !summaryInput || !imageInput || !sectionsContainer || !communityPostFields) {
    console.error("Could not open the editor: the community post editor is unavailable.");
    return;
  }

  form.dataset.communityPostId = String(post.id);
  form.dataset.communityPostMetadata = JSON.stringify({
    canEdit: Boolean(post.canEdit),
    category: String(post.category || "community"),
    wikiCategory: String(post.wikiCategory || ""),
    tags: Array.isArray(post.tags) ? post.tags.map(String) : [],
  });
  communityPostFields.hidden = false;
  titleInput.value = postTitle;
  summaryInput.value = String(post.summary || "");
  imageInput.value = String(post.image || "");
  sectionsContainer.innerHTML = "";
  addSectionToDrawer(normalizeEditorHtml(String(post.details || "")));

  togglePanel("edit");
  document.getElementById("condo").value = String(post.hub || "");
  const heading = document.getElementById("drawerTitle");
  if (heading) {
    heading.removeAttribute("data-i18n");
    heading.textContent = `Edit ${postTitle || "Wiki guide"}`;
  }
  const submitButton = document.getElementById("sync-btn");
  if (submitButton) {
    submitButton.textContent = post.canEdit ? "Save changes" : "Submit for review";
  }
  restoreDraft();
}

export function togglePanel(mode = "create") {
  const currentCondo = (document.body?.dataset?.pageCondo || "").trim();
  const condoInput = document.getElementById("condo");
  const titleInput = document.getElementById("title");
  const typeInput = document.getElementById("type");
  const sectionsContainer = document.getElementById(
    "drawer-sections-container",
  );
  const errorBox = document.getElementById("drawerSubmissionError");
  const editorPanel = document.getElementById("editor-panel");
  const editBtn = document.getElementById("pageEditBtn");

  if (!editorPanel) return;
  const isOpening = !editorPanel.classList.contains("is-open");

  if (condoInput) {
    if (currentCondo) {
      condoInput.value = currentCondo;
      condoInput.setAttribute("readonly", "true");
      condoInput.classList.add("condo-input-locked", "field-locked");
      if (!condoInput.parentElement.querySelector(".field-locked-helper")) {
        const helper = document.createElement("small");
        helper.className = "field-locked-helper";
        helper.innerHTML =
          '<i class="fa-solid fa-lock"></i> Community is locked to this page';
        condoInput.parentElement.appendChild(helper);
      }
    } else {
      condoInput.value = "";
      condoInput.removeAttribute("readonly");
      condoInput.classList.remove("condo-input-locked", "field-locked");
      condoInput.parentElement.querySelector(".field-locked-helper")?.remove();
    }
  }

  if (isOpening) {
    initDrawerKeyboardTracking();
    previousActiveElement = document.activeElement;
    if (editBtn) editBtn.setAttribute("aria-expanded", "true");
    editorPanel.setAttribute("aria-hidden", "false");
    if (errorBox) {
      errorBox.textContent = "";
      errorBox.style.display = "none";
    }

    const heading = editorPanel?.querySelector(".drawer-header h2");
    const submitBtn = document.getElementById("sync-btn");

    if (mode === "edit") {
      if (typeInput) typeInput.value = "update";
      if (heading) {
        heading.setAttribute("data-i18n", "editor.update_information");
        heading.textContent = i18nText(
          "editor.update_information",
          "Update Information",
        );
      }
      if (submitBtn) {
        submitBtn.setAttribute("data-i18n", "common.update");
        submitBtn.textContent = i18nText("common.update", "Update");
      }
    } else {
      if (typeInput) typeInput.value = "wiki";
      if (titleInput) titleInput.value = "";
      if (sectionsContainer) {
        sectionsContainer.innerHTML = "";
        addSectionToDrawer("", "", "center", "", "center");
      }
      if (heading) {
        heading.setAttribute("data-i18n", "editor.create_wiki_page");
        heading.textContent = i18nText(
          "editor.create_wiki_page",
          "Create Wiki Page",
        );
      }
      if (submitBtn) {
        submitBtn.setAttribute("data-i18n", "common.create");
        submitBtn.textContent = i18nText("common.create", "Create");
      }
    }

    const metaPanel = editorPanel.querySelector(".editor-meta-panel");
    if (metaPanel && window.matchMedia("(max-width: 768px)").matches) {
      metaPanel.open = mode !== "edit";
    }

    lockPageScroll();
    editorPanel.classList.add("is-open");
    trapFocus(editorPanel);
    const focusTarget = Array.from(
      editorPanel.querySelectorAll(
        'a[href], button, input, select, textarea, [contenteditable="true"], [tabindex]:not([tabindex="-1"])',
      ),
    ).find(
      (candidate) =>
        !candidate.disabled &&
        candidate.tabIndex >= 0 &&
        !candidate.closest("[inert]") &&
        candidate.getClientRects().length > 0,
    );
    if (focusTarget) setTimeout(() => focusTarget.focus(), 100);
  } else {
    editorPanel.classList.remove("is-open");
    unlockPageScroll();
    editorPanel.setAttribute("aria-hidden", "true");
    if (editBtn) editBtn.setAttribute("aria-expanded", "false");
    if (trapFocusHandler) {
      document.removeEventListener("keydown", trapFocusHandler);
      trapFocusHandler = null;
    }
    if (previousActiveElement && previousActiveElement.focus)
      previousActiveElement.focus();
  }
}

export function addNewSection() {
  const container = document.getElementById("drawer-sections-container");
  const template = document.getElementById("drawer-section-template");
  if (!container || !template) return;
  const clone = template.content.cloneNode(true);
  const section = clone.querySelector(".drawer-section-card");
  const sectionIndex = container.querySelectorAll(
    ".drawer-section-card",
  ).length;
  if (section) {
    section.dataset.index = sectionIndex;
    const label = section.querySelector(".sec-label");
    if (label)
      label.textContent = `${i18nText("messages.section_prefix", "Section #")}${sectionIndex + 1}`;
    const toolbarShell = section.querySelector(".rich-toolbar-shell");
    if (toolbarShell)
      toolbarShell.open = !window.matchMedia("(max-width: 768px)").matches;
  }
  container.appendChild(clone);
  mountSectionImagePicker(container.lastElementChild);
  if (typeof window.applyTranslations === "function")
    window.applyTranslations(container);
}

export function initDrawer() {
  // Only check for drafts if the edit drawer exists on the page
  if (document.getElementById("editor-panel")) {
    clearLegacyGlobalDraft();
    restoreDraft();
  }

  const editorPanel = document.getElementById("editor-panel");
  if (editorPanel) {
    setInterval(() => {
      if (editorPanel.classList.contains("is-open")) saveDraft();
    }, 30000);
  }

  const contentArea = document.getElementById("drawer-sections-container");
  if (contentArea) {
    contentArea.addEventListener("input", saveDraft);
    contentArea.addEventListener("change", saveDraft);
  }
  const communityPostFields = document.querySelector("[data-community-post-fields]");
  if (communityPostFields) {
    communityPostFields.addEventListener("input", saveDraft);
    communityPostFields.addEventListener("change", saveDraft);
  }
}
