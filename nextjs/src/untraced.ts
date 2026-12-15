// Our own reports shouldn't show up in the app's Sentry or other tracing, or
// count against its quota. Both have a switch for that; this flips each one
// that is there. Without any, the work simply runs.

import { context, createContextKey, ROOT_CONTEXT } from '@opentelemetry/api';

type Run = <T>(work: () => T) => T;
const OTEL = ROOT_CONTEXT.setValue(createContextKey('OpenTelemetry SDK Context Key SUPPRESS_TRACING'), true);

// Sentry keeps its state under __SENTRY__, one entry per SDK version, for all
// copies of it to share. This does what its own suppressTracing() does.
interface Scope { setSDKProcessingMetadata?(data: Record<string, unknown>): unknown }
function sentrySwitch(): Run | undefined {
  const shared = (globalThis as { __SENTRY__?: Record<string, unknown> }).__SENTRY__;
  const acs = (shared?.[String(shared.version)] as { acs?: { suppressTracing?: Run; withScope?<T>(work: (scope: Scope) => T): T } } | undefined)?.acs;
  if (typeof acs?.suppressTracing === 'function') return acs.suppressTracing;
  if (typeof acs?.withScope !== 'function') return undefined;
  const { withScope } = acs;
  return (work) => withScope((scope) => {
    scope.setSDKProcessingMetadata?.({ __SENTRY_SUPPRESS_TRACING__: true });
    return work();
  });
}

export const untraced: Run = (work) => context.with(OTEL, () => {
  const sentry = sentrySwitch();
  return sentry ? sentry(work) : work();
});
