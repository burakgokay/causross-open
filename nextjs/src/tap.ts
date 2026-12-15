// Listens to the spans Next.js makes for each request, next to whatever else
// uses OpenTelemetry in the app. Only one tool can own OpenTelemetry in a
// process (Sentry and @vercel/otel both want to), so this never takes the place:
// it puts a listener in front of the owner and passes everything on unchanged.

import { AsyncLocalStorage } from 'node:async_hooks';
import { context, SpanKind, SpanStatusCode, trace, type Span, type SpanOptions, type Tracer, type TracerProvider } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import type { AppError } from './failures.ts';

export interface RequestSeen {
  method?: string;
  route?: string; // the template ("/orders/[id]"), never the address
  status: number;
  at: number;
  errors: { error: AppError; db: boolean }[];
}

const MAX_ERRORS = 20;
const TAPPED = Symbol.for('causross.tapped');

// Nobody else uses OpenTelemetry: spans nobody keeps, only so there's something to listen to.
class QuietProvider implements TracerProvider {
  private tracer = quietTracer();
  getTracer(): Tracer {
    return this.tracer;
  }
}

function quietTracer(): Tracer {
  const blank = () => trace.wrapSpanContext({ traceId: '0'.repeat(32), spanId: '0'.repeat(16), traceFlags: 0 });
  return {
    // Inside another span (there is none here, normally) keep its ids.
    startSpan: (_name, options, ctx = context.active()) => {
      const parent = options?.root ? undefined : trace.getSpanContext(ctx);
      return parent ? trace.wrapSpanContext(parent) : blank();
    },
    startActiveSpan(name: string, ...rest: unknown[]) {
      const fn = rest.pop() as (span: Span) => unknown;
      const [options, ctx = context.active()] = rest as [SpanOptions?, ReturnType<typeof context.active>?];
      const span = this.startSpan(name, options, ctx);
      return context.with(trace.setSpan(ctx, span), () => fn(span));
    },
  } as Tracer;
}

export class Tap {
  private current = new AsyncLocalStorage<RequestSeen['errors']>();
  private done: (request: RequestSeen) => void;

  constructor(done: (request: RequestSeen) => void) {
    this.done = done;
  }

  // For errors found outside spans: adds to the request running now, if any.
  noteDb = (): ((error: AppError) => void) | undefined => {
    const errors = this.current.getStore();
    return errors && ((error) => add(errors, { error, db: true }));
  };

  // For the Postgres driver. Its spans stay here: they don't show up in the
  // app's own tracing, and their SQL text is never read.
  database(): TracerProvider {
    return this.wrap(new QuietProvider());
  }

  // Call when the app's other tools have set themselves up.
  attach(): void {
    // Is there an owner? (Where the OpenTelemetry API keeps it, shared by every copy of the API.)
    const registry = (globalThis as unknown as Record<symbol, { trace?: unknown } | undefined>)[Symbol.for('opentelemetry.js.api.1')];
    if (registry?.trace) {
      const shared = registry.trace as { getDelegate?(): TracerProvider; setDelegate?(p: TracerProvider): void };
      const owner = shared.getDelegate?.();
      if (owner && !(TAPPED in owner)) shared.setDelegate?.(this.wrap(owner));
      return;
    }
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    trace.setGlobalTracerProvider(this.wrap(new QuietProvider()));
  }

  private wrap(provider: TracerProvider): TracerProvider {
    const tracers = new WeakMap<Tracer, Tracer>();
    const getTracer: TracerProvider['getTracer'] = (...args) => {
      const inner = provider.getTracer(...args);
      let outer = tracers.get(inner);
      if (!outer) tracers.set(inner, (outer = this.wrapTracer(inner)));
      return outer;
    };
    return new Proxy(provider, {
      get: (target, key) => {
        if (key === 'getTracer') return getTracer;
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' && key !== 'constructor' ? value.bind(target) : value;
      },
      has: (target, key) => key === TAPPED || Reflect.has(target, key),
    });
  }

  private wrapTracer(inner: Tracer): Tracer {
    const startSpan: Tracer['startSpan'] = (name, options, ctx) => {
      const span = inner.startSpan(name, options, ctx);
      this.listen(span, options);
      return span;
    };
    const startActiveSpan = (name: string, ...rest: unknown[]) => {
      const fn = rest.pop() as (span: Span) => unknown;
      const options = rest[0] as SpanOptions | undefined;
      return (inner.startActiveSpan as (...a: unknown[]) => unknown)(name, ...rest, (span: Span) => {
        const errors = this.listen(span, options);
        return options?.kind === SpanKind.SERVER ? this.current.run(errors, () => fn(span)) : fn(span);
      });
    };
    return { startSpan, startActiveSpan } as Tracer;
  }

  // Remembers what is said about a span while passing it on. Works for spans
  // the owner decided not to keep (sampling) too.
  private listen(span: Span, options: SpanOptions = {}): RequestSeen['errors'] {
    const server = options.kind === SpanKind.SERVER;
    const errors = server ? [] : this.current.getStore() ?? [];
    const attributes: Record<string, unknown> = { ...options.attributes };
    let exception: { name?: string; message?: string; code?: string | number } | undefined;
    let failed: { message?: string } | undefined;
    let ended = false;

    const before = <K extends keyof Span>(key: K, look: (...args: Parameters<Span[K]>) => void) => {
      const original = (span[key] as (...a: unknown[]) => unknown).bind(span);
      (span as unknown as Record<string, unknown>)[key] = (...args: Parameters<Span[K]>) => {
        try { look(...args); } catch { /* never disturb the app */ }
        const result = original(...args);
        return key === 'end' || key === 'isRecording' ? result : span;
      };
    };
    before('setAttribute', (key, value) => { attributes[key] = value; });
    before('setAttributes', (more) => { Object.assign(attributes, more); });
    before('recordException', (e) => { exception = typeof e === 'string' ? { message: e } : e; });
    before('setStatus', (s) => { failed = s.code === SpanStatusCode.ERROR ? { message: s.message } : undefined; });
    before('end', () => {
      if (ended) return;
      ended = true;
      const error = errorOf(attributes, exception, failed);
      if (error) add(errors, error);
      if (!server) return;
      this.done({
        method: text(attributes['http.request.method'] ?? attributes['http.method']),
        route: text(attributes['next.route'] ?? attributes['http.route']),
        status: Number(attributes['http.response.status_code'] ?? attributes['http.status_code'] ?? 0) || (failed ? 500 : 200),
        at: Date.now(),
        errors,
      });
    });
    return errors;
  }
}

const text = (v: unknown) => (v ? String(v) : undefined);
const add = (errors: RequestSeen['errors'], e: RequestSeen['errors'][number]) => { if (errors.length < MAX_ERRORS) errors.push(e); };

function errorOf(attributes: Record<string, unknown>, exception?: { name?: string; message?: string }, failed?: { message?: string }): RequestSeen['errors'][number] | undefined {
  const said = exception?.message;
  if (!failed && !said) return undefined;
  if ('db.system' in attributes || 'db.system.name' in attributes) {
    // The Postgres instrumentation puts the message on the status and the code in "(code: 42703)".
    const code = [/\(code: ([0-9A-Z]{5})\)/.exec(said ?? '')?.[1], attributes['db.response.status_code']].map(String).find((c) => /^[0-9A-Z]{5}$/.test(c));
    // No code: not Postgres' own answer (e.g. the connection failed).
    return { db: true, error: { ...(code ? { code } : {}), message: failed?.message || said } };
  }
  // Next.js marks a 500 answer as an error without saying why.
  if (!said && !failed?.message) return undefined;
  return { db: false, error: { name: exception?.name, message: said || failed?.message } };
}
