// Offline reproduction: production Router + DynamoCostGuard, simulated SDK replies.
// Run from rag-system with its tsx loader; pass the repo root as first argument.
// No AWS calls or disk state mutations.
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const source = (path) => pathToFileURL(resolve(process.argv[2], path)).href;
const { Router } = await import(source('src/modules/router/router.ts'));
const { AnswerPolicy } = await import(source('src/modules/answering/answer-policy.ts'));
const { DynamoCostGuard } = await import(source('src/adapters/dynamo/dynamo-cost-guard.ts'));
const yes = (value) => ({ ok: true, value });
let generations = 0;
let authorizations = 0;
const client = {
  send: async () => {
    authorizations++;
    if (authorizations > 1) {
      throw {
        name: 'TransactionCanceledException',
        CancellationReasons: [
          { Code: 'None' },
          { Code: 'ConditionalCheckFailed' },
          { Code: 'ConditionalCheckFailed' },
        ],
      };
    }
    return {};
  },
};
const router = new Router({
  costGuard: new DynamoCostGuard(client, { tableName: 'fake', dailyCap: 1 }),
  exactLookup: { lookup: async () => yes([]) },
  liveData: { fetch: async () => yes([]) },
  answerPolicy: new AnswerPolicy({ check: async () => yes({ grounded: true }) }),
  retrieval: {
    retrieve: async () => {
      generations++;
      return yes({
        generatedAnswer: 'Grounded answer',
        passages: [{ text: 'Grounded answer' }],
        citations: [{ startIndex: 0, endIndex: 15, passageRef: 0 }],
      });
    },
  },
});
const outcomes = [];
for (let i = 0; i < 3; i++) {
  outcomes.push((await router.route({ text: 'How does deployment work?' }, 'same-request')).ok);
}
console.log(JSON.stringify({
  dailyCap: 1,
  identicalRequests: 3,
  generationCalls: generations,
  allAllowed: outcomes.every(Boolean),
}));
