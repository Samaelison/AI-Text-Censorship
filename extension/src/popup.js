(function initSdfPopup() {
  "use strict";

  const STORAGE_ENABLED_KEY = "sdf_extension_enabled";
  const enabledInput = document.getElementById("enabled");

  chrome.storage.local.get({ [STORAGE_ENABLED_KEY]: true }, (result) => {
    enabledInput.checked = Boolean(result[STORAGE_ENABLED_KEY]);
  });

  enabledInput.addEventListener("change", () => {
    chrome.storage.local.set({ [STORAGE_ENABLED_KEY]: enabledInput.checked });
  });
})();
