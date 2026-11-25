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
// Verified before the fix by synthesizing the legacy RagStack (deleted, D-109) twice (`cdk synth --context
// groundingThreshold=0.7` / `=0.95`) and diffing the templates: the Guardrail draft differed, the
// GuardrailVersion resource was byte-identical.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';
import { deniedTopicPolicyItems, ioGuardrailVersionDescription } from '../../infra/constructs/query-api-construct.js';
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

function retrievalStackVersion(threshold: string): CfnProps {
  const app = new App({ context: { groundingThreshold: threshold } });
  const ingestion = buildIngestionStack(app, false);
  return guardrailVersionProps(Template.fromStack(buildRetrievalStack(app, ingestion, false)));
}

// FITNESS (ADR-0008, author-owned): the grounding threshold is a deploy-time knob the eval harness
// is meant to calibrate. Asserted on RagRetrievalStack, the only stack with a guardrail (D-109). If tuning it does not cut a new guardrail VERSION, the knob is decorative.
describe('fitness: grounding threshold cuts a new guardrail version (ADR-0008)', () => {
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
    const app = new App();
    const props = guardrailVersionProps(Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false)));
    expect(props.Description as string).toContain('0.7');
    expect(retrievalStackVersion('0.7')).toEqual(props);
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

// D-118 (amends D-99): the output PII list drops NAME (team names double as first names and were
// masked as {NAME}), and the input-output guardrail version description carries a fingerprint of
// the list. Without it a changed list updates the guardrail draft only and CloudFormation keeps the
// old version (same trap as the grounding threshold above).
describe('fitness: output PII list and its version fingerprint (D-118)', () => {
  const ioVersionDescription = (context: Record<string, string> = {}): string => {
    const app = new App({ context });
    const template = Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false));
    const versions = Object.values(template.findResources('AWS::Bedrock::GuardrailVersion'))
      .map((r) => String((r as { Properties: CfnProps }).Properties.Description))
      .filter((d) => d.startsWith('Input filters'));
    expect(versions).toHaveLength(1);
    return versions[0];
  };

  it('does not mask NAME, EMAIL, PHONE or USERNAME, and still masks the other 6 entities (D-125)', () => {
    const app = new App();
    const template = Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false));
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
  // the content filters as well as the PII list. D-155 (ticket 72, ADR-0008 amendment, owner-approved
  // 2026-11-25): it covers each denied topic too.
  it('fingerprints the synthesized PII list, filter strengths and denied topics together', () => {
    const app = new App();
    const template = Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false));
    const io = Object.values(template.findResources('AWS::Bedrock::Guardrail'))
      .map((r) => (r as { Properties: CfnProps }).Properties)
      .find((p) => p.ContextualGroundingPolicyConfig === undefined)!;
    const pii = (io.SensitiveInformationPolicyConfig as { PiiEntitiesConfig: { Type: string }[] })
      .PiiEntitiesConfig.map((e) => e.Type);
    const filterItems = (io.ContentPolicyConfig as { FiltersConfig: { Type: string; InputStrength: string }[] })
      .FiltersConfig.map((f) => `${f.Type}=${f.InputStrength}`);
    type CfnTopic = { Name: string; Definition: string; Examples?: string[]; InputEnabled?: boolean; OutputEnabled?: boolean };
    const topics = (io.TopicPolicyConfig as { TopicsConfig: CfnTopic[] }).TopicsConfig.map((t) => ({
      name: t.Name, definition: t.Definition, examples: t.Examples ?? [],
      inputEnabled: t.InputEnabled === true, outputEnabled: t.OutputEnabled === true,
    }));
    expect(ioVersionDescription()).toEqual(
      ioGuardrailVersionDescription('classic', [...pii, ...filterItems, ...deniedTopicPolicyItems(topics)]),
    );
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
