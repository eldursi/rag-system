// `scripts/deploy-dev.sh --preflight` (ticket 00d, D-67): account checks with one fix line per
// failure. All calls are reads except 1 opt-out model probe (D-67 amendment, 2026-11-18). These tests spawn the real script with a FAKE `aws` first on PATH that returns canned
// JSON per call and logs every call, so nothing here reaches AWS.
// Own file with a 30 s timeout: the residency check spawns tsx (see tests/deploy-script-cli.test.ts).
import { describe, it, expect, vi } from 'vitest';
import { execFile, execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

vi.setConfig({ testTimeout: 30_000 });

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(REPO, 'scripts', 'deploy-dev.sh');
const run = promisify(execFile);
const ACCOUNT = '123456789012';
const MONITOR_ARN = 'arn:aws:ce::123456789012:anomalymonitor/11111111-2222-3333-4444-555555555555';
const OPS_TOPIC_ARN = `arn:aws:sns:eu-west-1:${ACCOUNT}:RagIngestionStack-OpsAlerts0A1B2C3D-AbCdEfGh1234`;
const PROFILE_ARN = `arn:aws:bedrock:eu-west-1:${ACCOUNT}:inference-profile/eu.anthropic.fake-v1:0`;

// The fake is steered by env vars so one script serves every scenario.
const FAKE_AWS = `#!/usr/bin/env bash
echo "$*" >> "$FAKE_AWS_LOG"
case "$1 $2" in
  "sts get-caller-identity") echo "{\\"Account\\":\\"\${FAKE_ACCOUNT:-${ACCOUNT}}\\"}" ;;
  "cloudformation describe-stacks")
    case "$*" in
      *RagRetrievalStack*)
        if [ -n "\${FAKE_API_TYPE:-}" ]; then echo '{"Stacks":[{"StackName":"RagRetrievalStack","Outputs":[{"OutputKey":"QueryApiEndpoint0403CC38","OutputValue":"https://abc123defg.execute-api.eu-west-1.amazonaws.com/prod/"}]}]}'
        else [ "\${FAKE_OUR_STACKS:-no}" = yes ] && echo '{"Stacks":[]}' || { echo "does not exist" >&2; exit 254; }; fi ;;
      *RagIngestionStack*) [ "\${FAKE_OUR_STACKS:-no}" = yes ] && echo '{"Stacks":[]}' || { echo "does not exist" >&2; exit 254; } ;;
      *) [ "\${FAKE_BOOTSTRAP:-yes}" = yes ] && echo '{"Stacks":[]}' || { echo "does not exist" >&2; exit 254; } ;;
    esac ;;
  "cloudformation describe-stack-resources")
    case "\${FAKE_STACK_PROFILE:-nostack}" in
      present) echo '{"StackResources":[{"LogicalResourceId":"GenerationProfile","PhysicalResourceId":"arn:aws:bedrock:eu-west-1:${ACCOUNT}:application-inference-profile/abc123","ResourceType":"AWS::Bedrock::ApplicationInferenceProfile","ResourceStatus":"CREATE_COMPLETE"}]}' ;;
      missing) echo '{"StackResources":[{"LogicalResourceId":"CostTable","PhysicalResourceId":"t","ResourceType":"AWS::DynamoDB::Table","ResourceStatus":"CREATE_COMPLETE"}]}' ;;
      *) echo "An error occurred (ValidationError) when calling the DescribeStackResources operation: Stack with id RagRetrievalStack does not exist" >&2; exit 254 ;;
    esac ;;
  "apigateway get-rest-api")
    echo "{\\"id\\":\\"abc123defg\\",\\"endpointConfiguration\\":{\\"types\\":[\\"\${FAKE_API_TYPE}\\"]},\\"securityPolicy\\":\\"\${FAKE_API_POLICY:-TLS_1_0}\\"}" ;;
  "bedrock get-inference-profile")
    echo '{"inferenceProfileArn":"${PROFILE_ARN}","type":"SYSTEM_DEFINED","models":[{"modelArn":"arn:aws:bedrock:eu-west-1::foundation-model/anthropic.fake-v1:0"},{"modelArn":"arn:aws:bedrock:eu-central-1::foundation-model/anthropic.fake-v1:0"}]}' ;;
  "bedrock get-foundation-model-availability")
    echo "{\\"modelId\\":\\"anthropic.fake-v1:0\\",\\"authorizationStatus\\":\\"AUTHORIZED\\",\\"entitlementAvailability\\":\\"AVAILABLE\\",\\"regionAvailability\\":\\"\${FAKE_REGION_AVAIL:-NOT_AVAILABLE}\\",\\"agreementAvailability\\":{\\"status\\":\\"\${FAKE_AGREEMENT:-AVAILABLE}\\"}}" ;;
  "bedrock get-foundation-model")
    echo "{\\"modelDetails\\":{\\"modelId\\":\\"anthropic.fake-v1:0\\",\\"modelLifecycle\\":{\\"status\\":\\"\${FAKE_LIFECYCLE:-ACTIVE}\\"}}}" ;;
  "bedrock-runtime converse")
    if [ "\${FAKE_PROBE:-ok}" = ok ]; then echo '{"output":{"message":{"role":"assistant","content":[{"text":"H"}]}},"stopReason":"max_tokens","usage":{"inputTokens":8,"outputTokens":1,"totalTokens":9}}'
    else printf '\\nAn error occurred (ResourceNotFoundException) when calling the Converse operation: Access denied. This Model is marked by provider as Legacy and you have not been actively using the model in the last 30 days. Please upgrade to an active model on Amazon Bedrock\\n' >&2; exit 254; fi ;;
  "bedrock get-use-case-for-model-access") echo '{"formData":"e30="}' ;;
  "ce list-cost-allocation-tags")
    if [ "\${FAKE_COST_TAG:-Active}" = Denied ]; then echo 'An error occurred (AccessDeniedException) when calling the ListCostAllocationTags operation' >&2; exit 254; fi
    echo "{\\"CostAllocationTags\\":[{\\"TagKey\\":\\"project\\",\\"Status\\":\\"\${FAKE_COST_TAG:-Active}\\"}]}" ;;
  "ce get-anomaly-monitors")
    case "\${FAKE_MONITORS:-none}" in
      service) echo '{"AnomalyMonitors":[{"MonitorArn":"${MONITOR_ARN}","MonitorName":"Default-Services-Monitor","MonitorType":"DIMENSIONAL","MonitorDimension":"SERVICE"}]}' ;;
      denied) echo "An error occurred (AccessDeniedException) when calling the GetAnomalyMonitors operation" >&2; exit 254 ;;
      *) echo '{"AnomalyMonitors":[]}' ;;
    esac ;;
  "sns list-topics")
    case "\${FAKE_OPS_TOPIC:-none}" in
      none) echo '{"Topics":[{"TopicArn":"arn:aws:sns:eu-west-1:${ACCOUNT}:other-project-alerts"}]}' ;;
      *) echo '{"Topics":[{"TopicArn":"arn:aws:sns:eu-west-1:${ACCOUNT}:other-project-alerts"},{"TopicArn":"${OPS_TOPIC_ARN}"}]}' ;;
    esac ;;
  "sns list-subscriptions-by-topic")
    case "\${FAKE_OPS_TOPIC:-none}" in
      pending) echo '{"Subscriptions":[{"SubscriptionArn":"PendingConfirmation","Protocol":"email","Endpoint":"ops@example.com","TopicArn":"${OPS_TOPIC_ARN}"}]}' ;;
      *) echo '{"Subscriptions":[{"SubscriptionArn":"${OPS_TOPIC_ARN}:0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b","Protocol":"email","Endpoint":"ops@example.com","TopicArn":"${OPS_TOPIC_ARN}"}]}' ;;
    esac ;;
  *) echo "fake aws: unexpected $*" >&2; exit 99 ;;
esac
`;

function setup(): { PATH: string; log: string } {
  const dir = mkdtempSync(join(tmpdir(), 'rag-fake-aws-'));
  writeFileSync(join(dir, 'aws'), FAKE_AWS);
  chmodSync(join(dir, 'aws'), 0o755);
  return { PATH: `${dir}:${process.env.PATH}`, log: join(dir, 'calls.log') };
}

async function preflight(args: string[], env: Record<string, string> = {}) {
  const { PATH, log } = setup();
  writeFileSync(log, '');
  try {
    const { stdout, stderr } = await run('bash', [SCRIPT, ...args], {
      cwd: REPO,
      env: { ...process.env, PATH, FAKE_AWS_LOG: log, MODEL_ARN: '', ANSWERABILITY_MODEL_ARN: '', MODEL_PROFILE_ID: '', OPS_ALERT_EMAIL: '', ...env },
    });
    return { code: 0, stdout, stderr, calls: readFileSync(log, 'utf8') };
  } catch (error) {
    const e = error as { code?: number; stdout?: string; stderr?: string };
    return { code: e.code ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '', calls: readFileSync(log, 'utf8') };
  }
}

const GOOD = ['--preflight', '--context', `expectedAccountId=${ACCOUNT}`, '--context', 'opsAlertEmail=ops@example.com'];
const fixLines = (out: string) => out.split('\n').filter((l) => l.trim().startsWith('fix:'));

describe('deploy-dev.sh --preflight', () => {
  it('passes when every input is right, and makes only read calls plus 1 model probe', async () => {
    const { code, stdout, calls } = await preflight(GOOD);
    expect(stdout).toContain('preflight: all checks passed');
    expect(code).toBe(0);
    expect(stdout).not.toContain('FAIL');
    // Residency (D-56) runs through the existing function on the resolved profile ARN.
    expect(stdout).toContain('model residency: every destination region is allowed');
    const verbs = calls.split('\n').filter(Boolean).map((l) => l.split(' ').slice(0, 2).join(' '));
    for (const v of verbs) expect(v).toMatch(/^(sts get-caller-identity|cloudformation describe-stacks|cloudformation describe-stack-resources|apigateway get-rest-api|bedrock get-[a-z-]+|bedrock-runtime converse|ce list-cost-allocation-tags|ce get-anomaly-monitors|sns list-topics|sns list-subscriptions-by-topic)$/);
  });

  it('passes the lifecycle check and the 1-token probe of the profile ARN', async () => {
    const { code, stdout, calls } = await preflight(GOOD);
    expect(code).toBe(0);
    expect(stdout).toContain('PASS modelArn: anthropic.fake-v1:0 lifecycle ACTIVE');
    expect(stdout).toMatch(/PASS modelArn: probe of \S+ answered \(cost about 1 output token/);
    expect(calls).toContain('bedrock get-foundation-model --model-identifier anthropic.fake-v1:0');
    const probes = calls.split('\n').filter((l) => l.startsWith('bedrock-runtime converse'));
    expect(probes).toHaveLength(1);
    expect(probes[0]).toContain(`--model-id ${PROFILE_ARN}`);
    expect(probes[0]).toContain('"maxTokens":1');
  });

  it('skips the probe with PREFLIGHT_SKIP_MODEL_PROBE=1', async () => {
    const { code, stdout, calls } = await preflight(GOOD, { PREFLIGHT_SKIP_MODEL_PROBE: '1' });
    expect(code).toBe(0);
    expect(calls).not.toContain('bedrock-runtime');
    expect(stdout).toContain('WARN modelArn: model probe skipped (PREFLIGHT_SKIP_MODEL_PROBE=1)');
  });

  it('fails on a LEGACY base model with the fix to choose an ACTIVE model', async () => {
    const { code, stdout } = await preflight(GOOD, { FAKE_LIFECYCLE: 'LEGACY' });
    expect(code).toBe(1);
    expect(stdout).toContain('FAIL modelArn: anthropic.fake-v1:0 is LEGACY');
    expect(stdout).toContain('fix: choose an ACTIVE model: deploy with MODEL_PROFILE_ID=eu.<model>');
    expect(stdout).toContain('preflight: 1 failed');
  });

  it('fails with the service message when the probe call is refused', async () => {
    const { code, stdout } = await preflight(GOOD, { FAKE_PROBE: 'denied' });
    expect(code).toBe(1);
    expect(stdout).toContain(`FAIL modelArn: probe of ${PROFILE_ARN} refused: An error occurred (ResourceNotFoundException)`);
    expect(stdout).toContain('Access denied. This Model is marked by provider as Legacy');
    expect(stdout).toContain('preflight: 1 failed');
  });

  it('does not fail on regionAvailability, it only reports it', async () => {
    const { code, stdout } = await preflight(GOOD, { FAKE_REGION_AVAIL: 'NOT_AVAILABLE' });
    expect(code).toBe(0);
    expect(stdout).toContain('regionAvailability NOT_AVAILABLE, reported only');
  });

  it('fails with 3 fix lines for a wrong account, a missing bootstrap and an unavailable base model', async () => {
    const { code, stdout } = await preflight(GOOD, { FAKE_ACCOUNT: '999999999999', FAKE_BOOTSTRAP: 'no', FAKE_AGREEMENT: 'NOT_AVAILABLE' });
    expect(code).toBe(1);
    expect(fixLines(stdout)).toHaveLength(3);
    expect(stdout).toContain('FAIL account 999999999999 is not expectedAccountId 123456789012');
    expect(stdout).toContain('pnpm exec cdk bootstrap aws://123456789012/eu-west-1');
    expect(stdout).toContain('anthropic.fake-v1:0 not usable');
    expect(stdout).toContain('preflight: 3 failed');
  });

  it('fails when the region is not eu-west-1', async () => {
    const { code, stdout } = await preflight(GOOD, { REGION: 'us-east-1' });
    expect(code).toBe(1);
    expect(stdout).toContain('FAIL region us-east-1 is not eu-west-1');
  });

  it('fails when expectedAccountId or opsAlertEmail is missing', async () => {
    const { code, stdout } = await preflight(['--preflight'], { EXPECTED_ACCOUNT_ID: '', OPS_ALERT_EMAIL: '' });
    expect(code).toBe(1);
    expect(stdout).toContain('FAIL expectedAccountId is not set');
    expect(stdout).toContain('FAIL opsAlertEmail is not set');
  });

  it('accepts expectedAccountId and opsAlertEmail from the environment', async () => {
    const { code } = await preflight(['--preflight'], { EXPECTED_ACCOUNT_ID: ACCOUNT, OPS_ALERT_EMAIL: 'ops@example.com' });
    expect(code).toBe(0);
  });

  it('warns about an inactive cost tag on a first deploy (no stack yet) and still passes (D-145)', async () => {
    const { code, stdout } = await preflight(GOOD, { FAKE_COST_TAG: 'Inactive' });
    expect(code).toBe(0);
    expect(stdout).toContain('WARN cost-allocation tag project is not Active');
    expect(stdout).toContain('after the first deploy');
    expect(fixLines(stdout)).toHaveLength(0);
  });

  it('fails on an inactive cost tag once our stacks exist (D-145)', async () => {
    const { code, stdout } = await preflight(GOOD, { FAKE_COST_TAG: 'Inactive', FAKE_OUR_STACKS: 'yes' });
    expect(code).toBe(1);
    expect(stdout).toContain('FAIL cost-allocation tag project is not Active');
    expect(fixLines(stdout).join('\n')).toContain('Billing');
  });

  // Chief review of D-145: a member account of an Organization may not read the tag status. An
  // unreadable status is not proof that the tag is inactive, so it warns instead of failing.
  it('warns, not fails, when the cost tag status cannot be read, even once our stacks exist (D-145)', async () => {
    const { code, stdout } = await preflight(GOOD, { FAKE_COST_TAG: 'Denied', FAKE_OUR_STACKS: 'yes' });
    expect(code).toBe(0);
    expect(stdout).toContain('WARN cost-allocation tag project: status could not be read');
    expect(fixLines(stdout)).toHaveLength(0);
  });

  it('passes an Active cost tag when our stacks exist', async () => {
    const { code, stdout } = await preflight(GOOD, { FAKE_OUR_STACKS: 'yes' });
    expect(code).toBe(0);
    expect(stdout).toContain('PASS cost-allocation tag project is Active');
  });

  it('fails when the account already holds an AWS-services anomaly monitor and none is configured', async () => {
    const { code, stdout } = await preflight(GOOD, { FAKE_MONITORS: 'service', ANOMALY_MONITOR_ARN: '' });
    expect(code).toBe(1);
    expect(stdout).toContain('FAIL the account already holds an AWS-services Cost Anomaly monitor');
    expect(stdout).toContain(`fix: pass --context anomalyMonitorArn=${MONITOR_ARN}`);
  });

  it('passes with an existing monitor when anomalyMonitorArn or organizationManagementAccount=true is set', async () => {
    for (const extra of [['--context', `anomalyMonitorArn=${MONITOR_ARN}`], ['--context', 'organizationManagementAccount=true']]) {
      const { code, stdout } = await preflight([...GOOD, ...extra], { FAKE_MONITORS: 'service' });
      expect(code).toBe(0);
      expect(stdout).toContain('PASS Cost Anomaly monitor');
    }
    const viaEnv = await preflight(GOOD, { FAKE_MONITORS: 'service', ANOMALY_MONITOR_ARN: MONITOR_ARN });
    expect(viaEnv.code).toBe(0);
  });

  it('warns, and does not fail, when Cost Explorer denies the monitor listing', async () => {
    const { code, stdout } = await preflight(GOOD, { FAKE_MONITORS: 'denied' });
    expect(code).toBe(0);
    expect(stdout).toContain('WARN cannot list Cost Anomaly monitors');
  });

  // D-94 (failure mode O1): an unconfirmed email subscription delivers no alarm at all.
  it('warns when the existing OpsAlerts email subscription is still PendingConfirmation', async () => {
    const { code, stdout, calls } = await preflight(GOOD, { FAKE_OPS_TOPIC: 'pending' });
    expect(code).toBe(0);
    expect(stdout).toContain('WARN ops alert email subscription on RagIngestionStack-OpsAlerts0A1B2C3D-AbCdEfGh1234 is PendingConfirmation');
    expect(stdout).toContain('click the AWS Notifications email');
    expect(calls).toContain(`sns list-subscriptions-by-topic --topic-arn ${OPS_TOPIC_ARN}`);
  });

  it('passes when the existing OpsAlerts email subscription is confirmed', async () => {
    const { code, stdout } = await preflight(GOOD, { FAKE_OPS_TOPIC: 'confirmed' });
    expect(code).toBe(0);
    expect(stdout).toContain('PASS ops alert email subscription is confirmed');
    expect(stdout).not.toContain('WARN ops alert');
  });

  it('passes as a first deploy when no OpsAlerts topic exists yet', async () => {
    const { code, stdout, calls } = await preflight(GOOD, { FAKE_OPS_TOPIC: 'none' });
    expect(code).toBe(0);
    expect(stdout).toContain('PASS no OpsAlerts topic yet (first deploy)');
    expect(calls).not.toContain('sns list-subscriptions-by-topic');
  });

  it('checks the judge model too when ANSWERABILITY_MODEL_ARN is set', async () => {
    const { code, calls } = await preflight(GOOD, { ANSWERABILITY_MODEL_ARN: PROFILE_ARN });
    expect(code).toBe(0);
    expect(calls.match(/bedrock get-inference-profile/g)).toHaveLength(4); // 2 per model: preflight lookup + residency lookup
  });

  // D-107: CDK creates the tagged application inference profile. After a deploy, the preflight
  // checks that RagRetrievalStack holds it; without it model spend is untagged and the budget is blind.
  describe('the stack application inference profile (D-107)', () => {
    it('passes as a first deploy when RagRetrievalStack does not exist yet', async () => {
      const { code, stdout, calls } = await preflight(GOOD);
      expect(code).toBe(0);
      expect(stdout).toContain('PASS no RagRetrievalStack yet (first deploy): CDK creates the tagged application inference profile');
      expect(calls).toContain('cloudformation describe-stack-resources --stack-name RagRetrievalStack');
    });

    it('passes when the deployed stack holds its profile', async () => {
      const { code, stdout } = await preflight(GOOD, { FAKE_STACK_PROFILE: 'present' });
      expect(code).toBe(0);
      expect(stdout).toContain(`PASS RagRetrievalStack holds its tagged application inference profile arn:aws:bedrock:eu-west-1:${ACCOUNT}:application-inference-profile/abc123`);
    });

    it('warns, and does not fail, when the deployed stack has no profile', async () => {
      const { code, stdout } = await preflight(GOOD, { FAKE_STACK_PROFILE: 'missing' });
      expect(code).toBe(0);
      expect(stdout).toContain('WARN RagRetrievalStack has no application inference profile: model spend is untagged');
      expect(stdout).toContain('deploy again with --deploy');
    });

    it('does not look for a stack profile when MODEL_ARN is already an application profile', async () => {
      const handMade = `arn:aws:bedrock:eu-west-1:${ACCOUNT}:application-inference-profile/handmade1`;
      const { code, stdout, calls } = await preflight(GOOD, { MODEL_ARN: handMade, FAKE_STACK_PROFILE: 'missing' });
      expect(code).toBe(0);
      expect(stdout).toContain('PASS modelArn is an application inference profile; the stack uses it as it is');
      expect(calls).not.toContain('describe-stack-resources');
    });
  });

  // D-169: API Gateway refuses the endpoint type and the enhanced TLS policy in 1 update, so an API that
  // is still EDGE needs 2 deploys. The preflight reads the live API and names the deploy to run.
  describe('query API endpoint migration (D-169)', () => {
    const MIGRATE = [...GOOD, '--context', 'queryApiMigration=regional-first'];

    it('passes on a first deploy (no stack): the API is created with the end state', async () => {
      const { code, stdout, calls } = await preflight(GOOD);
      expect(code).toBe(0);
      expect(stdout).toContain('PASS no query API yet: it is created REGIONAL with TLS 1.2 or 1.3 in 1 deploy');
      expect(calls).not.toContain('apigateway');
    });

    it('fails on an EDGE API without the flag, with the 2-deploy fix', async () => {
      const { code, stdout, calls } = await preflight(GOOD, { FAKE_API_TYPE: 'EDGE' });
      expect(code).toBe(1);
      expect(calls).toContain('apigateway get-rest-api --rest-api-id abc123defg');
      expect(stdout).toContain('FAIL query API abc123defg is EDGE: API Gateway refuses the endpoint type and the TLS policy in 1 update (D-169)');
      expect(stdout).toContain('fix: deploy with --context queryApiMigration=regional-first, then deploy again without it');
    });

    it('passes on an EDGE API with the flag and names the second deploy', async () => {
      const { code, stdout } = await preflight(MIGRATE, { FAKE_API_TYPE: 'EDGE' });
      expect(code).toBe(0);
      expect(stdout).toContain('PASS query API abc123defg is EDGE: this deploy changes only the endpoint type; deploy again without queryApiMigration');
    });

    it('fails with the flag once the API has the enhanced policy (the flag would remove it)', async () => {
      const { code, stdout } = await preflight(MIGRATE, { FAKE_API_TYPE: 'REGIONAL', FAKE_API_POLICY: 'SecurityPolicy_TLS13_1_2_2021_06' });
      expect(code).toBe(1);
      expect(stdout).toContain('FAIL query API abc123defg already has SecurityPolicy_TLS13_1_2_2021_06: queryApiMigration=regional-first would remove it');
      expect(stdout).toContain('fix: deploy without --context queryApiMigration');
    });

    it('passes on a REGIONAL API without the flag (deploy 2 or later)', async () => {
      const { code, stdout } = await preflight(GOOD, { FAKE_API_TYPE: 'REGIONAL' });
      expect(code).toBe(0);
      expect(stdout).toContain('PASS query API abc123defg is REGIONAL (TLS_1_0): this deploy sets the D-169 end state');
    });
  });

  it('--deploy refuses to continue when preflight fails', async () => {
    const { code, stdout, stderr } = await preflight(['--deploy', '--context', 'expectedAccountId=999999999999', '--context', 'opsAlertEmail=ops@example.com']);
    expect(code).toBe(1);
    expect(stderr).toContain('preflight failed');
    expect(stdout).not.toContain('cdk deploy');
    expect(stdout).not.toContain('Model ARN:');
  });
});

// Bug seen 2026-11-25: the script read OPS_ALERT_EMAIL only in the preflight, while CDK reads the email
// only from `--context opsAlertEmail`. A run with the variable alone passed the preflight, and the CDK diff
// then deleted the ops alert email subscription. Now the script passes the variable on to CDK, and it fails
// before CDK when the variable and a --context value differ. The tests never print or log the email to the
// operator: the script output must not contain it.
// A fake `pnpm` records the `exec cdk ...` call and runs every other pnpm call for real (the residency check).
describe('deploy-dev.sh passes opsAlertEmail to CDK', () => {
  const REAL_PNPM = execFileSync('sh', ['-c', 'command -v pnpm']).toString().trim();
  const ENV_EMAIL = 'from-env@example.com';
  const FLAG_EMAIL = 'from-flag@example.com';

  async function diff(args: string[], env: Record<string, string> = {}) {
    const { PATH, log } = setup();
    const dir = dirname(log);
    const cdkLog = join(dir, 'cdk.log');
    writeFileSync(log, '');
    writeFileSync(cdkLog, '');
    writeFileSync(join(dir, 'pnpm'), `#!/usr/bin/env bash
if [ "$1 $2" = "exec cdk" ]; then shift 2; echo "$*" >> "$FAKE_CDK_LOG"; exit 0; fi
exec "${REAL_PNPM}" "$@"
`);
    chmodSync(join(dir, 'pnpm'), 0o755);
    let result: { code: number; stdout: string; stderr: string };
    try {
      const { stdout, stderr } = await run('bash', [SCRIPT, ...args], {
        cwd: REPO,
        env: { ...process.env, PATH, FAKE_AWS_LOG: log, FAKE_CDK_LOG: cdkLog, MODEL_ARN: PROFILE_ARN, ANSWERABILITY_MODEL_ARN: '', MODEL_PROFILE_ID: '', OPS_ALERT_EMAIL: '', ...env },
      });
      result = { code: 0, stdout, stderr };
    } catch (error) {
      const e = error as { code?: number; stdout?: string; stderr?: string };
      result = { code: e.code ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
    }
    return { ...result, cdk: readFileSync(cdkLog, 'utf8'), calls: readFileSync(log, 'utf8') };
  }
  const count = (text: string, needle: string) => text.split(needle).length - 1;

  it('passes OPS_ALERT_EMAIL to CDK as --context opsAlertEmail when no --context is given', async () => {
    const { code, stdout, stderr, cdk } = await diff([], { OPS_ALERT_EMAIL: ENV_EMAIL });
    expect(code).toBe(0);
    expect(cdk).toContain('diff RagIngestionStack RagRetrievalStack');
    expect(count(cdk, 'opsAlertEmail=')).toBe(1);
    expect(cdk).toContain(`--context opsAlertEmail=${ENV_EMAIL}`);
    expect(stdout + stderr).not.toContain(ENV_EMAIL);
  });

  it('passes the --context value through once when the variable is not set', async () => {
    const { code, cdk } = await diff(['--context', `opsAlertEmail=${FLAG_EMAIL}`]);
    expect(code).toBe(0);
    expect(count(cdk, 'opsAlertEmail=')).toBe(1);
    expect(cdk).toContain(`opsAlertEmail=${FLAG_EMAIL}`);
  });

  it('adds no opsAlertEmail context when neither the variable nor the flag is set', async () => {
    const { code, cdk } = await diff([]);
    expect(code).toBe(0);
    expect(cdk).toContain('diff RagIngestionStack RagRetrievalStack');
    expect(cdk).not.toContain('opsAlertEmail');
  });

  it('does not repeat the context when the variable and --context agree', async () => {
    for (const flag of [['--context', `opsAlertEmail=${ENV_EMAIL}`], [`--context=opsAlertEmail=${ENV_EMAIL}`]]) {
      const { code, cdk } = await diff(flag, { OPS_ALERT_EMAIL: ENV_EMAIL });
      expect(code).toBe(0);
      expect(count(cdk, 'opsAlertEmail=')).toBe(1);
    }
  });

  it('fails before CDK, without printing either value, when the variable and --context differ', async () => {
    for (const flag of [['--context', `opsAlertEmail=${FLAG_EMAIL}`], [`--context=opsAlertEmail=${FLAG_EMAIL}`]]) {
      const { code, stdout, stderr, cdk } = await diff(flag, { OPS_ALERT_EMAIL: ENV_EMAIL });
      expect(code).not.toBe(0);
      expect(stderr).toContain('OPS_ALERT_EMAIL');
      expect(stderr).toContain('opsAlertEmail');
      expect(stderr).toContain('differ');
      expect(stdout + stderr).not.toContain(ENV_EMAIL);
      expect(stdout + stderr).not.toContain(FLAG_EMAIL);
      expect(cdk).toBe('');
    }
  });

  it('also fails on a difference in --preflight mode, before any AWS call', async () => {
    const { code, stderr, calls } = await diff(['--preflight', '--context', `opsAlertEmail=${FLAG_EMAIL}`], { OPS_ALERT_EMAIL: ENV_EMAIL });
    expect(code).not.toBe(0);
    expect(stderr).toContain('differ');
    expect(calls).toBe('');
  });
});
