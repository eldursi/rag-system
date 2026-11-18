// Ticket 24: the query construct has no fail-open defaults. The engine and the freshness table
// must be passed explicitly; omitting either fails at synth.
import { describe, it, expect } from 'vitest';
import { App, Stack } from 'aws-cdk-lib';
import { Table, AttributeType } from 'aws-cdk-lib/aws-dynamodb';
import { LogGroup } from 'aws-cdk-lib/aws-logs';
import { QueryApiConstruct, type QueryApiConstructProps } from '../infra/constructs/query-api-construct.js';

function build(override: Record<string, unknown>): void {
  const stack = new Stack(new App(), 'T', { env: { region: 'eu-west-1' } });
  const table = (id: string) => new Table(stack, id, { partitionKey: { name: 'pk', type: AttributeType.STRING } });
  const base = {
    knowledgeBaseId: 'KB123',
    backend: 'managed-kb',
    costTable: table('Cost'),
    freshnessTable: table('Fresh'),
    exactTable: table('Exact'),
    auditLogGroup: new LogGroup(stack, 'Audit'),
    dailyCap: 10,
  };
  new QueryApiConstruct(stack, 'QueryApi', { ...base, ...override } as unknown as QueryApiConstructProps);
}

describe('QueryApiConstruct required props (ticket 24)', () => {
  it('constructs with an explicit engine and freshness table', () => {
    expect(() => build({})).not.toThrow();
  });
  it('fails without an engine', () => {
    expect(() => build({ backend: undefined })).toThrow(/backend/);
  });
  it('fails without a freshness table', () => {
    expect(() => build({ freshnessTable: undefined })).toThrow(/freshnessTable/);
  });
});

// Ticket 52 (D-63): API protection is a switch; modes `none` and `secret-header` (ADR-0020, D-95).
describe('QueryApiConstruct apiProtection (ticket 52)', () => {
  it('defaults to none and accepts none explicitly', () => {
    expect(() => build({})).not.toThrow();
    expect(() => build({ apiProtection: 'none' })).not.toThrow();
  });
  it('fails synth on an unknown mode and lists the allowed modes', () => {
    expect(() => build({ apiProtection: 'iam' })).toThrow(/apiProtection.*"iam".*allowed: none/);
  });
});
