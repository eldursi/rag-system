# 95 — Bring the slides and Q&A prep to the glossary terms

Status: ready-for-human
Blocked by: the owner commits the current slide edits first
Plan row: none (owner decisions D-212 to D-218, 2026-11-30)
Spec: ../spec.md

## Problem
`presentation/slidev/slides.md`, `presentation/slidev/README.md` and `presentation/qa-prep.md` use about 91
avoided words (sweep 2026-11-30): golden set, watermark, vector store, kill switch, urgent withdrawal pause,
operator pause, source owner, lease, hold, proxy, adapter, fails closed, fail open, MCP server, audit log.

## Approach
Use the replacement table in ticket 87. Keep each slide's title style and length (memory: slide phrasing).
Keep text that quotes old behaviour as history. Use `GLOSSARY.md` _Avoid_ entries only in the meaning they name.

## Done when
- [ ] The sweep script in ticket 87 finds 0 avoided words in `presentation/`, or each hit left has a reason.
- [ ] The deck builds (`presentation/slidev/README.md`).

## Comments
