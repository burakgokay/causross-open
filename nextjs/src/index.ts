// causross for Next.js. Works next to Sentry or your own OpenTelemetry, in any order. In instrumentation.ts:
//
//   import { causross } from '@causross/nextjs';
//   export function register() { causross({ check: ['DATABASE_URL'] }); }
//
// Everything that can leave your app is in the Report type below; send() is
// the only place it leaves from. preview: true prints it instead of sending.

import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { FailureCollector, type FailureReport } from './failures.ts';
import type { MinuteCounts } from './limit.ts';
import { startReport, type StartReport } from './report.ts';
import { watchSupabase } from './supabase.ts';
import { Tap } from './tap.ts';
import { untraced } from './untraced.ts';

export interface Report {
  start?: StartReport;
  failures?: FailureReport[];
  counts?: MinuteCounts[];
}

export interface Options {
  // Environment variables your code needs: we report set / empty / missing, never the value.
  check?: string[];
  // Print what would be sent, send nothing.
  preview?: boolean;
  url?: string;
}

const KEY = 'CAUSROSS_KEY';

export function causross(options: Options = {}): void {
  const key = process.env[KEY];
  if (!key && !options.preview) return; // nothing runs until you add the key
  const start = startReport(process.env, options.check ?? []);
  // Only the live app: not your laptop, not a preview deploy.
  if (start.env !== 'production' && !options.preview) return;

  const send = async (report: Report): Promise<void> => {
    if (options.preview) return console.log('[causross preview]', JSON.stringify(report));
    try {
      await untraced(() => fetch(options.url ?? 'https://causross.com/api/app/v1', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify(report),
        signal: AbortSignal.timeout(5000),
      }));
    } catch { /* never disturb the app */ }
  };

  const collector = new FailureCollector(send);
  const tap = new Tap((request) => collector.add(request));
  // These must be in place before the app loads its database driver.
  watchSupabase(tap.noteDb);
  new PgInstrumentation().setTracerProvider(tap.database());
  // Sentry and others may set themselves up after this line: wait for the first
  // request, so they always get their place and this only listens.
  let attached = false;
  const attach = () => {
    if (attached) return;
    attached = true;
    unsubscribe('http.server.request.start', attach);
    tap.attach();
  };
  subscribe('http.server.request.start', attach);
  setTimeout(attach, 2000).unref();
  void send({ start });
}
