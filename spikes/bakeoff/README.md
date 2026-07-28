# Bake-off spike (Ticket #2 - the hinge)

Throwaway spike that decides the foundation-model mode, router scope, and cost posture
(ADR-0002/0004/0006). **No CDK, not part of `src/`** - delete after the decision is locked.

> Run **Step 0 first** (`docs/STEP0_CONSOLE_GATE.md`). This spike needs a Managed KB that
   > already exists with a managed vector store, model access enabled, and the verified
   > agentic runtime API shape. Local AWS CLI `2.35.9` did not expose
   > `agentic-retrieve-stream` on 2026-06-22, so this is still blocked until Step 0 proves the
   > target SDK/API shape. Per ADR-0001 nothing downstream is built until this is green.

## POC quickstart (synthetic corpus already provided)

For a quick proof-of-concept a ready-made synthetic set ships in this folder, so you can skip
steps 1–2 of the full procedure below:
- `sample_docs/` - 5 short synthetic internal docs.
- `questions.json` - **8** questions with known-good answers (2 factual, 3 exact-identifier,
  1 multi-hop, 2 refusal; **no `live`** - there is no Jira tier yet). This is a deliberate POC
  subset, **not** the full 20-question / 5-category golden set described below and in
  `SCORING.md` (that is decision D2, built on the real corpus later).
- `CONFIGS` in `bakeoff.py` is trimmed to **simple + MANAGED** (= 16 calls). Uncomment the
  CUSTOM rows for the full FM bake-off.

Then: `aws s3 sync sample_docs/ s3://YOUR-BUCKET/rag-poc/`, point a Managed KB at it, set
`KNOWLEDGE_BASE_ID` in `bakeoff.py`, and run. The `.venv` here already has boto3 installed.

> **Model access - no pre-enable step (page retired Oct 2025).** Serverless foundation models
> (incl. the KB's embedding model) are **auto-enabled on first invocation** in all commercial
> regions, and Knowledge Bases are explicitly covered - so the embedding model enables itself
> when the sync runs. The old "Bedrock → Model access → enable" step no longer exists.
> Two things still apply: (1) **Anthropic models need a one-time use-case form** before first
> use (console playground → pick an Anthropic model, or via API). This is *definitely* required
> for the full bake-off's **CUSTOM Anthropic ARN** rows; for the MANAGED-only POC the backing
> model is AWS-managed/undocumented, so submitting the form once is cheap insurance against a
> first-call failure rather than a confirmed requirement. (2) access is now governed by
> **IAM / SCP**, so a denial means something is explicitly *blocking* the model, not a missing
> toggle. Either way, confirm the data-source sync job reaches **Complete** (not just
> "started") before running the script.
> Ref: https://aws.amazon.com/about-aws/whats-new/2025/10/amazon-bedrock-automatic-enablement-serverless-foundation-models/

> **Scoring is not apples-to-apples across the two configs - score them differently.**
> `run_simple` returns the **top retrieved passage** (raw evidence), while `MANAGED` returns a
> **synthesised answer**. So:
> - `simple` rows: judge *"did it retrieve the right evidence?"* - not "is this a clean answer."
> - `MANAGED` rows: judge *"is the answer correct?"* against `expected`.
> - **Refusal rows (R01/R02): only `MANAGED` can earn a 1.** `simple` cannot refuse - it always
>   hands back some passage - so it will (correctly) score 0 there. That is a *finding* (the
>   simple lane can't do grounded refusal; grounding lives on the agentic path per ADR-0008),
>   not a scoring error to fix.

## Steps (full procedure, for the real corpus)

1. **Create the KB + ingest a sample** (console, during Step 0): create a Managed KB with a
   managed vector store, add an S3 data source pointing at a representative real-doc sample,
   and sync it. Note the KB id.
2. **Build the golden set:** `cp questions.example.json questions.json` and replace the **20**
   template questions with real questions and known-good answers, spread across the categories
   (`factual`, `exact-identifier`, `multi-hop`, `refusal`, `live`). This seed becomes D2's
   golden-set starting point. **Needs a named owner** (prereq in `docs/03`). Use
   `SCORING.md` for the scoring rubric.
3. **Fill the CONFIG block** in `bakeoff.py` from your Step-0 findings: `KNOWLEDGE_BASE_ID`
   and the two `*_MODEL_ARN`s (mind the `eu.` inference profile). CUSTOM token cost is **not**
   computed from the stream (it doesn't expose token usage) - reconcile it in Cost Explorer.
4. **Run:** `pip install -r requirements.txt && export AWS_REGION=eu-west-1 && python bakeoff.py run`
   → writes `results.csv` (one row per question × config).
5. **Score:** fill the `score` column in `results.csv` (1 = correct, 0.5 = partial, 0 = wrong)
   by comparing `answer` vs `expected` using `SCORING.md`. Accuracy is human-judged; the
   script can't grade.
6. **Summarise:** `python bakeoff.py summarise` → per-config accuracy, avg $/query, latency,
   and a projected $/mo at the documented 11k-query volume.

## The decision it produces

- **FM mode:** cheapest config that clears the accuracy bar (ADR-0004). Expectation from the
  docs: `MANAGED` (~$66/mo) unless accuracy forces `CUSTOM`; `CUSTOM`+Sonnet (~$748/mo) breaks
  the £600 budget once storage/Guardrails/infra/FX are added.
- **Router scope:** whether the cheap **simple lane** is worth it (a real cost lever only on
  `CUSTOM`; just latency on `MANAGED`).
- **Go/no-go** on the managed core, and the **daily cap** number for ADR-0007.

Record the outcome back into `docs/03_build_plan.md` and the relevant ADRs (Step 2 of the
execution order).

## API shapes - verified against the SDK (2026-06-22)

The `AgenticRetrieveStream` request/response shapes in `bakeoff.py` were verified by
introspecting the real service model in **botocore 1.43.34**: the operation exists, and
`messages[].content.text`, `retrievers[].configuration.knowledgeBase.knowledgeBaseId`,
`agenticRetrieveConfiguration.{maxAgentIteration,foundationModelType,foundationModelConfiguration…}`,
and the output `stream` members (`responseEvent.text`, `result.generatedResponse.{answer,citations}`,
`traceEvent.attributes.actions`) all match what the script builds/reads.

Remaining unknowns are **runtime-only** and surface on the first live run (the script reports
any error per row): IAM permissions, accepted enum values (e.g. `foundationModelType=MANAGED`),
and the exact `traceEvent.attributes.step` strings used by the underlying-retrieve count
heuristic (non-critical - it is floored at 2).
