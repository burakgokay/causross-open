// Keeps what leaves a busy app small, whatever its traffic. Runs inside the
// customer's app, like report.ts, and imports nothing.
//
// - A successful request is never sent, only counted.
// - A failed one is sent in full a few times a minute per problem; the rest of
//   that minute's are only counted. An outage fails every request, so "send
//   all errors" would flood just when the app is already in trouble.
// - One loud problem can't hide another: the first failure of each problem in a
//   minute is sent even when the overall budget is used up.
//
// Limits are per running instance; causross also limits per project.

export interface Failed { method?: string; route?: string; status: number; code?: string }
export interface MinuteCounts {
  minute: number; // epoch ms
  ok: number;
  failed: (Failed & { count: number; sent: number })[];
  other: number; // failures of problems beyond maxProblems: counted, not told apart
}

export function trafficLimiter({ perProblem = 5, perMinute = 50, maxProblems = 100 } = {}) {
  const start = (now: number) => now - (now % 60_000);
  let current: MinuteCounts | undefined;
  let problems = new Map<string, MinuteCounts['failed'][number]>();
  let sent = 0;
  let done: MinuteCounts[] = [];

  function roll(now: number): MinuteCounts {
    if (!current || start(now) > current.minute) {
      if (current) done = [...done, current].slice(-10); // never grows if sending fails
      current = { minute: start(now), ok: 0, failed: [], other: 0 };
      problems = new Map();
      sent = 0;
    }
    return current;
  }

  return {
    ok(now: number): void {
      roll(now).ok++;
    },
    // Counts the failure; true = send this one in full. route is the template
    // ("/orders/[id]"), never the real address, which can carry ids.
    failed(f: Failed, now: number): boolean {
      const m = roll(now);
      const key = [f.method, f.route, f.status, f.code].join('|');
      let p = problems.get(key);
      if (!p) {
        if (problems.size >= maxProblems) {
          m.other++;
          return false;
        }
        p = { method: f.method, route: f.route, status: f.status, code: f.code, count: 0, sent: 0 };
        problems.set(key, p);
        m.failed.push(p);
      }
      p.count++;
      if (p.sent > 0 && (p.sent >= perProblem || sent >= perMinute)) return false;
      p.sent++;
      sent++;
      return true;
    },
    // Something is counted that take() hasn't given out yet.
    pending(): boolean {
      return done.length > 0 || !!current && (current.ok > 0 || current.failed.length > 0 || current.other > 0);
    },
    // A finished minute is waiting to be sent.
    ready(now: number): boolean {
      return done.length > 0 || !!current && start(now) > current.minute;
    },
    // The finished minutes' counts, once each.
    take(now: number): MinuteCounts[] {
      if (current && start(now) > current.minute) roll(now);
      const out = done.filter((m) => m.ok || m.failed.length || m.other);
      done = [];
      return out;
    },
  };
}
