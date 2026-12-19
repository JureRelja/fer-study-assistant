export type SubjectOption = { code: string; title: string; score: number };

export type Source = { n: number; chunkId: number; title: string; url: string; pages: string };

// What a row in `messages.content` holds.
export type MessageContent =
  | { kind: "text"; text: string } // user question
  | { kind: "options"; options: SubjectOption[] } // subjects suggested for the first question
  | { kind: "subject"; code: string } // user picked a subject
  | { kind: "answer"; text: string; sources: Source[]; error?: string };

// NDJSON events streamed by POST /api/chat while answering.
export type StreamEvent =
  | { type: "sources"; sources: Source[] }
  | { type: "delta"; text: string }
  | { type: "done" }
  | { type: "error"; message: string };
