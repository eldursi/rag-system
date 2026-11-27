# A modern frontend stack for the RAG chat UI (2026-11-25)

> **Closed: the recommendation does not apply. The host is Backstage 1.51.0 and the plugin keeps MUI v4.** This page is an archived record.

!!! warning "Owner decision, later on 2026-11-25: this page's recommendation does not apply"
    The owner's Backstage app is **1.51.0** on the **legacy** frontend system (`@backstage/app-defaults`),
    not 1.57.0 on the new system. The owner's goal is simplicity. Decision: keep the legacy plugin entry
    point and the MUI v4 widgets (the 1.51 host already loads MUI v4 through `core-components` 0.18.10).
    Pin the plugins to the 1.51.0 versions: `core-components` 0.18.10, `core-plugin-api` 1.12.6,
    `backend-plugin-api` 1.9.1 (release manifest `github.com/backstage/versions`, `v1/releases/1.51.0`).
    Move to BUI in 1 step when the host app moves to the new frontend system. No shadcn, no chat kit.
    The analysis below stays as the record for that later move.

- **Date:** 2026-11-25.
- **Commit:** `424c97e` on `feat/scale-and-context`.
- **Type:** proposal only. This page changes no code and adds no dependency.
- **Trigger:** on 2026-11-25 the owner asked why the UI uses an old library. The owner also asked why we did not look at shadcn/ui and the AI chat kits.
- **Target host (owner, 2026-11-25):** "the old backstage host is probably old but my setup should be new". So this page targets a **current** Backstage: the latest release, the new frontend system, and the new backend system. The host in `backstage-host-brief.md` is an old host. It is a secondary note here.
- **Method:** Chrome, own tab. Versions come from the npm registry (`registry.npmjs.org`) and the project sites on 2026-11-25. WebFetch was not used.
- **Builds on:** the stack review of 2026-11-25 (local file `.claude/reports/frontend-docs-and-stack-review-2026-11-25.md`, items S1-S3). This page does not repeat it.

## Short answer

1. **Target Backstage 1.57.0 with the new frontend system only.** Drop the legacy plugin API (`createPlugin`, `createRoutableExtension`). Keeping it is not free (section 5).
2. **Use Backstage UI (BUI) for the chat, in both surfaces.** Remove Material UI v4 and `@backstage/core-components`.
3. **Stay on React 18.** Backstage 1.57.0 supports React 18, not React 19.
4. **Do not put shadcn/ui inside Backstage today.** 2 hard blockers exist: React 19 and CSS cascade layer names.
5. **Do not add an AI chat kit.** Every kit assumes streaming or a chat runtime. Our contract forbids token streaming, and `@rag/chat-core` already does the runtime work.
6. **Copy good ideas from shadcn AI Elements, not its code.** Its Chat, Sources and Inline Citation patterns are a good design checklist.
7. **Upgrade the tools:** Vitest 5, jsdom 31, `eslint-plugin-react-hooks` 7 (React Compiler rules), Vite 8.3, `@backstage/frontend-test-utils` 1.0.

BUI is Backstage's own answer to shadcn. It is CSS-first, uses design tokens and cascade layers, and builds on React Aria. shadcn/ui now also offers a React Aria flavour. So the same primitives sit under both.

## 1. The host constraint

### The target host: current Backstage

| Fact | Value | Source |
|---|---|---|
| Latest Backstage release | 1.57.0 | https://backstage.io/docs/releases/v1.57.0 |
| New frontend system | Stable (1.0) since 1.57.0. Backstage recommends migrating apps and plugins. | https://backstage.io/docs/frontend-system/ |
| Frontend plugin API | `@backstage/frontend-plugin-api` 1.0.0, 2026-11-17. The `/alpha` entry point is removed; import from the main entry. | https://registry.npmjs.org/@backstage%2ffrontend-plugin-api, https://backstage.io/docs/releases/v1.57.0 |
| Extension types we need | `createFrontendPlugin`, `PageBlueprint`, `AppRootElementBlueprint`, `ApiBlueprint` exist in 1.0.0 | https://unpkg.com/@backstage/frontend-plugin-api@1.0.0/dist/index.d.ts |
| Utility APIs | Grouped in `coreApis`, for example `useApi(coreApis.config)`. Single refs such as `configApiRef` are deprecated. | https://backstage.io/docs/releases/v1.57.0 |
| Navigation | The framework owns browser history. Plugins navigate with `useAppNavigate` and `RouterLink`, not a router of their own. | https://backstage.io/docs/releases/v1.57.0 |
| Tests | `@backstage/frontend-test-utils` 1.0.0: `renderInTestApp`, `createExtensionTester`, `mockApis` | https://registry.npmjs.org/@backstage%2ffrontend-test-utils, https://backstage.io/docs/releases/v1.57.0 |
| React | Every current Backstage frontend package declares `react ^18.0.0` only. **React 19 is not supported.** | npm: `@backstage/ui@0.20.0`, `@backstage/frontend-plugin-api@1.0.0`, `@backstage/plugin-app-react@0.3.0`, `@backstage/frontend-defaults@0.5.8` (https://registry.npmjs.org/@backstage%2fui) |
| Node.js | 24 and 26 | https://backstage.io/docs/releases/v1.57.0 |
| TypeScript | 5.9 or later | https://backstage.io/docs/releases/v1.57.0 |
| Backend plugin API | `@backstage/backend-plugin-api` 1.12.0 (the repo pins 1.11.0) | https://registry.npmjs.org/@backstage%2fbackend-plugin-api |
| `@backstage/core-components` | Many exports now carry deprecation notices that point to BUI | https://backstage.io/docs/releases/v1.57.0 |

Our backend plugin already uses the new backend system (`createBackendPlugin`, `coreServices`). It needs only a version bump.

### Backstage UI (BUI) status

| Fact | Value | Source |
|---|---|---|
| Package | `@backstage/ui` 0.20.0, published 2026-11-17, Apache-2.0 | https://registry.npmjs.org/@backstage%2fui |
| Stability | 0.x. Pin an exact version; minor releases can break. | same |
| Built on | React Aria (`react-aria`, `react-aria-components`), vanilla CSS, CSS variables | https://ui.backstage.io/ |
| Default install | "installed by default on every instance of Backstage" | https://ui.backstage.io/ |
| Backstage position | 2 UI systems coexist. MUI is "Legacy"; BUI is "New" and focused on new work. | https://backstage.io/docs/conf/user-interface/ |
| Provider | In the new frontend system, `BUIProvider` "is wired automatically via `@backstage/plugin-app`" | https://ui.backstage.io/get-started/installation |
| Components we need | Button, ButtonIcon, TextAreaField, Card, Link, Alert, Dialog, Popover, Skeleton, Text, Flex, VisuallyHidden, Header | https://ui.backstage.io/ |
| Components it lacks | Drawer or Sheet, Markdown renderer, chat message list | https://ui.backstage.io/ |

### How a plugin must ship CSS (BUI rules)

The BUI installation page states these rules (https://ui.backstage.io/get-started/installation):

1. The **app** imports `@backstage/ui/css/styles.css` once, at its root.
2. A **plugin** must not import that file again: "Plugin developers should skip this step to avoid conflicts."
3. BUI puts its CSS in cascade layers, in this order: `tokens`, `base`, `components`, `theme`, `utilities`.
4. The `theme` layer is empty and belongs to the app. Styles outside any layer win over every BUI layer.
5. A standalone app (our dev harness) must render `BUIProvider` itself and, since 1.57.0, pass a `useNavigation` hook (https://backstage.io/docs/releases/v1.57.0).
6. Custom components should use BUI tokens as CSS variables, for example `var(--bui-bg-solid)` (https://ui.backstage.io/).

So our plugin ships 1 small CSS file. It holds only `rag-` prefixed classes, and it reads `--bui-*` tokens for colours. The host theme then styles the chat with no JS theme bridge.

### Secondary note: the old host and RHDH

The brief `.scratch/architecture-review-2026-11/backstage-host-brief.md` (2026-11-18) describes an older, self-hosted Backstage. It uses the legacy frontend system, React 18, MUI v4 and React Router 6. The owner now calls it old. It is not the target.

That brief names Red Hat Developer Hub (RHDH) only as a reference link to the RHDH Lightspeed chat docs. For RHDH compatibility, these facts apply:

- RHDH 2.1 is generally available. It is built on upstream Backstage 1.54.9 and "introduces a blueprint-based front-end system" (https://docs.redhat.com/en/documentation/red_hat_developer_hub/2.1/whats_new-red_hat_developer_hub_release_notes).
- RHDH loads frontend plugins as dynamic plugins through Scalprum. `@scalprum/react-core` is at 0.15.1 (https://registry.npmjs.org/@scalprum%2freact-core).
- The packaging CLI is `@red-hat-developer-hub/cli` 2.1.2. The older `@janus-idp/cli` is deprecated (https://registry.npmjs.org/@janus-idp%2fcli).
- Backstage 1.57.0 says "Dynamic frontend plugins can export a FrontendFeatureLoader" (https://backstage.io/docs/releases/v1.57.0).
- RHDH 2.1 trails 1.57.0 by 3 minor releases. A plugin built against `@backstage/frontend-plugin-api` 1.0.0 may need a compatible older pin for RHDH. `[VERIFY]` against RHDH's dynamic-plugin docs before any RHDH release.
- `[VERIFY]` the CSS isolation rules of RHDH dynamic plugins; I did not find a page on them.

## 2. shadcn/ui inside Backstage: what blocks it

### shadcn/ui today

| Fact | Value | Source |
|---|---|---|
| CLI | `shadcn` 4.23.0, 2026-10-27, MIT | https://registry.npmjs.org/shadcn |
| Styling | Tailwind CSS 4.3.5, 2026-11-06 | https://registry.npmjs.org/tailwindcss |
| Primitive choice | Base UI, React Aria or Radix, "across all eight styles" | https://ui.shadcn.com/docs/changelog |
| Chat components (June 2026) | Message, Bubble, Message Scroller, Marker, Attachment; Trace and Code Block added in October 2026 | https://ui.shadcn.com/docs/changelog |
| AI Elements (October 2026) | 21 patterns (Chat, Prompt Input, Sources, Inline Citation and others). "There is no package to install." | https://ui.shadcn.com/docs/ai-elements |
| Headless package | `@shadcn/react` 0.3.1 (2026-08-31), holds `MessageScroller` and `Questionnaire`; **peer `react >=19`** | https://registry.npmjs.org/@shadcn%2freact, https://ui.shadcn.com/docs/react/message-scroller |

### Blocker 1: React 19

The shadcn Chat pattern is built on Message Scroller (https://ui.shadcn.com/docs/ai-elements/base/chat). Message Scroller is a thin wrapper on `@shadcn/react`, which needs React 19 or later. Even the newest Backstage (1.57.0) accepts only React 18 (section 1). So the shadcn chat thread cannot run in a current Backstage.

Other shadcn components (Button, Card, Hover Card) do not need `@shadcn/react`. They still need Tailwind, which leads to blocker 2.

### Blocker 2: CSS cascade layer names

- Tailwind v4 writes its output into layers named `theme`, `base`, `components` and `utilities` (https://tailwindcss.com/docs/preflight).
- BUI uses layers named `tokens`, `base`, `components`, `theme` and `utilities` (https://ui.backstage.io/get-started/installation).
- Layers with the same name on one page merge into 1 layer. The first declaration on the page fixes the order.
- Result: Tailwind utilities and BUI utilities share 1 layer. Tailwind tokens land in the `theme` layer that BUI reserves for the app's brand overrides. The load order of 2 bundles then decides which rule wins.

Mitigations exist, and each one has a cost:

- **Prefix.** `@import "tailwindcss" prefix(tw);` renames classes and variables (https://tailwindcss.com/docs/styling-with-utility-classes). It does not rename the layers.
- **No Preflight.** Import only `theme.css` and `utilities.css`; Preflight is the global reset (https://tailwindcss.com/docs/preflight). This removes the worst leak.
- **Rename the layers.** Import each Tailwind file into a nested layer, for example `layer(rag.utilities)`. `[VERIFY]` that Tailwind 4.3 compiles this. I found no page that documents it.
- **Ship compiled CSS.** The host's Backstage CLI does not run Tailwind on a plugin in `node_modules`. The plugin must ship a built CSS file. `[VERIFY]` with the host build.
- **Portals.** Popovers, Hover Cards and Dialogs render at `document.body`. A scoping wrapper such as `.rag-root` does not reach them. Each portal needs a container prop or a global selector.
- **Shadow DOM.** It isolates CSS fully. It also cuts off the host's BUI theme, its fonts and its portals, so the chat no longer looks like Backstage. I do not recommend it.

### Verdict on shadcn

shadcn/ui is current, well kept (`shadcn-ui/ui`, 129,031 stars, pushed 2026-11-23, MIT; https://github.com/shadcn-ui/ui) and a good choice for a React 19 app with Tailwind. It is the wrong tool inside a current Backstage. The owner's goal is "nice components that follow React best practices". BUI meets that goal inside Backstage, with the host's own theme.

## 3. AI chat component kits

Our answer contract decides the fit. The full answer is graded by `AnswerPolicy.finalise` before the client sees it (AGENTS.md rule 5). Token streaming of the answer is not allowed; progress events are. Each answer carries numbered citations and the `related`, `index` and refusal fields of `contracts/query-response.contract.json`.

| Kit | Latest | Maintenance | Licence | Needs AI SDK or a streaming runtime? | Fit with our contract |
|---|---|---|---|---|---|
| **shadcn/ui AI Elements** (the new one) | in the `shadcn` registry; no package | Released October 2026 (https://ui.shadcn.com/docs/changelog) | MIT | Components: no. Docs and examples render "AI SDK message parts" (https://ui.shadcn.com/docs/ai-elements). Chat needs `@shadcn/react` (React 19). | Good design. Sources and Inline Citation match our citations. Blocked in Backstage by React 19 and Tailwind. |
| **Vercel AI SDK Elements** (`vercel/ai-elements`) | shadcn registry | "will be deprecated at the end of November 2026", replaced by shadcn AI Elements (https://github.com/vercel/ai-elements) | Apache-2.0 | Built around `ai` / `@ai-sdk/react` messages | Do not start on it; it is being retired this week. |
| **assistant-ui** (`@assistant-ui/react`) | 0.15.38, 2026-11-22 | Active: 13,406 stars, pushed 2026-11-25 (https://github.com/assistant-ui/assistant-ui) | MIT | No AI SDK needed. `ExternalStoreRuntime` renders "whatever you give it" (https://www.assistant-ui.com/docs/runtimes/custom/external-store). Runtime deps still install: `zustand`, `radix-ui`, `assistant-stream`, `assistant-cloud`, `zod` (https://registry.npmjs.org/@assistant-ui%2freact). | Works for a non-streaming answer, peer `react ^18 \|\| ^19`. It duplicates `@rag/chat-core` (state, cancel, turns). Its styled layer is shadcn and Tailwind. Adds more code than it removes (rule 11). |
| **prompt-kit** (`ibelick/prompt-kit`) | shadcn registry; no npm package | 3,161 stars, pushed 2026-09-28 (https://github.com/ibelick/prompt-kit) | MIT | Install shadcn first; the site and examples use `ai` and `@ai-sdk/react` | Tailwind, so blocker 2. |
| **shadcn-chatbot-kit** (`Blazity/shadcn-chatbot-kit`) | shadcn registry | 806 stars, last push 2026-02-26 (https://github.com/Blazity/shadcn-chatbot-kit) | MIT | Its README example uses `useChat` from the AI SDK | Slow upkeep and streaming-first. |
| **LlamaIndex chat-ui** (`@llamaindex/chat-ui`) | 0.6.1, 2025-08-28 | No release for 15 months (https://registry.npmjs.org/@llamaindex%2fchat-ui) | MIT | Pulls CodeMirror and a PDF viewer | Stale and heavy. |
| **"chatcn"** (ambiguous) | see below | see below | see below | see below | No candidate fits. |

"chatcn" has no clear owner. The candidates are:

- `leonickson1/chatcn`: 107 stars, MIT, pushed 2026-04-03. It is a messaging kit (reactions, read receipts, voice), not an AI chat kit (https://github.com/leonickson1/chatcn).
- `sankalpaacharya/chatcn`: 38 stars, no licence file, pushed 2026-06-06. Shadcn components for AI chat (https://github.com/sankalpaacharya/chatcn). With no licence, we must not copy it.
- npm `chat-cn` 0.0.1 is a placeholder: "Placeholder for chatcn — coming soon" (https://registry.npmjs.org/chat-cn).
- Most likely the owner means shadcn/ui's own chat components and AI Elements. This is open question Q3.

Accessibility: BUI and shadcn's React Aria flavour both build on React Aria, which handles focus, keyboard and ARIA roles. The kits above add no accessibility that `eslint-plugin-jsx-a11y` and React Aria do not already give us.

## 4. Supporting libraries

| Area | Repo today | Current | Proposal | Source |
|---|---|---|---|---|
| React | 18.3.1 | 19.3.1 (2026-10-14) | **Stay on 18.3.1.** Backstage 1.57.0 needs 18. | https://registry.npmjs.org/react |
| Data fetching | own `RagClient` and hooks | `@tanstack/react-query` 5.108.4 | **Do not add.** 2 POST calls, no cache need. Our hooks already handle timeout, cancel and turns. | https://registry.npmjs.org/@tanstack%2freact-query |
| Markdown | `react-markdown` 10.1.0 | 10.1.0 (still latest) | Keep. `streamdown` 2.8.1 is built for streaming, which we do not do. | https://registry.npmjs.org/react-markdown, https://registry.npmjs.org/streamdown |
| Test runner | Vitest 2.1.9 | Vitest 5.1.1 (needs Vite >= 6.4, Node 22.12 or 24+) | Upgrade. | https://registry.npmjs.org/vitest |
| Backstage test helpers | hand-written fakes (`test/backstage-fakes.tsx`) | `@backstage/frontend-test-utils` 1.0.0 | Add for the plugin tests. | https://registry.npmjs.org/@backstage%2ffrontend-test-utils |
| DOM for tests | jsdom 25 and 30 | jsdom 31.0.1 | Upgrade, 1 version everywhere. | https://registry.npmjs.org/jsdom |
| Testing Library | react 16.3.x, jest-dom 7, user-event 14.6 | react 16.3.3, jest-dom 8.0.0, user-event 14.6.13 | Upgrade jest-dom to 8. | https://registry.npmjs.org/@testing-library%2fjest-dom |
| React lint | `eslint-plugin-react-hooks` 5.2 | 7.1.1 (React Compiler rules) | Upgrade. This is the concrete "React best practices" check. | https://registry.npmjs.org/eslint-plugin-react-hooks |
| ESLint | 9.39 | 10.15.0 | **Stay on 9.** `eslint-plugin-jsx-a11y` 6.10.2 accepts ESLint up to `^9` only. | https://registry.npmjs.org/eslint-plugin-jsx-a11y |
| TypeScript | 5.5 to 5.9.3 | 7.0.2 | **Use 5.9.3 everywhere.** `typescript-eslint` 8.74.0 needs `<6.1.0`; Backstage needs 5.9+. | https://registry.npmjs.org/typescript-eslint, https://backstage.io/docs/releases/v1.57.0 |
| Build, standalone | Vite 8.1.5, plugin-react 6.0.4 | Vite 8.3.8, plugin-react 6.3.0 | Upgrade. | https://registry.npmjs.org/vite |
| Build, libraries | `tsc` | - | Keep. | - |

## 5. Options

All 3 options use the new frontend system for the plugin. The options differ only in the UI library.

**Why drop the legacy plugin API.** Keeping it means:

- a second plugin entry (`plugin.ts`, 55 lines, and `routes.ts`) and its tests,
- the `@backstage/core-plugin-api` dependency and its deprecated single API refs,
- 2 install guides in the README.

Backstage has adapters that convert legacy plugins into the new system (`@backstage/core-compat-api`), not the reverse. So it is not nearly free, and the owner's setup is new. Drop it.

### Option A: Backstage UI in both surfaces (recommended)

`@rag/chat-ui` renders with BUI components and BUI tokens. The plugin is a new-frontend-system plugin: `PageBlueprint` for the page, `AppRootElementBlueprint` for the floating widget, and `ApiBlueprint` for the RAG client. The standalone harness renders the same `<RagChat>`.

- **Pros:**
  - It is Backstage's own direction for new work. It is "installed by default" in every Backstage app.
  - The host theme styles the chat with no JS bridge. Dark mode follows `data-theme-mode`.
  - `BUIProvider` comes with the new frontend app; the plugin needs no provider code.
  - React Aria gives keyboard, focus and screen-reader support.
  - No Tailwind, so no layer clash. No new framework (rule 11).
- **Cons:**
  - BUI is 0.x. We must pin it exactly and read its changelog at each upgrade.
  - BUI has no Drawer and no chat list. We keep our own message list and Markdown.
  - It does not look like a shadcn demo. It looks like Backstage.
- **Risk:** low to medium. The BUI version in the owner's app must be compatible with our pin (Q1).
- **Effort:** about 4 to 5 days in 6 slices.
- **Deletes:**
  - `@material-ui/core`, `@material-ui/icons`, `@material-ui/lab` (an alpha release) from the plugin.
  - `@backstage/core-components` and `@backstage/core-plugin-api` from the plugin.
  - `ThemedRagChat.tsx` (56 lines) and its test (63 lines), the MUI theme bridge.
  - The legacy `plugin.ts` (55 lines) and `routes.ts` (11 lines).
  - `test/backstage-fakes.tsx` (65 lines), replaced by `mockApis` from `@backstage/frontend-test-utils`.
  - Most colour and layout rules of `rag-chat-ui/src/styles.css` (415 lines). Estimate: 250 to 300 lines go. `[VERIFY]` after slice 3.
  - The MUI v4 reason for the plugin's isolated pnpm root (`pnpm-workspace.yaml` lines 1-3). The `file:` reason stays.

### Option B: shadcn/ui and Tailwind, scoped, with shadcn AI Elements

The chat uses shadcn components and the shadcn Chat, Sources and Inline Citation patterns, copied into `@rag/chat-ui`.

- **Pros:** the look the owner has seen. Ready patterns for citations. Large community.
- **Cons:**
  - Blocked in Backstage by React 19 (`@shadcn/react`).
  - Tailwind layer names collide with BUI layers, and every current Backstage page uses BUI (section 2).
  - Portals escape any scoping wrapper.
  - Adds Tailwind, `tw-animate-css` 1.4.0, `tailwind-merge` 3.7.1, `class-variance-authority` 0.7.1, `lucide-react` 1.80.0 and a primitive library (https://registry.npmjs.org/tailwind-merge).
  - 2 visual systems in 1 Backstage page.
- **Risk:** high. It works only with a fork of Message Scroller for React 18, a layer workaround that is `[VERIFY]`, and per-portal fixes.
- **Effort:** about 7 to 9 days, plus host build tests.
- **Deletes:** MUI v4 and the theme bridge, like A. It adds more code than it deletes (rule 11 fails).

### Option C: hybrid, shared headless core, BUI in Backstage, shadcn in standalone

`@rag/chat-core` stays the headless core. The plugin renders BUI. The standalone app moves to React 19 and renders shadcn AI Elements.

- **Pros:** each surface uses the best kit for its host. Shows shadcn to the owner in the standalone app.
- **Cons:**
  - 2 UI implementations of 1 chat. Every display change lands twice. This breaks "one component for both surfaces" (`frontend/AGENTS.md`).
  - The standalone app is a local dev harness only (D-51), so the second UI has no users.
- **Risk:** medium. Drift between 2 UIs.
- **Effort:** A plus 3 to 4 days.
- **Deletes:** as A, but adds a second UI package.

C becomes right only if the owner wants a hosted chat outside Backstage (Q4).

## 6. Recommendation

**Option A.** It is the only option that is current, runs in a current Backstage, and removes more code than it adds.

The reasons, in order:

1. Backstage 1.57.0 runs React 18. shadcn's chat thread needs React 19.
2. Backstage marks MUI as legacy and BUI as the system for new work. The new frontend app wires BUI for us.
3. Tailwind and BUI declare the same layer names, so shadcn styles cannot coexist cleanly with BUI pages.
4. No AI chat kit fits a graded, non-streaming answer better than our own `@rag/chat-core`.
5. BUI and shadcn share React Aria. If Backstage adopts React 19 later, a move to shadcn's React Aria flavour stays possible.

### Packages to add and remove

Pin exact versions in the plugin (it ships to another repo). Ranges are fine in the workspace dev dependencies.

| Package | Where | Change |
|---|---|---|
| `@backstage/ui` | `@rag/chat-ui` (peer and dev), plugin (dependency), standalone (dependency) | **add** `0.20.0` (exact) |
| `@backstage/frontend-plugin-api` | plugin | **add** `1.0.0` |
| `@backstage/frontend-test-utils` | plugin (dev) | **add** `1.0.0` |
| `@backstage/core-plugin-api` | plugin | **remove** (`^1.12.8`; legacy API) |
| `@backstage/core-components` | plugin | **remove** (`^0.18.12`; replace Page and Header with BUI) |
| `@material-ui/core` | plugin | **remove** (`^4.12.4`, deprecated on npm) |
| `@material-ui/icons` | plugin | **remove** (`^4.11.3`) |
| `@material-ui/lab` | plugin | **remove** (`4.0.0-alpha.61`) |
| `react-router-dom` peer | plugin | **remove**, if no file imports it after slice 5 (the framework owns navigation since 1.57.0) `[VERIFY]` |
| `react`, `react-dom` peer | plugin | change `^17.0.0 \|\| ^18.0.0` to `^18.0.0` |
| `react`, `react-dom` peer | `@rag/chat-core`, `@rag/chat-ui` | change `^18.2.0 \|\| ^19.0.0` to `^18.2.0` (no React 19 test exists; BUI peer is `^18`) |
| `@backstage/backend-plugin-api` | backend plugin | `1.11.0` to `1.12.0` |
| `engines.node` | frontend root | `>=20` to `^24.15.0 \|\| ^26.13.0` (Backstage 1.57.0 rule) |
| `vitest` | all 5 packages | `^2.1.9` to `^5.1.1` |
| `jsdom` | chat-ui, plugin | `^25` / `^30` to `^31.0.1` |
| `@testing-library/jest-dom` | chat-ui | `^7.0.0` to `^8.0.0` |
| `@testing-library/user-event` | chat-ui, plugin | to `^14.6.13` |
| `eslint-plugin-react-hooks` | frontend root | `^5.2.0` to `^7.1.1` |
| `typescript` | all | `5.9.3` everywhere |
| `vite`, `@vitejs/plugin-react` | standalone | `^8.3.8`, `^6.3.0` |

Not added: `tailwindcss`, `shadcn`, `@shadcn/react`, any AI chat kit, `ai`, `@tanstack/react-query`.

### Slice plan

Each slice is thin, testable alone, and ends with the frontend line and `pnpm run backstage:check` green.

1. **Tooling first.** Vitest 5, jsdom 31, jest-dom 8, user-event, TypeScript 5.9.3, Vite 8.3, Node engines. No UI change. Done when: all frontend tests pass on the new versions, with test counts recorded.
2. **React lint.** `eslint-plugin-react-hooks` 7 with its recommended config. Fix the findings. Done when: `pnpm run lint` exits 0 with `--max-warnings 0`.
3. **Chat body on BUI.** In `@rag/chat-ui`, replace raw buttons, the textarea and alert boxes with BUI `Button`, `ButtonIcon`, `TextAreaField`, `Alert`, `Card`, `Link`. Colours read `--bui-*` tokens. The standalone app imports `@backstage/ui/css/styles.css` and renders `BUIProvider` with a `useNavigation` hook. Done when: `RagChat.test.tsx` passes with the same test names, and jsx-a11y finds no new issue.
4. **Citations and refusal.** Rebuild `CitationCard` and the refusal surface with BUI. Use shadcn AI Elements "Sources" and "Inline Citation" as a design checklist only. D-119 stays: number and title as a link, nothing else. Done when: `answer-view.test.ts` and `RagChat.test.tsx` pass unchanged.
5. **Plugin on the new frontend system.** Replace `plugin.ts` and `routes.ts` with `createFrontendPlugin({ pluginId: 'rag', extensions: [...] })`. Use `PageBlueprint` for `RagPage`, `AppRootElementBlueprint` for `RagChatWidget`, and `ApiBlueprint` for the RAG client. Read config, discovery and fetch through `coreApis` (`[VERIFY]` the exact member names in 1.0.0). Export the plugin as the default export of the main entry, not from an `./alpha` subpath: the new system is now the primary API, and 1.57.0 removed the framework's own `/alpha` entry (https://backstage.io/docs/releases/v1.57.0). `[VERIFY]` the default-export rule for app feature discovery in the plugin migration guide. Replace `Fab` and `Drawer` with BUI `ButtonIcon` and a BUI `Dialog` or a fixed panel. Done when: `createExtensionTester` tests render the page and the widget, and the plugin passes the portability check.
6. **Delete the legacy code.** Remove `ThemedRagChat`, `backstage-fakes.tsx`, the 3 MUI packages, `core-components` and `core-plugin-api`. Rewrite the README install guide for a new-frontend-system app (`packages/app` feature discovery). Done when: a test proves the tarball imports no `@material-ui` and no `@backstage/core-plugin-api`, and `mkdocs build --strict` exits 0.

After slice 6, record a decision-log entry and an ADR note (the plugin targets the new frontend system only). Update `frontend/AGENTS.md` and `frontend/docs/why-the-frontend-is-shaped-this-way.md` (its "shadcn" section).

## 7. Open questions for the owner

1. **Q1. Which Backstage release will your new app start on, and which `@backstage/ui` version does its lock file hold?** This page assumes 1.57.0 and BUI 0.20.0.
2. **Q2. Is the old host (`backstage-host-brief.md`) still a target at all?** If yes, the plugin needs a legacy entry too, and that is a cost (section 5). This page assumes no.
3. **Q3. By "chat-cn" or "chatcn", did you mean shadcn/ui's chat components and AI Elements?** If you meant a specific other kit, please give its link.
4. **Q4. Do you want a hosted chat outside Backstage?** If yes, Option C (shadcn on React 19 there) becomes worth its cost. If no, the standalone app stays a dev harness.
5. **Q5. Is RHDH a planned host?** If yes, the plugin also needs dynamic-plugin packaging and a Backstage pin that RHDH supports (RHDH 2.1 is on 1.54.9).
6. **Q6. Do you accept "looks like Backstage" over "looks like a shadcn demo"?** Option A follows the host's theme by design.

## Sources

All opened in Chrome on 2026-11-25.

- Backstage 1.57.0 release notes: https://backstage.io/docs/releases/v1.57.0
- Backstage frontend system status: https://backstage.io/docs/frontend-system/
- Backstage UI systems and theming: https://backstage.io/docs/conf/user-interface/
- Backstage UI home and components: https://ui.backstage.io/
- Backstage UI installation and CSS rules: https://ui.backstage.io/get-started/installation
- Frontend plugin API types: https://unpkg.com/@backstage/frontend-plugin-api@1.0.0/dist/index.d.ts
- App plugin blueprints: https://unpkg.com/@backstage/plugin-app-react@0.3.0/dist/index.d.ts
- RHDH 2.1 release notes: https://docs.redhat.com/en/documentation/red_hat_developer_hub/2.1/whats_new-red_hat_developer_hub_release_notes
- shadcn/ui changelog: https://ui.shadcn.com/docs/changelog
- shadcn/ui AI Elements: https://ui.shadcn.com/docs/ai-elements
- shadcn/ui Chat pattern: https://ui.shadcn.com/docs/ai-elements/base/chat
- shadcn/ui Inline Citation pattern: https://ui.shadcn.com/docs/ai-elements/base/inline-citation
- shadcn/ui Message Scroller: https://ui.shadcn.com/docs/react/message-scroller
- Tailwind Preflight and layers: https://tailwindcss.com/docs/preflight
- Tailwind prefix option: https://tailwindcss.com/docs/styling-with-utility-classes
- assistant-ui ExternalStoreRuntime: https://www.assistant-ui.com/docs/runtimes/custom/external-store
- GitHub repositories: https://github.com/vercel/ai-elements, https://github.com/assistant-ui/assistant-ui, https://github.com/ibelick/prompt-kit, https://github.com/Blazity/shadcn-chatbot-kit, https://github.com/leonickson1/chatcn, https://github.com/sankalpaacharya/chatcn
- npm registry (versions, dates, licences, peers): https://registry.npmjs.org/ for each package named above.
