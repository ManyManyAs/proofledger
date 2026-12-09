import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Button, Heading, Inline, Link, LoadingButton, Lozenge, SectionMessage, Spinner, Stack, Strong, Text, useProductContext, xcss } from '@forge/react';
import { invoke } from '@forge/bridge';
import { errorText, globalPageUrl } from './logic';
import { RESULT_APPEARANCE, VERDICT_APPEARANCE } from './shared';

const row = xcss({ paddingBlock: 'space.075' });
const MAX_SHOWN = 8;

async function call(name, payload) {
  const r = await invoke(name, payload);
  if (r && r.error) throw new Error(r.error);
  return r;
}

function ClaimsCheck() {
  const ctx = useProductContext();
  const issueKey = ctx && ctx.extension && ctx.extension.issue && ctx.extension.issue.key;
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [fixed, setFixed] = useState(null);
  const [fixing, setFixing] = useState(false);
  const [fixErr, setFixErr] = useState(null);
  const [loading, setLoading] = useState(false);
  const appUrl = globalPageUrl(ctx && ctx.localId);

  const load = () => {
    setLoading(true); setErr(null); setFixed(null); setFixErr(null);
    call('checkIssue', {})
      .then((r) => setData(r))
      .catch((e) => setErr(errorText(e)))
      .finally(() => setLoading(false));
  };

  useEffect(() => { if (issueKey) load(); }, [issueKey]);

  const showFixed = async () => {
    if (fixing || !data) return;
    setFixing(true); setFixErr(null);
    try {
      setFixed(await call('fix', { text: data.text }));
    } catch (e) {
      setFixErr(errorText(e));
    } finally {
      setFixing(false);
    }
  };

  if (!ctx) return <Spinner />;
  if (!issueKey) return <Text>Open an issue to check its copy.</Text>;
  if (err) {
    return (
      <SectionMessage appearance="warning" title="Could not check this issue">
        <Text>{err}</Text>
        <Button onClick={load}>Try again</Button>
      </SectionMessage>
    );
  }
  if (!data) return <Spinner />;

  if (data.managed) {
    return (
      <Stack space="space.150">
        <SectionMessage appearance="information" title={data.managed === 'recall' ? `Recall task${data.claimKey ? ` for ${data.claimKey}` : ''}` : `Renewal reminder${data.claimKey ? ` for ${data.claimKey}` : ''}`}>
          <Text>{data.summary}</Text>
          <Text>{data.managed === 'recall' ? 'Work through every place listed in the description, then close this task.' : 'Refresh the evidence and re-approve the claim before it expires.'}</Text>
        </SectionMessage>
        {appUrl ? <Link href={appUrl} openNewTab>Open ProofLedger</Link> : null}
      </Stack>
    );
  }

  const issues = data.findings.filter((f) => f.verdict !== 'APPROVED');
  const approved = data.findings.length - issues.length;

  return (
    <Stack space="space.150">
      <SectionMessage appearance={RESULT_APPEARANCE[data.status] || 'information'} title={data.status}>
        <Text>{String(data.summary || '').replace(/^(PASS|FIX|BLOCKED):\s*/, '').replace(/_/g, ' ')}</Text>
        {data.gateWouldBlock ? <Text>If this workflow uses the ProofLedger claims gate, the publish transition will be blocked until these claims are fixed.</Text> : null}
      </SectionMessage>
      {!data.findings.length ? <Text>No objective claims found in the summary or description.</Text> : null}
      {approved ? <Text size="small">{`${approved} approved claim${approved === 1 ? '' : 's'}.`}</Text> : null}
      {issues.slice(0, MAX_SHOWN).map((f, i) => (
        <Box key={i} xcss={row}>
          <Stack space="space.050">
            <Inline space="space.100" alignBlock="center">
              <Lozenge appearance={VERDICT_APPEARANCE[f.verdict] || 'default'}>{String(f.verdict || '').replace(/_/g, ' ')}</Lozenge>
              {f.claimKey ? <Text size="small">{f.claimKey}</Text> : null}
            </Inline>
            <Text>{String(f.text || '').slice(0, 200)}</Text>
            {f.why ? <Text size="small">{f.why}</Text> : null}
            {f.suggestedText ? <Text><Strong>Use instead:</Strong> {f.suggestedText}</Text> : null}
          </Stack>
        </Box>
      ))}
      {issues.length > MAX_SHOWN ? <Text size="small">{`and ${issues.length - MAX_SHOWN} more.`}</Text> : null}
      <Inline space="space.100" alignBlock="center" shouldWrap>
        {data.status !== 'PASS' ? <LoadingButton appearance="primary" onClick={showFixed} isLoading={fixing} isDisabled={fixing || loading}>Show fixed copy</LoadingButton> : null}
        <LoadingButton onClick={load} isLoading={loading} isDisabled={loading || fixing}>Check again</LoadingButton>
        {appUrl ? <Link href={appUrl} openNewTab>Open ProofLedger</Link> : null}
      </Inline>
      {fixErr ? <SectionMessage appearance="warning" title="Could not fix the copy"><Text>{fixErr}</Text></SectionMessage> : null}
      {fixed ? (
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Heading size="xsmall">Fixed copy</Heading>
            <Lozenge appearance={fixed.statusAfter === 'PASS' ? 'success' : 'moved'}>{fixed.statusAfter}</Lozenge>
          </Inline>
          {fixed.text ? fixed.text.split(/\n+/).filter((l) => l.trim()).map((l, i) => <Text key={i}>{l}</Text>) : <Text>(nothing left after removing blocked claims)</Text>}
          <Text size="small">{fixed.changes.length ? `${fixed.changes.length} change${fixed.changes.length === 1 ? '' : 's'}: ${fixed.changes.map((c) => `${String(c.verdict).replace(/_/g, ' ')}${c.claimKey ? ` ${c.claimKey}` : ''}`).join(', ')}` : 'No automatic changes. A person needs to decide on the flagged sentences.'}</Text>
          <Text size="small">Copy it into the issue yourself. ProofLedger does not edit the issue.</Text>
          {data.summaryFlagged ? <Text size="small">The issue summary has a flagged claim too. Edit the summary by hand.</Text> : null}
        </Stack>
      ) : null}
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><ClaimsCheck /></React.StrictMode>);
