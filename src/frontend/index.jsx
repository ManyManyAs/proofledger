import React, { useEffect, useState, useCallback } from 'react';
import ForgeReconciler, {
  Badge, Box, Button, ButtonGroup, DynamicTable, Heading, Inline, Lozenge, Modal, ModalBody, ModalFooter,
  ModalHeader, ModalTitle, ModalTransition, SectionMessage, Select, Spinner, Stack, Strong, Tab, TabList,
  TabPanel, Tabs, Text, TextArea, Textfield, Toggle, Label, EmptyState, Link, User, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const STATUS_APPEARANCE = { approved: 'success', pending: 'inprogress', stale: 'removed', expired: 'moved', draft: 'new', retired: 'default' };
const VERDICT_APPEARANCE = {
  APPROVED: 'success', APPROVED_CHANNEL_MISMATCH: 'moved', NEEDS_QUALIFIER: 'moved', NUMBER_MISMATCH: 'moved',
  NEEDS_REVIEW: 'new', UNREGISTERED: 'inprogress', STALE: 'removed', EXPIRED: 'removed', PROHIBITED: 'removed',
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
function fmtTime(iso) { return iso ? String(iso).slice(0, 16).replace('T', ' ') : '-'; }

// Atlassian account IDs render as the person; system actors as plain text.
function Who({ id }) {
  if (id && /^[\w:-]{20,}$/.test(id)) return <User accountId={id} />;
  return <Text>{id || 'system'}</Text>;
}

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
        {['all', 'approved', 'pending', 'stale', 'expired', 'draft', 'retired'].map((s) => (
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
  const [proposed, setProposed] = useState({});

  const propose = async (f, i) => {
    const r = await call('proposeClaim', { text: f.text.replace(/[.!]+$/, ''), rationale: `From a copy check: ${f.why}` });
    setProposed({ ...proposed, [i]: r });
  };

  const run = async () => {
    setBusy(true); setFixed(null); setRecorded(null); setProposed({});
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
      { key: 'v', content: <Stack space="space.050"><Lozenge appearance={VERDICT_APPEARANCE[f.verdict]}>{f.verdict.replace(/_/g, ' ')}</Lozenge>{f.claimKey ? <Button appearance="subtle" spacing="compact" onClick={() => onOpen(f.claimKey)}>{f.claimKey}</Button> : null}<Text size="small">{f.confidence || 'medium'} confidence</Text></Stack> },
      { key: 't', content: <Text>{f.text}</Text> },
      { key: 'w', content: <Text>{f.why}</Text> },
      {
        key: 's',
        content: ['UNREGISTERED', 'NEEDS_REVIEW'].includes(f.verdict) ? (
          proposed[i] ? <Text size="small">{proposed[i].message}</Text>
            : <Stack space="space.050"><Text>{f.suggestedText || '-'}</Text><Button spacing="compact" onClick={() => propose(f, i)}>Propose as a claim</Button></Stack>
        ) : <Text>{f.suggestedText || '-'}</Text>,
      },
    ],
  }));

  return (
    <Stack space="space.200">
      <Text>Paste marketing, sales or docs copy. ProofLedger flags the claims it recognises and judges them against the approved register. When a sentence is only close to a claim, it says so and leaves the call to a person.</Text>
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
          {result.needsReview ? <Text>Sentences marked NEEDS REVIEW are not rewritten automatically. Open the nearest claim to decide, or propose the sentence as a new claim for an approver.</Text> : null}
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

// ---------------- Approvals ----------------

function ApprovalsTab({ claims, onOpen }) {
  const queue = claims.filter((c) => c.status === 'pending')
    .sort((a, b) => String((a.approvalRequest || {}).at).localeCompare(String((b.approvalRequest || {}).at)));
  if (!queue.length) {
    return <EmptyState header="Nothing waiting for approval" description="Claims sent for approval appear here. An approver signs off on the exact wording and the evidence behind it, once. After that every team can reuse the claim without asking again." />;
  }
  const head = { cells: ['Key', 'Wording to approve', 'Requested', 'By', 'Why'].map((h) => ({ key: h, content: h })) };
  const rows = queue.map((c) => ({
    key: c.key,
    cells: [
      { key: 'k', content: <Button appearance="subtle" onClick={() => onOpen(c.key)}>{c.key}</Button> },
      { key: 'w', content: <Text>{c.canonical}</Text> },
      { key: 'r', content: <Text>{fmtTime((c.approvalRequest || {}).at)}</Text> },
      { key: 'b', content: <Who id={(c.approvalRequest || {}).by} /> },
      { key: 'n', content: <Text>{(c.approvalRequest || {}).note || '-'}</Text> },
    ],
  }));
  return (
    <Stack space="space.200">
      <Text>Open a claim to check its evidence, then approve it or reject it with a reason. The approval records who signed off, when, on which wording and which version of the evidence.</Text>
      <DynamicTable head={head} rows={rows} rowsPerPage={20} />
    </Stack>
  );
}

// ---------------- Audit ----------------

function AuditTab({ call, onOpen, refreshKey }) {
  const [events, setEvents] = useState(null);
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { call('getAudit', { limit: 300 }).then((r) => setEvents(r.events)).catch(() => setEvents([])); }, [refreshKey]);
  if (!events) return <Spinner />;
  const shown = events.filter((e) => !q || `${e.claimKey} ${e.type} ${e.detail}`.toLowerCase().includes(q.toLowerCase()));
  const head = { cells: ['When (UTC)', 'Claim', 'Event', 'By', 'Detail'].map((h) => ({ key: h, content: h })) };
  const rows = shown.map((e, i) => ({
    key: `a${i}`,
    cells: [
      { key: 'w', content: <Text>{fmtTime(e.at)}</Text> },
      { key: 'c', content: e.claimKey && e.claimKey.startsWith('CLM-') ? <Button appearance="subtle" spacing="compact" onClick={() => onOpen(e.claimKey)}>{e.claimKey}</Button> : <Text>{e.claimKey}</Text> },
      { key: 't', content: <Lozenge appearance={e.type.startsWith('approval:rejected') || e.type === 'status:stale' ? 'removed' : e.type === 'status:approved' ? 'success' : e.type.startsWith('approval') ? 'inprogress' : 'default'}>{e.type}</Lozenge> },
      { key: 'b', content: <Who id={e.actor} /> },
      { key: 'd', content: <Text>{e.detail}</Text> },
    ],
  }));
  return (
    <Stack space="space.200">
      <Text>Every change to every claim: who proposed it, who approved which wording on which evidence, when evidence changed and what was recalled. Approvers cannot approve their own requests.</Text>
      <Inline space="space.100" alignBlock="center">
        <Box xcss={xcss({ width: '320px' })}><Textfield placeholder="Filter by claim, event or text" value={q} onChange={(e) => setQ(e.target.value)} /></Box>
        <Button isDisabled={busy} onClick={async () => {
          setBusy(true);
          try { const r = await call('exportAudit', {}); setMsg(r); } finally { setBusy(false); }
        }}>Export to Confluence</Button>
        {busy ? <Spinner size="small" /> : null}
      </Inline>
      {msg ? (
        <SectionMessage appearance="confirmation">
          <Text>Exported {msg.events} events to "{msg.page.title}".</Text>
          {msg.page.url ? <Link href={msg.page.url} openNewTab>Open the page</Link> : null}
        </SectionMessage>
      ) : null}
      <DynamicTable head={head} rows={rows} rowsPerPage={25} emptyView="No events yet" />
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
        <Inline space="space.100" alignBlock="center">
          <Toggle id="sod" isChecked={s.separationOfDuties !== false} onChange={() => save({ separationOfDuties: s.separationOfDuties === false })} />
          <Label labelFor="sod">Two-person rule: whoever drafts or requests a claim cannot approve it</Label>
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
  const [history, setHistory] = useState([]);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState(null);
  const load = () => Promise.all([
    call('getClaim', { key: claimKey }),
    call('getAudit', { claimKey, limit: 12 }),
  ]).then(([d, a]) => { setData(d); setHistory(a.events); setEdit(null); setNote(''); });
  const act = async (name, payload) => {
    setMsg(null);
    try { await call(name, { key: c.key, note: note || null, ...payload }); await load(); reload(); } catch (e) { setMsg(String(e.message || e)); }
  };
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
              <Text><Strong>Published in:</Strong> {data.usages.length} recorded place(s)</Text>
              {c.status === 'pending' && c.approvalRequest ? (
                <SectionMessage appearance="information" title="Waiting for approval">
                  <Inline space="space.050" alignBlock="center"><Text>Requested {fmtTime(c.approvalRequest.at)} by</Text><Who id={c.approvalRequest.by} /></Inline>
                  {c.approvalRequest.note ? <Text>{c.approvalRequest.note}</Text> : null}
                </SectionMessage>
              ) : null}
              {c.status === 'draft' && c.rejection ? (
                <SectionMessage appearance="warning" title="Rejected">
                  <Inline space="space.050" alignBlock="center"><Text>{fmtTime(c.rejection.at)} by</Text><Who id={c.rejection.by} /></Inline>
                  <Text>{c.rejection.note}</Text>
                </SectionMessage>
              ) : null}
              {c.approval ? (
                <Box xcss={card}>
                  <Stack space="space.075">
                    <Heading size="xsmall">Approval record</Heading>
                    <Inline space="space.050" alignBlock="center" shouldWrap>
                      <Text>Approved {fmtTime(c.approval.at)} UTC by</Text><Who id={c.approval.by} />
                      {c.approval.name ? <Text>({c.approval.name})</Text> : null}
                    </Inline>
                    <Text><Strong>Wording signed off:</Strong> "{c.approval.wording}"</Text>
                    {c.approval.evidence ? <Text><Strong>Evidence at approval:</Strong> {[c.approval.evidence.label, c.approval.evidence.version ? `v${c.approval.evidence.version}` : null, c.approval.evidence.jiraVersion ? `release ${c.approval.evidence.jiraVersion}` : null, c.approval.evidence.url].filter(Boolean).join(', ')}{c.approval.evidence.quote ? `: "${c.approval.evidence.quote}"` : ''}</Text> : null}
                    {c.approval.replaced ? <Text><Strong>Re-approved after:</Strong> {c.approval.replaced}</Text> : null}
                    {c.approval.note ? <Text><Strong>Note:</Strong> {c.approval.note}</Text> : null}
                  </Stack>
                </Box>
              ) : null}
              <Heading size="xsmall">History</Heading>
              {history.map((e, i) => (
                <Inline key={i} space="space.050" alignBlock="center" shouldWrap>
                  <Text size="small">{fmtTime(e.at)} | {e.type} |</Text><Who id={e.actor} /><Text size="small">{e.detail}</Text>
                </Inline>
              ))}
              {['pending', 'stale', 'draft'].includes(c.status) ? (
                <Stack space="space.050">
                  <Label labelFor="anote">{c.status === 'draft' ? 'Note for the approver' : 'Approval note (kept in the audit log)'}</Label>
                  <Textfield id="anote" value={note} onChange={(e) => setNote(e.target.value)} placeholder={c.status === 'draft' ? 'What should the approver check?' : 'What did you check?'} />
                </Stack>
              ) : null}
              {msg ? <SectionMessage appearance="warning"><Text>{msg}</Text></SectionMessage> : null}
            </Stack>
          )}
        </ModalBody>
        <ModalFooter>
          {c && !edit ? (
            <ButtonGroup>
              {c.status === 'draft' ? <Button appearance="primary" onClick={() => act('requestApproval')}>Send for approval</Button> : null}
              {['pending', 'stale', 'expired'].includes(c.status) ? <Button appearance="primary" onClick={() => act('approveClaim')}>{c.status === 'pending' ? 'Approve' : 'Re-approve'}</Button> : null}
              {c.status === 'pending' ? <Button appearance="warning" isDisabled={!note.trim()} onClick={() => act('rejectClaim')}>Reject</Button> : null}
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
  const pending = claims ? claims.filter((c) => c.status === 'pending').length : 0;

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
            <Tab>Approvals{pending ? ` (${pending})` : ''}</Tab>
            <Tab>Audit</Tab>
            <Tab>Settings</Tab>
          </TabList>
          <TabPanel><Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}><RegisterTab claims={claims} reload={reload} onOpen={setOpen} call={call} /></Box></TabPanel>
          <TabPanel><Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}><CheckTab call={call} onOpen={setOpen} /></Box></TabPanel>
          <TabPanel><Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}><RecallTab call={call} onOpen={setOpen} refreshKey={tick} /></Box></TabPanel>
          <TabPanel><Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}><ApprovalsTab claims={claims} onOpen={setOpen} /></Box></TabPanel>
          <TabPanel><Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}><AuditTab call={call} onOpen={setOpen} refreshKey={tick} /></Box></TabPanel>
          <TabPanel><Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}><SettingsTab call={call} reload={reload} /></Box></TabPanel>
        </Tabs>
      )}
      {open ? <ClaimModal claimKey={open} onClose={() => setOpen(null)} call={call} reload={reload} /> : null}
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
