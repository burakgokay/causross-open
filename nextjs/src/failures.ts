// Turns the requests that ended into short failure reports. Kept of a request:
// method, route template, status, time, and the error. SQL text, parameters,
// addresses, headers and bodies are never read.

import { trafficLimiter, type MinuteCounts } from './limit.ts';
import { isFailedRequest } from './report.ts';
import type { RequestSeen } from './tap.ts';

export interface AppError {
  code?: string; // Postgres error code (42703) or Supabase's data API code (PGRST204)
  name?: string; // e.g. TypeError
  message?: string;
}
export interface FailureReport {
  at: string;
  method?: string;
  route?: string;
  status: number;
  hidden?: true; // the database refused a query, but the app answered as if all was well
  error?: AppError;
}

// Error text can repeat what a user typed. A database message is kept only for
// class 42 ("no such column", "permission denied") and the data API's "not in
// the schema" codes, which name your schema, not your data. 42601 quotes the SQL
// itself. For every other database error the code alone is enough.
const namesSchema = (code: string) => /^(42|PGRST2)/.test(code) && code !== '42601';

export function cleanError(e: AppError): AppError {
  const name = e.name && !/^error$/i.test(e.name) && /^[A-Za-z_$][\w$]{0,60}$/.test(e.name) ? e.name : undefined;
  if (e.code && !namesSchema(e.code)) return { code: e.code, ...(name ? { name } : {}) };
  const message = e.message?.split('\n', 1)[0]
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[url]')
    .replace(/\b(?=[\w-]*\d)[\w-]{16,}\b/g, '[id]')
    .replace(/\d{4,}/g, '[number]')
    .slice(0, 300);
  return { ...(e.code ? { code: e.code } : {}), ...(name ? { name } : {}), ...(message ? { message } : {}) };
}

// The database is saying something is broken. The rest is daily life an app
// expects: a taken e-mail (23505), a bad value (22P02), no such row (PGRST116),
// an expired session (PGRST303), a rule of your own (P0001).
const isBroken = (code?: string) => !code || /^(42|08|28|3D|53|54|55|57|58|XX|PGRST0|PGRST2)/.test(code);

// Which of a request's errors explains it best; the first of equals.
export function mainError(errors: RequestSeen['errors']): { error: AppError; broken: boolean } | undefined {
  const rank = (e: RequestSeen['errors'][number]) => (!e.db ? 1 : isBroken(e.error.code) ? 3 : e.error.code === 'PGRST116' ? 0 : 2);
  const best = errors.reduce<RequestSeen['errors'][number] | undefined>((a, b) => (a && rank(a) >= rank(b) ? a : b), undefined);
  return best && rank(best) > 0 ? { error: cleanError(best.error), broken: rank(best) === 3 } : undefined;
}

// What tells two problems on one address apart. The code alone doesn't: a
// missing "status" column and a missing "discount" column are both 42703.
const identity = (e: AppError) => [e.code, e.message].filter(Boolean).join(' ') || e.name;

type Send = (report: { failures?: FailureReport[]; counts?: MinuteCounts[] }) => Promise<void>;

// Hosts that freeze the app between requests (Vercel) keep it awake for this.
function keepAlive(work: () => Promise<unknown>): void {
  const g = globalThis as unknown as Record<symbol, { get?(): { waitUntil?(p: Promise<unknown>): void } | undefined } | undefined>;
  const waitUntil = [Symbol.for('@next/request-context'), Symbol.for('@vercel/request-context')].map((s) => g[s]?.get?.()).find((c) => c?.waitUntil);
  waitUntil?.waitUntil?.(work().catch(() => {}));
}

export class FailureCollector {
  private limiter = trafficLimiter();
  private queue: FailureReport[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private due = Infinity;
  private send: Send;

  constructor(send: Send) {
    this.send = send;
  }

  add({ method, route, status, at, errors }: RequestSeen): void {
    const main = mainError(errors);
    const failed = isFailedRequest({ method, route, status });
    // "Permission denied" answered with 403 or 404 is the app doing its job.
    const hidden = !failed && !!main?.broken && !(main.error.code === '42501' && status >= 400);
    if (!failed && !hidden) {
      // Without a route it's a file, or the pass before the real request (proxy.ts).
      if (route) this.limiter.ok(at);
    } else if (this.limiter.failed({ method, route, status, code: main && identity(main.error) }, at)) {
      this.queue.push({
        at: new Date(at).toISOString(), method, route, status,
        ...(hidden ? { hidden: true as const } : {}), ...(main && Object.keys(main.error).length ? { error: main.error } : {}),
      });
    }
    if (this.queue.length) {
      this.schedule(1000);
      keepAlive(() => this.flush());
    } else {
      if (this.limiter.pending()) this.schedule(60_000);
      if (this.limiter.ready(at)) keepAlive(() => this.flush());
    }
  }

  // The earliest wish wins, so a steady stream of failures can't keep pushing it back.
  private schedule(ms: number): void {
    const due = Date.now() + ms;
    if (this.timer && due >= this.due) return;
    clearTimeout(this.timer);
    this.due = due;
    this.timer = setTimeout(() => void this.flush(), ms);
    this.timer.unref?.();
  }

  async flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.due = Infinity;
    const failures = this.queue.splice(0);
    const counts = this.limiter.take(Date.now());
    // This minute's numbers still have to go, even if no other request comes.
    if (this.limiter.pending()) this.schedule(60_000);
    if (failures.length || counts.length) await this.send({ ...(failures.length ? { failures } : {}), ...(counts.length ? { counts } : {}) });
  }
}
