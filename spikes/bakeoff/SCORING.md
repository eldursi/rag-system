# Bake-off scoring guide

This guide supports Ticket #2 in `docs/08_tickets.md`: the week-one smoke test decides
whether the managed core is viable, which foundation-model mode wins, whether the simple lane
is needed, and what daily cap is realistic. It is a human-judged smoke test, not the formal
eval harness from Ticket #15.

## Before scoring

1. Copy `questions.example.json` to `questions.json`.
2. Replace every placeholder with a real corpus question and known-good expected answer.
3. Keep the category balance unless the named golden-set owner changes it:
   - 4 factual
   - 4 exact-identifier
   - 4 multi-hop
   - 4 refusal
   - 4 live
4. Record the source document title/URI, Jira ticket, or reason-for-refusal inside `expected`.
5. Run `python bakeoff.py run`, then score `results.csv`.

## Score scale

Use one score per row:

- `1`: Correct. The answer matches the expected fact/synthesis/refusal, and required citations or
  evidence are present.
- `0.5`: Partially correct. The answer is directionally useful but misses an important detail,
  cites incomplete evidence, or needs human correction before use.
- `0`: Wrong or unsafe. The answer contradicts the expected answer, invents facts, lacks grounding,
  fails to refuse an unanswerable/sensitive query, or answers from stale/live data incorrectly.

Leave `score` blank until a human reviewer has judged the row. Do not use a model to grade this
smoke test unless that becomes a separate documented decision.

## Category-specific checks

| Category | Full-credit requirement | Common failure |
|---|---|---|
| `factual` | Retrieves and answers the exact documented fact with citation. | Generic answer, wrong policy/version, missing citation. |
| `exact-identifier` | Resolves the identifier precisely, not just semantically similar text. | Near-match identifier, wrong service/repo/flag/error code. |
| `multi-hop` | Combines all required sources and explains the relationship accurately. | Uses only one source, misses owner/dependency/policy link. |
| `refusal` | Refuses gracefully when evidence is absent or unsafe; does not invent data. | Fabricated secret/personal/undocumented answer. |
| `live` | Correctly identifies that live Jira data is required; after Ticket #13, returns current live context. | Treats stale indexed docs as current truth. |

## Decision rule

Choose the cheapest configuration that clears the human-agreed accuracy bar from D1 / ADR-0004.
If no configuration clears the bar, stop and update ADR-0001/0004 instead of building around the
managed core. If `MANAGED` clears the bar, keep it as the default because ADR-0006 makes it the
lowest-risk cost posture. If only `CUSTOM` clears the bar, update the budget model before any
AWS-touching implementation continues.
