import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Label, SectionMessage, Spinner, Stack, Text, Textfield, useConfig, useProductContext } from '@forge/react';
import { invoke } from '@forge/bridge';
import { errorText } from './logic';
import { macroState } from './macro-logic';

// An approved claim embedded in a Confluence page. It reads the register every time the page renders,
// so when the claim goes stale or expires the macro turns into a red warning on its own.
function ClaimMacro() {
  const ctx = useProductContext();
  const live = useConfig(); // updates while the page is being edited
  const loaded = ctx !== undefined;
  const config = live || (ctx && ctx.extension && ctx.extension.config) || null;
  const rawKey = config && config.claimKey ? String(config.claimKey) : '';
  const [data, setData] = useState(undefined); // undefined = loading
  const [err, setErr] = useState(null);

  useEffect(() => {
    if (!loaded) return;
    if (!rawKey.trim()) { setData(null); return; }
    setData(undefined); setErr(null);
    invoke('getClaimForMacro', { key: rawKey })
      .then((r) => { if (r && r.error) throw new Error(r.error); setData(r || { claim: null }); })
      .catch((e) => setErr(errorText(e)));
  }, [loaded, rawKey]);

  if (err) {
    return <SectionMessage appearance="warning" title="Could not check this claim"><Text>{err}</Text></SectionMessage>;
  }
  if (!loaded || data === undefined) return <Spinner />;

  const state = macroState(data && data.claim, new Date(), rawKey || null);
  if (state.kind === 'unset') return <Text color="color.text.subtle">{state.message}</Text>;
  if (state.kind === 'broken') {
    return (
      <SectionMessage appearance="error" title={state.title}>
        <Stack space="space.050">
          <Text>{state.reason}</Text>
          {state.wording ? <Text as="strike" color="color.text.subtle">{state.wording}</Text> : null}
          <Text size="small">Remove it from this page or ask the claim owner for current wording in ProofLedger.</Text>
        </Stack>
      </SectionMessage>
    );
  }
  return (
    <Stack space="space.025">
      <Text>{state.wording}</Text>
      <Text size="small" color="color.text.subtlest">{state.line}</Text>
    </Stack>
  );
}

function Config() {
  return (
    <>
      <Label labelFor="claimKey">Claim key</Label>
      <Textfield id="claimKey" name="claimKey" placeholder="For example CLM-7" />
    </>
  );
}

ForgeReconciler.render(<React.StrictMode><ClaimMacro /></React.StrictMode>);
ForgeReconciler.addConfig(<Config />);
