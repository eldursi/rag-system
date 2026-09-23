import { describe, expect, it } from 'vitest';
import { productionContextIsAllowed } from '../infra/production-deploy-guard.js';

describe('production CDK context guard', () => {
  it('allows a normal local dev context', () => {
    expect(productionContextIsAllowed(undefined, undefined)).toBe(false);
  });

  it('refuses a raw production context outside GitLab CI', () => {
    expect(() => productionContextIsAllowed('prod', undefined)).toThrow('GitLab CI only');
  });

  it('allows the protected GitLab production context', () => {
    expect(productionContextIsAllowed('prod', 'true')).toBe(true);
  });
});
