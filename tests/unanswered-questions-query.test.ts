// The weekly "unanswered questions" report is a saved Logs Insights query on the
// audit log group. The template pins the log group, the filter and the output fields. The query
// shows the question text, so it has no dashboard widget, export or schedule (1-month retention).
import { describe, it, expect } from 'vitest';
import { synthRetrieval } from './support/synth.js';

describe('unanswered-questions saved query', () => {
  const t = synthRetrieval();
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

  // The refusal reason can follow session, rewrite or guardrail steps, so the filter matches a step at any position.
  it('keeps refusals with a no-evidence or non-answer check step and no guardrail step, grouped by question', () => {
    const q = String(defs[0]!.Properties.QueryString);
    expect(q).toContain("filter outcome = 'refused'");
    expect(q).toContain('@message like /"type":"(no-evidence|non-answer-check)"/');
    expect(q).toContain('@message not like /"type":"guardrail-intervened/');
    expect(q).not.toContain('steps.0');
    expect(q).toContain('by tolower(trim(queryText)) as question');
  });

  // The filter reads the audit record as the CloudWatch audit log writes it (JSON.stringify of the event).
  it('matches a refusal reason after earlier steps, and skips a guardrail intervention', () => {
    const reason = /"type":"(no-evidence|non-answer-check)"/;
    const guard = /"type":"guardrail-intervened/;
    const record = (steps: object[]) => JSON.stringify({ outcome: 'refused', queryText: 'q "type":"no-evidence"', steps });
    const late = record([{ step: 0, type: 'session-read-failed' }, { step: 1, type: 'non-answer-check', detail: 'NO_ANSWER' }]);
    expect(reason.test(late) && !guard.test(late)).toBe(true);
    const masked = record([{ step: 0, type: 'guardrail-intervened/output', detail: 'INTERVENED' }, { step: 1, type: 'no-evidence' }]);
    expect(guard.test(masked)).toBe(true);
    const plain = JSON.stringify({ outcome: 'refused', queryText: 'q "type":"no-evidence"', steps: [{ step: 0, type: 'grounding-block' }] });
    expect(reason.test(plain)).toBe(false);
  });
});
