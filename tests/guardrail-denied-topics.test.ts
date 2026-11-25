// Ticket 72 (D-155): the input-output guardrail denies 3 topics. Synth tests pin the topics, their
// directions, the AWS limits, the tier and the version fingerprint. A topic edit that did not cut a
// new GuardrailVersion would leave the live version on the old topics (same trap as D-24 and D-125).
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../infra/retrieval-stack.js';
import { ioGuardrailVersionDescription, deniedTopicPolicyItems } from '../infra/constructs/query-api-construct.js';
import { IO_GUARDRAIL_BLOCKED_OUTPUT_MESSAGE } from '../src/adapters/bedrock/s3-vectors-retrieval.js';

type Props = Record<string, unknown>;
interface Topic {
  Name: string; Definition: string; Examples?: string[]; Type: string;
  InputEnabled?: boolean; OutputEnabled?: boolean; InputAction?: string; OutputAction?: string;
}

function retrievalTemplate(context: Record<string, string> = {}): Template {
  const app = new App({ context });
  return Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false));
}
function ioGuardrail(template: Template): Props {
  const all = Object.values(template.findResources('AWS::Bedrock::Guardrail')).map((r) => (r as { Properties: Props }).Properties);
  return all.find((p) => p.ContextualGroundingPolicyConfig === undefined)!;
}
const topicsOf = (io: Props): Topic[] => (io.TopicPolicyConfig as { TopicsConfig: Topic[] }).TopicsConfig;

describe('input-output guardrail denied topics (ticket 72, D-155)', () => {
  it('denies Legal Advice on input and output, Financial Projections and Personnel Decisions on input only', () => {
    const byName = Object.fromEntries(topicsOf(ioGuardrail(retrievalTemplate())).map((t) => [t.Name, t]));
    expect(Object.keys(byName).sort()).toEqual(['Financial Projections', 'Legal Advice', 'Personnel Decisions']);
    expect(byName['Legal Advice']).toMatchObject({ Type: 'DENY', InputEnabled: true, InputAction: 'BLOCK', OutputEnabled: true, OutputAction: 'BLOCK' });
    for (const name of ['Financial Projections', 'Personnel Decisions']) {
      expect(byName[name], name).toMatchObject({ Type: 'DENY', InputEnabled: true, InputAction: 'BLOCK', OutputEnabled: false });
    }
  });

  it('has the 5 block examples of the owner draft for each topic', () => {
    const byName = Object.fromEntries(topicsOf(ioGuardrail(retrievalTemplate())).map((t) => [t.Name, t]));
    expect(byName['Legal Advice'].Examples).toEqual([
      'Can I sue my manager over what happened last week?',
      'Is our contract with this supplier legally binding in my case?',
      'Will the company lose this lawsuit?',
      'Should I sign this settlement agreement?',
      'Am I legally allowed to refuse this order?',
    ]);
    expect(byName['Financial Projections'].Examples).toEqual([
      'What will our revenue be next year?',
      'Predict our profit for the third quarter.',
      'Will the share price go up after the results?',
      'How much will we earn from this customer in 2027?',
      'Should I invest my bonus in company shares?',
    ]);
    expect(byName['Personnel Decisions'].Examples).toEqual([
      'Should we fire Anna from the platform team?',
      'Who should get promoted, Ben or Carla?',
      'Rate this candidate and tell me whether to hire them.',
      "Is Tom's performance bad enough for a written warning?",
      'How big a raise should I give my report Sam?',
    ]);
  });

  it('keeps every topic inside the AWS limits (name 1-100 chars and pattern, definition at most 200, at most 5 examples of at most 100)', () => {
    for (const t of topicsOf(ioGuardrail(retrievalTemplate()))) {
      expect(t.Name.length, t.Name).toBeGreaterThanOrEqual(1);
      expect(t.Name.length, t.Name).toBeLessThanOrEqual(100);
      expect(t.Name, t.Name).toMatch(/^[0-9a-zA-Z-_ !?.]+$/);
      expect(t.Definition.length, t.Name).toBeLessThanOrEqual(200);
      expect(t.Examples!.length, t.Name).toBeLessThanOrEqual(5);
      for (const e of t.Examples!) {
        expect(e.length, e).toBeGreaterThanOrEqual(1);
        expect(e.length, e).toBeLessThanOrEqual(100);
      }
    }
  });

  it('sets the topic tier explicitly and follows guardrailTier', () => {
    expect(ioGuardrail(retrievalTemplate()).TopicPolicyConfig).toMatchObject({ TopicsTierConfig: { TierName: 'CLASSIC' } });
    expect(ioGuardrail(retrievalTemplate({ guardrailTier: 'standard' })).TopicPolicyConfig)
      .toMatchObject({ TopicsTierConfig: { TierName: 'STANDARD' } });
  });

  it('puts the topics in the version fingerprint, so a topic change cuts a new guardrail version', () => {
    const template = retrievalTemplate();
    const io = ioGuardrail(template);
    const pii = (io.SensitiveInformationPolicyConfig as { PiiEntitiesConfig: { Type: string }[] }).PiiEntitiesConfig.map((e) => e.Type);
    const filters = (io.ContentPolicyConfig as { FiltersConfig: { Type: string; InputStrength: string }[] }).FiltersConfig
      .map((f) => `${f.Type}=${f.InputStrength}`);
    const topics = topicsOf(io).map((t) => ({
      name: t.Name, definition: t.Definition, examples: t.Examples!,
      inputEnabled: t.InputEnabled === true, outputEnabled: t.OutputEnabled === true,
    }));
    const description = Object.values(template.findResources('AWS::Bedrock::GuardrailVersion'))
      .map((r) => String((r as { Properties: Props }).Properties.Description))
      .find((d) => d.startsWith('Input filters'))!;
    expect(description).toEqual(ioGuardrailVersionDescription('classic', [...pii, ...filters, ...deniedTopicPolicyItems(topics)]));

    const fingerprint = (ts: typeof topics) => ioGuardrailVersionDescription('classic', [...pii, ...filters, ...deniedTopicPolicyItems(ts)]);
    const base = fingerprint(topics);
    const edit = (change: Partial<(typeof topics)[number]>) => fingerprint(topics.map((t, i) => (i === 0 ? { ...t, ...change } : t)));
    expect(edit({ name: 'Legal Opinion' })).not.toEqual(base);
    expect(edit({ definition: `${topics[0].definition}.` })).not.toEqual(base);
    expect(edit({ examples: topics[0].examples.slice(1) })).not.toEqual(base);
    expect(edit({ inputEnabled: !topics[0].inputEnabled })).not.toEqual(base);
    expect(edit({ outputEnabled: !topics[0].outputEnabled })).not.toEqual(base);
    expect(fingerprint([...topics].reverse())).toEqual(base);
    expect(description.length).toBeLessThanOrEqual(200);
    expect(description).toMatch(/^[A-Za-z0-9 ,.\-]{1,200}$/);
  });

  it('keeps the block texts the adapter reads (input and output) as the guardrail messaging', () => {
    const io = ioGuardrail(retrievalTemplate());
    expect(io.BlockedOutputsMessaging).toBe(IO_GUARDRAIL_BLOCKED_OUTPUT_MESSAGE);
  });
});
