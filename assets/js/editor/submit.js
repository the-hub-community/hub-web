import {
  deepCleanHTML,
  htmlToMarkdown,
  i18nText,
  normalizeImageUrl,
  normalizeYoutubeUrl,
} from "./transformers.js";

const SUBMIT_ENDPOINT =
  window.ResiHubApi?.ENDPOINTS?.submit ||
  "https://api.hubcollective.ca/api/submit";
const SUBMIT_TIMEOUT_MS = 30000;
const REPO_DETAIL_PATTERN =
  /(api\.github\.com|github\.com\/|\brepos\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i;
const RAW_HTML_TAG_PATTERN =
  /<\/?(?:div|ul|li|p|section|strong|em|iframe|img|h[1-6])\b[^>]*>/i;

function slugifyCommunityName(name) {
  return (name || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function resolvePostSubmitRedirectUrl(submissionId) {
  const currentPagePath = (document.body?.dataset?.pagePath || "").trim();
  // Editor is always on an existing community page.
  const pathMatch = currentPagePath.match(/^content\/([^/]+)\//i);
  return window.ResiHubApi?.buildSuccessPageUrl({
    type: "update",
    community: pathMatch?.[1] || "",
    existing: Boolean(pathMatch?.[1]),
    submissionId,
  });
}

function showSubmissionSuccessModal(redirectUrl) {
  const overlay = document.createElement("div");
  overlay.className = "success-modal-overlay";
  overlay.innerHTML = `
    <div class="success-modal-card" role="dialog" aria-modal="true" aria-label="${i18nText("messages.success", "Success")}">
      <h3>${i18nText("messages.submission_received", "Submission received")}</h3>
      <p>${i18nText("messages.click_to_continue", "Click anywhere on this message to continue.")}</p>
    </div>
  `;

  overlay.addEventListener("click", () => {
    window.location.href = redirectUrl || resolvePostSubmitRedirectUrl();
  });

  document.body.appendChild(overlay);
}

function hasSensitiveRepoDetails(raw) {
  if (!raw) return false;
  const text = typeof raw === "string" ? raw : JSON.stringify(raw);
  return REPO_DETAIL_PATTERN.test(text);
}

function parseJsonSafe(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

function getActorId() {
  const identity = window.ResiHubIdentity?.getActorId?.();
  if (/^[a-f0-9]{32}$/i.test(identity || "")) return identity.toLowerCase();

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

function communityPostDetails(sections) {
  const normalizeMediaUrl = (value) => {
    let url;
    try {
      url = new URL(String(value || ""), window.location.href);
    } catch {
      throw new Error("A page media URL is invalid. Remove or correct it before saving.");
    }
    if (!["http:", "https:"].includes(url.protocol)) {
      throw new Error("Page media must use an HTTP or HTTPS URL.");
    }
    return url.href.replace(/[<>]/g, "");
  };
  const renderedSections = sections.map((section) => {
    let text = String(section.text || "");
    (section.inlineMedia || []).forEach((media) => {
      const marker = `[[HUB_INLINE_MEDIA:${media.token}]]`;
      if (!text.includes(marker)) return;
      if (media.type === "video") {
        text = text.split(marker).join(`\n\n${normalizeMediaUrl(media.url)}\n\n`);
      } else if (media.url) {
        const safeAlt = String(media.alt || "").replace(/[[\]\\]/g, "\\$&");
        const safeUrl = normalizeMediaUrl(media.url);
        text = text.split(marker).join(`\n\n![${safeAlt}](<${safeUrl}>)\n\n`);
      } else {
        throw new Error("A page image could not be preserved. Remove it and try again.");
      }
    });

    const galleryImages = (section.images_meta || [])
      .filter((image) => image.isExisting && image.url)
      .map((image) => `![${String(image.alt || "").replace(/[[\]\\]/g, "\\$&")}](<${normalizeMediaUrl(image.url)}>)`);
    const legacyImage = section.image_url
      ? `![${String(section.image_alt || "").replace(/[[\]\\]/g, "\\$&")}](<${normalizeMediaUrl(section.image_url)}>)`
      : "";
    return [
      text,
      ...galleryImages,
      legacyImage,
      section.video ? normalizeMediaUrl(section.video) : "",
    ]
      .filter(Boolean)
      .join("\n\n");
  });
  return renderedSections.filter(Boolean).join("\n\n").trim();
}

async function submitCommunityPostEdit({
  communityPostId,
  metadata,
  title,
  sectionsData,
}) {
  const endpoint = window.ResiHubApi?.ENDPOINTS?.communityPosts;
  if (!endpoint) throw new Error("The community page editing service is unavailable.");

  const summary = document.getElementById("community-post-summary")?.value?.trim() || "";
  const image = document.getElementById("community-post-image")?.value?.trim() || "";
  const details = communityPostDetails(sectionsData);
  if (!summary || summary.length > 280) {
    throw new Error("Add a page summary of 1–280 characters.");
  }
  if (!details || details.length > 8000) {
    throw new Error("Page content is required and must be 8,000 characters or fewer.");
  }

  const page = {
    title,
    summary,
    details,
    category: metadata.category,
    wikiCategory: metadata.wikiCategory,
    tags: metadata.tags,
    image,
  };
  const canEdit = metadata.canEdit === true;
  const body = {
    action: canEdit ? "edit" : "wiki-propose",
    id: communityPostId,
    actor_id: getActorId(),
    ...(canEdit
      ? page
      : { proposal: "Full-page edit proposal", proposedPage: page }),
  };

  const response = await fetchWithTimeout(
    endpoint,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify(body),
    },
    SUBMIT_TIMEOUT_MS,
  );
  const payload = await response.json();
  if (!response.ok || payload?.success !== true) {
    throw new Error(payload?.error || `Page edit could not be submitted (${response.status}).`);
  }

  const message = canEdit
    ? "Page updated. Reloading to show your changes."
    : "Your edit proposal was sent to stewards for review. The live page has not changed yet.";
  window.ResiHubSubmissionProgress?.complete(
    canEdit ? "Page updated" : "Proposal sent for review",
    message,
  );
  localStorage.removeItem(`editor-draft-community-post-${communityPostId}`);
  document.getElementById("editorDraftRestorePrompt")?.remove();
  const status = document.getElementById("drawerSubmissionError");
  if (status) {
    status.classList.add("is-success");
    status.textContent = message;
    status.style.display = "block";
  }
  const submitButton = document.getElementById("sync-btn");
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = canEdit ? "Saved" : "Sent for review";
  }
  if (canEdit) {
    setTimeout(() => window.location.reload(), 1200);
  }
}

async function fetchWithTimeout(
  url,
  options = {},
  timeoutMs = SUBMIT_TIMEOUT_MS,
) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error(
        i18nText(
          "messages.request_timed_out_safe_retry",
          "Request timed out. Check submission status before retrying.",
        ),
      );
    }
    const cause = err?.message ? ` (${err.message})` : "";
    throw new Error(
      `${i18nText(
        "messages.network_error_safe_retry",
        "Network issue occurred. Check submission status before retrying.",
      )}${cause}`,
    );
  } finally {
    clearTimeout(timeoutId);
  }
}

async function handleDrawerSubmit(e) {
  e.preventDefault();

  const drawerForm = e.currentTarget;
  const btn = document.getElementById("sync-btn");
  const drawerSubmissionError = document.getElementById(
    "drawerSubmissionError",
  );
  if (!btn) return;
  if (btn.dataset.submitting === "true") return;

  if (drawerSubmissionError) {
    drawerSubmissionError.classList.remove("is-success");
    drawerSubmissionError.textContent = "";
    drawerSubmissionError.style.display = "none";
  }

  if (window.ResiHubDraftRestoreFailed) {
    const message =
      "Some draft images could not be restored. Re-add them before submitting.";
    if (drawerSubmissionError) {
      drawerSubmissionError.textContent = message;
      drawerSubmissionError.style.display = "block";
    }
    return;
  }

  const originalText = btn.innerText;
  const requestId = `drawer-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let progressStarted = false;
  btn.dataset.submitting = "true";
  btn.disabled = true;
  btn.innerText = i18nText(
    "messages.editing_in_progress",
    "Editing in Progress...",
  );

  try {
    const communityPostId = drawerForm.dataset.communityPostId || "";
    const communityPostMetadata = communityPostId
      ? parseJsonSafe(drawerForm.dataset.communityPostMetadata)
      : null;
    if (communityPostId && !communityPostMetadata) {
      throw new Error("The community page editor could not load its page details. Reload and retry.");
    }

    const condo =
      document.getElementById("condo")?.value?.trim() ||
      document.getElementById("community")?.value?.trim();
    const title = document.getElementById("title")?.value?.trim();
    const type = document.getElementById("type")?.value?.trim() || "wiki";
    const currentPagePath = (document.body?.dataset?.pagePath || "").trim();
    const currentCommunityKey = (
      document.body?.dataset?.communityKey || ""
    ).trim();
    const currentPageKey = (document.body?.dataset?.pageKey || "").trim();

    if (!condo || !title) {
      throw new Error(
        i18nText(
          "messages.community_and_title_required",
          "Community and title are required",
        ),
      );
    }

    const fd = new FormData();
    fd.append("condo", condo);
    fd.append("title", title);
    fd.append("type", type);

    if (currentCommunityKey) {
      fd.append("community_key", currentCommunityKey);
    }
    const pageKey =
      currentPageKey || window.ResiHubApi?.createSubmissionId("page");
    const submissionId = window.ResiHubApi?.createSubmissionId(
      type === "update" ? "update" : "page",
    );
    if (!pageKey || !submissionId) {
      throw new Error("Could not create a submission reference. Reload and retry.");
    }
    fd.append("page_key", pageKey);
    fd.append("submission_id", submissionId);
    fd.append("last_checked", document.getElementById("last_checked")?.value || "");
    fd.append("valid_until", document.getElementById("valid_until")?.value || "");

    if (
      type === "update" &&
      currentPagePath &&
      /\.md$/i.test(currentPagePath)
    ) {
      fd.append("target_path", currentPagePath);
    }

    const sections = document.querySelectorAll(
      "#drawer-sections-container .drawer-section-card",
    );
    const sectionsData = [];
    const seenSectionTexts = new Set();
    let count = 0;

    sections.forEach((sec) => {
      const editor = sec.querySelector(".editor-area");
      const serializedEditor = window.ResiHubEditorInlineMedia?.serialize(editor);
      if (!serializedEditor) {
        throw new Error("Inline media editor is unavailable. Reload and retry.");
      }
      if (
        communityPostId &&
        serializedEditor.inlineMedia.some(
          (media) => media.type === "image" && media.file instanceof File,
        )
      ) {
        throw new Error("Upload of new page images is not available here yet. Use an existing image or remove the new image.");
      }
      const cleanedContent = deepCleanHTML(serializedEditor.html);
      const markdownContent = htmlToMarkdown(cleanedContent);
      if (RAW_HTML_TAG_PATTERN.test(markdownContent)) {
        throw new Error(
          "Formatted content could not be converted to text. Remove pasted HTML tags and retry.",
        );
      }
      const normalizedContent = markdownContent.replace(/\s+/g, " ").trim();
      if (normalizedContent === "") return;

      const normalizedPlainText = normalizedContent
        .replace(/<[^>]+>/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();

      if (seenSectionTexts.has(normalizedPlainText)) return;
      seenSectionTexts.add(normalizedPlainText);

      const videoUrl = normalizeYoutubeUrl(
        sec.querySelector(".video-input")?.value || "",
      );
      const videoAlignValue =
        sec.querySelector(".video-align-select")?.value || "center"; // <-- ADD THIS

      // ── Multi-image picker ─────────────────────────────────
      const pickerEl = sec.querySelector('[data-role="image-picker"]');
      const pickedImages =
        pickerEl && window.ResiHubImagePicker
          ? window.ResiHubImagePicker.getImages(pickerEl)
          : [];
      if (
        communityPostId &&
        pickedImages.some((image) => image.isLocal && image.file instanceof File)
      ) {
        throw new Error("Upload of new page images is not available here yet. Use an existing image or remove the new image.");
      }
      const legacyAlign =
        sec.querySelector(".existing-image-path")?.dataset.align || "center";
      const alignValue = pickedImages.length === 1
        ? ["left", "right"].includes(pickedImages[0].align)
          ? pickedImages[0].align
          : "center"
        : pickedImages.length === 0 &&
            ["left", "right"].includes(legacyAlign)
          ? legacyAlign
          : "center";

      fd.append(`section_text_${count}`, markdownContent);
      fd.append(`section_video_${count}`, videoUrl);
      fd.append(`section_align_${count}`, alignValue);
      fd.append(`section_video_align_${count}`, videoAlignValue);

      const sectionData = {
        text: markdownContent,
        video: videoUrl,
        align: alignValue,
        videoAlign: videoAlignValue,
        inlineMedia: serializedEditor.inlineMedia.map((media) => ({
          token: media.token,
          type: media.type,
          ...(media.type === "video"
            ? { url: media.url }
            : {
                url: media.url,
                alt: media.alt || "",
                align: media.align,
                size: media.size,
              }),
        })),
      };

      const imageMeta = [];
      let newImageIdx = 0;

      const appendImage = (img, inlineToken = "") => {
        const imageAlign =
          ["left", "right"].includes(img.align) ? img.align : "center";
        const imageSize =
          ["small", "medium", "large", "full"].includes(img.size)
            ? img.size
            : "medium";
        if (img.isLocal && img.file instanceof File) {
          fd.append(`section_images_${count}`, img.file);
          imageMeta.push({
            isExisting: false,
            align: imageAlign,
            alt: img.alt || "",
            order: newImageIdx++,
            ...(inlineToken ? { inlineToken, size: imageSize } : {}),
          });
        } else if (img.url) {
          imageMeta.push({
            isExisting: true,
            url: img.url,
            align: imageAlign,
            alt: img.alt || "",
            order: newImageIdx++,
            ...(inlineToken ? { inlineToken, size: imageSize } : {}),
          });
        }
      };

      pickedImages.forEach((img) => appendImage(img));
      serializedEditor.inlineMedia
        .filter((media) => media.type === "image")
        .forEach((media) => appendImage({
          isLocal: media.file instanceof File,
          file: media.file,
          url: media.url,
          align: media.align || "center",
          size: media.size,
          alt: media.alt || "",
        }, media.token));

      // ── Legacy fallback: old single-image sections ─────────
      if (!imageMeta.length) {
        const legacyFile = sec.querySelector(".file-input");
        const legacyPath = sec.querySelector(".existing-image-path");
        if (legacyFile && legacyFile.files[0]) {
          if (communityPostId) {
            throw new Error("Upload of new page images is not available here yet. Use an existing image or remove the new image.");
          }
          fd.append(`section_image_${count}`, legacyFile.files[0]);
          sectionData.image = legacyFile.files[0].name;
        } else if (legacyPath) {
          const normalizedImage = normalizeImageUrl(legacyPath.value);
          if (normalizedImage) {
            fd.append(`section_image_url_${count}`, normalizedImage);
            sectionData.image_url = normalizedImage;
          }
        }
      } else {
        // Send the metadata as JSON so the Worker can rebuild the gallery
        fd.append(`section_images_meta_${count}`, JSON.stringify(imageMeta));
        sectionData.images_meta = imageMeta;
      }

      sectionsData.push(sectionData);
      count++;
    });

    if (count === 0) {
      throw new Error(
        i18nText(
          "messages.at_least_one_section_required",
          "At least one section with content is required",
        ),
      );
    }

    fd.append("section_count", count);
    fd.append("sections_json", JSON.stringify(sectionsData));

    const payloadSummary = [];
    for (const [key, value] of fd.entries()) {
      if (value instanceof File) {
        payloadSummary.push({
          key,
          file: true,
          name: value.name,
          size: value.size,
          type: value.type,
        });
      } else {
        const raw = String(value);
        payloadSummary.push({
          key,
          value: raw.length > 220 ? `${raw.slice(0, 220)}...` : raw,
        });
      }
    }

    // ── Moderation check ──────────────────────────────────────
    const combinedText = sectionsData
      .map((s) =>
        String(s.text || "")
          .replace(/<[^>]+>/g, " ")
          .trim(),
      )
      .filter(Boolean)
      .join("\n\n");

    const verdict = await window.ResiHubModeration?.check(combinedText, {
      context: "wiki",
    });

    if (verdict && !verdict.ok) {
      throw new Error(verdict.blockMessage || "This content can't be posted.");
    }

    if (verdict && verdict.warnMessage) {
      window.ResiHubModerationHint?.show(verdict.warnMessage);
    }

    if (verdict && verdict.flagged) {
      fd.append("moderation_flag", verdict.flagReason || "auto");
    }
    // ── End moderation check ──────────────────────────────────

    if (communityPostId) {
      window.ResiHubSubmissionProgress?.start(
        "Submitting page edit",
        "Please wait while your full-page edit is submitted.",
      );
      progressStarted = true;
      await submitCommunityPostEdit({
        communityPostId,
        metadata: communityPostMetadata,
        title,
        sectionsData,
      });
      return;
    }

    window.ResiHubSubmissionProgress?.start(
      i18nText("messages.editing_in_progress", "Editing in Progress..."),
      i18nText(
        "messages.processing_submission_wait",
        "Please wait while your submission is being processed.",
      ),
    );
    progressStarted = true;

    const res = await fetchWithTimeout(
      SUBMIT_ENDPOINT,
      {
        method: "POST",
        body: fd,
      },
      SUBMIT_TIMEOUT_MS,
    );

    const rawResponse = await res.text();
    const responseHasSensitiveData = hasSensitiveRepoDetails(rawResponse);

    if (!res.ok) {
      let message = i18nText(
        "messages.server_error_try_again",
        "Server error ({status}). Please try again.",
      ).replace("{status}", res.status);

      if (!responseHasSensitiveData) {
        const parsed = parseJsonSafe(rawResponse);
        if (parsed && typeof parsed.error === "string" && parsed.error.trim()) {
          message = parsed.error;
          if (parsed.requestId) {
            message += ` (Reference ID: ${parsed.requestId})`;
          }
        }
      } else {
        message = i18nText(
          "messages.repo_details_blocked",
          "Response blocked for security reasons. Please try again.",
        );
      }

      throw new Error(message);
    }

    // Hard policy: never expose potentially sensitive repo/GitHub fields.
    // On success we ignore payload content entirely.

    window.ResiHubSubmissionProgress?.complete(
      i18nText("messages.synced_success", "✓ Sent for review!"),
      i18nText(
        "messages.submission_completed",
        "The server accepted your submission.",
      ),
    );

    localStorage.removeItem("editor-draft");

    btn.innerText = i18nText("messages.synced_success", "✓ Sent for review!");
    btn.style.backgroundColor = "#059669";

    setTimeout(() => {
      window.ResiHubSuccessModal.show({
        redirectUrl: resolvePostSubmitRedirectUrl(submissionId),
        submissionId,
        type: "wiki",
        title: document.getElementById("title")?.value || "",
      });
    }, 1500);
  } catch (err) {
    // console.error(`[drawer-submit:${requestId}] Sync Error:`, err);
    if (progressStarted) {
      window.ResiHubSubmissionProgress?.error(
        i18nText(
          "messages.failed_sync_try_again",
          "Failed to sync. Please try again.",
        ),
        String(err?.message || "Submission failed."),
      );
    }
    btn.disabled = false;
    btn.innerText = originalText;
    const errorMsg =
      err.message ||
      i18nText(
        "messages.failed_sync_try_again",
        "Failed to sync. Please try again.",
      );
    if (drawerSubmissionError) {
      drawerSubmissionError.textContent = errorMsg;
      drawerSubmissionError.style.display = "block";
      if (window.matchMedia("(max-width: 768px)").matches) {
        drawerSubmissionError.scrollIntoView({
          block: "nearest",
          behavior: "smooth",
        });
      }
    } else {
      alert(`❌ ${errorMsg}`);
    }
  } finally {
    btn.dataset.submitting = "false";
  }
}

export function initDrawerSubmit() {
  const drawerForm = document.getElementById("drawer-form");
  if (!drawerForm) return;
  drawerForm.addEventListener("submit", handleDrawerSubmit);
}
