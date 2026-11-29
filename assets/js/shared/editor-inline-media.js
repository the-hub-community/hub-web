(function initEditorInlineMedia() {
  "use strict";
  if (window.ResiHubEditorInlineMedia) return;

  const savedRanges = new WeakMap();
  const filesById = new Map();
  let mediaCounter = 0;

  function getEditor(element) {
    return getEditorSection(element)
      ?.querySelector(".editor-area, [data-editor-area]") || null;
  }

  function getEditorSection(element) {
    return element?.closest(".drawer-section-card, .editor-section, .editor-shell") || null;
  }

  function captureRange(editor) {
    const selection = window.getSelection();
    if (!editor || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (editor.contains(range.commonAncestorContainer)) {
      savedRanges.set(editor, range.cloneRange());
    }
  }

  function restoreRange(editor) {
    if (!editor) return;
    editor.focus();
    const selection = window.getSelection();
    const range = savedRanges.get(editor);
    if (range && editor.contains(range.commonAncestorContainer)) {
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }

    const endRange = document.createRange();
    endRange.selectNodeContents(editor);
    endRange.collapse(false);
    selection.removeAllRanges();
    selection.addRange(endRange);
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function youtubeId(value) {
    try {
      const url = new URL(value.trim());
      const host = url.hostname.toLowerCase().replace(/^www\./, "");
      if (host === "youtu.be") return url.pathname.slice(1).split("/")[0];
      if (host !== "youtube.com" && host !== "m.youtube.com") return "";
      return url.searchParams.get("v") ||
        url.pathname.match(/^\/(?:embed|shorts)\/([^/?#]+)/i)?.[1] ||
        "";
    } catch {
      return "";
    }
  }

  function isImageUrl(value) {
    try {
      const url = new URL(value, document.baseURI);
      return (
        url.protocol === "blob:" ||
        url.protocol === "data:" && url.href.startsWith("data:image/") ||
        /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/i.test(url.pathname)
      );
    } catch {
      return false;
    }
  }

  function mediaId() {
    mediaCounter += 1;
    return `hub-inline-${Date.now().toString(36)}-${mediaCounter.toString(36)}`;
  }

  function linkifyText(root) {
    if (!root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement?.closest("a, code, pre, script, style, [contenteditable='false']")) {
        continue;
      }
      if (/https?:\/\/[^\s<>"']+/i.test(node.textContent || "")) {
        textNodes.push(node);
      }
    }

    textNodes.forEach((node) => {
      const value = node.textContent || "";
      const fragment = document.createDocumentFragment();
      const pattern = /https?:\/\/[^\s<>"']+/gi;
      let lastIndex = 0;
      let match;
      while ((match = pattern.exec(value))) {
        let urlText = match[0];
        const trailing = urlText.match(/[.,!?;:)\]}]+$/)?.[0] || "";
        urlText = trailing ? urlText.slice(0, -trailing.length) : urlText;
        if (!urlText) continue;

        fragment.append(document.createTextNode(value.slice(lastIndex, match.index)));
        const anchor = document.createElement("a");
        anchor.href = urlText;
        anchor.textContent = urlText;
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
        fragment.append(anchor);
        if (trailing) fragment.append(document.createTextNode(trailing));
        lastIndex = match.index + match[0].length;
      }
      fragment.append(document.createTextNode(value.slice(lastIndex)));
      node.replaceWith(fragment);
    });
  }

  function insertHtml(editor, html) {
    restoreRange(editor);
    if (!document.execCommand("insertHTML", false, html)) {
      setStatus(editor, "Could not insert media. Place cursor in text and retry.");
      return false;
    }
    captureRange(editor);
    return true;
  }

  function setStatus(editor, message) {
    const section = editor?.closest(".drawer-section-card, .editor-section, .editor-shell");
    const status = section?.querySelector("[data-inline-media-status]");
    if (status) {
      status.textContent = message;
      status.hidden = false;
    }
  }

  function removeButton(label) {
    return `<button type="button" class="inline-media-remove" data-inline-media-remove aria-label="${escapeHtml(label)}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>`;
  }

  function imageControls(align, size) {
    const alignments = [
      ["left", "Place image left", '<i class="fa-solid fa-align-left" aria-hidden="true"></i>'],
      ["center", "Center image", '<i class="fa-solid fa-align-center" aria-hidden="true"></i>'],
      ["right", "Place image right", '<i class="fa-solid fa-align-right" aria-hidden="true"></i>'],
    ];
    const sizes = [
      ["small", "Small", "S"],
      ["medium", "Medium", "M"],
      ["large", "Large", "L"],
      ["full", "Full width", "Full"],
    ];
    const buttons = (options, attribute, selected) => options.map(([value, label, text]) =>
      `<button type="button" data-inline-${attribute}-choice="${value}" aria-label="${label}" aria-pressed="${value === selected}" title="${label}">${text}</button>`,
    ).join("");
    return `<div class="inline-image-controls" data-inline-media-controls><div class="inline-image-controls__group" role="group" aria-label="Image placement">${buttons(alignments, "align", align)}</div><div class="inline-image-controls__group" role="group" aria-label="Image size">${buttons(sizes, "size", size)}</div></div>`;
  }

  function imageOption(block, name, value) {
    block.dataset[`inline${name[0].toUpperCase()}${name.slice(1)}`] = value;
    block.querySelectorAll(`[data-inline-${name}-choice]`).forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset[`inline${name[0].toUpperCase()}${name.slice(1)}Choice`] === value));
    });
  }

  function addInlineBlock(editor, block, type, id) {
    block.classList.add("lh-inline-media-block", `lh-inline-media-block--${type}`);
    block.dataset.inlineMediaType = type;
    block.dataset.inlineMediaId = id;
    block.setAttribute("contenteditable", "false");
    if (type === "image") {
      const currentAlign = block.dataset.inlineAlign || getAlignment(block);
      const currentSize = block.dataset.inlineSize || getSize(block);
      block.dataset.inlineAlign = currentAlign;
      block.dataset.inlineSize = currentSize;
      if (!block.querySelector("[data-inline-media-controls]")) {
        block.insertAdjacentHTML("beforeend", imageControls(currentAlign, currentSize));
      }
    }
    if (!block.querySelector("[data-inline-media-remove]")) {
      block.insertAdjacentHTML("beforeend", removeButton("Remove inserted media"));
    }
    editor.querySelectorAll(".lh-inline-media-block").forEach((existing) => {
      if (!existing.dataset.inlineMediaId) {
        existing.dataset.inlineMediaId = mediaId();
      }
    });
  }

  function decorateExistingMedia(editor) {
    editor.querySelectorAll("figure.lh-image-container").forEach((figure) => {
      if (figure.closest(".lh-inline-media-block")) return;
      addInlineBlock(editor, figure, "image", mediaId());
    });
    editor.querySelectorAll(".lh-video-container").forEach((video) => {
      if (video.closest(".lh-inline-media-block")) return;
      addInlineBlock(editor, video, "video", mediaId());
    });
  }

  function insertImage(editor, file, alt) {
    const id = mediaId();
    const source = URL.createObjectURL(file);
    filesById.set(id, file);
    const html = `<figure class="lh-image-container lh-inline-media-block lh-inline-media-block--image" data-inline-media-type="image" data-inline-media-id="${id}" data-inline-align="center" data-inline-size="medium" contenteditable="false"><img src="${source}" alt="${escapeHtml(alt)}" title="${escapeHtml(alt)}" class="lh-fluid-img">${imageControls("center", "medium")}${removeButton("Remove inserted photo")}</figure><p><br></p>`;
    if (!insertHtml(editor, html)) {
      filesById.delete(id);
      URL.revokeObjectURL(source);
      return false;
    }
    return true;
  }

  function insertVideo(editor, url) {
    const id = mediaId();
    const videoId = youtubeId(url);
    if (!videoId || !/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
      return false;
    }
    const safeUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const html = `<div class="lh-video-container lh-inline-media-block lh-inline-media-block--video" data-inline-media-type="video" data-inline-media-id="${id}" data-inline-url="${safeUrl}" contenteditable="false"><iframe src="https://www.youtube.com/embed/${videoId}" title="YouTube video" allowfullscreen></iframe>${removeButton("Remove inserted video")}</div><p><br></p>`;
    return insertHtml(editor, html);
  }

  function getAlignment(block) {
    if (["left", "center", "right"].includes(block.dataset.inlineAlign)) {
      return block.dataset.inlineAlign;
    }
    const alignment = block.closest(".lh-align-left, .lh-align-right");
    if (alignment?.classList.contains("lh-align-left")) return "left";
    if (alignment?.classList.contains("lh-align-right")) return "right";
    return "center";
  }

  function getSize(block) {
    if (["small", "medium", "large", "full"].includes(block.dataset.inlineSize)) {
      return block.dataset.inlineSize;
    }
    const wrapper = block.closest(
      ".lh-inline-image-size-small, .lh-inline-image-size-medium, .lh-inline-image-size-large, .lh-inline-image-size-full",
    );
    return ["small", "medium", "large", "full"].find((size) =>
      wrapper?.classList.contains(`lh-inline-image-size-${size}`),
    ) || "medium";
  }

  function serialize(editor) {
    decorateExistingMedia(editor);
    const clone = editor.cloneNode(true);
    linkifyText(clone);
    const inlineMedia = [];
    editor.querySelectorAll(".lh-inline-media-block").forEach((block) => {
      const id = block.dataset.inlineMediaId || mediaId();
      block.dataset.inlineMediaId = id;
      const type = block.dataset.inlineMediaType;
      const token = id;
      const cloned = clone.querySelector(`[data-inline-media-id="${id}"]`);
      if (!cloned) return;
      if (type === "image") {
        const image = block.querySelector("img");
        if (!image) return;
        const file = filesById.get(id);
        inlineMedia.push({
          token,
          type,
          alt: image.alt || "",
          align: getAlignment(block),
          size: getSize(block),
          file: file || null,
          url: file ? "" : image.currentSrc || image.src,
        });
      } else if (type === "video") {
        const videoUrl = block.dataset.inlineUrl ||
          block.querySelector("iframe")?.src ||
          "";
        const videoId = youtubeId(videoUrl);
        if (!videoId) return;
        inlineMedia.push({
          token,
          type,
          url: `https://www.youtube.com/watch?v=${videoId}`,
        });
      } else {
        return;
      }
      const marker = document.createTextNode(`[[HUB_INLINE_MEDIA:${token}]]`);
      const wrapper = cloned.parentElement;
      if (
        wrapper?.matches(".lh-align-left, .lh-align-center, .lh-align-right") &&
        wrapper.children.length === 1
      ) {
        wrapper.replaceWith(marker);
      } else {
        cloned.replaceWith(marker);
      }
    });
    return { html: clone.innerHTML, inlineMedia };
  }

  function restoreMedia(editor, mediaItems) {
    if (!editor || !Array.isArray(mediaItems)) return false;
    let restoredCount = 0;
    mediaItems.forEach((media) => {
      if (!media || typeof media.token !== "string") return;
      const marker =
        media.placeholder || `[[HUB_INLINE_MEDIA:${media.token}]]`;
      const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
      let textNode;
      while ((textNode = walker.nextNode())) {
        const value = textNode.nodeValue || "";
        const markerIndex = value.indexOf(marker);
        if (markerIndex < 0) continue;

        const fragment = document.createDocumentFragment();
        if (markerIndex) {
          fragment.append(document.createTextNode(value.slice(0, markerIndex)));
        }
        let didRestore = false;
        if (media.type === "html" && media.node instanceof Element) {
          fragment.appendChild(media.node.cloneNode(true));
          didRestore = true;
        } else if (media.type === "image" && (media.file instanceof File || media.url)) {
          const imageUrl = media.file
            ? URL.createObjectURL(media.file)
            : media.url;
          const block = document.createElement("figure");
          block.className = "lh-image-container";
          block.dataset.inlineMediaId = media.token;
          block.dataset.inlineAlign = media.align || "center";
          block.dataset.inlineSize = media.size || "medium";
          const image = document.createElement("img");
          image.src = imageUrl;
          image.alt = media.alt || "";
          image.title = media.alt || "";
          image.className = "lh-fluid-img";
          block.appendChild(image);
          addInlineBlock(editor, block, "image", media.token);
          if (media.file instanceof File) filesById.set(media.token, media.file);
          fragment.appendChild(block);
          didRestore = true;
        } else if (media.type === "video" && media.url) {
          const videoId = youtubeId(media.url);
          if (videoId) {
            const block = document.createElement("div");
            block.className = "lh-video-container";
            block.dataset.inlineUrl = media.url;
            const iframe = document.createElement("iframe");
            iframe.src = `https://www.youtube.com/embed/${videoId}`;
            iframe.title = "YouTube video";
            iframe.allowFullscreen = true;
            block.appendChild(iframe);
            addInlineBlock(editor, block, "video", media.token);
            fragment.appendChild(block);
            didRestore = true;
          }
        }
        if (!didRestore) continue;
        const afterMarker = value.slice(markerIndex + marker.length);
        if (afterMarker) fragment.append(document.createTextNode(afterMarker));
        textNode.replaceWith(fragment);
        restoredCount += 1;
        break;
      }
    });
    return restoredCount === mediaItems.length;
  }

  function prepareForFormatting(editor) {
    if (!editor) return null;
    decorateExistingMedia(editor);
    const content = document.createElement("div");
    content.innerHTML = editor.innerHTML;
    const media = [];
    const capture = (node) => {
      if (!content.contains(node)) return;
      const token = mediaId();
      const placeholder = `HUBMEDIATOKEN${token.replace(/[^a-z0-9]/gi, "")}END`;
      media.push({
        token,
        type: "html",
        placeholder,
        node: node.cloneNode(true),
      });
      node.replaceWith(document.createTextNode(placeholder));
    };

    Array.from(content.querySelectorAll("a[href]")).forEach((anchor) => {
      if (
        anchor.querySelector("img") ||
        isImageUrl(anchor.getAttribute("href") || "")
      ) {
        capture(anchor);
      }
    });
    Array.from(content.querySelectorAll(".lh-inline-media-block")).forEach(
      (block) => capture(block),
    );
    Array.from(content.querySelectorAll("img, iframe")).forEach((mediaNode) => {
      if (!content.contains(mediaNode)) return;
      capture(
        mediaNode.closest("picture, .lh-video-container") || mediaNode,
      );
    });
    content
      .querySelectorAll("[data-inline-media-controls], [data-inline-media-remove]")
      .forEach((control) => control.remove());

    const blockTags = new Set([
      "BLOCKQUOTE", "DIV", "FIGURE", "H1", "H2", "H3", "H4", "LI",
      "OL", "P", "PRE", "SECTION", "UL",
    ]);
    const collectText = (node, listDepth) => {
      if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || "";
      if (node.nodeType !== Node.ELEMENT_NODE) return "";
      if (node.tagName === "BR") return "\n";
      if (node.tagName === "UL" || node.tagName === "OL") {
        return Array.from(node.children)
          .filter((child) => child.tagName === "LI")
          .map((item, index) => {
            const marker = node.tagName === "OL" ? `${index + 1}. ` : "- ";
            const itemText = Array.from(item.childNodes)
              .filter(
                (child) =>
                  child.tagName !== "UL" && child.tagName !== "OL",
              )
              .map((child) => collectText(child, listDepth + 1))
              .join("")
              .trim();
            const nestedLists = Array.from(item.children)
              .filter(
                (child) =>
                  child.tagName === "UL" || child.tagName === "OL",
              )
              .map((child) => collectText(child, listDepth + 1));
            const indent = "  ".repeat(listDepth);
            return `${indent}${marker}${itemText}${
              nestedLists.length ? `\n${nestedLists.join("\n")}` : ""
            }`;
          })
          .join("\n");
      }
      const contentText = Array.from(node.childNodes, (child) =>
        collectText(child, listDepth),
      ).join("");
      return blockTags.has(node.tagName)
        ? `\n\n${contentText}\n\n`
        : contentText;
    };

    return {
      text: collectText(content, 0)
        .replace(/\r\n?/g, "\n")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim(),
      media,
      markersPreserved(text) {
        return media.every((item) => String(text || "").split(item.placeholder).length === 2);
      },
      restore(formattedHtml) {
        const formatted = document.createElement("div");
        formatted.innerHTML = formattedHtml;
        return restoreMedia(formatted, media) ? formatted.innerHTML : null;
      },
    };
  }

  document.addEventListener("mousedown", (event) => {
    const control = event.target.closest("[data-inline-image-trigger], [data-inline-video-toggle]");
    if (!control) return;
    const editor = getEditor(control);
    if (editor) {
      captureRange(editor);
      event.preventDefault();
    }
  });

  document.addEventListener("focusout", (event) => {
    const editor = event.target.closest?.(".editor-area, [data-editor-area]");
    if (editor) linkifyText(editor);
  });

  document.addEventListener("keydown", (event) => {
    const videoInput = event.target.closest?.(
      "[data-inline-video-composer] input",
    );
    if (!videoInput || event.key !== "Enter") return;
    event.preventDefault();
    event.stopPropagation();
    videoInput
      .closest("[data-inline-video-composer]")
      ?.querySelector("[data-inline-video-insert]")
      ?.click();
  });

  document.addEventListener("click", (event) => {
    const imageTrigger = event.target.closest("[data-inline-image-trigger]");
    if (imageTrigger) {
      const editor = getEditor(imageTrigger);
      const input = getEditorSection(imageTrigger)
        ?.querySelector("[data-inline-image-input]");
      if (!editor || !input) return;
      captureRange(editor);
      input.click();
      return;
    }

    const videoToggle = event.target.closest("[data-inline-video-toggle]");
    if (videoToggle) {
      const editor = getEditor(videoToggle);
      const composer = getEditorSection(videoToggle)
        ?.querySelector("[data-inline-video-composer]");
      if (!editor || !composer) return;
      captureRange(editor);
      composer.hidden = !composer.hidden;
      if (!composer.hidden) composer.querySelector("input")?.focus();
      return;
    }

    const videoInsert = event.target.closest("[data-inline-video-insert]");
    if (videoInsert) {
      const composer = videoInsert.closest("[data-inline-video-composer]");
      const editor = getEditor(videoInsert);
      const input = composer?.querySelector("input");
      if (!editor || !input) return;
      if (!insertVideo(editor, input.value)) {
        input.setCustomValidity("Enter a valid YouTube video link.");
        input.reportValidity();
        return;
      }
      input.setCustomValidity("");
      input.value = "";
      composer.hidden = true;
      setStatus(editor, "Video inserted at cursor.");
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }

    const imageOptionButton = event.target.closest("[data-inline-align-choice], [data-inline-size-choice]");
    if (imageOptionButton) {
      const block = imageOptionButton.closest(".lh-inline-media-block--image");
      const editor = block?.closest(".editor-area, [data-editor-area]");
      if (!block || !editor) return;
      if (imageOptionButton.hasAttribute("data-inline-align-choice")) {
        const align = imageOptionButton.dataset.inlineAlignChoice;
        if (["left", "center", "right"].includes(align)) imageOption(block, "align", align);
      } else {
        const size = imageOptionButton.dataset.inlineSizeChoice;
        if (["small", "medium", "large", "full"].includes(size)) imageOption(block, "size", size);
      }
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      setStatus(editor, "Photo layout updated.");
      return;
    }

    const removeButton = event.target.closest("[data-inline-media-remove]");
    if (removeButton) {
      const block = removeButton.closest(".lh-inline-media-block");
      const id = block?.dataset.inlineMediaId;
      const image = block?.querySelector("img");
      if (image && image.src.startsWith("blob:")) URL.revokeObjectURL(image.src);
      if (id) filesById.delete(id);
      block?.remove();
      return;
    }
  });

  document.addEventListener("change", (event) => {
    const input = event.target.closest("[data-inline-image-input]");
    if (!input) return;
    const editor = getEditor(input);
    const file = input.files?.[0];
    if (!editor || !file) return;
    if (!file.type.startsWith("image/")) {
      input.value = "";
      setStatus(editor, "Choose an image file to insert.");
      return;
    }
    const fallbackAlt = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
    if (insertImage(editor, file, fallbackAlt)) {
      setStatus(editor, "Photo inserted at cursor.");
    }
    input.value = "";
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  });

  const observer = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
      mutation.addedNodes.forEach((node) => {
        if (!(node instanceof HTMLElement)) return;
        if (node.matches(".editor-area, [data-editor-area]")) {
          decorateExistingMedia(node);
        }
        node.querySelectorAll?.(".editor-area, [data-editor-area]").forEach(decorateExistingMedia);
      });
    });
  });
  if (document.body) observer.observe(document.body, { childList: true, subtree: true });

  window.ResiHubEditorInlineMedia = {
    decorateExistingMedia,
    linkify: linkifyText,
    prepareForFormatting,
    restore: restoreMedia,
    getFile(id) {
      return filesById.get(id) || null;
    },
    serialize,
  };
})();
