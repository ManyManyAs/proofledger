import React, { useCallback, useRef, useState } from 'react';
import { Text, User, xcss } from '@forge/react';
import { invoke, router, showFlag } from '@forge/bridge';
import { errorText, whoDisplay } from './logic';

export const STATUS_APPEARANCE = { approved: 'success', pending: 'inprogress', stale: 'removed', expired: 'moved', draft: 'new', retired: 'default' };
export const VERDICT_APPEARANCE = {
  APPROVED: 'success', APPROVED_CHANNEL_MISMATCH: 'moved', NEEDS_QUALIFIER: 'moved', NUMBER_MISMATCH: 'moved',
  NEEDS_REVIEW: 'new', UNREGISTERED: 'inprogress', STALE: 'removed', EXPIRED: 'removed', PROHIBITED: 'removed',
};
export const RESULT_APPEARANCE = { PASS: 'success', FIX: 'warning', BLOCKED: 'error' };
export const CHANNELS = ['web', 'sales', 'social', 'pr', 'docs', 'email'];

export const card = xcss({
  padding: 'space.200', backgroundColor: 'elevation.surface', borderColor: 'color.border',
  borderWidth: 'border.width', borderStyle: 'solid', borderRadius: 'border.radius',
});
export const tabBody = xcss({ paddingTop: 'space.200', width: '100%' });

export function fmtDate(iso) { return iso ? String(iso).slice(0, 10) : '-'; }
export function fmtTime(iso) { return iso ? String(iso).slice(0, 16).replace('T', ' ') : '-'; }

let flagId = 0;
// Toast in the host product. Never let a flag failure break the action that triggered it.
export function notify(appearance, title, description) {
  try {
    flagId += 1;
    showFlag({ id: `pl-${Date.now()}-${flagId}`, title, description: description || undefined, type: appearance, appearance, isAutoDismiss: appearance !== 'error' });
  } catch (e) {
    console.warn(`flag failed: ${e && e.message}`);
  }
}

// call(): invoke a resolver, throw on { error }. Loads report to the page banner; pass { quiet: true }
// when the caller shows the error itself (modals, flags).
export function useInvoke() {
  const [error, setError] = useState(null);
  const call = useCallback(async (name, payload, opts = {}) => {
    try {
      const res = await invoke(name, payload);
      if (res && res.error) throw new Error(res.error);
      return res;
    } catch (e) {
      if (!opts.quiet) setError(errorText(e));
      throw e;
    }
  }, []);
  return { call, error, setError };
}

// Runs a mutation with a busy flag, a success flag and an error flag. Returns the result or null.
export function useMutation(call) {
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false); // a ref, so a fast double click cannot start two calls
  const run = useCallback(async (name, payload, { success, onError } = {}) => {
    if (inFlight.current) return null;
    inFlight.current = true;
    setBusy(true);
    try {
      const res = await call(name, payload, { quiet: true });
      if (success) {
        const s = typeof success === 'function' ? success(res) : success;
        if (s) notify('success', s.title || s, s.description);
      }
      return res;
    } catch (e) {
      const msg = errorText(e);
      if (onError) onError(msg); else notify('error', 'That did not work', msg);
      return null;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [call]);
  return { busy, run };
}

// Atlassian account IDs render as the person; seeded demo people and system actors as text.
export function Who({ id, name }) {
  const w = whoDisplay(id, name);
  if (w.kind === 'user') return <User accountId={w.id} />;
  return <Text>{w.text}</Text>;
}

// Relative paths open in the host product, for example /browse/REC-1.
export function openPath(path, what = 'the page') {
  if (!path) return;
  router.open(path).catch((e) => notify('error', `Could not open ${what}`, errorText(e)));
}
