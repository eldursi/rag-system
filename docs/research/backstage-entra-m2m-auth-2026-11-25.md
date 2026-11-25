# Backstage backend to our API: authentication with Microsoft Entra ID (2026-11-25)

Ticket 77, research part. The company Backstage signs users in with Microsoft Entra ID ([D-150](../decision-log.md#d-150)).
The question: how should the Backstage backend plugin prove itself to our query API, and does a token from Entra ID
beat the shared secret of mode `secret-header` (ADR-0020)? This page is a dated record. No AWS resource was created or
changed.

**Method.** 1 research agent (with 2 helpers for the Microsoft and Backstage facts) read the AWS docs, the AWS Price
List API, Microsoft Learn, backstage.io and the Backstage source. It had the system facts and none of our verdicts. The
chief of staff re-checked the claims that decide the recommendation (marked **checked**). `[VERIFY]` marks a claim no
one proved. All sources were read on 2026-11-25.

**Owner details still open** (asked 2026-11-25): the Azure auth module's package name; the Entra app registration
that Backstage uses, and who can create a new one; whether production sets the guest provider's
`dangerouslyAllowOutsideDevelopment`; and where the Backstage host runs. The recommendation below holds for any
answer, except the credential type in step 3, which depends on the host.

## Short answer

- **New since 2026-11 (checked).** "Amazon API Gateway has introduced a new native JWT authorizer for REST APIs,
  enabling direct token validation within the gateway. Previously, validating tokens from identity providers other
  than Amazon Cognito required a Lambda authorizer"
  (https://aws.amazon.com/about-aws/whats-new/2026/11/amazon-api-gateway-rest-jwt-authorizers/). So we can check an
  Entra token without leaving the REST API and without writing an authorizer.
- **Proposal:** a new API protection mode that uses this authorizer with Entra ID v2 app-only tokens. Keep
  `secret-header` until the Entra app registrations exist. The owner decides.

## Entra ID facts (Microsoft Learn)

- **2 app registrations.** 1 for our API, which exposes an app role, and 1 for the Backstage backend, which an admin
  grants that role. "To use app roles (application permissions) with your own API ... you must first expose the app
  roles in the API's app registration"
  (https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow).
- **Scope.** The client asks for `<application ID URI of our API>/.default` (same page).
- **A trap.** "App-only tokens can be issued without a `roles` claim"; the fix is to "ensure that assignment
  requirements are enabled for your app" (research agent, Microsoft Learn; the exact page is `[VERIFY]`). With assignment required,
  Entra issues tokens only to clients that were granted the role.
- **Token version.** The API's registration sets it (`requestedAccessTokenVersion`); "If the value is null, this
  defaults to 1" (https://learn.microsoft.com/en-us/entra/identity-platform/reference-microsoft-graph-app-manifest,
  research agent). We need 2.
- **v2 claims (checked).** `iss` is `https://login.microsoftonline.com/<tenant id>/v2.0`. `aud` is "the client ID of
  the web API. It's a GUID" (https://learn.microsoft.com/en-us/entra/identity-platform/claims-validation). `azp` holds
  the client's application id and is "Only present in v2.0 tokens, a replacement for `appid`"
  (https://learn.microsoft.com/en-us/entra/identity-platform/access-token-claims-reference). For app-only tokens,
  `azp` can be used for authorization, and the API should check the optional `idtyp` claim to be sure the token is an
  app token (claims-validation page).
- **Credentials.** "Client secrets are less secure than certificate or federated credentials and therefore should
  **not be used** in production environments"
  (https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-credentials). A federated credential (workload
  identity federation) stores no secret; it accepts tokens from Kubernetes (including EKS), GitHub and AWS, among
  others (https://learn.microsoft.com/en-us/entra/workload-id/workload-identity-federation).

## The options

| Option | What our API proves | Secret to rotate | Extra cost (eu-west-1) | Main limits |
|---|---|---|---|---|
| (a) Keep `secret-header` (today) | The caller holds 1 shared string | The header value, on both sides | 0.40 USD a month (1 secret) | The Lambda runs for every request, including bad ones; AWS advises against static keys as authentication (below) |
| (b1) REST API Lambda authorizer | Any check we code, including the `roles` array | The Entra client credential (Backstage side) | About 0.37 USD per million uncached checks (estimate); result cache up to 1 hour | Our own code for keys and checks |
| **(b2) REST API JWT authorizer (new)** | Signature, `iss`, `aud`, expiry, and up to 10 single-string claims per issuer, for example `azp` and `idtyp` | The Entra client credential (Backstage side) | No charge found `[VERIFY]` | Cannot check the `roles` array; no result cache |
| (c) AgentCore Gateway, HTTP passthrough target | `aud`, scopes and claims, including `roles` | The Entra credential, plus the Gateway-to-API credential | 0.000005 USD per call (Price List API) | An extra hop; a second door unless the API accepts only the Gateway; `Retry-After` is a restricted header `[VERIFY]` |
| (d) IAM (SigV4) | An AWS principal | None on AWS (a role); outside AWS an X.509 certificate (IAM Roles Anywhere) or an Entra credential through an IAM OIDC provider | None found | The plugin signs requests with the AWS SDK; depends on where the host runs |
| (e) HTTP API with its JWT authorizer | Signature, `iss`, `aud`, scopes | The Entra client credential | None found | We leave the REST API and lose features we use (below) |

### (a) Keep the shared secret

- AWS on API keys: "Don't use API keys for authentication or authorization to control access to your APIs"
  (https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-api-usage-plans.html). Our header is not an
  API Gateway API key, but it is the same kind of control: 1 static shared value.
- Today the query Lambda checks the header (`infra/api-protection.ts`), so a rejected request still runs the Lambda and
  uses its reserved concurrency.
- Rotation needs both sides to accept 2 values for a while (research agent's reading of the Secrets Manager rotation
  strategies, https://docs.aws.amazon.com/secretsmanager/latest/userguide/rotation-strategy.html).

### (b2) The REST API JWT authorizer (checked)

- "API Gateway performs the validation in the gateway, so you do not run a function to validate tokens"
  (https://docs.aws.amazon.com/apigateway/latest/developerguide/rest-api-jwt-authorizer.html).
- "If you need custom authorization logic, such as checking claims that a JWT authorizer can't evaluate, use a Lambda
  authorizer" (same page).
- Claim rules: "You can configure up to 10 claim rules for each issuer. ... A claim rule matches only a claim whose
  value in the token is a single string. If the token's claim is an array, such as `"groups": ["admins", "users"]`,
  the token fails the rule and receives a `403` response"
  (https://docs.aws.amazon.com/apigateway/latest/developerguide/rest-api-jwt-authorizer-create.html). So `roles` cannot
  be checked; `azp` and `idtyp` can.
- The identity provider's discovery document and keys "must be reachable from the public internet" (overview page).
  Entra's are public.
- A Lambda proxy integration receives the claims in `requestContext.authorizer.claims`
  (https://docs.aws.amazon.com/apigateway/latest/developerguide/rest-api-jwt-authorizer-claims.html).
- CloudFormation has `AWS::ApiGateway::Authorizer` `JwtConfiguration`
  (https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-apigateway-authorizer-jwtconfiguration.md).
  The repo's `aws-cdk-lib` 2.277.0 L1 `CfnAuthorizer` has no such property (**checked**: 0 matches in
  `aws-apigateway/lib/apigateway.generated.d.ts`). A CDK property override works around it; version 2.278.0 exists
  on npm, and whether it adds the property is `[VERIFY]`.
- The AWS blog on this feature names the Entra limit: Entra client-credentials tokens carry permissions in `roles`, "so
  use a dedicated audience per caller or a Lambda authorizer for role checks"
  (https://aws.amazon.com/blogs/compute/securing-rest-apis-with-jwt-authorizers-in-amazon-api-gateway/, research agent).
  With assignment required in Entra and an `azp` rule, we do not need `roles`.

### (c) AgentCore Gateway with an HTTP passthrough target

- The target "forwards requests to the target endpoint without protocol translation"
  (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-target-http-passthrough.html).
- AWS documents Entra ID as an inbound identity provider, with a caveat: "We support Microsoft Entra ID for v1.0 and
  v2.0 Access and ID tokens that do not have any custom claims"
  (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/identity-idp-microsoft.html, research agent).
- `allowedClients` checks the `client_id` claim, which Entra tokens do not carry; `customClaims` can check `azp` and
  `roles` (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/inbound-jwt-authorizer.html, research agent).
- Earlier records: its limits are approximate and fail open, and it adds a hop
  ([D-151](../decision-log.md#d-151)). It fits when 1 Gateway fronts Backstage and our own MCP server (ticket 76).

### (d) IAM

- `AWS_IAM` authorization on the methods, with a resource policy
  (https://docs.aws.amazon.com/apigateway/latest/developerguide/permissions.html).
- Outside AWS: IAM Roles Anywhere needs "X.509 certificates"
  (https://docs.aws.amazon.com/sdkref/latest/guide/access-rolesanywhere.html), or `AssumeRoleWithWebIdentity` with an
  Entra token through an IAM OIDC provider (Microsoft documents it for Fabric:
  https://learn.microsoft.com/en-us/fabric/onelake/amazon-storage-shortcut-entra-integration). Both are more setup
  than (b2) unless the host already runs on AWS.

### (e) HTTP API

The AWS comparison (https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-vs-rest.html) lists
features only REST APIs have. We use 2 of them today: custom gateway responses (the `THROTTLED` body of D-143) and
X-Ray tracing. We may use others later: AWS WAF, resource policies, private endpoints, request validation and
response streaming. HTTP API integrations time out at 30 seconds
(https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-quotas.html). With (b2) available, a move to
HTTP APIs gains nothing for authentication.

## The Backstage side

- **No outbound token helper in Backstage 1.51.0.** The `auth` service is for calls between backend plugins;
  `externalAccess` is for "external callers who want to make requests to Backstage backend plugins"
  (https://backstage.io/docs/auth/service-to-service-auth). So our plugin gets its own Entra token.
- **How.** The client credentials request is 1 HTTP POST to the Entra token endpoint, and a token lasts 60 to 90
  minutes (research agent, Microsoft Learn). With a client secret, plain `fetch` plus an in-memory cache is enough.
  With a certificate, the request needs a signed client assertion, which `@azure/identity` or `@azure/msal-node`
  build. Backstage's own packages use `@azure/identity` (research agent, Backstage repo). A new dependency needs the
  owner's yes (AGENTS.md rule 11).
- **The guest provider.** "This provider should only ever be enabled for `development`." The flag
  `dangerouslyAllowOutsideDevelopment` "is used to allow users to sign in with the guest provider outside of their
  development environments, e.g. in production" (https://backstage.io/docs/auth/guest/provider, **checked** in the
  previous session). To check production: read `auth.providers.guest.dangerouslyAllowOutsideDevelopment` in the
  deployed app-config, and the backend's `NODE_ENV`.
- **The Microsoft provider** is `@backstage/plugin-auth-backend-module-microsoft-provider`
  (https://backstage.io/docs/auth/microsoft/provider). The owner said "custom module"; its name is an owner question.

## Per-user identity

- An app-only token proves the Backstage backend, not the user. Backstage already signs the user in, and our API
  binds a follow-up session to `x-rag-user` in mode `secret-header` (D-122). The same binding works with (b2).
- A token that proves the user needs the user's own Entra token for our API. Backstage keeps the user's Entra tokens
  in the frontend ("handed back to the main Backstage page via `postMessage`", https://backstage.io/docs/auth/oauth),
  so the backend plugin would need the on-behalf-of flow or a token forwarded from the frontend
  (https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-on-behalf-of-flow). Not needed for the current
  design; it matters for ticket 76 (MCP clients act for a user).

## Proposal (the owner decides)

1. Add a third API protection mode, for example `entra-jwt`, in `infra/api-protection.ts`: a REST API JWT authorizer
   on `POST /query` and `POST /feedback`, issuer `https://login.microsoftonline.com/<tenant id>/v2.0`, audience = our
   API's client id, claim rules `azp` = the Backstage client id and `idtyp` = `app`. The tenant id and the 2 client ids
   are configuration in `deployment/production.json`.
2. In Entra: register our API with 1 app role, set the token version to 2, and require assignment; grant the role to
   the Backstage registration. This needs an Entra admin (owner question).
3. In the plugin: get the token by client credentials and send it as `Authorization: Bearer`. Use a certificate, or a
   federated credential if the host can use one (owner question: where the host runs). Keep `x-rag-user`.
4. Keep `secret-header` until steps 1 to 3 run in dev; then amend ADR-0020 and retire the shared secret.

What changes with step 1: API Gateway rejects a bad token before the Lambda runs, so the Lambda's best-effort audit of
rejected requests (ADR-0019) no longer sees them; the API Gateway access log does. The Lambda's reserved concurrency is
no longer spent on unauthenticated requests.

Effect on ticket 76: if our own MCP server sits behind the same REST API, the same authorizer can check MCP clients'
user tokens, with scopes per method `[VERIFY]` in that ticket.

## Where this page disagrees with earlier records (agent-written)

1. [D-151](../decision-log.md#d-151), ticket 77 and the handoff of 2026-11-25 say that a REST API checks an Entra
   token "with a Lambda authorizer", and that only HTTP APIs check JWTs natively. That was true until 2026-11: REST
   APIs now have a native JWT authorizer (what's-new post above). D-151's conclusion (AgentCore Gateway is not better
   for Backstage alone) gets stronger.
2. ADR-0020 chose a shared secret header. It fits a first launch, but AWS advises against static keys as
   authentication, and Microsoft advises against client secrets in production. Option (b2) with a certificate or a
   federated credential removes the shared secret on both sides.

## Sources

All read 2026-11-25; linked in the sections above. AWS Price List API (eu-west-1): AWS Lambda, Amazon API Gateway,
`AmazonBedrockAgentCore`, AWS Secrets Manager. Repo: `infra/api-protection.ts`,
`frontend/packages/backstage-plugin-rag-backend/src/apiProtection.ts`, `node_modules/aws-cdk-lib` 2.277.0, ADR-0019,
ADR-0020, D-122, D-143, D-151, tickets 76 and 77.
