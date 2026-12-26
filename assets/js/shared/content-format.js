(function initResiHubContentFormatter() {
  "use strict";
  if (window.ResiHubContentFormatter) return;

  const allowedTags = new Set([
    "A", "B", "BLOCKQUOTE", "BR", "CODE", "EM", "H1", "H2", "H3", "H4", "IMG",
    "H5", "H6", "HR", "I", "IFRAME", "LI", "OL", "P", "PRE", "SECTION",
    "SPAN", "STRONG", "S", "DEL", "STRIKE", "U", "UL", "DIV", "TABLE", "THEAD", "TBODY",
    "TR", "TH", "TD",
  ]);
  const droppedTags = new Set(["OBJECT", "SCRIPT", "STYLE", "SVG"]);
  const urlPattern = /https?:\/\/[^\s<>"']+/gi;
  const labelPattern =
    /(^|[\s.])((?:Price|Address|Website|Map|Date|Time|Location|What to try)):\s*/gi;
  const detailLabelPattern =
    /^(?:Price|Address|Website|Map|Date|Time|Location|What to try):?$/i;

  function safeUrl(value) {
    if (!value) return "";
    try {
      const url = new URL(value, document.baseURI);
      return url.protocol === "http:" || url.protocol === "https:"
        ? url.href
        : "";
    } catch {
      return "";
    }
  }

  function linkify(root) {
    if (!root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement?.closest("a, code, pre, script, style")) continue;
      if (urlPattern.test(node.textContent || "")) {
        textNodes.push(node);
      }
      urlPattern.lastIndex = 0;
    }

    textNodes.forEach((node) => {
      const value = node.textContent || "";
      const fragment = document.createDocumentFragment();
      let lastIndex = 0;
      let match;
      urlPattern.lastIndex = 0;
      while ((match = urlPattern.exec(value))) {
        const punctuation = match[0].match(/[.,!?;:)\]}]+$/)?.[0] || "";
        const followingText = value.slice(match.index + match[0].length);
        const trailing =
          punctuation ||
          (match[0].endsWith("-") && /^\s+\S/.test(followingText) ? "-" : "");
        const candidate = trailing ? match[0].slice(0, -trailing.length) : match[0];
        const href = safeUrl(candidate);
        if (!href) continue;

        fragment.append(document.createTextNode(value.slice(lastIndex, match.index)));
        const anchor = document.createElement("a");
        anchor.href = href;
        anchor.textContent = candidate;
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

  function sanitize(html) {
    const parsed = new DOMParser().parseFromString(html, "text/html");
    const cleanChildren = (parent) => {
      Array.from(parent.children).forEach((element) => {
        if (droppedTags.has(element.tagName)) {
          element.remove();
          return;
        }
        cleanChildren(element);
        if (!allowedTags.has(element.tagName)) {
          element.replaceWith(...element.childNodes);
          return;
        }

        const href = element.tagName === "A"
          ? safeUrl(element.getAttribute("href") || "")
          : "";
        const imageSrc = element.tagName === "IMG"
          ? safeUrl(element.getAttribute("src") || "")
          : "";
        const imageAlt = element.tagName === "IMG"
          ? element.getAttribute("alt") || ""
          : "";
        const iframeSrc = element.tagName === "IFRAME"
          ? safeUrl(element.getAttribute("src") || "")
          : "";
        if (element.tagName === "IMG" && !imageSrc) {
          element.remove();
          return;
        }
        const safeIframe = iframeSrc
          ? ["www.youtube.com", "youtube.com", "player.vimeo.com"].includes(
              new URL(iframeSrc).hostname,
            )
          : false;
        if (element.tagName === "IFRAME" && !safeIframe) {
          element.remove();
          return;
        }
        const allowedClass = element.tagName === "DIV" || element.tagName === "SECTION" || element.tagName === "SPAN"
          ? (element.getAttribute("class") || "")
              .split(/\s+/)
              .filter((name) => /^(?:lh-|wiki-|drawer-)/.test(name))
              .join(" ")
          : "";
        const fontSize = element.tagName === "SPAN"
          ? (element.getAttribute("style") || "").match(
              /^\s*font-size\s*:\s*((?:1[0-9]|[2-3][0-9]|4[0-8])px)\s*;?\s*$/i,
            )?.[1] || ""
          : "";
        Array.from(element.attributes).forEach((attribute) => {
          element.removeAttribute(attribute.name);
        });
        if (element.tagName === "A") {
          if (!href) {
            element.replaceWith(...element.childNodes);
          } else {
            element.href = href;
            element.target = "_blank";
            element.rel = "noopener noreferrer";
          }
        } else if (element.tagName === "IMG") {
          element.src = imageSrc;
          element.alt = imageAlt;
          element.loading = "lazy";
        } else if (element.tagName === "IFRAME") {
          element.src = iframeSrc;
          element.title = "Embedded video";
          element.setAttribute("allowfullscreen", "");
          element.setAttribute("loading", "lazy");
          element.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
        } else if (allowedClass) {
          element.setAttribute("class", allowedClass);
        }
        if (fontSize) element.setAttribute("style", `font-size: ${fontSize}`);
      });
    };
    cleanChildren(parsed.body);
    return parsed.body.innerHTML;
  }

  function markdownToHtml(markdown) {
    let source = String(markdown || "");
    for (let pass = 0; pass < 3; pass += 1) {
      const decoder = document.createElement("textarea");
      decoder.innerHTML = source;
      const decoded = decoder.value;
      if (decoded === source) break;
      source = decoded;
    }
    source = source
      .replace(/{%[\s\S]*?(?:%}|$)/g, " ")
      .replace(/{{[\s\S]*?(?:}|$)/g, " ")
      .replace(/{#[\s\S]*?(?:#}|$)/g, " ")
      .replace(/```(?:[a-z0-9_-]+)?\s*\n[\s\S]*?\n```/gi, " ")
      .replace(/```[\s\S]*$/g, " ")
      .trim()
      .replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i, "$1")
      .replace(/(^|[\s>])((?:Price|Address|Website|Map|Date|Time|Location|What to try)):/gim, "$1**$2:**")
      .replace(/^(\s*)•\s+/gm, "$1- ");
    const containsMediaMarkers =
      /\bHUBMEDIATOKEN[A-Za-z0-9]+END\b/.test(source);
    if (/&lt;\/?(?:div|p|ul|ol|li|section|span)\b/i.test(source)) {
      const decoded = document.createElement("textarea");
      decoded.innerHTML = source;
      source = decoded.value;
    }
    if (!source) return "";
    const html = window.marked && typeof window.marked.parse === "function"
      ? window.marked.parse(source, { gfm: true, breaks: true })
      : source
          .split(/\n{2,}/)
          .map((paragraph) => `<p>${paragraph.replace(/\n/g, "<br>")}</p>`)
          .join("");
    const container = document.createElement("div");
    container.className = "lh-text";
    container.innerHTML = sanitize(html);
    if (!containsMediaMarkers) {
      normalizePresentation(container, { addDirections: false });
    }
    linkify(container);
    return container.innerHTML;
  }

  function preservesText(html, originalText) {
    const parsed = new DOMParser().parseFromString(html, "text/html");
    const blockTags = new Set([
      "BLOCKQUOTE", "BR", "H2", "H3", "H4", "LI", "OL", "P", "PRE", "UL",
    ]);
    const collect = (node) => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent || "";
      if (node.nodeType !== Node.ELEMENT_NODE) return "";
      const separator =
        blockTags.has(node.tagName) || node.classList?.contains("lh-detail-row")
          ? " "
          : "";
      return separator + Array.from(node.childNodes, collect).join("") + separator;
    };
    const tokens = (value) =>
      (String(value || "")
        .replace(/\bHUBMEDIATOKEN[A-Za-z0-9]+END\b/g, "")
        .replace(/(^|[\r\n]|\s{2,})(?:[-*+]|\d+[.)])[ \t]+/g, "$1")
        .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
        .match(/[\p{L}\p{N}]+/gu) || [])
        .map((token) => token.toLocaleLowerCase())
        .sort();
    return JSON.stringify(tokens(collect(parsed.body))) ===
      JSON.stringify(tokens(originalText));
  }

  function isStandaloneUrl(value) {
    const candidate = String(value || "").trim().replace(/[.,!?;:)\]}]+$/, "");
    return /^https?:\/\/\S+$/i.test(candidate);
  }

  function nestStandaloneUrlItems(root) {
    root.querySelectorAll("ul").forEach((list) => {
      let parentItem = null;
      Array.from(list.children).forEach((item) => {
        if (item.tagName !== "LI") return;
        if (isStandaloneUrl(item.textContent) && parentItem) {
          let nestedList = Array.from(parentItem.children).find(
            (child) => child.tagName === "UL",
          );
          if (!nestedList) {
            nestedList = document.createElement("ul");
            parentItem.append(nestedList);
          }
          nestedList.append(item);
        } else {
          parentItem = item;
        }
      });
    });
  }

  function normalizePresentation(
    root,
    { splitCamelCase = false, addDirections = true } = {},
  ) {
    const containers = [];
    if (root.matches?.(".lh-text, .review-preview-card, .editor-area")) {
      containers.push(root);
    }
    containers.push(
      ...root.querySelectorAll(".lh-text, .review-preview-card, .editor-area"),
    );
    containers.forEach((container) => {
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      const textNodes = [];
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (node.parentElement?.closest("a, code, pre")) continue;
        textNodes.push(node);
      }
      textNodes.forEach((node) => {
        let text = (node.textContent || "")
          .replace(/[ \t]{2,}/g, " ")
          .replace(/\s+([,.;!?])/g, "$1")
          .replace(/([.!?])(?=[A-Z])/g, "$1 ");
        if (splitCamelCase) {
          text = text.replace(/([a-z]{3,})([A-Z][a-z]+)\b/g, "$1 $2");
        }
        node.textContent = text;
      });
      nestStandaloneUrlItems(container);
      container.querySelectorAll("p").forEach(formatParagraph);
      highlightEntryNames(container);
      if (addDirections) addDirectionsLinks(container);
      highlightMapEntityNames(container);
    });
  }

  function needsLabelBreak(node, fragment) {
    let previous = fragment.lastChild || node.previousSibling;
    while (
      previous &&
      previous.nodeType === Node.TEXT_NODE &&
      !previous.textContent.trim()
    ) {
      previous = previous.previousSibling;
    }
    return Boolean(previous && previous.nodeName !== "BR");
  }

  function formatParagraph(paragraph) {
    while (
      paragraph.firstChild &&
      ((paragraph.firstChild.nodeType === Node.TEXT_NODE &&
        !paragraph.firstChild.textContent.trim()) ||
        paragraph.firstElementChild?.tagName === "BR")
    ) {
      paragraph.firstChild.remove();
    }
    while (
      paragraph.lastChild &&
      ((paragraph.lastChild.nodeType === Node.TEXT_NODE &&
        !paragraph.lastChild.textContent.trim()) ||
        paragraph.lastElementChild?.tagName === "BR")
    ) {
      paragraph.lastChild.remove();
    }

    while (paragraph.firstElementChild?.tagName === "BR") {
      paragraph.firstElementChild.remove();
    }

    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement?.closest("a, code, pre, strong")) continue;
      textNodes.push(node);
    }

    textNodes.forEach((node) => {
      const text = node.textContent || "";
      labelPattern.lastIndex = 0;
      if (!labelPattern.test(text)) return;
      labelPattern.lastIndex = 0;

      const fragment = document.createDocumentFragment();
      let lastIndex = 0;
      let match;
      while ((match = labelPattern.exec(text))) {
        fragment.append(
          document.createTextNode(
            text.slice(lastIndex, match.index) + match[1].trim(),
          ),
        );
        const label = document.createElement("strong");
        label.textContent = `${match[2]}:`;
        if (needsLabelBreak(node, fragment)) {
          fragment.append(document.createElement("br"));
        }
        fragment.append(label, document.createTextNode(" "));
        lastIndex = match.index + match[0].length;
      }
      fragment.append(document.createTextNode(text.slice(lastIndex)));
      node.replaceWith(fragment);
    });

    paragraph.querySelectorAll("strong").forEach((label) => {
      if (!/^(?:Price|Address|Website|Map|Date|Time|Location|What to try):?$/i.test(
        label.textContent.trim(),
      )) {
        return;
      }
      let previous = label.previousSibling;
      while (
        previous &&
        previous.nodeType === Node.TEXT_NODE &&
        !previous.textContent.trim()
      ) {
        previous = previous.previousSibling;
      }
      if (previous?.nodeName === "BR") return;
      if (previous && !(previous.nodeType === Node.TEXT_NODE && !previous.textContent.trim())) {
        paragraph.insertBefore(document.createElement("br"), label);
      }
    });
    wrapDetailRows(paragraph);
  }

  function isDetailLabel(element) {
    return element?.tagName === "STRONG" &&
      detailLabelPattern.test(element.textContent.trim());
  }

  function startsDetailRow(node) {
    while (
      node &&
      node.nodeType === Node.TEXT_NODE &&
      !node.textContent.trim()
    ) {
      node = node.nextSibling;
    }
    if (node?.classList?.contains("lh-detail-row")) {
      return Array.from(node.children).some(isDetailLabel);
    }
    return isDetailLabel(node);
  }

  function wrapDetailRows(paragraph) {
    const labels = Array.from(paragraph.querySelectorAll("strong"))
      .filter(isDetailLabel)
      .reverse();

    labels.forEach((label) => {
      if (label.parentElement?.classList.contains("lh-detail-row")) {
        trimDetailRowEnd(label.parentElement);
        return;
      }

      let previous = label.previousSibling;
      while (
        previous &&
        previous.nodeType === Node.TEXT_NODE &&
        !previous.textContent.trim()
      ) {
        const before = previous.previousSibling;
        previous.remove();
        previous = before;
      }
      if (previous?.nodeName === "BR") previous.remove();

      const row = document.createElement("span");
      row.className = "lh-detail-row";
      paragraph.insertBefore(row, label);

      let node = label;
      while (node) {
        if (
          node !== label &&
          node.classList?.contains("lh-detail-row") &&
          Array.from(node.children).some(isDetailLabel)
        ) {
          break;
        }
        if (node.nodeName === "BR" && startsDetailRow(node.nextSibling)) {
          node.remove();
          break;
        }
        const next = node.nextSibling;
        row.append(node);
        node = next;
      }
      trimDetailRowEnd(row);
    });
  }

  function trimDetailRowEnd(row) {
    let node = row.lastChild;
    while (node?.nodeType === Node.TEXT_NODE) {
      const trimmed = node.textContent.replace(/[ \t]+$/, "");
      if (trimmed) {
        node.textContent = trimmed;
        return;
      }
      const previous = node.previousSibling;
      node.remove();
      node = previous;
    }
  }

  function highlightEntryNames(container) {
    container.querySelectorAll("p").forEach((paragraph) => {
      if (paragraph.closest("li")) return;

      const first = Array.from(paragraph.childNodes).find(
        (node) =>
          node.nodeType !== Node.TEXT_NODE || node.textContent.trim(),
      );
      if (isDetailLabel(first)) return;
      if (
        first?.nodeType === Node.ELEMENT_NODE &&
        first.tagName === "STRONG" &&
        first.textContent.trim()
      ) {
        first.classList.add("lh-entry-name");
        return;
      }

      const name = paragraph.textContent.trim();
      const next = paragraph.nextElementSibling;
      if (
        paragraph.children.length ||
        !next ||
        next.tagName !== "P" ||
        name.length > 64 ||
        name.split(/\s+/).length > 8 ||
        /[.!?:]$/.test(name) ||
        /^https?:\/\//i.test(name) ||
        /^information only\b/i.test(name)
      ) {
        return;
      }

      const heading = document.createElement("h3");
      heading.className = "lh-entry-title";
      heading.textContent = name;
      paragraph.replaceWith(heading);
    });
  }

  function normalizePhrase(value) {
    return String(value || "")
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function highlightMapEntityNames(container) {
    const addressRow = Array.from(
      container.querySelectorAll(".lh-detail-row"),
    ).find((row) => {
      const label = Array.from(row.querySelectorAll("strong")).find(
        (element) => /^Address:?$/i.test(element.textContent.trim()),
      );
      return Boolean(label);
    });
    if (!addressRow) return;

    const addressLabel = Array.from(addressRow.querySelectorAll("strong")).find(
      (element) => /^Address:?$/i.test(element.textContent.trim()),
    );
    const address = Array.from(addressRow.childNodes)
      .filter(
        (node) =>
          node !== addressLabel &&
          !node.parentElement?.closest(".lh-directions-link") &&
          !node.classList?.contains("lh-directions-link"),
      )
      .map((node) => node.textContent || "")
      .join("")
      .replace(/^\s*:\s*/, "")
      .replace(/[.,!?;]+$/, "")
      .trim();
    const normalizedAddress = normalizePhrase(address);
    if (!normalizedAddress) return;

    const mapLink = Array.from(container.querySelectorAll('a[href]')).find(
      (link) =>
        !link.classList.contains("lh-directions-link") &&
        /^https?:\/\/(?:www\.)?google\.[^/]+\/maps\//i.test(link.href),
    );
    if (!mapLink) return;

    let query = "";
    try {
      const mapUrl = new URL(mapLink.href);
      query =
        mapUrl.searchParams.get("query") ||
        mapUrl.searchParams.get("destination") ||
        "";
    } catch {
      return;
    }

    const normalizedQuery = normalizePhrase(query);
    if (!normalizedQuery.endsWith(normalizedAddress)) return;
    const entityName = normalizedQuery
      .slice(0, -normalizedAddress.length)
      .trim();
    if (!entityName) return;

    const escapedName = entityName
      .split(/\s+/)
      .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("\\s+");
    const namePattern = new RegExp(
      `^(\\s*)(${escapedName})`,
      "i",
    );
    const paragraph = Array.from(container.querySelectorAll("p")).find(
      (candidate) =>
        normalizePhrase(candidate.textContent).startsWith(entityName),
    );
    if (!paragraph) return;

    const firstText = Array.from(paragraph.childNodes).find(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
    );
    if (
      !firstText ||
      firstText.previousElementSibling?.classList.contains("lh-entry-name")
    ) {
      return;
    }
    const match = (firstText.textContent || "").match(namePattern);
    if (!match) return;
    const nextCharacter = (firstText.textContent || "").charAt(match[0].length);
    if (
      nextCharacter &&
      !/[\s,.;:!?()[\]{}'"\/-]/.test(nextCharacter) &&
      !/[A-Z]/.test(nextCharacter)
    ) {
      return;
    }

    const fragment = document.createDocumentFragment();
    if (match[1]) fragment.append(document.createTextNode(match[1]));
    const name = document.createElement("strong");
    name.className = "lh-entry-name";
    name.textContent = match[2];
    fragment.append(
      name,
      document.createTextNode(
        (firstText.textContent || "").slice(match[0].length),
      ),
    );
    firstText.replaceWith(fragment);
  }

  function addDirectionsLinks(root) {
    root.querySelectorAll(".lh-text p, .review-preview-card p").forEach((paragraph) => {
      const label = Array.from(paragraph.querySelectorAll("strong")).find(
        (element) => /^Address:?$/i.test(element.textContent.trim()),
      );
      if (!label) return;
      const row = label.closest(".lh-detail-row") || paragraph;
      if (row.querySelector(".lh-directions-link")) return;

      const addressParts = [];
      let end = label.nextSibling;
      while (end && end.nodeName !== "BR") {
        if (
          end.nodeType === Node.ELEMENT_NODE &&
          end.matches("strong") &&
          /^(?:Price|Address|Website|Map|Date|Time|Location|What to try):?$/i.test(
            end.textContent.trim(),
          )
        ) {
          break;
        }
        addressParts.push(end.textContent || "");
        end = end.nextSibling;
      }
      const address = addressParts
        .join("")
        .replace(/^\s*:\s*/, "")
        .replace(/[.,!?;]+$/, "")
        .trim();
      if (!address) return;

      const directions = document.createElement("a");
      directions.className = "lh-directions-link";
      directions.href = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`;
      directions.target = "_blank";
      directions.rel = "noopener noreferrer";
      directions.setAttribute("aria-label", `Get directions to ${address}`);
      directions.innerHTML =
        '<i class="fa-solid fa-diamond-turn-right" aria-hidden="true"></i> Directions';

      if (end) {
        row.insertBefore(document.createTextNode(" "), end);
        row.insertBefore(directions, end);
      } else {
        row.append(document.createTextNode(" "), directions);
      }
    });
  }

  function repairLegacyWebsiteMapLinks(root) {
    const paragraphs = root.matches?.(".lh-text")
      ? root.querySelectorAll("p")
      : root.querySelectorAll(".lh-text p");
    paragraphs.forEach((paragraph) => {
      const links = Array.from(paragraph.querySelectorAll("a[href]"));
      links.forEach((website, index) => {
        const websiteUrl = new URL(website.href);
        if (!/\/Map$/i.test(websiteUrl.pathname)) return;

        const mapLink = links
          .slice(index + 1)
          .find((link) => /^https?:\/\/(?:www\.)?google\.[^/]+\/maps\//i.test(link.href));
        if (!mapLink) return;

        const between = [];
        let node = website.nextSibling;
        while (node && node !== mapLink) {
          between.push(node);
          node = node.nextSibling;
        }
        if (!between.some((part) => part.textContent?.includes(":"))) return;

        websiteUrl.pathname = websiteUrl.pathname.replace(/\/Map$/i, "/");
        website.href = websiteUrl.href;
        website.textContent = websiteUrl.href;
        between.forEach((part) => {
          if (part.nodeType === Node.TEXT_NODE) {
            part.textContent = part.textContent.replace(/^\s*:\s*/, " ");
          }
        });

        const existingMapLabel = between.some(
          (part) => isDetailLabel(part) && /^Map:?$/i.test(part.textContent.trim()),
        );
        if (mapLink.previousSibling?.nodeName !== "BR") {
          mapLink.before(document.createElement("br"));
        }
        if (!existingMapLabel) {
          const label = document.createElement("strong");
          label.textContent = "Map:";
          mapLink.before(label, document.createTextNode(" "));
        }
      });
    });
  }

  function formatLegacyContent(root) {
    if (!root) return;
    root.querySelectorAll(".lh-text").forEach((container) => {
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      const textNodes = [];
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (node.parentElement?.closest("code, pre")) continue;
        if (/<\/?(?:div|ul|ol|li|p|section|span)\b/i.test(node.textContent || "")) {
          textNodes.push(node);
        }
      }

      textNodes.forEach((node) => {
        const safeMarkup = sanitize(node.textContent || "");
        const fragment = document.createRange().createContextualFragment(safeMarkup);
        node.replaceWith(fragment);
      });

      const markerWalker = document.createTreeWalker(
        container,
        NodeFilter.SHOW_TEXT,
      );
      while (markerWalker.nextNode()) {
        const node = markerWalker.currentNode;
        if (node.parentElement?.closest("code, pre")) continue;
        node.textContent = (node.textContent || "").replace(/\*\*/g, "");
      }
    });
    linkify(root);
    repairLegacyWebsiteMapLinks(root);
    normalizePresentation(root, { splitCamelCase: true });
  }

  function formatEditorContent(root) {
    if (!root) return;
    normalizePresentation(root, {
      splitCamelCase: true,
      addDirections: false,
    });
  }

  async function formatEditorWithAI(editor, templateId) {
    const prepared = window.ResiHubEditorInlineMedia?.prepareForFormatting(editor);
    if (!prepared) {
      throw new Error("Inline media formatter is unavailable. Reload and retry.");
    }

    const rawText = prepared.text;
    if (!rawText || rawText.length < 10) return false;

    const endpoint = window.ResiHubApi?.ENDPOINTS?.autoFormat ||
      "https://api.hubcollective.ca/api/ai/auto-format";
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: rawText, templateId: templateId || undefined }),
    });
    const data = await response.json();
    if (!response.ok || !data.success || !data.text) {
      throw new Error(data.error || "Could not format content.");
    }
    if (!prepared.markersPreserved(data.text)) {
      throw new Error("AI changed one or more media markers. Original content was kept.");
    }

    const formattedHtml = markdownToHtml(data.text);
    if (!preservesText(formattedHtml, rawText)) {
      throw new Error("Formatting changed your text. Original content was kept.");
    }
    const restoredHtml = prepared.restore(formattedHtml);
    if (restoredHtml === null) {
      throw new Error("Could not restore inline media. Original content was kept.");
    }

    editor.innerHTML = restoredHtml;
    formatEditorContent(editor);
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }

  window.ResiHubContentFormatter = Object.freeze({
    formatLegacyContent,
    formatEditorContent,
    formatEditorWithAI,
    linkify,
    markdownToHtml,
    preservesText,
  });
})();
