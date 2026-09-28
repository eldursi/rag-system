// Two deployed-shape limits that fail OPEN, and were guarded by nothing.
//
// Both were verified true against the synthesized templates on 2026-09-28 - and that is exactly
// the problem this file fixes. A property that is merely true today is one refactor away from
// being false, and neither of these announces its own removal: delete either and every test stays
// green, the stacks still deploy, and the system keeps answering questions. It is simply less
// safe, in a way nobody would notice until it mattered.
//
// That is the shared property, and the reason they sit in one file rather than two: they are the
// limits whose absence is silent. Everything else this repo protects fails CLOSED and says so.
//
//   enforceSSL   a bucket policy denying s3:* over plaintext HTTP. Without it the corpus - the
//                employee-readable evidence spine - is reachable unencrypted in transit. Nothing
//                errors; requests just stop being required to use TLS.
//   reserved     the query Lambda's concurrency cap. Without it, concurrent executions are
//   concurrency  unbounded, so a burst multiplies Bedrock spend with no ceiling, and
//                `QueryFnThrottlesAlarm` - which exists to report hitting this cap - can never
//                fire again, because there is no cap to hit.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../infra/retrieval-stack.js';

function templates() {
  const app = new App({ context: { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG' } });
  const ingestion = buildIngestionStack(app, false);
  const retrieval = buildRetrievalStack(app, ingestion, false);
  return { ingestion: Template.fromStack(ingestion), retrieval: Template.fromStack(retrieval) };
}

describe('limits whose removal would be silent', () => {
  it('denies plaintext access to the corpus bucket (enforceSSL)', () => {
    templates().ingestion.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Action: 's3:*',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          }),
        ]),
      },
    });
  });

  it('caps query Lambda concurrency, so the throttles alarm has something to report', () => {
    const fns = templates().retrieval.findResources('AWS::Lambda::Function');
    const reserved = Object.values(fns)
      .map((f) => (f as { Properties?: { ReservedConcurrentExecutions?: number } }).Properties?.ReservedConcurrentExecutions)
      .filter((v): v is number => typeof v === 'number');

    // Asserted as "at least one bounded function", not as a specific id: the query Lambda is the
    // one that spends money per invocation, and pinning its logical id would break on any rename.
    expect(reserved.length, 'no Lambda in RagRetrievalStack bounds its concurrency').toBeGreaterThan(0);
    for (const v of reserved) expect(v).toBeGreaterThan(0);
  });
});
