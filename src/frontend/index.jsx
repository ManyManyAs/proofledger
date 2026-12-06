import React, { useEffect, useState, useCallback } from 'react';
import ForgeReconciler, {
  Badge, Box, Button, ButtonGroup, DynamicTable, Heading, Inline, Lozenge, Modal, ModalBody, ModalFooter,
  ModalHeader, ModalTitle, ModalTransition, SectionMessage, Select, Spinner, Stack, Strong, Tab, TabList,
  TabPanel, Tabs, Text, TextArea, Textfield, Toggle, Label, EmptyState, Link, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const STATUS_APPEARANCE = { approved: 'success', stale: 'removed', expired: 'moved', draft: 'new', retired: 'default' };
const VERDICT_APPEARANCE = {
  APPROVED: 'success', APPROVED_CHANNEL_MISMATCH: 'moved', NEEDS_QUALIFIER: 'moved', NUMBER_MISMATCH: 'moved',
  UNREGISTERED: 'inprogress', STALE: 'removed', EXPIRED: 'removed', PROHIBITED: 'removed',
};
const RESULT_APPEARANCE = { PASS: 'success', FIX: 'warning', BLOCKED: 'error' };
const CHANNELS = ['web', 'sales', 'social', 'pr', 'docs', 'email'];

const SAMPLE_COPY = `Introducing Lumora Pay Wallets: the best payments platform for global finance teams.
Lumora Pay is SOC 2 certified and protects your money with AES-256 encryption at rest and in transit.
Reconcile payouts 3x faster than manual reconciliation, and real-time FX hedging is now available.
Multi-currency wallets are generally available in 32 countries. Trusted by more than 4,000 businesses.`;

const card = xcss({ padding: 'space.200', borderColor: 'color.border', borderWidth: 'border.width', borderStyle: 'solid', borderRadius: 'border.radius' });

function useInvoke() {
  const [error, setError] = useState(null);
  const call = useCallback(async (name, payload) => {
    setError(null);
    try {
      const res = await invoke(name, payload);
      if (res && res.error) throw new Error(res.error);
      return res;
    } catch (e) {
      setError(String(e.message || e));
      throw e;
    }
  }, []);
  return { call, error, setError };
}

function fmtDate(iso) { return iso ? String(iso).slice(0, 10) : '-'; }

// ---------------- Register ----------------

function RegisterTab({ claims, reload, onOpen, call }) {
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const counts = claims.reduce((m, c) => ({ ...m, [c.status]: (m[c.status] || 0) + 1 }), {});
  const shown = claims.filter((c) => (filter === 'all' || c.status === filter)
    && (!q || `${c.key} ${c.canonical} ${(c.aliases || []).join(' ')}`.toLowerCase().includes(q.toLowerCase())));

  if (!claims.length) {
    return (
      <EmptyState
        header="Your claims register is empty"
        description="Import approved claims from a Confluence facts page in Settings, or load the Lumora Pay demo register."
        primaryAction={<Button appearance="primary" onClick={async () => { await call('loadDemo', {}); reload(); }}>Load demo register</Button>}
      />
    );
  }

  const head = { cells: ['Key', 'Approved wording', 'Status', 'Channels', 'Expires', 'Evidence'].map((h) => ({ key: h, content: h })) };
  const rows = shown.map((c) => ({
    key: c.key,
    cells: [
      { key: 'k', content: <Button appearance="subtle" onClick={() => onOpen(c.key)}>{c.key}</Button> },
      { key: 'w', content: <Text>{c.canonical}</Text> },
      { key: 's', content: <Lozenge appearance={STATUS_APPEARANCE[c.status] || 'default'} isBold={c.status === 'stale'}>{c.status}</Lozenge> },
      { key: 'c', content: <Text>{c.channels && c.channels.length ? c.channels.join(', ') : 'any'}</Text> },
      { key: 'e', content: <Text>{fmtDate(c.expiresAt)}</Text> },
      { key: 'v', content: <Text>{c.evidence ? c.evidence.label || '-' : '-'}</Text> },
    ],
  }));

  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        {['all', 'approved', 'stale', 'expired', 'draft', 'retired'].map((s) => (
          <Button key={s} appearance={filter === s ? 'primary' : 'default'} onClick={() => setFilter(s)}>
            {s} {s === 'all' ? claims.length : counts[s] || 0}
          </Button>
        ))}
        <Box xcss={xcss({ width: '280px' })}>
          <Textfield placeholder="Search claims" value={q} onChange={(e) => setQ(e.target.value)} />
        </Box>
      </Inline>
      <DynamicTable head={head} rows={rows} rowsPerPage={15} />
    </Stack>
  );
}

// ---------------- Check ----------------

function CheckTab({ call, onOpen }) {
  const [text, setText] = useState(SAMPLE_COPY);
  const [channel, setChannel] = useState({ label: 'web', value: 'web' });
  const [result, setResult] = useState(null);
  const [fixed, setFixed] = useState(null);
  const [busy, setBusy] = useState(false);
  const [recorded, setRecorded] = useState(null);

  const run = async () => {
    setBusy(true); setFixed(null); setRecorded(null);
    try { setResult(await call('check', { text, channel: channel && channel.value })); } finally { setBusy(false); }
  };
  const fix = async () => {
    setBusy(true);
    try { setFixed(await call('fix', { text, channel: channel && channel.value })); } finally { setBusy(false); }
  };
  const record = async () => {
    setRecorded(await call('recordPublication', { text, channel: channel && channel.value, url: null, title: text.split('\n')[0].slice(0, 80) }));
  };

  const head = { cells: ['Verdict', 'Sentence', 'Why', 'Approved wording'].map((h) => ({ key: h, content: h })) };
  const rows = (result ? result.findings : []).map((f, i) => ({
    key: `f${i}`,
    cells: [
      { key: 'v', content: <Stack space="space.050"><Lozenge appearance={VERDICT_APPEARANCE[f.verdict]}>{f.verdict.replace(/_/g, ' ')}</Lozenge>{f.claimKey ? <Button appearance="subtle" spacing="compact" onClick={() => onOpen(f.claimKey)}>{f.claimKey}</Button> : null}</Stack> },
      { key: 't', content: <Text>{f.text}</Text> },
      { key: 'w', content: <Text>{f.why}</Text> },
      { key: 's', content: <Text>{f.suggestedText || '-'}</Text> },
    ],
  }));

  return (
    <Stack space="space.200">
      <Text>Paste marketing, sales or docs copy. ProofLedger checks every objective claim against the approved register.</Text>
      <TextArea value={text} onChange={(e) => setText(e.target.value)} resize="vertical" minimumRows={6} />
      <Inline space="space.100" alignBlock="center">
        <Box xcss={xcss({ width: '180px' })}>
          <Select options={CHANNELS.map((c) => ({ label: c, value: c }))} value={channel} onChange={setChannel} />
        </Box>
        <Button appearance="primary" onClick={run} isDisabled={busy || !text.trim()}>Check copy</Button>
        {result && result.status !== 'PASS' ? <Button onClick={fix} isDisabled={busy}>Fix with approved wording</Button> : null}
        {result && result.status !== 'BLOCKED' ? <Button onClick={record} isDisabled={busy}>Record as published</Button> : null}
        {busy ? <Spinner size="small" /> : null}
      </Inline>
      {result ? (
        <SectionMessage appearance={RESULT_APPEARANCE[result.status]} title={`${result.status}`}>
          <Text>{result.summary}</Text>
        </SectionMessage>
      ) : null}
      {result && result.findings.length ? <DynamicTable head={head} rows={rows} /> : null}
      {fixed ? (
        <Box xcss={card}>
          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center">
              <Heading size="small">Fixed copy</Heading>
              <Lozenge appearance={fixed.statusAfter === 'PASS' ? 'success' : 'moved'}>{fixed.statusAfter}</Lozenge>
            </Inline>
            <Text>{fixed.text}</Text>
            <Inline space="space.100">
              <Button onClick={() => { setText(fixed.text); setFixed(null); setResult(null); }}>Use this text</Button>
            </Inline>
            <Text size="small">{fixed.changes.length} change(s): {fixed.changes.map((c) => `${c.verdict}${c.claimKey ? ` ${c.claimKey}` : ''}`).join(', ')}</Text>
          </Stack>
        </Box>
      ) : null}
      {recorded ? (
        <SectionMessage appearance={recorded.recorded ? 'confirmation' : 'warning'}>
          <Text>{recorded.message}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );
}

// ---------------- Recall ----------------

function RecallTab({ call, onOpen, refreshKey }) {
  const [items, setItems] = useState(null);
  useEffect(() => { call('getRecall', {}).then((r) => setItems(r.items)).catch(() => setItems([])); }, [refreshKey]);
  if (!items) return <Spinner />;
  if (!items.length) {
    return <EmptyState header="Nothing to recall" description="When evidence changes (a quoted sentence is edited out of Confluence, a Jira release is un-released) or a claim expires, it shows up here with every place it was published." />;
  }
  return (
    <Stack space="space.200">
      {items.map((it) => (
        <Box key={it.claimKey} xcss={card}>
          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Button appearance="subtle" onClick={() => onOpen(it.claimKey)}>{it.claimKey}</Button>
              <Lozenge appearance={STATUS_APPEARANCE[it.status]} isBold>{it.status}</Lozenge>
              <Text>since {fmtDate(it.since)}</Text>
              {it.recallIssue ? <Lozenge appearance="inprogress">recall {it.recallIssue}</Lozenge> : null}
            </Inline>
            <Strong>{it.canonical}</Strong>
            <Text>{it.reason || 'No reason recorded.'}</Text>
            <Text size="small">
              {it.usages.length ? `Published in ${it.usages.length} place(s): ${it.usages.map((u) => `${u.title || u.url || 'untitled'} (${u.channel || 'any'})`).join('; ')}` : 'No recorded publications.'}
            </Text>
          </Stack>
        </Box>
      ))}
    </Stack>
  );
}

// ---------------- Settings ----------------

function SettingsTab({ call, reload }) {
  const [data, setData] = useState(null);
  const [pageId, setPageId] = useState('');
  const [msg, setMsg] = useState(null);
  useEffect(() => { call('getSettings', {}).then(setData).catch(() => setData({ settings: {}, projects: [] })); }, []);
  if (!data) return <Spinner />;
  const s = data.settings;
  const save = async (patch) => { const settings = await call('saveSettings', { settings: patch }); setData({ ...data, settings }); };
  const projectOptions = data.projects.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading size="small">Import claims from Confluence</Heading>
        <Text>Paste a page ID or URL of a facts page. Table rows (claim, quote) or risky sentences become draft claims pinned to that page. Edits that remove a quote mark the claim stale.</Text>
        <Inline space="space.100">
          <Box xcss={xcss({ width: '360px' })}><Textfield placeholder="Page ID or URL" value={pageId} onChange={(e) => setPageId(e.target.value)} /></Box>
          <Button appearance="primary" isDisabled={!pageId} onClick={async () => {
            const id = (/pages\/(\d+)/.exec(pageId) || [null, pageId])[1];
            const r = await call('importFromPage', { pageId: id });
            setMsg(`Imported ${r.created.length} draft claim(s) from "${r.page.title}" v${r.page.version}${r.skipped.length ? `, ${r.skipped.length} already registered` : ''}.`);
            reload();
          }}>Import</Button>
        </Inline>
        {msg ? <SectionMessage appearance="confirmation"><Text>{msg}</Text></SectionMessage> : null}
      </Stack>
      <Stack space="space.100">
        <Heading size="small">Recall tasks</Heading>
        <Label labelFor="recall-project">Jira project for recall tasks</Label>
        <Box xcss={xcss({ width: '360px' })}>
          <Select id="recall-project" options={projectOptions} value={projectOptions.find((o) => o.value === s.recallProjectKey) || null}
            onChange={(o) => save({ recallProjectKey: o ? o.value : null })} isClearable placeholder="No recall tasks" />
        </Box>
      </Stack>
      <Stack space="space.100">
        <Heading size="small">Policy</Heading>
        <Inline space="space.100" alignBlock="center">
          <Toggle id="block-unreg" isChecked={!!s.blockOnUnregistered} onChange={() => save({ blockOnUnregistered: !s.blockOnUnregistered })} />
          <Label labelFor="block-unreg">Treat unregistered claims as BLOCKED (strict mode)</Label>
        </Inline>
      </Stack>
      <Stack space="space.100">
        <Heading size="small">Confluence mirror</Heading>
        <Text>The register is mirrored to the Confluence page "ProofLedger Register" so the page byline and Rovo in Confluence use the same claims. It syncs after every change and every 5 minutes.</Text>
        <Inline space="space.100">
          <Button onClick={async () => { const r = await call('syncRegister', {}); setMsg(r ? `Register mirrored to Confluence page ${r.pageId}.` : 'Nothing to sync: the register is empty.'); }}>Sync register to Confluence now</Button>
        </Inline>
        <Heading size="small">Demo data</Heading>
        <Inline space="space.100">
          <Button onClick={async () => { const r = await call('loadDemo', { force: true }); setMsg(`Loaded ${r.loaded} demo claims.`); reload(); }}>Load Lumora Pay demo register</Button>
          <Button appearance="warning" onClick={async () => { const r = await call('resetDemo', {}); setMsg(`Demo reset: ${r.claims} claims, evidence page restored (${(r.pinned || []).join(', ')}), sample publication recorded for ${(r.publication || []).join(', ') || 'none'}.`); reload(); }}>Reset demo</Button>
          <Button onClick={async () => { const r = await call('seedEvidencePage', {}); setMsg(`Evidence page "${r.page.title}" (id ${r.page.id}, space ${r.page.space}) now backs ${r.pinned.join(', ')}. Edit or delete a sentence on it to see the cascade.`); reload(); }}>Create demo evidence page in Confluence</Button>
        </Inline>
      </Stack>
    </Stack>
  );
}

// ---------------- Claim modal ----------------

function ClaimModal({ claimKey, onClose, call, reload }) {
  const [data, setData] = useState(null);
  const [edit, setEdit] = useState(null);
  const load = () => call('getClaim', { key: claimKey }).then((d) => { setData(d); setEdit(null); });
  useEffect(() => { load(); }, [claimKey]);

  const c = data && data.claim;
  const saveEdit = async () => {
    await call('saveClaim', {
      claim: {
        ...c,
        canonical: edit.canonical,
        aliases: edit.aliases.split('\n').map((x) => x.trim()).filter(Boolean),
        prohibitedVariants: edit.prohibited.split('\n').map((x) => x.trim()).filter(Boolean).map((t) => ({ text: t, replacement: edit.canonical })),
        channels: edit.channels.split(',').map((x) => x.trim()).filter(Boolean),
        expiresAt: edit.expiresAt ? `${edit.expiresAt}T00:00:00Z` : null,
        requiredQualifier: edit.requiredQualifier || null,
        evidence: { ...(c.evidence || {}), quote: edit.quote || null, pageId: edit.pageId || null, jiraVersion: edit.jiraVersion || null },
      },
    });
    await load(); reload();
  };

  return (
    <ModalTransition>
      <Modal onClose={onClose} width="x-large">
        <ModalHeader><ModalTitle>{claimKey}{c ? ` | ${c.status}` : ''}</ModalTitle></ModalHeader>
        <ModalBody>
          {!c ? <Spinner /> : edit ? (
            <Stack space="space.150">
              <Label labelFor="cw">Approved wording</Label>
              <Textfield id="cw" value={edit.canonical} onChange={(e) => setEdit({ ...edit, canonical: e.target.value })} />
              <Label labelFor="ca">Allowed variants (one per line)</Label>
              <TextArea id="ca" value={edit.aliases} onChange={(e) => setEdit({ ...edit, aliases: e.target.value })} />
              <Label labelFor="cp">Prohibited wording (one per line)</Label>
              <TextArea id="cp" value={edit.prohibited} onChange={(e) => setEdit({ ...edit, prohibited: e.target.value })} />
              <Label labelFor="cq">Required qualifier</Label>
              <Textfield id="cq" value={edit.requiredQualifier} onChange={(e) => setEdit({ ...edit, requiredQualifier: e.target.value })} />
              <Label labelFor="cc">Channels (comma separated, empty = any)</Label>
              <Textfield id="cc" value={edit.channels} onChange={(e) => setEdit({ ...edit, channels: e.target.value })} />
              <Label labelFor="ce">Expires (YYYY-MM-DD)</Label>
              <Textfield id="ce" value={edit.expiresAt} onChange={(e) => setEdit({ ...edit, expiresAt: e.target.value })} />
              <Label labelFor="ep">Evidence: Confluence page ID</Label>
              <Textfield id="ep" value={edit.pageId} onChange={(e) => setEdit({ ...edit, pageId: e.target.value })} />
              <Label labelFor="eq">Evidence: pinned quote (must stay on the page)</Label>
              <TextArea id="eq" value={edit.quote} onChange={(e) => setEdit({ ...edit, quote: e.target.value })} />
              <Label labelFor="ev">Evidence: Jira release name</Label>
              <Textfield id="ev" value={edit.jiraVersion} onChange={(e) => setEdit({ ...edit, jiraVersion: e.target.value })} />
            </Stack>
          ) : (
            <Stack space="space.150">
              <Heading size="medium">{c.canonical}</Heading>
              <Inline space="space.100" shouldWrap>
                <Lozenge appearance={STATUS_APPEARANCE[c.status]} isBold>{c.status}</Lozenge>
                <Badge>{c.category}</Badge>
                <Text>Approver: {c.approver || '-'}</Text>
                <Text>Owner: {c.owner || '-'}</Text>
                <Text>Expires: {fmtDate(c.expiresAt)}</Text>
              </Inline>
              {c.evidence && c.evidence.staleReason ? <SectionMessage appearance="error" title="Evidence changed"><Text>{c.evidence.staleReason}</Text></SectionMessage> : null}
              <Text><Strong>Evidence:</Strong> {c.evidence ? `${c.evidence.label || ''}${c.evidence.pageId ? ` (page ${c.evidence.pageId})` : ''}${c.evidence.jiraVersion ? ` (release "${c.evidence.jiraVersion}")` : ''}` : '-'}</Text>
              {c.evidence && c.evidence.quote ? <Text><Strong>Pinned quote:</Strong> "{c.evidence.quote}"</Text> : null}
              {c.evidence && c.evidence.url ? <Link href={c.evidence.url} openNewTab>Open evidence</Link> : null}
              <Text><Strong>Allowed variants:</Strong> {(c.aliases || []).join(' | ') || '-'}</Text>
              <Text><Strong>Prohibited:</Strong> {(c.prohibitedVariants || []).map((v) => (typeof v === 'string' ? v : v.text)).join(' | ') || '-'}</Text>
              {c.requiredQualifier ? <Text><Strong>Must include:</Strong> {c.requiredQualifier}</Text> : null}
              <Text><Strong>Channels:</Strong> {c.channels && c.channels.length ? c.channels.join(', ') : 'any'}</Text>
              <Text><Strong>Published in:</Strong> {data.usages.length} place(s)</Text>
              <Heading size="xsmall">History</Heading>
              {data.events.slice(0, 8).map((e, i) => <Text key={i} size="small">{e.at.slice(0, 16).replace('T', ' ')} | {e.type}{e.data && e.data.reason ? ` | ${e.data.reason}` : ''}</Text>)}
            </Stack>
          )}
        </ModalBody>
        <ModalFooter>
          {c && !edit ? (
            <ButtonGroup>
              {c.status !== 'approved' ? <Button appearance="primary" onClick={async () => { await call('approveClaim', { key: c.key }); await load(); reload(); }}>{c.status === 'stale' ? 'Re-approve' : 'Approve'}</Button> : null}
              {c.evidence && c.evidence.pageId ? <Button onClick={async () => { await call('recheckEvidence', { pageId: c.evidence.pageId }); await load(); reload(); }}>Re-check evidence</Button> : null}
              <Button onClick={() => setEdit({
                canonical: c.canonical, aliases: (c.aliases || []).join('\n'),
                prohibited: (c.prohibitedVariants || []).map((v) => (typeof v === 'string' ? v : v.text)).join('\n'),
                requiredQualifier: c.requiredQualifier || '', channels: (c.channels || []).join(', '), expiresAt: c.expiresAt ? c.expiresAt.slice(0, 10) : '',
                pageId: (c.evidence && c.evidence.pageId) || '', quote: (c.evidence && c.evidence.quote) || '', jiraVersion: (c.evidence && c.evidence.jiraVersion) || '',
              })}>Edit</Button>
              {c.status !== 'retired' ? <Button appearance="subtle" onClick={async () => { await call('retireClaim', { key: c.key }); await load(); reload(); }}>Retire</Button> : null}
              <Button appearance="subtle" onClick={onClose}>Close</Button>
            </ButtonGroup>
          ) : edit ? (
            <ButtonGroup>
              <Button appearance="primary" onClick={saveEdit}>Save</Button>
              <Button appearance="subtle" onClick={() => setEdit(null)}>Cancel</Button>
            </ButtonGroup>
          ) : null}
        </ModalFooter>
      </Modal>
    </ModalTransition>
  );
}

// ---------------- App ----------------

function App() {
  const { call, error, setError } = useInvoke();
  const [claims, setClaims] = useState(null);
  const [open, setOpen] = useState(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => {
    call('getRegister', {}).then((r) => { setClaims(r.claims); setTick((t) => t + 1); }).catch(() => setClaims([]));
  }, [call]);
  useEffect(() => { reload(); }, []);

  const stale = claims ? claims.filter((c) => c.status === 'stale' || c.status === 'expired').length : 0;

  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center">
        <Heading size="large">ProofLedger</Heading>
        <Text>Approved product claims, pinned to evidence.</Text>
      </Inline>
      {error ? <SectionMessage appearance="error" title="Something went wrong" actions={[]}><Text>{error}</Text><Button appearance="link" onClick={() => setError(null)}>Dismiss</Button></SectionMessage> : null}
      {!claims ? <Spinner size="large" /> : (
        <Tabs id="proofledger-tabs">
          <TabList>
            <Tab>Register ({claims.length})</Tab>
            <Tab>Check</Tab>
            <Tab>Recall{stale ? ` (${stale})` : ''}</Tab>
            <Tab>Settings</Tab>
          </TabList>
          <TabPanel><Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}><RegisterTab claims={claims} reload={reload} onOpen={setOpen} call={call} /></Box></TabPanel>
          <TabPanel><Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}><CheckTab call={call} onOpen={setOpen} /></Box></TabPanel>
          <TabPanel><Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}><RecallTab call={call} onOpen={setOpen} refreshKey={tick} /></Box></TabPanel>
          <TabPanel><Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}><SettingsTab call={call} reload={reload} /></Box></TabPanel>
        </Tabs>
      )}
      {open ? <ClaimModal claimKey={open} onClose={() => setOpen(null)} call={call} reload={reload} /> : null}
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
