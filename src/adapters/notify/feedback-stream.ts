// Reads the DynamoDB stream event of FeedbackTable into FeedbackChange values (ticket 71). The
// stream sends images in the raw AttributeValue shape ({ "S": "..." }); every field the notifier
// reads is a string, so it reads `S` only. The event types are declared here, not imported, as
// `adapters/serving/lambda-handler.ts` does for API Gateway.
import type { FeedbackChange } from '../../modules/serving/feedback-notify.js';

type Image = Record<string, { S?: string } | undefined>;

export interface DynamoStreamRecord {
  readonly eventName?: string;
  readonly dynamodb?: { readonly Keys?: Image; readonly NewImage?: Image; readonly OldImage?: Image };
}

export interface DynamoStreamEvent {
  readonly Records?: readonly DynamoStreamRecord[];
}

const s = (image: Image | undefined, name: string): string | undefined => image?.[name]?.S;

export function toFeedbackChanges(event: DynamoStreamEvent, partitionKeyName = 'pk'): FeedbackChange[] {
  return (event.Records ?? []).flatMap((r) => {
    const img = r.dynamodb;
    const traceId = s(img?.Keys, partitionKeyName) ?? s(img?.NewImage, partitionKeyName);
    if (!traceId) return [];
    const read = (name: string) => s(img?.NewImage, name);
    const change: FeedbackChange = {
      traceId,
      ...(read('verdict') ? { verdict: read('verdict') } : {}),
      ...(s(img?.OldImage, 'verdict') ? { oldVerdict: s(img?.OldImage, 'verdict') } : {}),
      ...(read('timestamp') ? { timestamp: read('timestamp') } : {}),
      ...(read('category') ? { category: read('category') } : {}),
      ...(read('comment') ? { comment: read('comment') } : {}),
      ...(read('sourceIp') ? { sourceIp: read('sourceIp') } : {}),
    };
    return [change];
  });
}
