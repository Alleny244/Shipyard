import { globalRedactor, type Redactor } from './redact.js';

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

const LEVEL_VALUE: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

type Sink = (line: { level: LogLevel; scope: string; message: string; data?: Record<string, unknown>; ts: string }) => void;

export interface Logger {
  debug(message: string, data?: Record<string, unknown>): void;
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, data?: Record<string, unknown>): void;
  child(scope: string): Logger;
}

export interface LoggerOptions {
  level?: LogLevel;
  scope?: string;
  redactor?: Redactor;
  sink?: Sink;
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const level = options.level ?? ((process.env.SHIPYARD_LOG_LEVEL as LogLevel) || 'info');
  const redactor = options.redactor ?? globalRedactor;
  const scope = options.scope ?? 'shipyard';
  const sink: Sink =
    options.sink ??
    ((entry) => {
      const line = JSON.stringify({
        ts: entry.ts,
        level: entry.level,
        scope: entry.scope,
        msg: redactor.redact(entry.message),
        ...(entry.data ? { data: redactor.redactDeep(entry.data) } : {}),
      });
      if (entry.level === 'error') console.error(line);
      else if (entry.level === 'warn') console.warn(line);
      else console.log(line);
    });

  const write = (lvl: LogLevel, message: string, data?: Record<string, unknown>) => {
    if (LEVEL_VALUE[lvl] < LEVEL_VALUE[level]) return;
    sink({ level: lvl, scope, message, data, ts: new Date().toISOString() });
  };

  return {
    debug: (m, d) => write('debug', m, d),
    info: (m, d) => write('info', m, d),
    warn: (m, d) => write('warn', m, d),
    error: (m, d) => write('error', m, d),
    child: (childScope) => createLogger({ ...options, level, scope: `${scope}:${childScope}`, redactor, sink }),
  };
}
