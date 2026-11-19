// Ticket 24: the query construct has no fail-open defaults. The freshness table must be passed
// explicitly; omitting it fails at synth. (The engine prop went with the managed-KB engine, D-127.)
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
    costTable: table('Cost'),
    freshnessTable: table('Fresh'),
    feedbackTable: table('Feedback'),
    exactTable: table('Exact'),
    auditLogGroup: new LogGroup(stack, 'Audit'),
    dailyCap: 10,
  };
  new QueryApiConstruct(stack, 'QueryApi', { ...base, ...override } as unknown as QueryApiConstructProps);
}

describe('QueryApiConstruct required props (ticket 24)', () => {
  it('constructs with an explicit freshness table', () => {
    expect(() => build({})).not.toThrow();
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
