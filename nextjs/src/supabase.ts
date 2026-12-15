// Errors of databases reached over Supabase's data API (supabase-js), which is
// HTTP: the Postgres driver never runs in your app, so the answer is the only
// place the error shows. Only refused calls to /rest/v1/ are looked at, and of
// those only the error's code and message. A successful answer is never opened.

import type { AppError } from './failures.ts';

const CODE = /^(PGRST\d{3}|[0-9A-Z]{5})$/;
const MAX_BYTES = 20_000;

export function watchSupabase(found: () => ((error: AppError) => void) | undefined): void {
  const original = globalThis.fetch;
  const watched: typeof fetch = async (input, init) => {
    const note = isDataApi(input) ? found() : undefined;
    if (!note) return original(input, init);
    let response: Response;
    try {
      response = await original(input, init);
    } catch (error) {
      // supabase-js turns this into a result, so the app may never throw.
      if ((error as Error)?.name !== 'AbortError') note({ message: 'could not reach the database API' });
      throw error;
    }
    if (response.status >= 400) {
      const error = await readError(response).catch(() => undefined);
      if (error) note(error);
    }
    return response;
  };
  // Next.js and other tools mark the fetch they patched; keep their marks.
  globalThis.fetch = Object.assign(watched, original);
}

function isDataApi(input: unknown): boolean {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request | undefined)?.url;
  return !!url && /^https?:\/\/[^/?#]+\/rest\/v1\//.test(url);
}

async function readError(response: Response): Promise<AppError | undefined> {
  // A HEAD request (a count) has no body; PostgREST also names the code here.
  const named = /PostgREST;\s*error="?(\w+)/.exec(response.headers.get('proxy-status') ?? '')?.[1];
  const code = named && CODE.test(named) ? named : undefined;
  const size = Number(response.headers.get('content-length') ?? 0);
  if (size > MAX_BYTES || !/json/.test(response.headers.get('content-type') ?? '')) {
    return code ? { code } : response.status >= 500 ? { message: `the database API answered ${response.status}` } : undefined;
  }
  // The app reads its own copy; this one is read first so the error is known
  // before the request ends. "details" and "hint" can hold row values: not read.
  const body = (await response.clone().json()) as { code?: unknown; message?: unknown } | null;
  const said = typeof body?.code === 'string' && CODE.test(body.code) ? body.code : code;
  return said ? { code: said, ...(typeof body?.message === 'string' ? { message: body.message } : {}) } : undefined;
}
