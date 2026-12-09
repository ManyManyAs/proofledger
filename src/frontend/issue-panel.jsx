import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Button, Heading, Inline, Link, LoadingButton, Lozenge, SectionMessage, Spinner, Stack, Strong, Text, useProductContext, xcss } from '@forge/react';
import { invoke } from '@forge/bridge';
import { COPY_FORMATTED_MESSAGE, FIXED_EMPTY_MESSAGE, errorText, fixedCopyEmpty, fixedCopyOffer, globalPageUrl } from './logic';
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
  const [confirming, setConfirming] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyErr, setApplyErr] = useState(null);
  const [applied, setApplied] = useState(null);
  const appUrl = globalPageUrl(ctx && ctx.localId);

  const load = () => {
    setLoading(true); setErr(null); setFixed(null); setFixErr(null); setConfirming(false); setApplyErr(null);
    call('checkIssue', {})
      .then((r) => setData(r))
      .catch((e) => setErr(errorText(e)))
      .finally(() => setLoading(false));
  };

  useEffect(() => { if (issueKey) { setApplied(null); load(); } }, [issueKey]);

  const showFixed = async () => {
    if (fixing || !data) return;
    setFixing(true); setFixErr(null); setApplied(null); setConfirming(false); setApplyErr(null);
    try {
      setFixed(await call('fix', { text: data.text }));
    } catch (e) {
      setFixErr(errorText(e));
    } finally {
      setFixing(false);
    }
  };

  // Second step of "Apply fixed copy": the server re-reads the issue, re-runs the fix and refuses if
  // the description changed since this panel loaded. Then the panel reloads with the new verdict.
  const applyFixed = async () => {
    if (applying || !data || !fixed) return;
    setApplying(true); setApplyErr(null);
    try {
      const r = await call('applyFixedCopy', { hash: data.descriptionHash, expected: fixed.text });
      setConfirming(false);
      setApplied(`Description replaced with the fixed copy (${r.changes} change${r.changes === 1 ? '' : 's'}). The issue history shows you as the editor.`);
      load();
    } catch (e) {
      // The description or the register may have changed: reload the verdict first (load clears
      // messages), then show why nothing was written.
      load();
      setApplyErr(errorText(e));
    } finally {
      setApplying(false);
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
  const offer = fixedCopyOffer(data, fixed);
  const busy = loading || fixing || applying;

  return (
    <Stack space="space.150">
      <SectionMessage appearance={RESULT_APPEARANCE[data.status] || 'information'} title={data.status}>
        <Text>{String(data.summary || '').replace(/^(PASS|FIX|BLOCKED):\s*/, '').replace(/_/g, ' ')}</Text>
        {data.gateWouldBlock ? <Text>If this workflow uses the ProofLedger claims gate, the publish transition will be blocked until these claims are fixed.</Text> : null}
      </SectionMessage>
      {applied ? <SectionMessage appearance="success" title="Fixed copy applied"><Text>{applied}</Text></SectionMessage> : null}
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
        {data.status !== 'PASS' ? <LoadingButton appearance="primary" onClick={showFixed} isLoading={fixing} isDisabled={busy}>Show fixed copy</LoadingButton> : null}
        <LoadingButton onClick={load} isLoading={loading} isDisabled={busy}>Check again</LoadingButton>
        {appUrl ? <Link href={appUrl} openNewTab>Open ProofLedger</Link> : null}
      </Inline>
      {fixErr ? <SectionMessage appearance="warning" title="Could not fix the copy"><Text>{fixErr}</Text></SectionMessage> : null}
      {fixed ? (
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Heading size="xsmall">Fixed copy</Heading>
            {fixedCopyEmpty(fixed) ? null : <Lozenge appearance={fixed.statusAfter === 'PASS' ? 'success' : 'moved'}>{fixed.statusAfter}</Lozenge>}
          </Inline>
          {fixedCopyEmpty(fixed)
            ? <SectionMessage appearance="warning"><Text>{FIXED_EMPTY_MESSAGE}</Text></SectionMessage>
            : fixed.text.split(/\n+/).filter((l) => l.trim()).map((l, i) => <Text key={i}>{l}</Text>)}
          <Text size="small">{fixed.changes.length ? `${fixed.changes.length} change${fixed.changes.length === 1 ? '' : 's'}: ${fixed.changes.map((c) => `${String(c.verdict).replace(/_/g, ' ')}${c.claimKey ? ` ${c.claimKey}` : ''}`).join(', ')}` : 'No automatic changes. A person needs to decide on the flagged sentences.'}</Text>
          {offer === 'apply' && !confirming ? (
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Button appearance="primary" onClick={() => { setConfirming(true); setApplyErr(null); }} isDisabled={busy}>Apply fixed copy</Button>
              <Text size="small">Replaces the issue description. The summary is not changed.</Text>
            </Inline>
          ) : null}
          {offer === 'apply' && confirming ? (
            <SectionMessage appearance="warning" title="Replace the description?">
              <Text>The issue description becomes the fixed copy above, as your edit. The summary stays as it is.</Text>
              <Inline space="space.100">
                <LoadingButton appearance="warning" onClick={applyFixed} isLoading={applying} isDisabled={busy}>Replace description</LoadingButton>
                <Button appearance="subtle" onClick={() => setConfirming(false)} isDisabled={applying}>Cancel</Button>
              </Inline>
            </SectionMessage>
          ) : null}
          {offer === 'formatted' ? <Text size="small">{COPY_FORMATTED_MESSAGE}</Text> : null}
          {offer === null && !data.hasDescription && fixed.text ? <Text size="small">Copy it into the issue yourself.</Text> : null}
          {applyErr ? <SectionMessage appearance="warning" title="Description not changed"><Text>{applyErr}</Text></SectionMessage> : null}
          {data.summaryFlagged ? <Text size="small">The issue summary has a flagged claim too. Edit the summary by hand.</Text> : null}
        </Stack>
      ) : null}
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><ClaimsCheck /></React.StrictMode>);
