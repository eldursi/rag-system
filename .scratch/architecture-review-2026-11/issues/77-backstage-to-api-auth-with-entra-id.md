# 77 — Authenticate the Backstage backend to the API with Microsoft Entra ID (research; owner gives details)

Status: needs-info
Blocked by: owner details of the Backstage auth setup
Plan row: owner input 2026-11-25 (D-150); ADR-0020 (modes `none` and `secret-header`)
Spec: ../spec.md (Access)

## Owner input (2026-11-25)
The company Backstage signs users in with Azure AD (Microsoft Entra ID): it registers
`@backstage/plugin-auth-backend`, a custom auth module for the Azure provider and
`@backstage/plugin-auth-backend-module-guest-provider`; the sign-in resolver redirects users to Azure to log in.
The owner will give more details.

## Questions to research
1. Machine-to-machine: can the Backstage backend get an Entra ID token (client credentials) for an app
   registration that represents our API, and can the API check it? Options: (a) keep `secret-header`
   (ADR-0020); (b) an API Gateway Lambda authorizer that checks the Entra token; (c) AgentCore Gateway with an
   HTTP passthrough target and a JWT authorizer on the Entra discovery URL (not MCP); (d) IAM SigV4, only if
   the Backstage host has AWS credentials. Compare effort, secrets to rotate, cost and EU.
2. Per-user: is a per-user token needed, or does the authenticated Backstage backend plus the hashed `x-rag-user`
   header suffice (D-93, D-122)?
3. The guest provider: Backstage says it "should only ever be enabled for `development`" and is disabled outside
   development unless `dangerouslyAllowOutsideDevelopment` is set
   (https://backstage.io/docs/auth/guest/provider, read 2026-11-25). Check the production config.
4. Which "custom auth module Azure provider" is used: the Microsoft provider
   (https://backstage.io/docs/auth/microsoft/provider) or a custom module `[VERIFY with the owner]`.

## Done when
- [ ] Research note with sources and a recommendation; the owner decides; an ADR-0020 amendment if the mode changes.

## Comments
