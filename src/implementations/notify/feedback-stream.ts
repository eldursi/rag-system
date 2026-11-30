// Reads the FeedbackTable stream event into FeedbackChange values. The stream sends images in the
// raw AttributeValue shape ({ "S": "..." }); every field the notifier reads is a string, so it reads
// `S` only. The event types are declared here rather than imported.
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
const NEW_IMAGE_FIELDS = ['verdict', 'timestamp', 'category', 'comment', 'sourceIp'] as const;

export function toFeedbackChanges(event: DynamoStreamEvent): FeedbackChange[] {
  return (event.Records ?? []).flatMap((r) => {
    const img = r.dynamodb;
    const traceId = s(img?.Keys, 'pk') ?? s(img?.NewImage, 'pk');
    if (!traceId) return [];
    const change: { -readonly [K in keyof FeedbackChange]: FeedbackChange[K] } = { traceId };
    for (const field of NEW_IMAGE_FIELDS) {
      const value = s(img?.NewImage, field);
      if (value) change[field] = value;
    }
    const oldVerdict = s(img?.OldImage, 'verdict');
    if (oldVerdict) change.oldVerdict = oldVerdict;
    return [change];
  });
}
