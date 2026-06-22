# Service Catalog

**Status:** Internal · **Owner:** Architecture Guild

## Services
- **checkout-api** — owned by **Team Payments**. Depends on **payments-db** and **auth-service**.
  Repo: `payments/checkout-api`. Serves route `/api/payments`.
- **ledger-service** — owned by **Team Finance**. Depends on **payments-db**.
- **auth-service** — owned by **Team Identity**. Issues and validates JWTs.

## Feature flags
- **new_checkout_flag** — enables the redesigned checkout flow. Owned by **Team Payments**.
  Currently rolled out to **25%** of production traffic.
