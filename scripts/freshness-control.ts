#!/usr/bin/env node
// Deliberate operator-only control for P6a. It is not an HTTP endpoint: the destination account's
// operator identity performs the mutation, and resume records all three withdrawal checks.
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { makeDynamoDocumentClient } from '../src/adapters/dynamo/client.js';

export type FreshnessControlAction = 'pause' | 'resume';

export interface FreshnessControlRequest {
  readonly action: FreshnessControlAction;
  readonly tableName: string;
  readonly operator: string;
  readonly reason?: string;
  readonly verificationReference?: string;
}

function option(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`);
  return value;
}

function required(args: readonly string[], name: string): string {
  const value = option(args, name)?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

export function parseFreshnessControl(args: readonly string[]): FreshnessControlRequest {
  const action = args[0];
  if (action !== 'pause' && action !== 'resume') {
    throw new Error('Usage: freshness-control.ts <pause|resume> --table <name> --operator <name> [--reason <text>|--verification-reference <reference>]');
  }
  const request = {
    action,
    tableName: required(args, '--table'),
    operator: required(args, '--operator'),
  } as const;
  if (action === 'pause') return { ...request, reason: required(args, '--reason') };
  for (const flag of ['--s3-verified', '--exact-verified', '--semantic-verified']) {
    if (!args.includes(flag)) throw new Error(`resume requires ${flag}`);
  }
  return { ...request, verificationReference: required(args, '--verification-reference') };
}

export function controlCommand(request: FreshnessControlRequest, now = new Date().toISOString()): UpdateCommand {
  if (request.action === 'pause') {
    if (!request.reason?.trim()) throw new Error('pause requires a reason');
    return new UpdateCommand({
      TableName: request.tableName,
      Key: { pk: 'pause' },
      // OPERATOR is reserved by DynamoDB, so it must be expressed through an attribute-name alias.
      UpdateExpression: 'SET engaged = :engaged, reason = :reason, engagedAt = :now, #operator = :operator',
      ExpressionAttributeNames: { '#operator': 'operator' },
      ExpressionAttributeValues: { ':engaged': true, ':reason': request.reason, ':now': now, ':operator': request.operator },
    });
  }
  if (!request.verificationReference?.trim()) throw new Error('resume requires a verification reference');
  return new UpdateCommand({
    TableName: request.tableName,
    Key: { pk: 'pause' },
    // Keep the original pause reason intact while recording explicit, source-projection checks.
    UpdateExpression: 'SET engaged = :engaged, resumedAt = :now, resumedBy = :operator, resumeVerification = :verification, s3Verified = :verified, exactVerified = :verified, semanticVerified = :verified',
    ExpressionAttributeValues: {
      ':engaged': false,
      ':now': now,
      ':operator': request.operator,
      ':verification': request.verificationReference,
      ':verified': true,
    },
  });
}

async function main(args: readonly string[]): Promise<void> {
  const request = parseFreshnessControl(args);
  await makeDynamoDocumentClient().send(controlCommand(request));
  console.log(`Freshness control ${request.action} recorded for ${request.tableName}.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
