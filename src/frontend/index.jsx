import React, { useEffect, useState, useCallback } from 'react';
import ForgeReconciler, {
  Box, Button, DynamicTable, Heading, Inline, Lozenge, LoadingButton, Pressable, SectionMessage, Select, Spinner, Stack,
  Tab, TabList, TabPanel, Tabs, Text, TextArea, Textfield, Toggle, Label, EmptyState, Link, ErrorMessage, HelperMessage, xcss,
} from '@forge/react';
import {
  STATUS_APPEARANCE, VERDICT_APPEARANCE, RESULT_APPEARANCE, CHANNELS, card, tabBody, fmtDate, fmtTime,
  useInvoke, useMutation, Who,
} from './shared';
import { ClaimModal, ProposeModal, RecordModal } from './modals';
import { OverviewTab, GettingStarted, SimulateButton, demoSetupMessage } from './overview';
import { RecallTab } from './recall';
import { FIXED_EMPTY_MESSAGE, eventAppearance, eventLabel, fixedCopyEmpty, requesterName } from './logic';
import {
  leadDaysValue, parseLeadDays, parseBrandTerms, brandTermsText, brandTermsChanged, DEFAULT_BRAND_TERMS,
} from './settingsLogic';

const SAMPLE_COPY = `Introducing Lumora Pay Wallets. It is the best payments platform for global finance teams.
Lumora Pay is SOC 2 certified and protects your money with AES-256 encryption at rest and in transit.
Reconcile payouts 3x faster than manual reconciliation, and real-time FX hedging is now available.
Multi-currency wallets are generally available in 32 countries. Trusted by more than 4,000 businesses.`;

const TABS = ['overview', 'register', 'check', 'recall', 'approvals', 'audit', 'settings'];
const pressText = xcss({ width: '100%', padding: 'space.0', backgroundColor: 'color.background.neutral.subtle', borderRadius: 'border.radius' });

// Wording is clickable as a whole: people click the sentence, not the key.
function ClaimText({ claim, onOpen }) {
  return <Pressable xcss={pressText} onClick={() => onOpen(claim.key)}><Text>{claim.canonical}</Text></Pressable>;
}

// ---------------- Empty register ----------------

function DemoSetup({ call, reload }) {
  const { busy, run } = useMutation(call);
  const setup = async () => {
    await run('resetDemo', {}, { success: (res) => ({ title: 'Lumora Pay demo is ready', description: demoSetupMessage(res) }) });
    reload();
  };
  const loadOnly = async () => {
    await run('loadDemo', {}, { success: (res) => `Loaded ${res.loaded} demo claims` });
    reload();
  };
  return (
    <EmptyState
      header="Your claims register is empty"
      description="Set up the Lumora Pay demo in one click: a register of 26 claims (one waiting for approval), a Confluence evidence page they are pinned to, and a sample publication. To start from your own Confluence facts page, load the register only, then use Settings, Import claims from Confluence."
      primaryAction={<LoadingButton appearance="primary" isLoading={busy} isDisabled={busy} onClick={setup}>Set up the Lumora Pay demo</LoadingButton>}
      secondaryAction={<Button isDisabled={busy} onClick={loadOnly}>Load the register only</Button>}
    />
  );
}

// ---------------- Register ----------------

function RegisterTab({ claims, onOpen, onPropose }) {
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const counts = claims.reduce((m, c) => ({ ...m, [c.status]: (m[c.status] || 0) + 1 }), {});
  const shown = claims.filter((c) => (filter === 'all' || c.status === filter)
    && (!q || `${c.key} ${c.canonical} ${(c.aliases || []).join(' ')}`.toLowerCase().includes(q.toLowerCase())));

  const head = { cells: ['Key', 'Approved wording', 'Status', 'Channels', 'Expires', 'Evidence'].map((h) => ({ key: h, content: h })) };
  const rows = shown.map((c) => ({
    key: c.key,
    cells: [
      { key: 'k', content: <Button appearance="subtle" onClick={() => onOpen(c.key)}>{c.key}</Button> },
      { key: 'w', content: <ClaimText claim={c} onOpen={onOpen} /> },
      { key: 's', content: <Lozenge appearance={STATUS_APPEARANCE[c.status] || 'default'} isBold={c.status === 'stale'}>{c.status === 'pending' ? 'waiting for approval' : c.status}</Lozenge> },
      { key: 'c', content: <Text>{c.channels && c.channels.length ? c.channels.join(', ') : 'any'}</Text> },
      { key: 'e', content: <Text>{fmtDate(c.expiresAt)}</Text> },
      { key: 'v', content: <Text>{c.evidence ? c.evidence.label || '-' : '-'}</Text> },
    ],
  }));

  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center" shouldWrap spread="space-between">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          {['all', 'approved', 'pending', 'stale', 'expired', 'draft', 'retired'].map((s) => (
            <Button key={s} appearance={filter === s ? 'primary' : 'default'} spacing="compact" onClick={() => setFilter(s)}>
              {`${s === 'pending' ? 'waiting for approval' : s} ${s === 'all' ? claims.length : counts[s] || 0}`}
            </Button>
          ))}
          <Box xcss={xcss({ width: '260px' })}>
            <Textfield placeholder="Search claims" value={q} onChange={(e) => setQ(e.target.value)} />
          </Box>
        </Inline>
        <Button appearance="primary" onClick={() => onPropose(null)}>Propose claim</Button>
      </Inline>
      <DynamicTable head={head} rows={rows} rowsPerPage={15} emptyView="No claims match this filter" />
    </Stack>
  );
}

// ---------------- Check ----------------

function CheckTab({ call, onOpen, onPropose }) {
  const [text, setText] = useState(SAMPLE_COPY);
  const [channel, setChannel] = useState({ label: 'web', value: 'web' });
  const [result, setResult] = useState(null);
  const [fixed, setFixed] = useState(null);
  const [recording, setRecording] = useState(false);
  const [recorded, setRecorded] = useState(null);
  const { busy, run } = useMutation(call);
  const ch = channel && channel.value;

  const check = async () => {
    setFixed(null); setRecorded(null);
    const r = await run('check', { text, channel: ch });
    if (r != null) setResult(r);
  };
  const fix = async () => {
    const r = await run('fix', { text, channel: ch }, { success: (res) => `Rewrote ${res.changes.length} sentence${res.changes.length === 1 ? '' : 's'}` });
    if (r != null) setFixed(r);
  };

  const head = { cells: ['Verdict', 'Sentence', 'Why', 'Approved wording'].map((h) => ({ key: h, content: h })) };
  const rows = (result ? result.findings : []).map((f, i) => ({
    key: `f${i}`,
    cells: [
      { key: 'v', content: <Stack space="space.050" alignInline="start"><Lozenge appearance={VERDICT_APPEARANCE[f.verdict]}>{f.verdict.replace(/_/g, ' ')}</Lozenge>{f.claimKey ? <Button appearance="subtle" spacing="compact" onClick={() => onOpen(f.claimKey)}>{f.claimKey}</Button> : null}<Text size="small">{f.confidence || 'medium'} confidence</Text></Stack> },
      { key: 't', content: <Text>{f.text}</Text> },
      { key: 'w', content: <Text>{f.why}</Text> },
      {
        key: 's',
        content: ['UNREGISTERED', 'NEEDS_REVIEW'].includes(f.verdict) ? (
          <Stack space="space.050">
            <Text>{f.suggestedText || '-'}</Text>
            <Button spacing="compact" onClick={() => onPropose({ text: f.text.replace(/[.!]+$/, ''), rationale: `From a copy check: ${f.why}` })}>Propose as a claim</Button>
          </Stack>
        ) : <Text>{f.suggestedText || '-'}</Text>,
      },
    ],
  }));

  return (
    <Stack space="space.200">
      <Text>Paste marketing, sales or docs copy. ProofLedger flags the claims it recognises and judges them against the approved register. When a sentence is only close to a claim, it says so and leaves the call to a person.</Text>
      <TextArea value={text} onChange={(e) => setText(e.target.value)} resize="vertical" minimumRows={6} />
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Inline space="space.100" alignBlock="center">
          <Label labelFor="check-channel">Channel</Label>
          <Box xcss={xcss({ width: '180px' })}>
            <Select inputId="check-channel" options={CHANNELS.map((c) => ({ label: c, value: c }))} value={channel} onChange={setChannel} />
          </Box>
        </Inline>
        <LoadingButton appearance="primary" onClick={check} isLoading={busy} isDisabled={busy || !text.trim()}>Check copy</LoadingButton>
        {result && result.status !== 'PASS' ? <Button onClick={fix} isDisabled={busy}>Fix with approved wording</Button> : null}
        {result && result.status !== 'BLOCKED' ? <Button onClick={() => setRecording(true)} isDisabled={busy}>Record as published</Button> : null}
      </Inline>
      {result ? (
        <SectionMessage appearance={RESULT_APPEARANCE[result.status]} title={`${result.status}`}>
          <Text>{String(result.summary || '').replace(/^(PASS|FIX|BLOCKED):\s*/, '').replace(/_/g, ' ')}</Text>
          {result.needsReview ? <Text>Sentences marked NEEDS REVIEW are not rewritten automatically. Open the nearest claim to decide, or propose the sentence as a new claim for an approver.</Text> : null}
        </SectionMessage>
      ) : null}
      {result && result.findings.length ? <DynamicTable head={head} rows={rows} /> : null}
      {fixed ? (
        <Box xcss={card}>
          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center">
              <Heading size="small">Fixed copy</Heading>
              {fixedCopyEmpty(fixed) ? null : <Lozenge appearance={fixed.statusAfter === 'PASS' ? 'success' : 'moved'}>{fixed.statusAfter}</Lozenge>}
            </Inline>
            {fixedCopyEmpty(fixed) ? <SectionMessage appearance="warning"><Text>{FIXED_EMPTY_MESSAGE}</Text></SectionMessage> : null}
            {fixedCopyEmpty(fixed) ? null : <Text>{fixed.text}</Text>}
            {fixedCopyEmpty(fixed) ? null : (
              <Inline space="space.100">
                <Button onClick={() => { setText(fixed.text); setFixed(null); setResult(null); }}>Use this text</Button>
              </Inline>
            )}
            <Text size="small">{fixed.changes.length} change{fixed.changes.length === 1 ? '' : 's'}: {fixed.changes.map((c) => `${String(c.verdict).replace(/_/g, ' ')}${c.claimKey ? ` ${c.claimKey}` : ''}`).join(', ')}</Text>
          </Stack>
        </Box>
      ) : null}
      {recorded ? (
        <SectionMessage appearance="success">
          <Text>{recorded.message}</Text>
        </SectionMessage>
      ) : null}
      {recording ? <RecordModal text={text} channel={ch} call={call} onClose={() => setRecording(false)} onDone={(r) => { setRecording(false); setRecorded(r); }} /> : null}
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
      { key: 'w', content: <ClaimText claim={c} onOpen={onOpen} /> },
      { key: 'r', content: <Text>{fmtTime((c.approvalRequest || {}).at)}</Text> },
      { key: 'b', content: <Who id={(c.approvalRequest || {}).by} name={requesterName(c)} /> },
      { key: 'n', content: <Text>{(c.approvalRequest || {}).note || '-'}</Text> },
    ],
  }));
  return (
    <Stack space="space.200">
      <Text>Open a claim to check its evidence, then approve it or reject it with a reason. The approval records who signed off, when, on which wording and which version of the evidence. Nobody can approve their own request.</Text>
      <DynamicTable head={head} rows={rows} rowsPerPage={20} />
    </Stack>
  );
}

// ---------------- Audit ----------------

function AuditTab({ call, onOpen, refreshKey }) {
  const [events, setEvents] = useState(null);
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState(null);
  const { busy, run } = useMutation(call);
  useEffect(() => { call('getAudit', { limit: 300 }).then((r) => setEvents(r.events)).catch(() => setEvents([])); }, [refreshKey]);
  if (!events) return <Spinner />;
  const shown = events.filter((e) => !q || `${e.claimKey} ${e.type} ${e.detail}`.toLowerCase().includes(q.toLowerCase()));
  const head = { cells: ['When (UTC)', 'Claim', 'Event', 'By', 'Detail'].map((h) => ({ key: h, content: h })) };
  const rows = shown.map((e, i) => ({
    key: `a${i}`,
    cells: [
      { key: 'w', content: <Text>{fmtTime(e.at)}</Text> },
      { key: 'c', content: e.claimKey && e.claimKey.startsWith('CLM-') ? <Button appearance="subtle" spacing="compact" onClick={() => onOpen(e.claimKey)}>{e.claimKey}</Button> : <Text>{e.claimKey}</Text> },
      { key: 't', content: <Lozenge appearance={eventAppearance(e.type)}>{eventLabel(e.type)}</Lozenge> },
      { key: 'b', content: <Who id={e.actor} name={e.actorName} /> },
      { key: 'd', content: <Text>{e.detail}</Text> },
    ],
  }));
  const exportAudit = async () => {
    const r = await run('exportAudit', {}, { success: (res) => ({ title: 'Audit log exported', description: `${res.events} events written to "${res.page.title}".` }) });
    if (r != null) setMsg(r);
  };
  return (
    <Stack space="space.200">
      <Text>Every change to every claim: who proposed it, who approved which wording on which evidence, when evidence changed and what was recalled.</Text>
      <Inline space="space.100" alignBlock="center">
        <Box xcss={xcss({ width: '320px' })}><Textfield placeholder="Filter by claim, event or text" value={q} onChange={(e) => setQ(e.target.value)} /></Box>
        <LoadingButton isLoading={busy} isDisabled={busy} onClick={exportAudit}>Export to Confluence</LoadingButton>
      </Inline>
      {msg ? (
        <SectionMessage appearance="success">
          <Text>Exported {msg.events} events to "{msg.page.title}".</Text>
          {msg.page.url ? <Link href={msg.page.url} openNewTab>Open the page</Link> : null}
        </SectionMessage>
      ) : null}
      <DynamicTable head={head} rows={rows} rowsPerPage={25} emptyView="No events yet" />
    </Stack>
  );
}

// ---------------- Settings ----------------

function SettingsTab({ call, reload, onSettings }) {
  const [data, setData] = useState(null);
  const [pageId, setPageId] = useState('');
  const [msg, setMsg] = useState(null);
  const [leadDays, setLeadDays] = useState('');
  const [brands, setBrands] = useState('');
  const { busy, run } = useMutation(call);
  useEffect(() => {
    call('getSettings', {}).catch(() => ({ settings: {}, projects: [] })).then((d) => {
      setData(d);
      setLeadDays(String(leadDaysValue(d.settings)));
      setBrands(brandTermsText(d.settings && d.settings.brandTerms));
    });
  }, []);
  if (!data) return <Spinner />;
  const s = data.settings || {};
  const lead = parseLeadDays(leadDays);
  const leadChanged = lead.value != null && lead.value !== leadDaysValue(s);
  const brandsChanged = brandTermsChanged(brands, s.brandTerms);
  const done = (text) => { setMsg(text); reload(); };
  const save = async (patch, success = 'Settings saved') => {
    const settings = await run('saveSettings', { settings: patch }, { success });
    if (settings != null) { setData({ ...data, settings }); onSettings(settings); }
  };
  const projectOptions = data.projects.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));

  const importPage = async () => {
    const id = (/pages\/(\d+)/.exec(pageId) || [null, pageId])[1];
    const r = await run('importFromPage', { pageId: id }, { success: (res) => `Imported ${res.created.length} draft ${res.created.length === 1 ? "claim" : "claims"}` });
    if (r != null) done(`Imported ${r.created.length} draft ${r.created.length === 1 ? "claim" : "claims"} from "${r.page.title}" v${r.page.version}${r.skipped.length ? `, ${r.skipped.length} already registered` : ''}.`);
  };
  const sync = async () => {
    const r = await run('syncRegister', {}, { success: 'Sync finished' });
    setMsg(r ? `Register mirrored to Confluence page ${r.pageId}.` : 'Nothing synced. The register may be empty, or the sync failed (see the flag).');
  };
  const loadDemo = async () => {
    const r = await run('loadDemo', { force: true }, { success: (res) => `Loaded ${res.loaded} demo claims` });
    if (r != null) done(`Loaded ${r.loaded} demo claims.`);
  };
  const resetDemo = async () => {
    const r = await run('resetDemo', {}, { success: 'Demo reset' });
    if (r != null) done(`Demo reset: ${demoSetupMessage(r)}`);
  };
  const seedPage = async () => {
    const r = await run('seedEvidencePage', {}, { success: 'Evidence page ready' });
    if (r != null) done(`Evidence page "${r.page.title}" (id ${r.page.id}, space ${r.page.space}) now backs ${r.pinned.join(', ')}. Edit or delete a sentence on it to see the cascade.`);
  };

  return (
    <Stack space="space.300">
      {msg ? <SectionMessage appearance="success"><Text>{msg}</Text></SectionMessage> : null}
      <Stack space="space.100">
        <Heading size="small">Import claims from Confluence</Heading>
        <Text>Paste a page ID or URL of a facts page. Table rows (claim, quote) or risky sentences become draft claims pinned to that page. Edits that remove a quote mark the claim stale.</Text>
        <Inline space="space.100">
          <Box xcss={xcss({ width: '360px' })}><Textfield placeholder="Page ID or URL" value={pageId} onChange={(e) => setPageId(e.target.value)} /></Box>
          <Button appearance="primary" isDisabled={!pageId || busy} onClick={importPage}>Import</Button>
        </Inline>
      </Stack>
      <Stack space="space.100">
        <Heading size="small">Recall tasks</Heading>
        <Label labelFor="recall-project">Jira project for recall tasks</Label>
        <Box xcss={xcss({ width: '360px' })}>
          <Select id="recall-project" options={projectOptions} value={projectOptions.find((o) => o.value === s.recallProjectKey) || null} isDisabled={busy}
            onChange={(o) => save({ recallProjectKey: o ? o.value : null }, o ? `Recall tasks will go to ${o.value}` : 'Recall tasks turned off')} isClearable placeholder="No recall tasks" />
        </Box>
      </Stack>
      <Stack space="space.100">
        <Heading size="small">Renewals</Heading>
        <Label labelFor="renewal-lead">Renewal reminder (days before expiry)</Label>
        <Inline space="space.100" alignBlock="center">
          <Box xcss={xcss({ width: '120px' })}>
            <Textfield id="renewal-lead" type="number" min={0} max={365} value={leadDays} isDisabled={busy} isInvalid={!!lead.error}
              onChange={(e) => setLeadDays(e.target.value)} />
          </Box>
          <Button isDisabled={busy || !leadChanged}
            onClick={() => save({ renewalLeadDays: lead.value }, `Renewal tasks open ${lead.value} day${lead.value === 1 ? '' : 's'} before expiry`)}>Save</Button>
        </Inline>
        {lead.error ? <ErrorMessage>{lead.error}</ErrorMessage>
          : <HelperMessage>Each day ProofLedger opens a "Renew evidence" task in the recall project for approved claims that expire within this many days.</HelperMessage>}
      </Stack>
      <Stack space="space.100">
        <Heading size="small">Matching</Heading>
        <Label labelFor="brand-terms">Brand names</Label>
        <Inline space="space.100" alignBlock="center">
          <Box xcss={xcss({ width: '360px' })}>
            <Textfield id="brand-terms" value={brands} isDisabled={busy} placeholder={DEFAULT_BRAND_TERMS.join(', ')}
              onChange={(e) => setBrands(e.target.value)} />
          </Box>
          <Button isDisabled={busy || !brandsChanged}
            onClick={() => { const terms = parseBrandTerms(brands); save({ brandTerms: terms }, terms.length ? 'Brand names saved' : 'Using the default brand names'); setBrands(brandTermsText(terms)); }}>Save</Button>
        </Inline>
        <HelperMessage>Comma separated. Names ignored when matching claims, so "Lumora Pay is SOC 2 certified" and "We are SOC 2 certified" match the same claim. Leave empty to use {DEFAULT_BRAND_TERMS.join(', ')}.</HelperMessage>
      </Stack>
      <Stack space="space.100">
        <Heading size="small">Policy</Heading>
        <Inline space="space.100" alignBlock="center">
          <Toggle id="block-unreg" isChecked={!!s.blockOnUnregistered} isDisabled={busy} onChange={() => save({ blockOnUnregistered: !s.blockOnUnregistered })} />
          <Label labelFor="block-unreg">Treat unregistered claims as BLOCKED (strict mode)</Label>
        </Inline>
        <Inline space="space.100" alignBlock="center">
          <Toggle id="sod" isChecked={s.separationOfDuties !== false} isDisabled={busy} onChange={() => save({ separationOfDuties: s.separationOfDuties === false })} />
          <Label labelFor="sod">Two-person rule: whoever drafts or requests a claim cannot approve it</Label>
        </Inline>
        {s.onboardingDismissed ? <Inline><Button appearance="subtle" spacing="compact" isDisabled={busy} onClick={() => save({ onboardingDismissed: false }, 'Getting started is back')}>Show the getting started checklist</Button></Inline> : null}
      </Stack>
      <Stack space="space.100">
        <Heading size="small">Confluence mirror</Heading>
        <Text>The register is mirrored to the Confluence page "ProofLedger Register" so the page byline and Rovo in Confluence use the same claims. It syncs after every change and every 5 minutes.</Text>
        <Inline space="space.100">
          <Button isDisabled={busy} onClick={sync}>Sync register to Confluence now</Button>
        </Inline>
      </Stack>
      <Stack space="space.100">
        <Heading size="small">Demo data</Heading>
        <Text>Reset puts back the 26 Lumora Pay claims, restores the evidence page and records one sample publication. Simulate removes a pinned sentence from that page so the cascade runs in seconds.</Text>
        <Inline space="space.100" shouldWrap>
          <Button isDisabled={busy} onClick={loadDemo}>Load Lumora Pay demo register</Button>
          <Button appearance="warning" isDisabled={busy} onClick={resetDemo}>Reset demo</Button>
          <Button isDisabled={busy} onClick={seedPage}>Create demo evidence page in Confluence</Button>
          <SimulateButton call={call} onDone={reload} />
        </Inline>
      </Stack>
    </Stack>
  );
}

// ---------------- App ----------------

function App() {
  const { call, error, setError } = useInvoke();
  const [claims, setClaims] = useState(null);
  const [settings, setSettings] = useState(null);
  const [open, setOpen] = useState(null);
  const [proposing, setProposing] = useState(null); // null = closed, {} = blank, { text } = prefilled
  const [tab, setTab] = useState(0);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => {
    call('getRegister', {}).then((r) => { setClaims(r.claims || []); setSettings(r.settings || {}); setTick((t) => t + 1); }).catch(() => setClaims((c) => c || []));
  }, [call]);
  useEffect(() => { reload(); }, []);

  const stale = claims ? claims.filter((c) => c.status === 'stale' || c.status === 'expired').length : 0;
  const pending = claims ? claims.filter((c) => c.status === 'pending').length : 0;
  const goTo = (name) => setTab(Math.max(0, TABS.indexOf(name)));
  const categories = claims ? [...new Set(claims.map((c) => c.category).filter(Boolean))] : [];

  let content;
  if (!claims) content = <Spinner size="large" />;
  else if (!claims.length) content = <DemoSetup call={call} reload={reload} />;
  else {
    content = (
      <Stack space="space.200">
        <GettingStarted call={call} claims={claims} settings={settings} onSettings={setSettings} reload={reload} />
        <Tabs id="proofledger-tabs" selected={tab} onChange={setTab}>
          <TabList>
            <Tab>Overview</Tab>
            <Tab>{`Register (${claims.length})`}</Tab>
            <Tab>Check</Tab>
            <Tab>{`Recall${stale ? ` (${stale})` : ''}`}</Tab>
            <Tab>{`Approvals${pending ? ` (${pending})` : ''}`}</Tab>
            <Tab>Audit</Tab>
            <Tab>Settings</Tab>
          </TabList>
          <TabPanel><Box xcss={tabBody}><OverviewTab call={call} claims={claims} onOpen={setOpen} refreshKey={tick} reload={reload} goTo={goTo} /></Box></TabPanel>
          <TabPanel><Box xcss={tabBody}><RegisterTab claims={claims} onOpen={setOpen} onPropose={(init) => setProposing(init || {})} /></Box></TabPanel>
          <TabPanel><Box xcss={tabBody}><CheckTab call={call} onOpen={setOpen} onPropose={(init) => setProposing(init || {})} /></Box></TabPanel>
          <TabPanel><Box xcss={tabBody}><RecallTab call={call} onOpen={setOpen} refreshKey={tick} reload={reload} /></Box></TabPanel>
          <TabPanel><Box xcss={tabBody}><ApprovalsTab claims={claims} onOpen={setOpen} /></Box></TabPanel>
          <TabPanel><Box xcss={tabBody}><AuditTab call={call} onOpen={setOpen} refreshKey={tick} /></Box></TabPanel>
          <TabPanel><Box xcss={tabBody}><SettingsTab call={call} reload={reload} onSettings={setSettings} /></Box></TabPanel>
        </Tabs>
      </Stack>
    );
  }

  return (
    <Stack space="space.200">
      <Text color="color.text.subtle">Approved product claims, pinned to evidence. When the evidence changes, the claim goes stale and a Jira recall task lists every place it was published.</Text>
      {error ? (
        <SectionMessage appearance="error" title="Something went wrong">
          <Text>{error}</Text>
          <Button appearance="link" onClick={() => setError(null)}>Dismiss</Button>
        </SectionMessage>
      ) : null}
      {content}
      {open ? <ClaimModal claimKey={open} onClose={() => setOpen(null)} call={call} reload={reload} settings={settings} /> : null}
      {proposing ? (
        <ProposeModal
          initial={proposing} call={call} categories={categories}
          onClose={() => setProposing(null)}
          onDone={(r) => { setProposing(null); reload(); if (r && r.claimKey) setOpen(r.claimKey); }}
        />
      ) : null}
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
