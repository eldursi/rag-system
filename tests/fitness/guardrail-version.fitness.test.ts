// Fitness test file: protects ADR-0008's grounding-threshold calibration knob from becoming a
// silent no-op again.
//
// `AWS::Bedrock::GuardrailVersion` has exactly two properties - `GuardrailIdentifier` and
// `Description` - and every property on `AWS::Bedrock::Guardrail` is *Update requires: No
// interruption*. So changing `groundingThreshold` updates the guardrail's WORKING DRAFT in place
// while leaving the version resource byte-identical: CloudFormation performs no action on it, no
// new snapshot is cut, and the query Lambda's `GUARDRAIL_VERSION` keeps pointing at the OLD
// threshold. AWS states it plainly: "If you are using a guardrail version, you must create a new
// version after making changes to the guardrail's working draft. Changes to the working draft are
// not automatically reflected in existing versions."
// (https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-manage-versions.html)
//
// Verified before the fix by synthesizing RagStack twice (`cdk synth --context
// groundingThreshold=0.7` / `=0.95`) and diffing the templates: the Guardrail draft differed, the
// GuardrailVersion resource was byte-identical.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { RagStack } from '../../infra/app.js';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';
import { IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE } from '../../src/adapters/bedrock/s3-vectors-retrieval.js';

type CfnProps = Record<string, unknown>;

// The single GROUNDING GuardrailVersion resource synthesized at a given threshold, as CloudFormation
// sees it. Ticket 15 (D-99) adds a second, non-grounding guardrail on the S3 Vectors stack, so the
// grounding version is picked by its description; there must still be exactly one of it.
function guardrailVersionProps(template: Template): CfnProps {
  const found = template.findResources('AWS::Bedrock::GuardrailVersion');
  const grounding = Object.values(found)
    .map((r) => (r as { Properties: CfnProps }).Properties)
    .filter((p) => String(p.Description).startsWith('Contextual grounding'));
  expect(grounding, 'exactly one grounding AWS::Bedrock::GuardrailVersion per stack').toHaveLength(1);
  return grounding[0];
}

function ragStackVersion(threshold: string): CfnProps {
  const app = new App({ context: { groundingThreshold: threshold } });
  const stack = new RagStack(app, 'ThresholdStack', { env: { region: 'eu-west-1' } });
  return guardrailVersionProps(Template.fromStack(stack));
}

function retrievalStackVersion(threshold: string): CfnProps {
  const app = new App({ context: { groundingThreshold: threshold } });
  const ingestion = buildIngestionStack(app, false);
  return guardrailVersionProps(Template.fromStack(buildRetrievalStack(app, ingestion, false)));
}

// FITNESS (ADR-0008, author-owned): the grounding threshold is a deploy-time knob the eval harness
// is meant to calibrate. If tuning it does not cut a new guardrail VERSION, the knob is decorative.
describe('fitness: grounding threshold cuts a new guardrail version (ADR-0008)', () => {
  // The load-bearing assertion: two different thresholds must produce two DIFFERENT version
  // resources, so CloudFormation replaces the version and the Lambda's GUARDRAIL_VERSION moves.
  it('synthesizes a different GuardrailVersion resource for a different threshold', () => {
    const low = ragStackVersion('0.7');
    const high = ragStackVersion('0.95');
    expect(high).not.toEqual(low);
  });

  // The version's Description must name the LITERAL threshold (not a hash), so the Bedrock console
  // shows which threshold each version snapshots. Also pins the two structural constraints that
  // make the fix work at all: GuardrailVersion accepts only GuardrailIdentifier + Description, and
  // Description is limited to 1-200 characters.
  it('names the literal threshold in the version description', () => {
    for (const threshold of ['0.7', '0.95']) {
      const props = ragStackVersion(threshold);
      expect(Object.keys(props).sort()).toEqual(['Description', 'GuardrailIdentifier']);
      const description = props.Description;
      expect(typeof description).toBe('string');
      expect(description as string).toContain(threshold);
      expect((description as string).length).toBeGreaterThanOrEqual(1);
      expect((description as string).length).toBeLessThanOrEqual(200);
    }
  });

  // The default must be pinned too: an unset threshold still has to state the value it snapshots,
  // otherwise a deploy that ADDS an explicit `groundingThreshold=0.7` (same value, now stated)
  // would look like a change when it is not - and, worse, the first calibration off the default
  // would have nothing to differ from.
  it('states the default threshold when none is configured', () => {
    const app = new App();
    const stack = new RagStack(app, 'DefaultThresholdStack', { env: { region: 'eu-west-1' } });
    const props = guardrailVersionProps(Template.fromStack(stack));
    expect(props.Description as string).toContain('0.7');
    expect(ragStackVersion('0.7')).toEqual(props);
  });

  // The target engine (ADR-0017 S3 Vectors RetrievalStack) uses the same construct and must carry
  // the same guarantee - it is the stack that actually gets calibrated.
  it('applies to the S3 Vectors RetrievalStack too', () => {
    expect(retrievalStackVersion('0.95')).not.toEqual(retrievalStackVersion('0.7'));
    expect(retrievalStackVersion('0.95').Description as string).toContain('0.95');
  });
});

// Ticket 15 (D-99): the grounding guardrail can move to the Standard tier through the EU guardrail
// profile, and a second guardrail screens the question (prompt attack, content filters) and masks
// PII in the answer, in-call on RetrieveAndGenerate. Grounding stays the single check in the
// Answer policy (D-49), so the second guardrail must carry no grounding filter.
describe('fitness: guardrail tier, EU guardrail profile and input-output filters (ticket 15, D-99)', () => {
  type Resource = { Properties: CfnProps };
  const EU_PROFILE = 'guardrail-profile/eu.guardrail.v1:0';

  function retrievalTemplate(context: Record<string, string> = {}): Template {
    const app = new App({ context });
    const ingestion = buildIngestionStack(app, false);
    return Template.fromStack(buildRetrievalStack(app, ingestion, false));
  }
  function guardrails(template: Template): { grounding: CfnProps; io: CfnProps } {
    const all = Object.values(template.findResources('AWS::Bedrock::Guardrail')).map((r) => (r as Resource).Properties);
    expect(all, 'the grounding guardrail and the input-output guardrail').toHaveLength(2);
    const grounding = all.filter((p) => p.ContextualGroundingPolicyConfig !== undefined);
    const io = all.filter((p) => p.ContextualGroundingPolicyConfig === undefined);
    expect(grounding).toHaveLength(1);
    expect(io).toHaveLength(1);
    return { grounding: grounding[0], io: io[0] };
  }
  const filters = (io: CfnProps) =>
    (io.ContentPolicyConfig as { FiltersConfig: Record<string, unknown>[] }).FiltersConfig;

  it('synthesizes 2 guardrails, each with its own version, on the S3 Vectors stack', () => {
    const template = retrievalTemplate();
    guardrails(template);
    template.resourceCountIs('AWS::Bedrock::GuardrailVersion', 2);
  });

  it('screens the question with prompt-attack and content filters, and never filters the answer with them', () => {
    const { io } = guardrails(retrievalTemplate());
    const byType = Object.fromEntries(filters(io).map((f) => [f.Type, f]));
    expect(byType.PROMPT_ATTACK).toMatchObject({ InputStrength: 'HIGH', OutputStrength: 'NONE' });
    for (const type of ['SEXUAL', 'VIOLENCE', 'HATE', 'INSULTS', 'MISCONDUCT']) {
      expect(byType[type], type).toMatchObject({ InputStrength: 'HIGH', InputEnabled: true, OutputStrength: 'NONE', OutputEnabled: false });
    }
  });

  it('masks PII in the answer (ANONYMIZE on output only) and carries no grounding filter', () => {
    const { io } = guardrails(retrievalTemplate());
    const pii = (io.SensitiveInformationPolicyConfig as { PiiEntitiesConfig: Record<string, unknown>[] }).PiiEntitiesConfig;
    expect(pii.length).toBeGreaterThan(0);
    for (const entity of pii) {
      expect(entity).toMatchObject({ Action: 'ANONYMIZE', InputEnabled: false, OutputEnabled: true, OutputAction: 'ANONYMIZE' });
    }
    expect(io.ContextualGroundingPolicyConfig).toBeUndefined();
  });

  it('defaults to the Classic tier with no cross-Region profile, until the owner calibrates Standard', () => {
    const { grounding, io } = guardrails(retrievalTemplate());
    expect(grounding.CrossRegionConfig).toBeUndefined();
    expect(io.CrossRegionConfig).toBeUndefined();
    expect(io.ContentPolicyConfig).toMatchObject({ ContentFiltersTierConfig: { TierName: 'CLASSIC' } });
  });

  it('routes both guardrails through the EU guardrail profile on guardrailTier=standard', () => {
    const template = retrievalTemplate({ guardrailTier: 'standard' });
    const { grounding, io } = guardrails(template);
    for (const g of [grounding, io]) {
      expect(JSON.stringify(g.CrossRegionConfig)).toContain(EU_PROFILE);
    }
    expect(io.ContentPolicyConfig).toMatchObject({ ContentFiltersTierConfig: { TierName: 'STANDARD' } });
    // The query role may use the profile: cross-Region guardrail calls are authorized on it.
    expect(JSON.stringify(template.findResources('AWS::IAM::Policy'))).toContain(EU_PROFILE);
  });

  it('cuts new versions of both guardrails when the tier changes', () => {
    const versions = (t: Template) => Object.values(t.findResources('AWS::Bedrock::GuardrailVersion'))
      .map((r) => String((r as Resource).Properties.Description)).sort();
    const classic = versions(retrievalTemplate());
    const standard = versions(retrievalTemplate({ guardrailTier: 'standard' }));
    expect(classic.every((d) => d.includes('classic'))).toBe(true);
    expect(standard.every((d) => d.includes('standard'))).toBe(true);
    for (const d of [...classic, ...standard]) expect(d.length).toBeLessThanOrEqual(200);
  });

  it('refuses an unknown guardrailTier at synth', () => {
    expect(() => retrievalTemplate({ guardrailTier: 'premium' })).toThrow(/guardrailTier/);
  });

  // D-108: the adapter tells an input block from an output intervention by this message alone
  // (RetrieveAndGenerate returns no guardrail assessment). If the two strings drift apart, every
  // input block is audited as an output intervention.
  it('blocks the question with the message the adapter reads as an input block (D-108)', () => {
    const { io } = guardrails(retrievalTemplate());
    expect(io.BlockedInputMessaging).toBe(IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE);
    expect(io.BlockedOutputsMessaging).not.toBe(IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE);
  });

  it('hands the input-output guardrail id and version to the query Lambda', () => {
    const fns = Object.values(retrievalTemplate().findResources('AWS::Lambda::Function'))
      .map((fn) => (fn as Resource).Properties as { Environment?: { Variables?: Record<string, unknown> } })
      .filter((p) => p.Environment?.Variables?.KNOWLEDGE_BASE_ID !== undefined);
    expect(fns[0].Environment!.Variables!.IO_GUARDRAIL_ID).toBeDefined();
    expect(fns[0].Environment!.Variables!.IO_GUARDRAIL_VERSION).toBeDefined();
  });
});
