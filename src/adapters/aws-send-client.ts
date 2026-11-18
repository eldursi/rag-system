// The minimal shape every AWS SDK v3 client satisfies: a send(command). Adapters depend on this,
// not the concrete client, so tests inject a fake and no adapter reaches for AWS types it doesn't
// need. Lives in adapters/ (AWS boundary), never core (AGENTS.md rule 3).
export interface AwsSendClient {
  send(command: unknown, options?: { abortSignal?: AbortSignal }): Promise<unknown>;
}
