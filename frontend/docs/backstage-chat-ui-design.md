# Ask the docs in Backstage: UX design

Status: design, 2026-11-18. Decisions: D-60, D-78, D-89, D-90, D-91.
Copy source: the D-89 versions of `@rag/chat-core` and `@rag/chat-ui`, plus the D-91 change below.

## 1. Purpose and scope

This document says how the RAG chat looks and behaves inside the company Backstage app.
RAG means retrieval-augmented generation: the system finds passages in company documents, then writes an answer from them.
The design covers 2 surfaces (places where the chat appears). Both show the same `<RagChat>` from `@rag/chat-ui` (spec story 56).

- **Global widget** (the main surface): `RagChatWidget`. It is a floating button and a slide-in panel on every page.
- **Full page** (optional): `RagPage`. It is a page with its own address, and it can have a sidebar item.

The view-model (`toAnswerView`, `toErrorView` in `@rag/chat-core`) turns an API reply into the text the reader sees. It owns all wording (D-60).
The surfaces only draw what it gives them. This design adds no field that the view-model does not already offer.

## 2. Layout

### 2.1 Floating button and panel

- The host mounts `RagChatWidget` in `packages/app/src/App.tsx`, right after `<SignalsDisplay />`.
- A MUI v4 `Fab` sits fixed at the bottom right, 24 px from both edges.
- The Fab opens a right-anchored MUI `Drawer` (variant `temporary`, so it is modal).
- The panel header holds the title "Ask the docs" and a close `IconButton`.
- The panel body holds `<RagChat>`: question form at the top, result below it, body scrolls.
- The Drawer uses `keepMounted`. If the reader closes the panel, the answer stays, and so does any request that is still running.
- No global keyboard shortcut opens the panel.

On a desktop screen (600 px and wider), the panel is 420 px wide on the right. The page stays visible behind the backdrop (the dimmed layer).

```
+---------------------------------------------+---------------------+
| Backstage sidebar | page content (dimmed)   | Ask the docs     [x]|
|                   |                         |---------------------|
|                   |                         | Ask a question      |
|                   |                         | [textarea, 3 rows ] |
|                   |                         |        [Stop] [Ask] |
|                   |                         | question 1          |
|                   |                         | answer / error      |
|                   |                         | [1] citation link   |
|                   |                         | index line          |
|                   |                         | feedback            |
|                   |                         | question 2 ...      |
|                   |                         | [New conversation]  |
+---------------------------------------------+------- 420 px ------+
```

On a 390 px screen (below the MUI `sm` breakpoint, 600 px), the panel is `100vw`, so it fills the screen.

```
+----------------------------+
| Ask the docs            [x]|
|----------------------------|
| Ask a question             |
| [textarea               ]  |
|              [Stop] [Ask]  |
| answer, citations          |
| (body scrolls)             |
+---------- 390 px ----------+
```

### 2.2 Z-order

The z-index decides which layer sits on top. The MUI v4 default values apply (Backstage does not change them [VERIFY in the host theme]).

| Layer | z-index | Result |
|---|---|---|
| Fab | `zIndex.speedDial` (1050) | Above page content and app bar shadow, below the Drawer |
| Drawer and backdrop | `zIndex.modal` (1300) | Covers the Fab while open |
| `AlertDisplay` and notification snackbars | `zIndex.snackbar` (1400) [VERIFY] | Show above the open panel |

`SignalsDisplay` draws no box [VERIFY]. `AlertDisplay` sits at the top, so it does not cover the Fab.
A snackbar (a short pop-up message) at the bottom right can cover the Fab for a few seconds. The design accepts this.

### 2.3 Light and dark theme

A theme bridge is a small piece of code that copies the Backstage colors into the chat. It reads MUI v4 `useTheme()`.
It sets the `--rag-chat-*` CSS custom properties (named style values) through
the new `style` prop on `RagChat`. It sets `data-theme` from `theme.palette.type`.

| `--rag-chat-*` token | MUI v4 theme value |
|---|---|
| `bg` | `palette.background.paper` |
| `fg` | `palette.text.primary` |
| `muted` | `palette.text.secondary` |
| `border` | `palette.divider` |
| `surface` | `palette.background.default` |
| `accent` | `palette.primary.main` |
| `accent-fg` | `palette.primary.contrastText` |
| `refusal-bg`, `refusal-border`, `refusal-fg` | from `palette.warning.main`: bg = `lighten(main, 0.9)` (dark theme: `darken(main, 0.9)`), border = `main`, fg = `darken(main, 0.6)` (dark theme: `lighten(main, 0.6)`), the MUI v4 Alert formula |
| `error-bg`, `error-border`, `error-fg` | the same formula from `palette.error.main` |
| `focus-ring` | `palette.primary.main` |
| `radius` | `shape.borderRadius` in px |
| `font` | `typography.fontFamily` |

Contrast is how well text stands out from its background. In both themes, the chat must meet these rules:

1. Text must meet WCAG AA (an accessibility standard), 4.5:1, on the surface behind it. Check `fg` on `bg` and `surface`,
   `muted` on `bg`, `accent` (citation links) on `bg`, `accent-fg` on `accent`,
   `refusal-fg` on `refusal-bg`, and `error-fg` on `error-bg`.
2. The focus ring and control borders must meet 3:1 against the surface (WCAG 1.4.11).
3. A plugin test must work out these ratios for the Backstage light and dark themes.

## 3. States

`RagChat` has 1 result region. It shows 1 state at a time. Each subsection names the field that decides which state shows.

### 3.1 Idle

- The reader sees the label "Ask a question", an empty 3-row field with the placeholder "Ask about internal docs...", and "Ask".
- "Ask" is disabled while the field is empty or holds only spaces.
- Driven by: `RagChat` local state. No view-model field.

### 3.2 Asking

- The field becomes `readOnly`, not disabled. So the focus and the typed question stay in place.
- The button reads "Asking…" and is disabled. A "Stop" button shows next to it.
- The result region shows "Thinking…".
- Driven by: `useRagConversation().loading` (it builds on `useRagQuery`, D-120).

### 3.3 Answer with citations

Driven by: `toAnswerView(answer)` with `kind: 'answer'`.

1. Body: `view.body` as Markdown.
2. Citations: an ordered list labelled "Citations". Each card shows the number `CitationView.index`
   and the `label` (a link in a new tab when `href` is set). It shows no snippet and no date (D-119).
   There is no footer with chips: the answer has no badges (D-119).
3. Index line: `IndexView.age`, for example "Index updated 3 hours ago".
4. Feedback: a thumbs-up button and a "Report a problem" button (section 3.12).

Each question stays above its answer, so the result region shows the whole conversation. A
"New conversation" button follows the last turn. It stops any request in flight and forgets the
turns and the session (D-120). Driven by: `useRagConversation().conversation.turns`.

### 3.4 Related links (built, D-160)

The contract fixes `relatedLinkFields` (`title`, `url`, D-53).
`toRagAnswer` keeps each entry with a string `title` and `url`; `toAnswerView` returns `related: {label, href}[]`.
`AnswerView` shows a plain "Related pages" list of links after the citations, only when the list is not empty.
It has no snippet, date or chip (D-119). It shows on a grounded answer only, not on a refusal.
They look like plain links, not numbered cards. A related link is never a citation.
The heading is "Related pages" (built, D-160).

### 3.5 Refusal

- Driven by: `toAnswerView(answer)` with `kind: 'refusal'`.
- Title: "Couldn't find a grounded answer". When the answer equals `GUARDRAIL_BLOCK_TEXT` ("I can't help with this request."), the title is "Outside what I can answer" (`answer-view.ts`).
- Body: the API's sentence, or "This question could not be answered from the indexed corpus."
- The box uses the `refusal-*` tokens and a dashed border. It shows no citations.
- It shows the index line when present, and the feedback control.

### 3.6 Stale or partial index

- Driven by: `IndexView.warnings`, on an answer, a Refusal or an error.
- `stale`: "The index may be out of date. This answer could miss recent changes."
- `partial`: "Some sources could not be updated."
- `updatedAt` null: the age line reads "Index has not been updated yet".
- Each warning is a `refusal-*` notice under the age line. The answer still shows (D-78).

Sections 3.7 to 3.11 share 1 error box. It has `role="alert"`, the `error-*` tokens and a bold title.

### 3.7 Daily cap reached, or service paused

- Daily cap: `toErrorView(error)`, tone `budget` (`cost/over-cap`, HTTP 429). Title: "Daily limit reached".
- Kill switch: tone `paused` (`cost/kill-switch`, HTTP 429). Title: "Service paused" (D-159). It stays on until an operator resets it.
- Message: the API's sentence, shown as sent.

### 3.8 Paused by operator

- Driven by: `toErrorView(error)`, tone `paused` (`freshness/paused`, HTTP 503; also `freshness/backend-unavailable`).
- Title: "Answering is paused". Message: the API's sentence.
- Busy (D-143): kind `request/rate-limited` has tone `paused` too, but the title "Ask the docs is busy". It comes from
  a limit of the backend plugin (429 with `Retry-After: 5`, D-139), a second gateway 500 (503, D-141), the API
  Gateway stage throttle (429), or any 429, 502, 503 or 504 whose JSON body has no `error` field. Message: the
  sentence sent, or "Ask the docs is busy. Try again in N seconds." from `Retry-After` (else "a few seconds").
  These 429s are not the daily cap.
- `ErrorView.index` adds the index line and warnings when the error body has `index`.

### 3.9 Backend error

- Driven by: `toErrorView(error)`, tone `broken`. Title: "Something went wrong".
- Message: the API's sentence. The backend plugin adds 2 of its own:
  - API unreachable or non-JSON (502): "Backstage could not reach Ask the docs. Try again in a few minutes."
  - No answer in 35 s (504): "Ask the docs did not answer in time. Try again."
- Tone `rejected` (`request/malformed`, `request/unsupported-media-type`, `request/disallowed-origin`, `retrieval/invalid-query`): title "Couldn't answer that". `request/forbidden` is tone `blocked` (section 3.11).

### 3.10 Client timeout and Stop

- Driven by: `toErrorView(error)`, tone `stopped`. Title: "Request stopped".
- Timeout: "No response after 35 seconds, so the request was stopped. The service may be busy — please try again."
- Stop: "Request cancelled."

### 3.11 Access refused (401 and 403)

- Driven by: `toErrorView(error)`, kind `not_allowed`, tone `blocked`.
- A 401 or 403 with no `{error: string}` body maps here (D-89). Backstage's own 401 body fits this case.
- The API's own 403 `request/forbidden` (mode `secret-header`, ADR-0020) also has tone `blocked` (`errorTone` in `@rag/chat-core` `src/types.ts`).
- Title: "Access refused".
- Message: "A proxy in front of the docs service refused this request. If you use Backstage, sign in
  again and retry. If it still fails, ask your Backstage administrators to check access to Ask the docs."

### 3.12 Feedback

- Thumbs up sends `up` at once. "Report a problem" opens "What went wrong?" ("Optional details..."), with "Submit" (`down`) and "Cancel".
- On success it shows "Thanks — reported". On failure it shows "Couldn't submit feedback. Please try again."

## 4. Keyboard and screen reader

Tab order in the open panel:

1. Close button.
2. Question field (focus lands here when the panel opens).
3. "Ask" (skipped while disabled), then "Stop" while a request runs.
4. Citation links, in number order.
5. Feedback buttons, or the report form fields.

Keys:

- Enter, Cmd+Enter and Ctrl+Enter submit. Shift+Enter adds a line. Enter during IME composition does not submit (`isSubmitKey`).
- Esc closes the panel. Focus returns to the Fab. A request in flight continues.
- Focus stays inside the panel while it is open (MUI `Drawer` focus trap).

Roles and labels:

- Fab: `aria-label="Ask the docs"`, `aria-expanded`, `aria-controls` set to the panel id.
- Close button: `aria-label="Close Ask the docs"`.
- Panel: `role="dialog"`, `aria-modal="true"`, `aria-labelledby` set to the title id.
- Result region: `aria-live="polite"`. It announces "Thinking…" and the result.
- Error box: `role="alert"`. Refusal, index warnings and feedback confirmation: `role="status"`.
- The citation number is read aloud, so "[1]" in the text maps to card 1.

Reduced motion: some readers set `prefers-reduced-motion: reduce` to avoid movement. For them, the Drawer opens with no slide
(`transitionDuration` 0) (proposed). No other part moves.

## 5. Full page

`RagPage` adds:

- A stable URL that people can share and bookmark. The host mounts it under `rootRouteRef`.
- A wider reading column. The chat column is capped near 720 px (proposed), centred in the content area.
- An optional sidebar item in `Root`, so people find the page from the navigation.

It does not add:

- A link to a specific question or answer. The URL does not hold a question.
- Shared state with the widget. Each copy holds its own conversation, in memory only (D-120).
- Stored history or a different set of states. Sections 3 and 4 apply as written.

## 6. Open points

1. The theme bridge meets 4.5:1 in the MUI v4 default light and dark themes (`test/ThemedRagChat.test.tsx`).
   Check the Backstage themes once in the host [VERIFY].
2. Cap and pause are not faults, but they use the red `error-*` box. Proposed: chat-ui sets
   `data-tone` from `ErrorView.tone`, and `budget` and `paused` use the `refusal-*` tokens.
3. Timeout race: the client stops waiting at 35 s, and the backend plugin also stops at 35 s.
   The client usually stops first, so the reader sees "Request stopped" and not the 504 sentence.
   Proposed: set `rag.timeoutMs` below 35 s, for example 30 s.
4. A browser network failure (`network_error`) shows the raw cause, for example "Failed to fetch".
   It needs wording written for the reader in `ragErrorMessage`.
5. "Thanks — reported" also shows after a thumbs-up, which reports nothing.
6. After "Stop", the Stop button unmounts and focus can drop. Proposed: move focus to the field.
7. Below 600 px, Backstage shows a bottom navigation bar [VERIFY]. A 24 px inset can put the Fab on it.
8. The host brief names `plugins/chat-assistant` and `ChatAssistantWidget`. This design uses
   the fixed names `@internal/plugin-rag` and `RagChatWidget` (D-90).
