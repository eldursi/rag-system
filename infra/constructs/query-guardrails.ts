// The 2 Bedrock guardrails of the query path and their published versions: the contextual grounding
// guardrail (BLOCK-only, ADR-0008) and the input-output guardrail (question filters, answer PII masks).
// A guardrail-policy change touches only this file. Not a Construct: the resources are created in the
// caller's scope with their original ids, so their logical IDs (and the deployed guardrails) stay.
import { createHash } from 'node:crypto';
import { Stack } from 'aws-cdk-lib';
import { CfnGuardrail, CfnGuardrailVersion } from 'aws-cdk-lib/aws-bedrock';
import type { Construct } from 'constructs';
import { ENV } from '../config.js';
import { guardrailProfileArn, guardrailProfileDestinations } from '../model-region-check.js';
import type { GuardrailTier, QueryContext } from '../../contracts/query-settings.js';

// Content filters the input-output guardrail applies to the question. The answer is not
// content-filtered: it is generated from the approved corpus and grounded in the Answer policy.
// VIOLENCE, INSULTS and MISCONDUCT are MEDIUM (D-125): on HIGH they trip on ordinary ops words
// ("kill the process", "attack surface") from employees.
const INPUT_CONTENT_FILTERS = {
  SEXUAL: 'HIGH', HATE: 'HIGH', VIOLENCE: 'MEDIUM', INSULTS: 'MEDIUM', MISCONDUCT: 'MEDIUM',
} as const;
const PROMPT_ATTACK_STRENGTH = 'HIGH';
// PII the input-output guardrail masks in the answer (ANONYMIZE, output only): credentials and
// personal identifiers that have no place in an answer.
const OUTPUT_PII_ENTITIES = [
  'ADDRESS', 'PASSWORD', 'AWS_ACCESS_KEY', 'AWS_SECRET_KEY', 'CREDIT_DEBIT_CARD_NUMBER',
  'UK_NATIONAL_INSURANCE_NUMBER',
] as const;
// NAME is not masked (D-118): team names double as first names and came back as `{NAME}`.
// EMAIL, PHONE and USERNAME are not masked (D-125): employees ask the docs who to contact.
//
// The version description names the tier and a short fingerprint of the policy (D-118): the PII
// list and, since D-125, each content filter as `TYPE=STRENGTH`. `Description` is the only property
// that makes CloudFormation replace the version, so a changed policy must change it, or the old
// version stays live. Order does not matter. Only letters, digits,
// spaces, commas, dots and hyphens are used; the Bedrock limit is 1-200 characters
// (https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-bedrock-guardrailversion.html).
export function ioGuardrailVersionDescription(tier: GuardrailTier, policy: readonly string[]): string {
  const fingerprint = createHash('sha256').update([...policy].sort().join(',')).digest('hex').slice(0, 8);
  return `Input filters and output PII masking, tier ${tier}, policy ${fingerprint}, D-125. New version cut per tier, filter or PII list change.`;
}

export interface QueryGuardrails {
  // The query Lambda env values (GUARDRAIL_ID, GUARDRAIL_VERSION, IO_GUARDRAIL_ID, IO_GUARDRAIL_VERSION).
  readonly env: {
    readonly guardrailId: string;
    readonly guardrailVersion: string;
    readonly ioGuardrailId: string;
    readonly ioGuardrailVersion: string;
  };
  // Every resource bedrock:ApplyGuardrail needs: both guardrails and, on `standard`, the EU guardrail
  // profile in each destination Region.
  readonly applyResources: readonly string[];
  // Both guardrails with their published versions: the dashboard's text-unit widget.
  readonly versions: ReadonlyArray<{ readonly arn: string; readonly version: string }>;
}

export function createQueryGuardrails(
  scope: Construct,
  settings: Pick<QueryContext, 'groundingThreshold' | 'guardrailTier'>,
): QueryGuardrails {
  const stack = Stack.of(scope);
  // Guardrail: contextual grounding, BLOCK-only (rule 5, ADR-0008). The threshold is a placeholder
  // until the eval harness calibrates it. Bound once and used by both the guardrail and the version
  // description below, so the enforced number and the named number cannot drift apart.
  const groundingThreshold = settings.groundingThreshold;
  // The Standard tier needs a cross-Region guardrail profile: the EU one, whose destinations the
  // deploy-time model Region check verifies (infra/model-region-check.ts). LIMIT: CloudFormation's
  // ContextualGroundingPolicyConfig has no TierConfig, so on `standard` the grounding filter stays on
  // the Classic tier until CloudFormation adds the property.
  const guardrailTier = settings.guardrailTier;
  const crossRegionConfig = guardrailTier === 'standard'
    ? { crossRegionConfig: { guardrailProfileArn: guardrailProfileArn(ENV.region, stack.account) } }
    : {};
  const guardrail = new CfnGuardrail(scope, 'Guardrail', {
    ...crossRegionConfig,
    // The `-s3-vectors` suffix stays: a rename changes deployed names and the API's CloudWatch metrics.
    name: 'rag-grounding-guardrail-s3-vectors',
    blockedInputMessaging: 'This request cannot be processed.',
    blockedOutputsMessaging: "I couldn't find a grounded answer in the docs.",
    contextualGroundingPolicyConfig: {
      // BLOCK and enabled are explicit: without an action the filter can default to NONE (detect
      // only) and ungrounded answers ship. The runtime implementation also refuses the request on a detected
      // GROUNDING filter, so grounding holds even if this config drifts.
      filtersConfig: [{ type: 'GROUNDING', threshold: groundingThreshold, action: 'BLOCK', enabled: true }],
    },
  });
  // The immutable snapshot the query Lambda calls (GUARDRAIL_VERSION), never DRAFT: DRAFT can be
  // changed in the console with no CloudFormation event, so nobody could say which threshold
  // answered a query (D-87). A GuardrailVersion has only 2 properties, and only `Description`
  // forces a new version: a changed threshold updates the guardrail draft in place, so the
  // description must carry the threshold, or the Lambda keeps calling the old snapshot. AWS:
  // https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-manage-versions.html
  // CloudFormation creates the new version before it deletes the old one, so /query never calls a
  // deleted version. The literal threshold, not a hash, so the console shows what a version holds.
  const guardrailVersion = new CfnGuardrailVersion(scope, 'GuardrailVersion', {
    guardrailIdentifier: guardrail.attrGuardrailId,
    description: `Contextual grounding threshold ${groundingThreshold}, tier ${guardrailTier} (ADR-0008). New version cut per threshold or tier change.`,
  });

  // A second, non-grounding guardrail, applied in the generation call to the question (prompt
  // attack, content filters) and the answer (PII masking). It has no grounding filter: grounding
  // stays the single check in the Answer policy (D-49). Versioned like the grounding guardrail.
  const ioGuardrail = new CfnGuardrail(scope, 'InputOutputGuardrail', {
    ...crossRegionConfig,
    name: 'rag-input-output-guardrail-s3-vectors',
    blockedInputMessaging: 'This request cannot be processed.',
    blockedOutputsMessaging: 'This answer cannot be shown.',
    contentPolicyConfig: {
      contentFiltersTierConfig: { tierName: guardrailTier === 'standard' ? 'STANDARD' : 'CLASSIC' },
      filtersConfig: [
        // A prompt-attack filter applies to input only; AWS requires its output strength NONE.
        { type: 'PROMPT_ATTACK', inputStrength: PROMPT_ATTACK_STRENGTH, outputStrength: 'NONE', inputAction: 'BLOCK', inputEnabled: true },
        ...Object.entries(INPUT_CONTENT_FILTERS).map(([type, inputStrength]) => ({
          type, inputStrength, inputAction: 'BLOCK', inputEnabled: true, outputStrength: 'NONE', outputEnabled: false,
        })),
      ],
    },
    sensitiveInformationPolicyConfig: {
      piiEntitiesConfig: OUTPUT_PII_ENTITIES.map((type) => ({
        type, action: 'ANONYMIZE', inputEnabled: false, outputEnabled: true, outputAction: 'ANONYMIZE',
      })),
    },
  });
  const ioGuardrailVersion = new CfnGuardrailVersion(scope, 'InputOutputGuardrailVersion', {
    guardrailIdentifier: ioGuardrail.attrGuardrailId,
    description: ioGuardrailVersionDescription(guardrailTier, [
      ...OUTPUT_PII_ENTITIES,
      `PROMPT_ATTACK=${PROMPT_ATTACK_STRENGTH}`,
      ...Object.entries(INPUT_CONTENT_FILTERS).map(([type, strength]) => `${type}=${strength}`),
    ]),
  });
  // On `standard`, guardrail calls may run in each documented destination region of the EU
  // profile, and the role needs ApplyGuardrail on the profile ARN in every one of them.
  const guardrailProfileResources = guardrailTier === 'standard'
    ? guardrailProfileDestinations(ENV.region).map((region) => guardrailProfileArn(region, stack.account))
    : [];

  return {
    env: {
      guardrailId: guardrail.attrGuardrailId,
      guardrailVersion: guardrailVersion.attrVersion,
      ioGuardrailId: ioGuardrail.attrGuardrailId,
      ioGuardrailVersion: ioGuardrailVersion.attrVersion,
    },
    applyResources: [guardrail.attrGuardrailArn, ioGuardrail.attrGuardrailArn, ...guardrailProfileResources],
    versions: [
      { arn: guardrail.attrGuardrailArn, version: guardrailVersion.attrVersion },
      { arn: ioGuardrail.attrGuardrailArn, version: ioGuardrailVersion.attrVersion },
    ],
  };
}
