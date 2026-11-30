// Architecture test (ADR-0008, D-99, D-118, D-125): a guardrail setting change must cut a new GuardrailVersion.
// A version has only GuardrailIdentifier and Description, and a guardrail change updates only the
// working draft, so each version Description carries the settings it was cut from (AWS: "Changes to
// the working draft are not automatically reflected in existing versions").
import { describe, it, expect } from 'vitest';
import { type Template } from 'aws-cdk-lib/assertions';
import { ioGuardrailVersionDescription } from '../../infra/constructs/query-api-construct.js';
import { IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE } from '../../src/implementations/bedrock/converse-generation.js';
import { queryLambdaEnv, synthRetrieval } from '../support/synth.js';

type CfnProps = Record<string, unknown>;

// The single GROUNDING GuardrailVersion resource synthesized at a given threshold, as CloudFormation
// sees it. The stack also has an input-output guardrail, so the grounding version is picked by its
// description; there must be exactly one.
function guardrailVersionProps(template: Template): CfnProps {
  const found = template.findResources('AWS::Bedrock::GuardrailVersion');
  const grounding = Object.values(found)
    .map((r) => (r as { Properties: CfnProps }).Properties)
    .filter((p) => String(p.Description).startsWith('Contextual grounding'));
  expect(grounding, 'exactly one grounding AWS::Bedrock::GuardrailVersion per stack').toHaveLength(1);
  return grounding[0];
}

function retrievalStackVersion(threshold: string): CfnProps {
  return guardrailVersionProps(synthRetrieval({ groundingThreshold: threshold }));
}

// The grounding threshold is a deploy-time knob; if tuning it does not cut a new version, it does nothing.
describe('architecture: grounding threshold cuts a new guardrail version (ADR-0008)', () => {
  // The load-bearing assertion: two different thresholds must produce two DIFFERENT version
  // resources, so CloudFormation replaces the version and the Lambda's GUARDRAIL_VERSION moves.
  it('synthesizes a different GuardrailVersion resource for a different threshold', () => {
    const low = retrievalStackVersion('0.7');
    const high = retrievalStackVersion('0.95');
    expect(high).not.toEqual(low);
  });

  // The version's Description must name the LITERAL threshold (not a hash), so the Bedrock console
  // shows which threshold each version snapshots. Also pins the two structural constraints that
  // make the fix work at all: GuardrailVersion accepts only GuardrailIdentifier + Description, and
  // Description is limited to 1-200 characters.
  it('names the literal threshold in the version description', () => {
    for (const threshold of ['0.7', '0.95']) {
      const props = retrievalStackVersion(threshold);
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
    const props = guardrailVersionProps(synthRetrieval());
    expect(props.Description as string).toContain('0.7');
    expect(retrievalStackVersion('0.7')).toEqual(props);
  });
});

// D-99: the grounding guardrail can move to the Standard tier through the EU guardrail
// profile, and a second guardrail screens the question (prompt attack, content filters) and masks
// PII in the answer, in-call on Converse. Grounding stays the single check in the
// Answer policy (D-49), so the second guardrail must carry no grounding filter.
describe('architecture: guardrail tier, EU guardrail profile and input-output filters (D-99)', () => {
  type Resource = { Properties: CfnProps };
  const EU_PROFILE = 'guardrail-profile/eu.guardrail.v1:0';

  const retrievalTemplate = (context: Record<string, string> = {}): Template => synthRetrieval(context);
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
    // D-125: MEDIUM for the 3 filters that trip on ordinary ops words ("kill the process").
    const strengths: Record<string, string> = { SEXUAL: 'HIGH', HATE: 'HIGH', VIOLENCE: 'MEDIUM', INSULTS: 'MEDIUM', MISCONDUCT: 'MEDIUM' };
    for (const [type, strength] of Object.entries(strengths)) {
      expect(byType[type], type).toMatchObject({ InputStrength: strength, InputEnabled: true, OutputStrength: 'NONE', OutputEnabled: false });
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

  // D-108: when the guardrail trace is missing, the implementation tells an input block from an output
  // intervention by this message alone. If the two strings drift apart, such an input block is
  // audited as an output intervention.
  it('blocks the question with the message the implementation reads as an input block (D-108)', () => {
    const { io } = guardrails(retrievalTemplate());
    expect(io.BlockedInputMessaging).toBe(IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE);
    expect(io.BlockedOutputsMessaging).not.toBe(IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE);
  });

  it('hands the input-output guardrail id and version to the query Lambda', () => {
    const env = queryLambdaEnv(retrievalTemplate());
    expect(env.IO_GUARDRAIL_ID).toBeDefined();
    expect(env.IO_GUARDRAIL_VERSION).toBeDefined();
  });
});

// The output PII list drops NAME (team names double as first names, D-118), and the input-output
// version description carries a fingerprint of the list, so a changed list cuts a new version.
describe('architecture: output PII list and its version fingerprint (D-118)', () => {
  const ioVersionDescription = (context: Record<string, string> = {}): string => {
    const template = synthRetrieval(context);
    const versions = Object.values(template.findResources('AWS::Bedrock::GuardrailVersion'))
      .map((r) => String((r as { Properties: CfnProps }).Properties.Description))
      .filter((d) => d.startsWith('Input filters'));
    expect(versions).toHaveLength(1);
    return versions[0];
  };

  it('does not mask NAME, EMAIL, PHONE or USERNAME, and still masks the other 6 entities (D-125)', () => {
    const template = synthRetrieval();
    const io = Object.values(template.findResources('AWS::Bedrock::Guardrail'))
      .map((r) => (r as { Properties: CfnProps }).Properties)
      .find((p) => p.ContextualGroundingPolicyConfig === undefined)!;
    const types = (io.SensitiveInformationPolicyConfig as { PiiEntitiesConfig: { Type: string }[] })
      .PiiEntitiesConfig.map((e) => e.Type).sort();
    for (const unmasked of ['NAME', 'EMAIL', 'PHONE', 'USERNAME']) expect(types).not.toContain(unmasked);
    expect(types).toEqual([
      'ADDRESS', 'AWS_ACCESS_KEY', 'AWS_SECRET_KEY', 'CREDIT_DEBIT_CARD_NUMBER',
      'PASSWORD', 'UK_NATIONAL_INSURANCE_NUMBER',
    ]);
  });

  it('gives 2 different PII lists 2 different descriptions, and the same list the same one', () => {
    const a = ioGuardrailVersionDescription('classic', ['EMAIL', 'PHONE']);
    const b = ioGuardrailVersionDescription('classic', ['EMAIL', 'PHONE', 'NAME']);
    expect(a).not.toEqual(b);
    expect(ioGuardrailVersionDescription('classic', ['PHONE', 'EMAIL'])).toEqual(a);
    expect(ioGuardrailVersionDescription('standard', ['EMAIL', 'PHONE'])).not.toEqual(a);
  });

  // D-125: a filter strength change alone must also cut a new version, so the fingerprint covers
  // the content filters as well as the PII list.
  it('fingerprints the synthesized PII list and filter strengths together', () => {
    const template = synthRetrieval();
    const io = Object.values(template.findResources('AWS::Bedrock::Guardrail'))
      .map((r) => (r as { Properties: CfnProps }).Properties)
      .find((p) => p.ContextualGroundingPolicyConfig === undefined)!;
    const pii = (io.SensitiveInformationPolicyConfig as { PiiEntitiesConfig: { Type: string }[] })
      .PiiEntitiesConfig.map((e) => e.Type);
    const filterItems = (io.ContentPolicyConfig as { FiltersConfig: { Type: string; InputStrength: string }[] })
      .FiltersConfig.map((f) => `${f.Type}=${f.InputStrength}`);
    expect(ioVersionDescription()).toEqual(ioGuardrailVersionDescription('classic', [...pii, ...filterItems]));
    expect(ioGuardrailVersionDescription('classic', ['EMAIL', 'VIOLENCE=HIGH']))
      .not.toEqual(ioGuardrailVersionDescription('classic', ['EMAIL', 'VIOLENCE=MEDIUM']));
  });

  it('keeps the tier and stays within 1-200 safe characters in the synthesized description', () => {
    const description = ioVersionDescription();
    expect(description).toContain('tier classic');
    expect(description).toMatch(/^[A-Za-z0-9 ,.\-]{1,200}$/);
    expect(ioVersionDescription({ guardrailTier: 'standard' })).toContain('tier standard');
  });
});
