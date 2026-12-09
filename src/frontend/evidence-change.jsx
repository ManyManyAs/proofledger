import React, { useEffect, useState } from 'react';
import { Box, Heading, LoadingButton, SectionMessage, Spinner, Stack, Strong, Text, xcss } from '@forge/react';
import { useMutation } from './shared';
import { evidenceChangeView, errorText } from './logic';

const quoteBox = xcss({ padding: 'space.100', backgroundColor: 'color.background.neutral', borderRadius: 'border.radius' });

// Old quote against the closest sentence on the new page version, with a button to re-pin the
// claim to it. Re-pinning sends the claim to an approver; it never approves it.
export function EvidenceChange({ call, claimKey, reason, onRepinned, refreshKey }) {
  const [diff, setDiff] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [msg, setMsg] = useState(null);
  const { busy, run } = useMutation(call);

  useEffect(() => {
    let alive = true;
    setDiff(null); setLoadError(null);
    call('evidenceDiff', { claimKey }, { quiet: true })
      .then((d) => { if (alive) setDiff(d || {}); })
      .catch((e) => { if (alive) setLoadError(errorText(e)); });
    return () => { alive = false; };
  }, [claimKey, refreshKey]);

  const view = diff ? evidenceChangeView(diff) : null;
  const repin = async () => {
    setMsg(null);
    const r = await run('repinEvidence', { claimKey, sentence: view.sentence }, {
      success: { title: `${claimKey} sent for approval`, description: 'Pinned to the new sentence. Someone else must approve it.' },
      onError: setMsg,
    });
    if (r != null && onRepinned) await onRepinned(r);
  };

  return (
    <SectionMessage appearance="error" title="Evidence changed">
      <Stack space="space.100">
        {reason ? <Text>{reason}</Text> : null}
        {!diff && !loadError ? <Spinner size="small" /> : null}
        {loadError ? <Text>{`Could not compare the evidence: ${loadError}`}</Text> : null}
        {view ? (
          <Stack space="space.075">
            <Heading size="xxsmall">Pinned quote</Heading>
            <Box xcss={quoteBox}><Text>"{view.oldQuote}"</Text></Box>
            {view.kind === 'suggestion' ? (
              <Stack space="space.075">
                <Heading size="xxsmall">{`Closest sentence on the page now${view.version ? ` (version ${view.version})` : ''}`}</Heading>
                <Box xcss={quoteBox}><Text>"{view.sentence}"</Text></Box>
                {view.numberLine ? <Text><Strong>{view.numberLine}</Strong></Text> : null}
                <Text size="small">{view.help}</Text>
                <Box><LoadingButton appearance="primary" isLoading={busy} isDisabled={busy} onClick={repin}>{view.buttonLabel}</LoadingButton></Box>
              </Stack>
            ) : <Text>{view.message}</Text>}
          </Stack>
        ) : null}
        {msg ? <Text><Strong>That did not work:</Strong> {msg}</Text> : null}
      </Stack>
    </SectionMessage>
  );
}
