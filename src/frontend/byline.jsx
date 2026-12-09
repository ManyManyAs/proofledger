import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Link, Lozenge, SectionMessage, Spinner, Stack, Strong, Text, useProductContext, xcss } from '@forge/react';
import { invoke } from '@forge/bridge';
import { BYLINE_APPEARANCE, bylineSummary, errorText, globalPageUrl } from './logic';
import { VERDICT_APPEARANCE } from './shared';

const finding = xcss({ paddingBlock: 'space.050' });

function Byline() {
  const ctx = useProductContext();
  const [data, setData] = useState(undefined); // undefined = loading, null = page not readable
  const [err, setErr] = useState(null);
  const pageId = ctx && ctx.extension && ctx.extension.content && ctx.extension.content.id;
  const appUrl = globalPageUrl(ctx && ctx.localId);

  useEffect(() => {
    if (!pageId) return;
    setData(undefined); setErr(null);
    invoke('checkPage', { pageId: String(pageId) })
      .then((r) => { if (r && r.error) throw new Error(r.error); setData(r || null); })
      .catch((e) => setErr(errorText(e)));
  }, [pageId]);

  if (!ctx) return <Spinner />;
  if (!pageId) return <Text>Save the page to check claims.</Text>;
  if (err) return <SectionMessage appearance="warning" title="Could not check this page"><Text>{err}</Text></SectionMessage>;
  if (data === undefined) return <Spinner />;
  if (data && data.managed) {
    return (
      <Stack space="space.100">
        <SectionMessage appearance="information" title="Maintained by ProofLedger">
          <Text>ProofLedger writes this page from the register. It lists stale and retired wording on purpose, so its text is not checked.</Text>
        </SectionMessage>
        {appUrl ? <Link href={appUrl} openNewTab>Open in ProofLedger</Link> : null}
      </Stack>
    );
  }
  const sum = bylineSummary(data);
  if (!sum) return <Text>This page could not be read. Save it and open it again to check claims.</Text>;

  return (
    <Stack space="space.100">
      {sum.evidenceFor.length ? (
        <SectionMessage appearance="information" title="This page is evidence">
          <Text>Backs {sum.evidenceFor.map((c) => `${c.key} (${c.status})`).join(', ')}. Removing a pinned quote marks the claim stale and opens recall tasks.</Text>
        </SectionMessage>
      ) : null}
      <Text><Strong>Claims on this page:</Strong> <Lozenge appearance={BYLINE_APPEARANCE[sum.status] || 'default'} isBold>{sum.status}</Lozenge></Text>
      <Text size="small">{sum.countLine}</Text>
      {sum.issues.slice(0, 6).map((f, i) => (
        <Box key={i} xcss={finding}>
          <Stack space="space.050">
            <Lozenge appearance={VERDICT_APPEARANCE[f.verdict] || 'default'}>{String(f.verdict || '').replace(/_/g, ' ')}</Lozenge>
            <Text>{String(f.text || '').slice(0, 160)}</Text>
            {f.suggestedText ? <Text><Strong>Use instead:</Strong> {f.suggestedText}</Text> : null}
          </Stack>
        </Box>
      ))}
      {sum.issues.length > 6 ? <Text size="small">{`and ${sum.issues.length - 6} more.`}</Text> : null}
      {!sum.issues.length ? <Text>All objective claims on this page are approved.</Text> : null}
      {appUrl ? <Link href={appUrl} openNewTab>Open in ProofLedger</Link> : null}
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><Byline /></React.StrictMode>);
