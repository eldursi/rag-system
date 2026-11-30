# Confluence sample pages (dev only)

10 invented Confluence pages for the fictional Meridian company, in 2 spaces (`ENG`, `OPS`). They test how
the Bedrock default parser reads Confluence `export_view` HTML (D-126) before any real space is synced.

The page bodies are hand-written in the style of `export_view`. They were not captured from a live
Confluence site, so they prove our pipeline and Bedrock's parsing, not Confluence's exact output.

## Files

- `pages.json`: the page list (space, id, title, version, date, `deprecated` label) and the Confluence
  feature each page tests.
- `bodies/<id>.html`: the page body, as `body.export_view.value` would hold it.
- `corpus/<SPACE>/<id>.html` and `.html.metadata.json`: generated. Do not edit them by hand.

## Regenerate

`scripts/gen_confluence_samples.py` runs each page through the real exporter: `read_page`, the adapter
and the engine. So the files in `corpus/` are the bytes a real sync writes.

```bash
python3 scripts/gen_confluence_samples.py           # rewrite corpus/
python3 scripts/gen_confluence_samples.py --check   # exit 1 when corpus/ is stale
```

`ingestion/tests/test_confluence_samples.py` fails when `corpus/` differs from what the generator writes, or a page loses its feature.
`tests/evaluation-set-corpus.test.ts` checks the Confluence cases in `eval/evaluation_set.json` (ids `c1` to
`c13`, `r3`) against these pages.

## Load into dev

The CDK seed loads only `sample-corpus/` (`SeedCorpus`, pinned by `tests/architecture/wiring.architecture.test.ts`).
Load these pages by hand:

1. Copy them under the Confluence prefix:
   `aws s3 sync sample-confluence/corpus/ s3://<corpus bucket>/confluence/ --region eu-west-1`
2. Start 1 ingestion job on the Confluence data source:
   `aws bedrock-agent start-ingestion-job --knowledge-base-id <kb id> --data-source-id <confluence data source id> --region eu-west-1`

Remove them before you configure a real Confluence space in dev. The exporter does not track these
keys in its sync state, so it never puts a removal marker on them:
`aws s3 rm s3://<corpus bucket>/confluence/ --recursive --exclude "*" --include "ENG/98*" --include "OPS/99*"`
