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

type CfnProps = Record<string, unknown>;

// The single GuardrailVersion resource synthesized at a given threshold, as CloudFormation sees it.
function guardrailVersionProps(template: Template): CfnProps {
  const found = template.findResources('AWS::Bedrock::GuardrailVersion');
  const ids = Object.keys(found);
  expect(ids, 'exactly one AWS::Bedrock::GuardrailVersion per stack').toHaveLength(1);
  return (found[ids[0]] as { Properties: CfnProps }).Properties;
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
