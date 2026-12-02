# Privacy and Security

## Implemented in v0.1

The current extension performs detection and replacement in its browser content script. Its host permissions are limited to `chatgpt.com` and `chat.openai.com`; its only declared extension permission is `storage`. The popup stores an enabled/disabled preference in local Chrome storage.

The inspected source contains no backend endpoint, analytics SDK, or remote scanning request. Prompt text is read from the ChatGPT composer only after the user activates the check control. Findings, replacement, and immediate Undo state are handled in the page by the extension.

## Limits and user responsibility

- This is a prototype, not a security guarantee or a substitute for data-handling policy.
- Pattern and context rules can miss data, produce false positives, or choose an imperfect replacement.
- The extension does not prevent a user from sending uncleaned text.
- If a user sends cleaned text, that text goes to ChatGPT under the user's separate relationship with that service.
- Chrome, ChatGPT, or their page structures can change and affect behavior.
- A code review is a snapshot; review future versions again before relying on them.

Use synthetic examples for testing. Review every finding and the resulting prompt before sending it.

## Data not implemented in the MVP

The current codebase does not implement accounts, billing, a backend, cloud scanning, analytics, or team audit reporting. Product documents may discuss these as future ideas; they must not be read as implemented behavior or current commitments.

The extension does use `chrome.storage.local` for its enabled setting. The content script also keeps short-lived in-memory state needed for the current review and Undo interaction. Do not treat this as a persistent prompt-history feature.

## Reporting a security issue

Do not include real prompts, credentials, or personal data in a public issue. Until a private reporting channel is configured, report only a minimal reproducible description without sensitive content. No response-time commitment is currently offered.

