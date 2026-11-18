// Offline inspection and stale-replica simulation; never sends an AWS request.
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const repo = process.argv[2] ?? process.cwd();
const source = p => pathToFileURL(resolve(repo, p)).href;
const { controlCommand } = await import(source('scripts/freshness-control.ts'));
const { DynamoFreshnessGate } = await import(source('src/adapters/dynamo/dynamo-freshness-gate.ts'));
const pause = controlCommand({action:'pause',tableName:'fake',operator:'Hiba',reason:'withdrawal'}).input;
console.log(JSON.stringify({probe:'pause-command-shape',updateExpression:pause.UpdateExpression,aliases:pause.ExpressionAttributeNames ?? null,unaliasedReservedOperator:/\boperator\s*=/.test(pause.UpdateExpression)}));
const now = Date.parse('2026-09-23T12:00:00Z');
const watermarks = ['gitlab','confluence'].map(s => ({pk:`source#${s}`,snapshotCapturedAt:'2026-09-23T11:00:00Z', indexedAt:'2026-09-23T11:30:00Z',jobId:'job-1'}));
// Simulate a completed pause write whose replica still exposes the prior unpaused state.
let request;
const client = {send:async command => {
 request = command.input.RequestItems.fake;
 return {Responses:{fake:[...watermarks,{pk:'pause',engaged:request.ConsistentRead===true}]}};
}};
const result = await new DynamoFreshnessGate(client,{tableName:'fake',requiredSources:['gitlab','confluence'],now:()=>now}).authorizeAnswering();
console.log(JSON.stringify({probe:'stale-replica-after-committed-pause',consistentRead:request.ConsistentRead ?? false,result}));
