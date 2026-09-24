// D-21 is enforced by prose, and the thing it prevents is not recoverable.
//
// rag-system and project-agent are independent projects sharing AWS account 284455008985.
// project-agent already runs a live `IngestionStack`, plus Auth/Agent/Web/Docs. rag-system's target
// stacks were originally named `IngestionStack`/`RetrievalStack`, which D-21 calls "a hard
// collision: a deploy would have CloudFormation treat rag-system's template as an UPDATE to
// project-agent's live stack".
//
// It was fixed by namespacing every stack `Rag*`, and it has stayed fixed — `cdk list` shows only
// `Rag*` names today. But nothing checks it. Add a stack without the prefix and the first deploy
// silently rewrites another team's running infrastructure; there is no warning, because from
// CloudFormation's side it is an ordinary update to a stack that already exists.
//
// The decision log states it as an instruction — "Do not deploy any rag-system stack under a
// non-`Rag*` name into this account" — and an instruction is exactly what a future stack will not
// read. `docs/RUNBOOK.md` repeats it in its preamble for the same reason.
//
// This is the whole guard: every stack this app synthesizes carries the prefix. Deliberately not a
// fitness test — those are author-owned — and deliberately not an allowlist of the five current
// names, which would fail on any legitimate new stack instead of only on a dangerous one.
import { describe, it, expect } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { buildApp } from '../infra/app.js';

/** Names project-agent already owns in the shared account (D-21). A collision is silent. */
const NEIGHBOUR_STACKS = ['IngestionStack', 'AuthStack', 'AgentStack', 'WebStack', 'DocsStack'];

describe('every stack is Rag*-namespaced, so a deploy cannot update a neighbour (D-21)', () => {
  const stackNames = (() => {
    const app = buildApp();
    return app.node.children.filter((c): c is Stack => Stack.isStack(c)).map((s) => s.stackName);
  })();

  it('synthesizes stacks at all', () => {
    // An app that produced nothing would make the assertions below vacuously true, and this file
    // exists precisely to be the thing that notices.
    expect(stackNames.length).toBeGreaterThan(0);
  });

  it('gives every stack the Rag prefix', () => {
    const unprefixed = stackNames.filter((n) => !n.startsWith('Rag'));
    expect(
      unprefixed,
      'A stack without the Rag prefix can collide with project-agent in the shared account, and ' +
        "CloudFormation would treat the deploy as an update to THEIR live stack, not an error.",
    ).toEqual([]);
  });

  it('never takes a name project-agent already owns', () => {
    // The specific, named collisions D-21 was written about. Stated separately from the prefix
    // rule because this is the consequence, and a reader hitting a red test should see it.
    const collisions = stackNames.filter((n) => NEIGHBOUR_STACKS.includes(n));
    expect(collisions, `these names belong to project-agent in account 284455008985`).toEqual([]);
  });
});
