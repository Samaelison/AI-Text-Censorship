<div align="center">

# SafetyDataFirst

### A local-first prompt privacy check for ChatGPT

Review possible sensitive data in a prompt, choose what to replace, and keep the final decision in your hands.

![Chrome Extension](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)
![Version](https://img.shields.io/badge/version-0.1.0-informational)
![Runtime](https://img.shields.io/badge/scanning-local%20in%20browser-2E8B57)

[Privacy and security](docs/PRIVACY_AND_SECURITY.md)

</div>

---

> **Prototype:** SafetyDataFirst is an early development build, not a released or guaranteed privacy product. Detection is heuristic and may miss sensitive data or flag ordinary text. Review every result before sending a prompt.

## What it does

- Adds a user-triggered check to the ChatGPT prompt composer.
- Scans text locally in the browser after you click the extension control.
- Shows possible matches with type, confidence, and a short explanation.
- Lets you choose which findings to replace and provides Undo.
- Currently targets `chatgpt.com` and `chat.openai.com` only.

The scanner includes rules for contact and identity details, financial identifiers, credentials, some medical-related identifiers, compensation amounts, and business references. Coverage is incomplete; see the [privacy and security notes](docs/PRIVACY_AND_SECURITY.md).

## Privacy at a glance

The current v0.1 source has no backend, account flow, analytics integration, or remote scanning service. It declares the `storage` permission and ChatGPT-only host permissions. Chrome local storage is used for the extension's enabled setting.

This describes the code in this prototype, not a promise about future versions or third-party services. If you send a cleaned prompt, ChatGPT receives it under your separate relationship with that service.

## Install for local testing

1. Open `chrome://extensions` in Chrome and enable **Developer mode**.
2. Select **Load unpacked** and choose the `extension/` folder from this repository.
3. Open ChatGPT and enter a synthetic test prompt.
4. Click the SafetyDataFirst control, review the findings, clean selected values, and try Undo.

Use synthetic data while evaluating this prototype. Refresh the ChatGPT page after reloading the extension.

## Run the scanner tests

With Node.js installed, run from the repository root:

```bash
node tests/run-scanner-tests.js
```

The scanner suite passed **32/32 tests** during the project review on 2026-12-02. The content script and extension UI also passed JavaScript syntax checks on that date.

## Scope and next work

Implemented: ChatGPT integration, local scanning, finding review, selected replacement, Undo, and scanner regression tests.

Not implemented: other AI-site adapters, a backend or accounts, team features, automated DOM tests, release packaging, and company confidential-keyword detection.

## License

See the `LICENSE` file at the repository root.

