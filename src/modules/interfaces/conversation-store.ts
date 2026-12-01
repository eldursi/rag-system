// ConversationStore: the latest turns of a conversation on the Converse path, which has no
// engine session of its own. 1 window of turns per session. A failure is a typed error the Conversation module (src/modules/conversation) turns into a soft fault: a new session, or
// an answer whose turn was not saved.
import type { Result } from '../../core/result/result.js';
import type { ConversationStoreError } from '../../core/errors/errors.js';

// One question and the answer text the Converse path generated for it (citation markers removed);
// '' when the turn was refused or blocked.
export interface Turn {
  readonly question: string;
  readonly answer: string;
  readonly createdAt: string; // ISO 8601
}

// A stored turn and its 1-based number in the session, so the next turn takes the next number.
export interface RecordedTurn extends Turn {
  readonly turnNumber: number;
}

// How many of the latest turns a session keeps.
export const CONVERSATION_WINDOW_TURNS = 3;

export interface ConversationStore {
  // The stored window of the session, oldest first. An unknown or expired session is an empty list.
  recent(sessionId: string): Promise<Result<readonly RecordedTurn[], ConversationStoreError>>;
  // Replaces the session's window with `turns` (oldest first, the caller keeps it short). The last turn is
  // the new one. If another request saved a turn since the caller read, the store re-reads and appends
  // the new turn after the stored ones under the next number (D-234).
  save(sessionId: string, turns: readonly RecordedTurn[]): Promise<Result<void, ConversationStoreError>>;
}
