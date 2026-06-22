// Fitness test file: enforces the eu-west-1-only invariant for all CDK stacks so the service
// cannot drift into an unsupported or non-approved AWS region.
import { describe, it, expect } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { buildApp } from '../../infra/app.js';

// FITNESS (invariant #1, author-owned): every CDK stack is pinned to eu-west-1. A stack with
// an unpinned/other region fails the gate. (This test legitimately imports aws-cdk-lib — it
// lives in tests/, not core/modules.)
// Groups region checks for the synthesized CDK app, not individual constructs.
describe('fitness: region pinned to eu-west-1 (#1)', () => {
  // Verifies every synthesized stack has the pinned region, because the docs and Bedrock
  // availability assumptions are scoped to Dublin.
  it('every stack in the app is eu-west-1', () => {
    const app = buildApp();
    const stacks = app.node.children.filter((c): c is Stack => Stack.isStack(c));
    expect(stacks.length).toBeGreaterThan(0);
    for (const stack of stacks) {
      expect(stack.region, `${stack.stackName} must be eu-west-1`).toBe('eu-west-1');
    }
  });
});
