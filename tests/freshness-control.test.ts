// Tests the operator CLI `scripts/freshness-control.ts`: the pause and resume commands it builds
// for the freshness control item (D-75).
import { describe, expect, it } from 'vitest';
import { controlCommand, parseFreshnessControl } from '../scripts/freshness-control.js';

describe('freshness operator control', () => {
  it('latches pause with an operator and reason', () => {
    const request = parseFreshnessControl(['pause', '--table', 'freshness', '--operator', 'Hiba', '--reason', 'withdraw document']);
    const command = controlCommand(request, '2026-09-23T12:00:00Z');
    expect(command.input).toMatchObject({
      Key: { pk: 'pause' },
      ExpressionAttributeNames: { '#operator': 'operator' },
      ExpressionAttributeValues: expect.objectContaining({ ':engaged': true, ':reason': 'withdraw document' }),
    });
    // The SET clause is still pinned exactly - this used to be the whole assertion, as a single
    // literal, which broke the moment a REMOVE clause was appended for a real reason. Split so the
    // two halves are asserted for what each does, and a future addition does not read as a
    // regression in the part that did not change.
    expect(command.input.UpdateExpression).toContain(
      'SET engaged = :engaged, reason = :reason, engagedAt = :now, #operator = :operator',
    );
    // And a new withdrawal must not inherit the last one's verification - see the cycle test below.
    for (const stale of ['resumedAt', 'resumedBy', 'resumeVerification', 's3Verified', 'exactVerified', 'semanticVerified']) {
      expect(command.input.UpdateExpression, `pause must REMOVE ${stale}`).toContain(stale);
    }
    expect(command.input.UpdateExpression).toMatch(/\bREMOVE\b/);
  });

  it('refuses resume unless every evidence projection was verified and recorded', () => {
    expect(() => parseFreshnessControl(['resume', '--table', 'freshness', '--operator', 'Hiba'])).toThrow('--s3-verified');
    const request = parseFreshnessControl([
      'resume', '--table', 'freshness', '--operator', 'Hiba',
      '--s3-verified', '--exact-verified', '--semantic-verified',
      '--verification-reference', 'incident-42',
    ]);
    const command = controlCommand(request, '2026-09-23T12:00:00Z');
    expect(command.input).toMatchObject({
      Key: { pk: 'pause' },
      ExpressionAttributeValues: expect.objectContaining({ ':engaged': false, ':verification': 'incident-42', ':verified': true }),
    });
  });
});

// A withdrawal is an incident, and this item is what someone reads during one. Its job is to say
// truthfully whether removal has been verified - so evidence from a PREVIOUS cycle must not be
// present during a new pause.
describe('the pause record does not carry a previous withdrawal forward', () => {
  // Applies a command's SET/REMOVE the way DynamoDB would, so the assertions are about the ITEM an
  // operator sees rather than about expression syntax.
  function apply(item: Record<string, unknown>, command: ReturnType<typeof controlCommand>): Record<string, unknown> {
    const out = { ...item };
    const input = command.input as {
      UpdateExpression: string;
      ExpressionAttributeNames?: Record<string, string>;
      ExpressionAttributeValues?: Record<string, unknown>;
    };
    const names = input.ExpressionAttributeNames ?? {};
    const values = input.ExpressionAttributeValues ?? {};
    const sets = /SET (.*?)(?: REMOVE |$)/.exec(input.UpdateExpression)?.[1] ?? '';
    for (const assignment of sets.split(',').map((a) => a.trim()).filter(Boolean)) {
      const [lhs, rhs] = assignment.split('=').map((a) => a.trim());
      out[names[lhs!] ?? lhs!] = values[rhs!];
    }
    const removes = /REMOVE (.*)$/.exec(input.UpdateExpression)?.[1] ?? '';
    for (const attribute of removes.split(',').map((a) => a.trim()).filter(Boolean)) {
      delete out[names[attribute] ?? attribute];
    }
    return out;
  }

  const pause = (reason: string, at: string) =>
    controlCommand({ action: 'pause', tableName: 't', operator: 'ops', reason }, at);
  const resume = (reference: string, at: string) =>
    controlCommand({ action: 'resume', tableName: 't', operator: 'ops', verificationReference: reference }, at);

  it('shows no verification evidence during a second, unverified withdrawal', () => {
    let item: Record<string, unknown> = { pk: 'pause' };
    item = apply(item, pause('withdraw runbook A', '2026-09-01T00:00:00Z'));
    item = apply(item, resume('evidence://verified-removal-A', '2026-09-02T00:00:00Z'));
    item = apply(item, pause('withdraw runbook B', '2026-09-10T00:00:00Z'));

    expect(item.engaged, 'the second withdrawal is active').toBe(true);
    expect(item.reason).toBe('withdraw runbook B');
    // The whole point: nothing here may suggest THIS withdrawal has been checked.
    for (const stale of ['s3Verified', 'exactVerified', 'semanticVerified', 'resumeVerification', 'resumedAt', 'resumedBy']) {
      expect(item, `${stale} is evidence from the PREVIOUS withdrawal`).not.toHaveProperty(stale);
    }
  });

  it('still records the verification when a resume actually happens', () => {
    let item: Record<string, unknown> = { pk: 'pause' };
    item = apply(item, pause('withdraw runbook A', '2026-09-01T00:00:00Z'));
    item = apply(item, resume('evidence://verified-removal-A', '2026-09-02T00:00:00Z'));

    expect(item.engaged).toBe(false);
    expect(item.resumeVerification).toBe('evidence://verified-removal-A');
    expect(item.s3Verified).toBe(true);
    expect(item.exactVerified).toBe(true);
    expect(item.semanticVerified).toBe(true);
    // Resume deliberately keeps WHO paused and WHY - that history is the point of the record.
    expect(item.reason, 'the pause reason survives a resume').toBe('withdraw runbook A');
    expect(item.engagedAt).toBe('2026-09-01T00:00:00Z');
  });
});

// The usage line is read by an operator mid-incident, so it has to describe the command they will
// actually be allowed to run. It did not: `resume` REQUIRES --s3-verified, --exact-verified and
// --semantic-verified (the parser throws without each), and the usage mentioned none of them while
// presenting --reason and --verification-reference as one optional either/or group. Following it
// produced `resume requires --s3-verified` - a second round trip, during an incident, on the
// command that ends one.
//
// Which flags are required is discovered by removing each from a complete command and seeing
// whether the parser objects, rather than by listing them here - a retyped list would drift from
// the parser the same way the usage line did.
describe('the usage line names every flag the parser demands', () => {
  const usage = (): string => {
    try { parseFreshnessControl([]); return ''; } catch (e) { return (e as Error).message; }
  };
  const rejects = (argv: readonly string[]): boolean => {
    try { parseFreshnessControl(argv); return false; } catch { return true; }
  };

  const COMPLETE: Record<string, readonly string[]> = {
    pause: ['pause', '--table', 't', '--operator', 'op', '--reason', 'why'],
    resume: ['resume', '--table', 't', '--operator', 'op', '--s3-verified', '--exact-verified',
      '--semantic-verified', '--verification-reference', 'ref'],
  };

  for (const [action, argv] of Object.entries(COMPLETE)) {
    it(`documents every flag \`${action}\` cannot run without`, () => {
      const flags = argv.filter((a) => a.startsWith('--'));
      expect(flags.length, 'complete command has no flags - the fixture drifted').toBeGreaterThan(2);
      expect(rejects(argv), `the complete ${action} command should parse`).toBe(false);

      const undocumented = flags.filter((flag) => {
        const without = argv.filter((a, i) => a !== flag && argv[i - 1] !== flag);
        return rejects(without) && !usage().includes(flag);
      });

      expect(
        undocumented,
        `An operator reading the usage line builds a command the parser then refuses. These flags ` +
          `are required for \`${action}\` but the usage does not mention them.`,
      ).toEqual([]);
    });
  }
});
