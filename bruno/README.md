# Bruno collection: rag-system query API

1. Install [Bruno](https://www.usebruno.com/).
2. In Bruno, choose Open Collection and select the `bruno/rag-system` folder.
3. Pick the environment in the top right: `dev` (the live dev endpoint) or `template`.
   For another AWS account, copy `environments/template.bru` and set `baseUrl` to that account's
   `QueryApiEndpoint` stack output. Keep the trailing slash.
4. Run requests one by one, or run the whole folder. Run `Query - grounded question` before
   `Feedback - thumbs up`: it captures the `traceId` that the feedback request sends.

Cost: each query request that has an idempotency key spends 1 of the 10 daily questions
(org-wide cap). Requests 1, 2 and 3 spend 3 questions. Request 4 is rejected before the cost guard and
spends none. A fresh `idempotencyKey` is generated on each run.

`Query console (dev only)` calls `GET /`. The production API does not serve it (D-51 amendment).
