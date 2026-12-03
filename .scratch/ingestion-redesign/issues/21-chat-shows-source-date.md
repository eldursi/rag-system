# 21 - The chat shows the last-updated date of each source

Status: ready-for-agent
Blocked by: none (the API already sends the field; GitLab documents get it from ticket 10)
Spec: ../research-gitlab-file-date.md; owner request 2026-12-03

## What to build
Each citation in the API answer already carries `modifiedAt` (epoch seconds) when the source has a date
(`src/modules/answering/answer-policy.ts`). The Backstage chat (`frontend/packages/backstage-plugin-rag`)
does not show it. Show it beside each source link, for example "updated 20 Nov 2026". No date: show nothing.
- Parse `modifiedAt` in the client as an optional number; reject a wrong type as the client does for other fields.
- Format the date in the user's locale, date only.
- Add `modifiedAt` to the citation shape in `contracts/query-response.contract.json` if citations are listed there; else note where the shape is pinned.

## Done when
- [ ] Tests: a citation with `modifiedAt` shows the date; one without shows no date; a non-number is rejected.
- [ ] Frontend checks: `cd frontend && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run pack:check`.
- [ ] Green checkpoint with test counts.

## Comments
