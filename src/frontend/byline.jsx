import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Lozenge, SectionMessage, Spinner, Stack, Strong, Text, useProductContext } from '@forge/react';
import { invoke } from '@forge/bridge';

const APPEARANCE = { PASS: 'success', FIX: 'moved', BLOCKED: 'removed' };

function Byline() {
  const ctx = useProductContext();
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const pageId = ctx && ctx.extension && ctx.extension.content && ctx.extension.content.id;

  useEffect(() => {
    if (!pageId) return;
    invoke('checkPage', { pageId: String(pageId) }).then(setData).catch((e) => setErr(String(e.message || e)));
  }, [pageId]);

  if (err) return <Text>{err}</Text>;
  if (!data) return <Spinner />;
  const { result, evidenceFor } = data;
  const issues = result.findings.filter((f) => f.verdict !== 'APPROVED');

  return (
    <Stack space="space.100">
      {evidenceFor.length ? (
        <SectionMessage appearance="information" title="This page is evidence">
          <Text>Backs {evidenceFor.map((c) => `${c.key} (${c.status})`).join(', ')}. Removing a pinned quote marks the claim stale and opens recall tasks.</Text>
        </SectionMessage>
      ) : null}
      <Text><Strong>Claims on this page:</Strong> <Lozenge appearance={APPEARANCE[result.status]}>{result.status}</Lozenge></Text>
      {issues.slice(0, 6).map((f, i) => (
        <Text key={i}><Lozenge appearance="default">{f.verdict.replace(/_/g, ' ')}</Lozenge> {f.text.slice(0, 120)}{f.suggestedText ? ` -> ${f.suggestedText}` : ''}</Text>
      ))}
      {!issues.length ? <Text>All objective claims on this page are approved.</Text> : null}
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><Byline /></React.StrictMode>);
