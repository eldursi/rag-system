// Clock helpers for DynamoDB TTL attributes, which hold epoch seconds.
export const SECONDS_PER_DAY = 86_400;

export const epochSeconds = (): number => Math.floor(Date.now() / 1_000);
