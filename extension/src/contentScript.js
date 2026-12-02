(function initSdfContentScript() {
  "use strict";

  const ROOT_ID = "sdf-root";
  const BUTTON_ID = "sdf-floating-button";
  const STYLE_ID = "sdf-style";
  const STORAGE_ENABLED_KEY = "sdf_extension_enabled";
  const BUILD_ID = "2026-07-13-salary-detector-v3";

  let activeInput = null;
  let previousText = null;
  let extensionEnabled = true;

  injectStyles();
  loadSettings();
  observeDom();
  bindGlobalEvents();
  refreshFloatingButton();

  function loadSettings() {
    if (!globalThis.chrome || !chrome.storage) return;
    chrome.storage.local.get({ [STORAGE_ENABLED_KEY]: true }, (result) => {
      extensionEnabled = Boolean(result[STORAGE_ENABLED_KEY]);
      refreshFloatingButton();
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local" || !changes[STORAGE_ENABLED_KEY]) return;
      extensionEnabled = Boolean(changes[STORAGE_ENABLED_KEY].newValue);
      refreshFloatingButton();
    });
  }

  function observeDom() {
    const observer = new MutationObserver(refreshFloatingButton);
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  function bindGlobalEvents() {
    document.addEventListener("focusin", (event) => {
      const input = findSupportedInput(event.target);
      if (input) {
        activeInput = input;
        refreshFloatingButton();
      }
    });

    document.addEventListener("input", (event) => {
      const input = findSupportedInput(event.target);
      if (input) {
        activeInput = input;
        if (event.isTrusted) {
          delete input.dataset.sdfCleanedText;
        }
        refreshFloatingButton();
      }
    });

    document.addEventListener("scroll", refreshFloatingButton, true);
    document.addEventListener("copy", handleEditorCopy, true);
    window.addEventListener("resize", refreshFloatingButton);
  }

  function findSupportedInput(startNode) {
    const target = startNode instanceof Element ? startNode : null;
    if (!target) return null;

    const candidate = target.closest("textarea, [contenteditable='true'], [role='textbox']");
    if (!candidate) return null;
    if (!isPromptInputCandidate(candidate)) return null;

    const text = getInputText(candidate);
    const rect = candidate.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 24) return null;
    if (candidate.closest("[data-testid='conversation-turn']")) return null;

    return text !== null ? candidate : null;
  }

  function findCurrentInput() {
    const selectors = [
      "textarea#prompt-textarea",
      "textarea[data-testid='prompt-textarea']",
      "[contenteditable='true'][data-testid='prompt-textarea']",
      "[contenteditable='true'][role='textbox']",
      "textarea",
      "[contenteditable='true']"
    ];

    for (const selector of selectors) {
      const candidates = Array.from(document.querySelectorAll(selector));
      const visible = candidates.find((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width >= 120 && rect.height >= 24 && isPromptInputCandidate(element);
      });
      if (visible) return visible;
    }

    return null;
  }

  function isPromptInputCandidate(element) {
    if (!element || !(element instanceof Element)) return false;

    if (element.closest([
      "article",
      "pre",
      "code",
      ".markdown",
      "[data-message-author-role]",
      "[data-testid='conversation-turn']",
      "[data-testid^='conversation-turn-']",
      "[data-testid*='assistant']"
    ].join(","))) {
      return false;
    }

    const explicitPromptInput = element.matches([
      "#prompt-textarea",
      "[data-testid='prompt-textarea']",
      "[aria-label*='Message']",
      "[aria-label*='message']",
      "[placeholder*='Message']",
      "[placeholder*='message']"
    ].join(","));

    if (explicitPromptInput) return true;

    const form = element.closest("form");
    if (form && form.querySelector("button[type='submit'], button[data-testid*='send'], [aria-label*='Send'], [aria-label*='send']")) {
      return true;
    }

    const rect = element.getBoundingClientRect();
    const nearBottomComposer = rect.bottom > window.innerHeight * 0.55 && rect.width > Math.min(420, window.innerWidth * 0.55);
    return nearBottomComposer;
  }

  function getInputText(input) {
    if (!input) return null;
    if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) {
      return normalizePromptText(input.value);
    }
    if (input.isContentEditable || input.getAttribute("role") === "textbox") {
      return normalizePromptText(extractContentEditablePlainText(input));
    }
    return null;
  }

  function extractContentEditablePlainText(input) {
    const parts = [];
    const blockTags = new Set([
      "ADDRESS",
      "ARTICLE",
      "ASIDE",
      "BLOCKQUOTE",
      "DD",
      "DIV",
      "DL",
      "DT",
      "FIELDSET",
      "FIGCAPTION",
      "FIGURE",
      "FOOTER",
      "FORM",
      "H1",
      "H2",
      "H3",
      "H4",
      "H5",
      "H6",
      "HEADER",
      "HR",
      "LI",
      "MAIN",
      "NAV",
      "OL",
      "P",
      "PRE",
      "SECTION",
      "TABLE",
      "TBODY",
      "TD",
      "TFOOT",
      "TH",
      "THEAD",
      "TR",
      "UL"
    ]);

    const appendNewline = () => {
      parts.push("\n");
    };

    const endsWithNewline = () => parts.length > 0 && parts[parts.length - 1].endsWith("\n");

    const visit = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        parts.push(node.nodeValue || "");
        return;
      }

      if (node.nodeType !== Node.ELEMENT_NODE) return;

      const element = node;
      const tagName = element.tagName;
      if (tagName === "SCRIPT" || tagName === "STYLE" || element.hidden || element.getAttribute("aria-hidden") === "true") {
        return;
      }

      if (tagName === "BR") {
        appendNewline();
        return;
      }

      const isBlock = blockTags.has(tagName);
      const partCountBefore = parts.length;

      for (const child of element.childNodes) {
        visit(child);
      }

      if (isBlock && !endsWithNewline() && parts.length > partCountBefore) {
        appendNewline();
      }
      if (isBlock && parts.length === partCountBefore) {
        appendNewline();
      }
    };

    for (const child of input.childNodes) {
      visit(child);
    }

    return parts.join("").replace(/\n$/g, "") || input.innerText || input.textContent || "";
  }

  function setInputText(input, text) {
    if (!input) return false;
    const normalizedText = normalizePromptText(text);

    if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) {
      input.value = normalizedText;
      input.dataset.sdfCleanedText = normalizedText;
      input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: normalizedText }));
      return true;
    }

    if (input.isContentEditable || input.getAttribute("role") === "textbox") {
      input.focus();
      const replaced = replaceContentEditableText(input, normalizedText);
      if (!replaced) {
        input.innerText = normalizedText;
      }
      input.dataset.sdfCleanedText = normalizedText;
      input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: normalizedText }));
      return true;
    }

    return false;
  }

  function normalizePromptText(text) {
    return String(text)
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n");
  }

  function replaceContentEditableText(input, text) {
    try {
      input.style.whiteSpace = "pre-wrap";
      input.style.overflowWrap = "anywhere";
      const fragment = document.createDocumentFragment();
      const lines = text.split("\n");

      lines.forEach((line, index) => {
        if (line) {
          fragment.appendChild(document.createTextNode(line));
        }
        if (index < lines.length - 1) {
          fragment.appendChild(document.createElement("br"));
        }
      });

      if (!lines.length || text === "") {
        fragment.appendChild(document.createElement("br"));
      }

      input.replaceChildren(fragment);
      placeCursorAtEnd(input);
      return true;
    } catch (error) {
      return false;
    }
  }

  function handleEditorCopy(event) {
    const input = findCopySourceInput(event.target);
    if (!input || !input.dataset.sdfCleanedText || !event.clipboardData) return;

    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selectionCoversElement(selection, input)) return;

    event.clipboardData.setData("text/plain", input.dataset.sdfCleanedText);
    event.preventDefault();
  }

  function findCopySourceInput(startNode) {
    const target = startNode instanceof Element
      ? startNode
      : startNode && startNode.parentElement instanceof Element
        ? startNode.parentElement
        : null;
    if (!target) return null;

    const candidate = target.closest("textarea, [contenteditable='true'], [role='textbox']");
    if (!candidate || !isPromptInputCandidate(candidate)) return null;
    return candidate;
  }

  function selectionCoversElement(selection, element) {
    if (selection.rangeCount !== 1) return false;

    const selectedText = normalizePlainTextLineEndings(selection.toString()).trim();
    const cleanedText = normalizePlainTextLineEndings(element.dataset.sdfCleanedText || "").trim();
    if (selectedText === cleanedText) return true;

    const range = selection.getRangeAt(0);
    const elementRange = document.createRange();
    elementRange.selectNodeContents(element);

    return range.compareBoundaryPoints(Range.START_TO_START, elementRange) <= 0 &&
      range.compareBoundaryPoints(Range.END_TO_END, elementRange) >= 0;
  }

  function placeCursorAtEnd(input) {
    const selection = window.getSelection();
    if (!selection) return;

    const range = document.createRange();
    range.selectNodeContents(input);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function refreshFloatingButton() {
    const button = getFloatingButton();
    if (!extensionEnabled) {
      button.hidden = true;
      return;
    }

    if (!activeInput || !document.contains(activeInput)) {
      activeInput = findCurrentInput();
    }

    const text = getInputText(activeInput);
    if (!activeInput || !text || !text.trim()) {
      button.hidden = true;
      return;
    }

    const rect = getComposerRect(activeInput);
    const top = clamp(rect.top + 8, 8, window.innerHeight - 40);
    const left = clamp(rect.right - 54, 8, window.innerWidth - 52);
    button.hidden = false;
    button.style.top = `${top}px`;
    button.style.left = `${left}px`;
  }

  function getComposerRect(input) {
    const containers = [
      input.closest("form"),
      input.closest("[data-testid='composer']"),
      input.parentElement
    ].filter(Boolean);

    for (const container of containers) {
      const rect = container.getBoundingClientRect();
      if (rect.width >= 120 && rect.height >= 24) return rect;
    }

    return input.getBoundingClientRect();
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function getRoot() {
    let root = document.getElementById(ROOT_ID);
    if (!root) {
      root = document.createElement("div");
      root.id = ROOT_ID;
      document.documentElement.appendChild(root);
    }
    return root;
  }

  function getFloatingButton() {
    let button = document.getElementById(BUTTON_ID);
    if (!button) {
      button = document.createElement("button");
      button.id = BUTTON_ID;
      button.type = "button";
      button.textContent = "SDF";
      button.title = `Check sensitive data locally (${BUILD_ID})`;
      button.hidden = true;
      button.addEventListener("click", handleScanClick);
      getRoot().appendChild(button);
    }
    return button;
  }

  function handleScanClick() {
    const input = activeInput || findCurrentInput();
    const text = getInputText(input);
    if (!input || !text || !text.trim()) return;

    activeInput = input;
    const findings = globalThis.SDFScanner.scan(text);
    showReviewPopup(text, findings);
  }

  function showReviewPopup(text, findings) {
    closeReviewPopup();

    const overlay = document.createElement("div");
    overlay.id = "sdf-review-overlay";

    const dialog = document.createElement("section");
    dialog.id = "sdf-review-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", "SafetyDataFirst review");

    const title = document.createElement("h2");
    title.textContent = findings.length ? "Potential sensitive data found locally" : "No sensitive data found locally";
    dialog.appendChild(title);

    const note = document.createElement("p");
    note.className = "sdf-muted";
    note.textContent = "Your prompt stays in this browser. Choose what to clean.";
    dialog.appendChild(note);

    const list = document.createElement("div");
    list.className = "sdf-findings";

    for (const finding of findings) {
      list.appendChild(createFindingRow(finding));
    }

    if (!findings.length) {
      const empty = document.createElement("p");
      empty.className = "sdf-empty";
      empty.textContent = "Nothing to replace. You can close this review.";
      list.appendChild(empty);
    }

    dialog.appendChild(list);
    dialog.appendChild(createReviewActions(text, findings));
    overlay.appendChild(dialog);
    getRoot().appendChild(overlay);
  }

  function createFindingRow(finding) {
    const label = document.createElement("label");
    label.className = "sdf-finding";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = finding.confidence_label === "high";
    checkbox.dataset.findingId = finding.id;

    const body = document.createElement("span");
    body.className = "sdf-finding-body";

    const value = document.createElement("strong");
    value.textContent = finding.value;

    const meta = document.createElement("span");
    meta.className = `sdf-confidence sdf-confidence-${finding.confidence_label}`;
    meta.textContent = `${finding.type} · ${finding.confidence_label} · ${finding.suggested_replacement}`;

    const reason = document.createElement("span");
    reason.className = "sdf-muted";
    reason.textContent = finding.reason;

    body.append(value, meta, reason);
    label.append(checkbox, body);
    return label;
  }

  function createReviewActions(text, findings) {
    const actions = document.createElement("div");
    actions.className = "sdf-actions";

    const clean = document.createElement("button");
    clean.type = "button";
    clean.textContent = "Clean selected";
    clean.disabled = findings.length === 0;
    clean.addEventListener("click", () => cleanSelected(text, findings));

    const selectAll = document.createElement("button");
    selectAll.type = "button";
    selectAll.textContent = "Select all";
    selectAll.disabled = findings.length === 0;
    selectAll.addEventListener("click", () => {
      const checkboxes = Array.from(document.querySelectorAll("#sdf-review-dialog input[type='checkbox']"));
      const allSelected = checkboxes.length > 0 && checkboxes.every((input) => input.checked);
      checkboxes.forEach((input) => {
        input.checked = !allSelected;
      });
      updateSelectAllButton(selectAll);
    });

    listCheckboxesLater(() => updateSelectAllButton(selectAll));

    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "Ignore";
    close.addEventListener("click", closeReviewPopup);

    actions.append(clean, selectAll, close);
    return actions;
  }

  function listCheckboxesLater(callback) {
    window.setTimeout(() => {
      document.querySelectorAll("#sdf-review-dialog input[type='checkbox']").forEach((input) => {
        input.addEventListener("change", callback);
      });
      callback();
    }, 0);
  }

  function updateSelectAllButton(button) {
    const checkboxes = Array.from(document.querySelectorAll("#sdf-review-dialog input[type='checkbox']"));
    if (!checkboxes.length) {
      button.textContent = "Select all";
      return;
    }

    button.textContent = checkboxes.every((input) => input.checked) ? "Unselect all" : "Select all";
  }

  function cleanSelected(text, findings) {
    const selected = getSelectedFindings(findings);

    if (!selected.length) {
      closeReviewPopup();
      return;
    }

    previousText = text;
    const cleaned = globalThis.SDFScanner.applyReplacements(text, selected);
    const replaced = setInputText(activeInput, cleaned);
    closeReviewPopup();

    if (replaced) {
      showUndoToast();
    } else {
      showCopyFallback(cleaned);
    }
  }

  function getSelectedFindings(findings) {
    const selectedIds = new Set(Array.from(document.querySelectorAll("#sdf-review-dialog input[type='checkbox']:checked"))
      .map((input) => input.dataset.findingId));
    return findings.filter((finding) => selectedIds.has(finding.id));
  }

  function normalizePlainTextLineEndings(text) {
    return String(text).replace(/\r\n?/g, "\n");
  }

  function closeReviewPopup() {
    const overlay = document.getElementById("sdf-review-overlay");
    if (overlay) overlay.remove();
  }

  function showUndoToast() {
    const existing = document.getElementById("sdf-undo-toast");
    if (existing) existing.remove();

    const toast = document.createElement("div");
    toast.id = "sdf-undo-toast";

    const message = document.createElement("strong");
    message.textContent = "Text cleaned locally";

    const undo = document.createElement("button");
    undo.type = "button";
    undo.textContent = "Undo";
    undo.addEventListener("click", () => {
      if (previousText !== null && activeInput) {
        setInputText(activeInput, previousText);
      }
      previousText = null;
      toast.remove();
    });

    toast.append(message, undo);
    getRoot().appendChild(toast);
    setTimeout(() => toast.remove(), 12000);
  }

  function showCopyFallback(cleaned, messageText = "Copy the cleaned text below.") {
    showReviewPopup(cleaned, []);
    const dialog = document.getElementById("sdf-review-dialog");
    if (!dialog) return;

    const message = document.createElement("p");
    message.className = "sdf-muted";
    message.textContent = messageText;

    const fallback = document.createElement("textarea");
    fallback.className = "sdf-copy-fallback";
    fallback.value = cleaned;
    dialog.append(message, fallback);
    fallback.focus();
    fallback.select();
  }

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;

    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      #${ROOT_ID} {
        all: initial;
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }

      #${BUTTON_ID} {
        position: fixed;
        z-index: 2147483646;
        width: 44px;
        height: 32px;
        border: 1px solid #166534;
        border-radius: 8px;
        background: #16a34a;
        color: #ffffff;
        font: 700 12px/1 system-ui, sans-serif;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.16);
        cursor: pointer;
      }

      #sdf-review-overlay {
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        display: flex;
        align-items: center;
        justify-content: center;
        background: rgba(15, 23, 42, 0.32);
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }

      #sdf-review-dialog {
        width: min(560px, calc(100vw - 32px));
        max-height: min(680px, calc(100vh - 32px));
        overflow: auto;
        border-radius: 10px;
        background: #ffffff;
        color: #111827;
        box-shadow: 0 24px 80px rgba(0, 0, 0, 0.25);
        padding: 20px;
      }

      #sdf-review-dialog h2 {
        margin: 0 0 8px;
        font: 700 18px/1.3 system-ui, sans-serif;
      }

      .sdf-muted {
        display: block;
        color: #6b7280;
        font: 400 12px/1.4 system-ui, sans-serif;
      }

      .sdf-findings {
        display: grid;
        gap: 8px;
        margin: 16px 0;
      }

      .sdf-finding {
        display: flex;
        gap: 10px;
        align-items: flex-start;
        border: 1px solid #e5e7eb;
        border-radius: 8px;
        padding: 10px;
        cursor: pointer;
      }

      .sdf-finding input {
        margin-top: 3px;
      }

      .sdf-finding-body {
        display: grid;
        gap: 4px;
        min-width: 0;
      }

      .sdf-finding strong {
        overflow-wrap: anywhere;
        font: 600 13px/1.4 system-ui, sans-serif;
      }

      .sdf-confidence {
        font: 600 12px/1.4 system-ui, sans-serif;
      }

      .sdf-confidence-high {
        color: #166534;
      }

      .sdf-confidence-medium {
        color: #a16207;
      }

      .sdf-actions {
        display: flex;
        gap: 8px;
        justify-content: flex-end;
      }

      .sdf-actions button,
      #sdf-undo-toast button {
        border: 1px solid #d1d5db;
        border-radius: 8px;
        background: #ffffff;
        color: #111827;
        padding: 8px 12px;
        font: 600 13px/1 system-ui, sans-serif;
        cursor: pointer;
      }

      .sdf-actions button:first-child {
        border-color: #166534;
        background: #16a34a;
        color: #ffffff;
      }

      .sdf-actions button:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }

      #sdf-undo-toast {
        position: fixed;
        left: 50%;
        bottom: 24px;
        transform: translateX(-50%);
        z-index: 2147483647;
        display: flex;
        gap: 10px;
        align-items: center;
        border-radius: 8px;
        border: 1px solid #166534;
        background: #052e16;
        color: #ffffff;
        padding: 12px 14px;
        font: 500 13px/1.4 system-ui, sans-serif;
        box-shadow: 0 18px 50px rgba(0, 0, 0, 0.32);
      }

      #sdf-undo-toast button {
        border-color: #ffffff;
        background: transparent;
        color: #ffffff;
        padding: 6px 8px;
      }

      .sdf-copy-fallback {
        width: 100%;
        min-height: 120px;
        margin-top: 12px;
        border: 1px solid #d1d5db;
        border-radius: 8px;
        padding: 10px;
        font: 400 13px/1.4 ui-monospace, SFMono-Regular, Consolas, monospace;
      }
    `;
    document.documentElement.appendChild(style);
  }
})();
