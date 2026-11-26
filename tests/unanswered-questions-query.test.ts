// Ticket 80, D-171: the weekly "unanswered questions" report is a saved Logs Insights query on the
// audit log group. The template pins the log group, the filter and the output fields. The query
// shows the question text, so it has no dashboard widget, export or schedule (D-167, 1-month retention).
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../infra/retrieval-stack.js';

describe('unanswered-questions saved query (ticket 80, D-171)', () => {
  const app = new App();
  const t = Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false));
  const defs = Object.values(t.findResources('AWS::Logs::QueryDefinition'));

  it('creates exactly 1 query definition, named with its 7-day range', () => {
    expect(defs).toHaveLength(1);
    expect(defs[0]!.Properties.Name).toMatch(/7 days/);
  });

  it('reads the audit log group (by reference, not by string)', () => {
    const groups = t.findResources('AWS::Logs::LogGroup', { Properties: { LogGroupName: '/rag/audit-retrieval' } });
    const [auditId] = Object.keys(groups);
    expect(auditId).toBeDefined();
    expect(defs[0]!.Properties.LogGroupNames).toEqual([{ Ref: auditId }]);
  });

  it('keeps refusals with a no-evidence or answerability first trace event, grouped by question', () => {
    const q = String(defs[0]!.Properties.QueryString);
    expect(q).toContain("filter outcome = 'refused'");
    expect(q).toContain("trace.0.type in ['no-evidence', 'answerability']");
    expect(q).not.toContain('guardrail-intervened');
    expect(q).toContain('count(*) as asks');
    expect(q).toContain('max(@timestamp) as lastAsked');
    expect(q).toContain('by tolower(trim(queryText)) as question');
    expect(q).toContain('sort asks desc');
    expect(q).toContain('limit 100');
  });
});
