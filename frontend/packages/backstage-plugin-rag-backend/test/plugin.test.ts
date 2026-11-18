import { describe, expect, it } from 'vitest';
import ragPlugin from '../src';

describe('package entry', () => {
  it('default-exports a Backstage backend feature, so `backend.add(import(...))` accepts it', () => {
    expect(ragPlugin).toMatchObject({ $$type: '@backstage/BackendFeature' });
  });
});
