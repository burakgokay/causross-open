// What a customer's app tells causross about itself when it starts: which
// version is running, and whether the environment variables its code needs are
// there. Works the same on every host; no access to the hosting account.
//
// Runs inside the customer's app, so it imports nothing and is short enough to
// read. It is the same code whether it ships as a file to copy or a package.
//
// An environment variable's VALUE never leaves this file: stateOf() is the only
// place that looks at one, and it can only answer 'set', 'empty' or 'missing'.

export type VarState = 'set' | 'empty' | 'missing';
type Env = Record<string, string | undefined>;

export interface StartReport {
  version: 1;
  deploy_id?: string;
  sha?: string;
  env?: string;
  vars: { name: string; state: VarState }[];
}

const stateOf = (value: string | undefined): VarState =>
  value === undefined ? 'missing' : value.trim() === '' ? 'empty' : 'set';

// Hosts that tell a running app its own version. Anywhere else (Docker, a
// server of your own) set CAUSROSS_COMMIT_SHA when building.
const SHA = ['CAUSROSS_COMMIT_SHA', 'VERCEL_GIT_COMMIT_SHA', 'RAILWAY_GIT_COMMIT_SHA', 'RENDER_GIT_COMMIT'];
const DEPLOY = ['VERCEL_DEPLOYMENT_ID', 'RAILWAY_DEPLOYMENT_ID'];
const ENVIRONMENT = ['CAUSROSS_ENV', 'VERCEL_ENV', 'RAILWAY_ENVIRONMENT_NAME', 'NODE_ENV'];

// names: the variables to check, listed by the developer.
export function startReport(env: Env, names: readonly string[]): StartReport {
  const first = (keys: string[]) => keys.map((k) => env[k]).find(Boolean);
  const deploy = first(DEPLOY), sha = first(SHA), environment = first(ENVIRONMENT);
  return {
    version: 1,
    ...(deploy ? { deploy_id: deploy } : {}),
    ...(sha ? { sha } : {}),
    ...(environment ? { env: environment } : {}),
    vars: [...new Set(names)]
      // Next.js writes NEXT_PUBLIC_ values into the code at build time, so at
      // run time they can look missing while everything works.
      .filter((name) => !name.startsWith('NEXT_PUBLIC_'))
      .map((name) => ({ name, state: stateOf(env[name]) })),
  };
}

// A webhook whose signature can't be checked is answered 400 or 401, not 500:
// counting only 5xx answers misses exactly the payment failures that matter.
export function isFailedRequest(r: { method?: string; route?: string; status: number }): boolean {
  if (r.status >= 500) return true;
  return r.method?.toUpperCase() === 'POST' && /webhook/i.test(r.route ?? '') && [400, 401, 403].includes(r.status);
}
