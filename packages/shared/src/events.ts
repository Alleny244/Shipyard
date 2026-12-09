import { EventEmitter } from 'node:events';
import type { ShipyardEvent, ShipyardEventType } from './types.js';
import { newId, nowIso } from './util.js';
import { globalRedactor, type Redactor } from './redact.js';

export type EventListener = (event: ShipyardEvent) => void;

export interface EmitInput {
  type: ShipyardEventType;
  message: string;
  level?: ShipyardEvent['level'];
  taskId?: string | null;
  repositoryId?: string | null;
  data?: Record<string, unknown>;
}

/**
 * In-process pub/sub with a monotonically increasing sequence. Transport (SSE) and
 * persistence subscribe to this bus; producers never know about either.
 */
export class EventBus {
  private emitter = new EventEmitter();
  private seq = 0;

  constructor(private redactor: Redactor = globalRedactor) {
    this.emitter.setMaxListeners(200);
  }

  emit(input: EmitInput): ShipyardEvent {
    const event: ShipyardEvent = {
      id: newId('evt'),
      seq: ++this.seq,
      type: input.type,
      ts: nowIso(),
      taskId: input.taskId ?? null,
      repositoryId: input.repositoryId ?? null,
      level: input.level ?? 'info',
      message: this.redactor.redact(input.message),
      data: this.redactor.redactDeep(input.data ?? {}),
    };
    this.emitter.emit('event', event);
    return event;
  }

  subscribe(listener: EventListener): () => void {
    this.emitter.on('event', listener);
    return () => this.emitter.off('event', listener);
  }

  get lastSeq(): number {
    return this.seq;
  }
}

/**
 * Fan-out to multiple sinks with per-sink error isolation. The server uses this to
 * persist events to SQLite while streaming them to connected dashboards.
 */
export function fanOut(...sinks: ((event: ShipyardEvent) => void)[]): EventListener {
  return (event) => {
    for (const sink of sinks) {
      try {
        sink(event);
      } catch {
        /* a broken sink must not break producers */
      }
    }
  };
}
