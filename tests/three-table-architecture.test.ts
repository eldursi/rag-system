// D-268 / ADR-0024: shared storage keeps separate responsibilities and action-specific permissions.
import { describe, expect, it } from 'vitest';
import { policyStatements, queryLambdaEnv, synthStacks } from './support/synth.js';

describe('the three-table architecture', () => {
  const { ingestionTemplate, retrievalTemplate } = synthStacks({ gitlabProjects: 'team/repo', confluenceSpaces: 'ENG' });

  it('keeps the existing system-state identity and only three tables', () => {
    const state = ingestionTemplate.findResources('AWS::DynamoDB::Table');
    expect(Object.keys(state)).toEqual(['FreshnessTableC5DCCC22']);
    expect(state.FreshnessTableC5DCCC22.Properties).toMatchObject({
      KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }],
      BillingMode: 'PAY_PER_REQUEST', TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
    });
    expect(Object.keys(retrievalTemplate.findResources('AWS::DynamoDB::Table')).sort())
      .toEqual(['ConversationTable75C14D21', 'FeedbackTableF528636C']);
    const env = queryLambdaEnv(retrievalTemplate);
    expect(env.SYSTEM_STATE_TABLE_NAME).toBeDefined();
    for (const retired of ['EXACT_TABLE_NAME', 'COST_TABLE_NAME', 'FRESHNESS_TABLE_NAME']) expect(env[retired]).toBeUndefined();
  });

  it('restricts every system-state action by key and grants feedback only PutItem', () => {
    const statements = [...policyStatements(ingestionTemplate), ...policyStatements(retrievalTemplate)];
    const state = statements.filter(s => JSON.stringify(s.Resource).includes('FreshnessTable'));
    expect(state.length).toBeGreaterThan(5);
    for (const statement of state) {
      expect(statement.Condition, JSON.stringify(statement)).toBeDefined();
      expect(JSON.stringify(statement.Condition)).toContain('dynamodb:LeadingKeys');
      expect((statement.Condition as Record<string, unknown>).Null).toEqual({ 'dynamodb:LeadingKeys': 'false' });
    }
    const feedback = statements.filter(s => JSON.stringify(s.Resource).includes('FeedbackTable') &&
      (Array.isArray(s.Action) ? s.Action : [s.Action]).some((a: string) => /dynamodb:(PutItem|UpdateItem|DeleteItem|BatchWriteItem)/.test(a)));
    expect(feedback).toHaveLength(1);
    expect([feedback[0].Action].flat()).toEqual(['dynamodb:PutItem']);
    const all = JSON.stringify(statements);
    expect(all).not.toContain('ExactIndexTable');
    expect(all).not.toContain('dynamodb:Query');
    expect(all).not.toContain('dynamodb:Scan');
  });
});
