import React, { useEffect, useState } from 'react';
import {
  Badge, Box, Button, ButtonGroup, DatePicker, ErrorMessage, Heading, HelperMessage, Inline, Label, Link, LoadingButton,
  Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition, RequiredAsterisk, SectionMessage,
  Select, Spinner, Stack, Strong, Text, TextArea, Textfield, Tooltip, User, xcss,
} from '@forge/react';
import { STATUS_APPEARANCE, CHANNELS, card, fmtDate, fmtTime, useMutation, Who } from './shared';
import {
  CATEGORIES, CLAIM_GONE, approvalBlock, showsEvidenceChange, eventLabel, approverDisplay, claimControls, claimMissing, errorText, isFutureDate, isoFromDate, prettyCategory, proposalPayload, requesterName,
  todayPlus, validateProposal,
} from './logic';
import { EvidenceChange } from './evidence-change';

const w200 = xcss({ width: '200px' });
const w220 = xcss({ width: '220px' });
const w260 = xcss({ width: '260px' });

// ---------------- Claim ----------------

export function ClaimModal({ claimKey, onClose, call, reload, settings }) {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [gone, setGone] = useState(false);
  const [edit, setEdit] = useState(null);
  const [history, setHistory] = useState([]);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState(null);
  const [expiry, setExpiry] = useState('');
  const [retiring, setRetiring] = useState(null);
  const { busy, run } = useMutation(call);

  const load = async () => {
    try {
      const [d, a] = await Promise.all([
        call('getClaim', { key: claimKey }, { quiet: true }),
        call('getAudit', { claimKey, limit: 12 }, { quiet: true }),
      ]);
      if (claimMissing(d)) { setData(null); setGone(true); setEdit(null); setLoadError(null); return; }
      setData(d); setHistory((a && a.events) || []); setEdit(null); setNote(''); setRetiring(null);
      setLoadError(null); setGone(false);
    } catch (e) {
      setLoadError(errorText(e));
    }
  };
  useEffect(() => { load(); }, [claimKey]);

  const c = data && data.claim;
  // Errors stay inside the modal, where the person is looking.
  const act = async (name, payload, success) => {
    setMsg(null);
    const r = await run(name, { key: c.key, ...payload }, { success, onError: setMsg });
    if (r == null) return;
    await load(); reload();
  };

  const saveEdit = () => act('saveClaim', {
    claim: {
      ...c,
      canonical: edit.canonical,
      aliases: edit.aliases.split('\n').map((x) => x.trim()).filter(Boolean),
      prohibitedVariants: edit.prohibited.split('\n').map((x) => x.trim()).filter(Boolean).map((t) => ({ text: t, replacement: edit.canonical })),
      channels: edit.channels.split(',').map((x) => x.trim()).filter(Boolean),
      expiresAt: isoFromDate(edit.expiresAt),
      requiredQualifier: edit.requiredQualifier || null,
      evidence: { ...(c.evidence || {}), quote: edit.quote || null, pageId: edit.pageId || null, jiraVersion: edit.jiraVersion || null },
    },
  }, `${c.key} saved`);

  const blocked = c ? approvalBlock({ claim: c, me: data.me, settings }) : null;
  const ctl = claimControls({ claim: c, blocked });
  const needsExpiry = c && c.status === 'expired';
  const expiryOk = !needsExpiry || isFutureDate(expiry);
  const approveLabel = c && c.status === 'pending' ? 'Approve' : 'Re-approve';
  const approve = () => act('approveClaim', { note: note || null, ...(expiry ? { expiresAt: isoFromDate(expiry) } : {}) }, `${c.key} approved`);
  const reqName = requesterName(c);
  const approverWho = approverDisplay(c);

  const approveButton = c && ctl.canApprove ? (
    blocked ? (
      <Tooltip content={blocked}><Button appearance="primary" isDisabled>{approveLabel}</Button></Tooltip>
    ) : (
      <LoadingButton appearance="primary" isLoading={busy} isDisabled={busy || !expiryOk} onClick={approve}>{approveLabel}</LoadingButton>
    )
  ) : null;

  let body;
  if (loadError) body = <SectionMessage appearance="error" title="Could not open the claim"><Text>{loadError}</Text></SectionMessage>;
  else if (gone) body = <SectionMessage appearance="information"><Text>{CLAIM_GONE}</Text></SectionMessage>;
  else if (!c) body = <Spinner />;
  else if (edit) {
    body = (
      <Stack space="space.150">
        <Label labelFor="cw">Approved wording</Label>
        <Textfield id="cw" value={edit.canonical} onChange={(e) => setEdit({ ...edit, canonical: e.target.value })} />
        <Label labelFor="ca">Allowed variants (one per line)</Label>
        <TextArea id="ca" value={edit.aliases} onChange={(e) => setEdit({ ...edit, aliases: e.target.value })} />
        <Label labelFor="cp">Prohibited wording (one per line)</Label>
        <TextArea id="cp" value={edit.prohibited} onChange={(e) => setEdit({ ...edit, prohibited: e.target.value })} />
        <Label labelFor="cq">Required qualifier</Label>
        <Textfield id="cq" value={edit.requiredQualifier} onChange={(e) => setEdit({ ...edit, requiredQualifier: e.target.value })} />
        <Label labelFor="cc">Channels (comma separated, empty means any)</Label>
        <Textfield id="cc" value={edit.channels} onChange={(e) => setEdit({ ...edit, channels: e.target.value })} />
        <Label labelFor="ce">Expires</Label>
        <Box xcss={w200}><DatePicker id="ce" value={edit.expiresAt || undefined} onChange={(v) => setEdit({ ...edit, expiresAt: v || '' })} /></Box>
        <Label labelFor="ep">Evidence: Confluence page ID</Label>
        <Textfield id="ep" value={edit.pageId} onChange={(e) => setEdit({ ...edit, pageId: e.target.value })} />
        <Label labelFor="eq">Evidence: pinned quote (must stay on the page)</Label>
        <TextArea id="eq" value={edit.quote} onChange={(e) => setEdit({ ...edit, quote: e.target.value })} />
        <Label labelFor="ev">Evidence: Jira release name</Label>
        <Textfield id="ev" value={edit.jiraVersion} onChange={(e) => setEdit({ ...edit, jiraVersion: e.target.value })} />
        {msg ? <SectionMessage appearance="error"><Text>{msg}</Text></SectionMessage> : null}
      </Stack>
    );
  } else {
    body = (
      <Stack space="space.150">
        <Heading size="medium">{c.canonical}</Heading>
        <Inline space="space.100" shouldWrap alignBlock="center">
          <Lozenge appearance={STATUS_APPEARANCE[c.status]} isBold>{c.status}</Lozenge>
          <Badge>{prettyCategory(c.category)}</Badge>
          <Inline space="space.050" alignBlock="center">
            <Text>Approver:</Text>
            {approverWho.kind === 'user' ? <User accountId={approverWho.id} /> : <Text>{approverWho.text}</Text>}
          </Inline>
          <Text>Owner: {c.owner || '-'}</Text>
          <Text>Expires: {fmtDate(c.expiresAt)}</Text>
        </Inline>
        {showsEvidenceChange(c) ? (
          <EvidenceChange call={call} claimKey={c.key} reason={c.evidence.staleReason} refreshKey={c.updatedAt} onRepinned={async () => { await load(); reload(); }} />
        ) : c.evidence && c.evidence.staleReason ? <SectionMessage appearance="error" title="Evidence changed"><Text>{c.evidence.staleReason}</Text></SectionMessage> : null}
        <Text><Strong>Evidence:</Strong> {c.evidence ? `${c.evidence.label || ''}${c.evidence.pageId ? ` (page ${c.evidence.pageId})` : ''}${c.evidence.jiraVersion ? ` (release "${c.evidence.jiraVersion}")` : ''}` || '-' : '-'}</Text>
        {c.evidence && c.evidence.quote && !String(c.evidence.quote).startsWith('jira:version:') ? <Text><Strong>Pinned quote:</Strong> "{c.evidence.quote}"</Text> : null}
        {c.evidence && c.evidence.url ? <Link href={c.evidence.url} openNewTab>Open evidence</Link> : null}
        <Text><Strong>Allowed variants:</Strong> {(c.aliases || []).join(' | ') || '-'}</Text>
        <Text><Strong>Prohibited:</Strong> {(c.prohibitedVariants || []).map((v) => (typeof v === 'string' ? v : v.text)).join(' | ') || '-'}</Text>
        {c.requiredQualifier ? <Text><Strong>Must include:</Strong> {c.requiredQualifier}</Text> : null}
        <Text><Strong>Channels:</Strong> {c.channels && c.channels.length ? c.channels.join(', ') : 'any'}</Text>
        <Text><Strong>Published in:</Strong> {(data.usages || []).length} recorded {(data.usages || []).length === 1 ? 'place' : 'places'}</Text>
        {c.status === 'pending' && c.approvalRequest ? (
          <SectionMessage appearance="information" title="Waiting for approval">
            <Inline space="space.050" alignBlock="center"><Text>Requested {fmtTime(c.approvalRequest.at)} by</Text><Who id={c.approvalRequest.by} name={reqName} /></Inline>
            {c.approvalRequest.note ? <Text>{c.approvalRequest.note}</Text> : null}
          </SectionMessage>
        ) : null}
        {ctl.showBlockedWarning ? <SectionMessage appearance="warning" title="You cannot approve this one"><Text>{blocked} You drafted or requested it, so ask a colleague to open this claim and approve it.</Text></SectionMessage> : null}
        {c.status === 'draft' && c.rejection ? (
          <SectionMessage appearance="warning" title="Rejected">
            <Inline space="space.050" alignBlock="center"><Text>{fmtTime(c.rejection.at)} by</Text><Who id={c.rejection.by} name={c.rejection.byName} /></Inline>
            <Text>{c.rejection.note}</Text>
          </SectionMessage>
        ) : null}
        {c.approval ? (
          <Box xcss={card}>
            <Stack space="space.075">
              <Heading size="xsmall">Approval record</Heading>
              <Inline space="space.050" alignBlock="center" shouldWrap>
                <Text>Approved {fmtTime(c.approval.at)} UTC by</Text><Who id={c.approval.by} name={c.approval.name} />
              </Inline>
              <Text><Strong>Wording signed off:</Strong> "{c.approval.wording}"</Text>
              {c.approval.evidence ? <Text><Strong>Evidence at approval:</Strong> {[c.approval.evidence.label, c.approval.evidence.version ? `v${c.approval.evidence.version}` : null, c.approval.evidence.jiraVersion ? `release ${c.approval.evidence.jiraVersion}` : null, c.approval.evidence.url].filter(Boolean).join(', ')}{c.approval.evidence.quote ? `: "${c.approval.evidence.quote}"` : ''}</Text> : null}
              {c.approval.replaced ? <Text><Strong>Re-approved after:</Strong> {c.approval.replaced}</Text> : null}
              {c.approval.note ? <Text><Strong>Note:</Strong> {c.approval.note}</Text> : null}
            </Stack>
          </Box>
        ) : null}
        <Heading size="xsmall">History</Heading>
        {history.length ? history.map((e, i) => (
          <Inline key={i} space="space.050" alignBlock="center" shouldWrap>
            <Text size="small">{fmtTime(e.at)}: {eventLabel(e.type)}</Text><Who id={e.actor} name={e.actorName} /><Text size="small">{e.detail}</Text>
          </Inline>
        )) : <Text size="small">No events yet.</Text>}
        {ctl.showExpiry ? (
          <Stack space="space.050">
            <Label labelFor="newexp">New expiry date<RequiredAsterisk /></Label>
            <Box xcss={w200}>
              <DatePicker id="newexp" value={expiry || undefined} minDate={todayPlus(1)} onChange={(v) => setExpiry(v || '')} />
            </Box>
            {expiry && !expiryOk ? <ErrorMessage>Pick a date in the future.</ErrorMessage>
              : <HelperMessage>This claim expired. Set a new expiry before re-approving, so the evidence gets reviewed again.</HelperMessage>}
          </Stack>
        ) : null}
        {ctl.showNote ? (
          <Stack space="space.050">
            <Label labelFor="anote">{ctl.canRequest ? 'Note for the approver' : 'Note (kept in the audit log)'}</Label>
            <Textfield id="anote" value={note} onChange={(e) => setNote(e.target.value)} placeholder={ctl.canRequest ? 'What should the approver check?' : 'What did you check? Required to reject.'} />
            {c.status === 'stale' ? <HelperMessage>Fix or re-pin the evidence first. Sending for approval checks that the pinned quote is on the page again, or that the Jira release is released.</HelperMessage> : null}
            {c.status === 'pending' ? <HelperMessage>To reject, write the reason here. The requester sees it and can fix the claim.</HelperMessage> : null}
          </Stack>
        ) : null}
        {retiring ? (
          <Box xcss={card}>
            <Stack space="space.100">
              <Heading size="xsmall">Retire {c.key}?</Heading>
              <Text>Copy that uses this wording will be blocked from now on. Say why, for the audit log.</Text>
              <Textfield value={retiring.reason} placeholder="For example: product discontinued" onChange={(e) => setRetiring({ reason: e.target.value })} />
              <ButtonGroup>
                <LoadingButton appearance="danger" isLoading={busy} isDisabled={busy || !retiring.reason.trim()} onClick={() => act('retireClaim', { reason: retiring.reason.trim() }, `${c.key} retired`)}>Retire claim</LoadingButton>
                <Button appearance="subtle" isDisabled={busy} onClick={() => setRetiring(null)}>Keep it</Button>
              </ButtonGroup>
            </Stack>
          </Box>
        ) : null}
        {msg ? <SectionMessage appearance="error" title="That did not work"><Text>{msg}</Text></SectionMessage> : null}
      </Stack>
    );
  }

  return (
    <ModalTransition>
      <Modal onClose={busy ? () => {} : onClose} width="x-large">
        <ModalHeader><ModalTitle>{claimKey}{c ? ` | ${c.status}` : ''}</ModalTitle></ModalHeader>
        <ModalBody>{body}</ModalBody>
        <ModalFooter>
          {c && !edit ? (
            <ButtonGroup>
              {ctl.canRequest ? <LoadingButton appearance="primary" isLoading={busy} isDisabled={busy} onClick={() => act('requestApproval', { note: note || null }, `${c.key} sent for approval`)}>Send for approval</LoadingButton> : null}
              {approveButton}
              {ctl.canReject ? <Button appearance="warning" isDisabled={busy || !note.trim()} onClick={() => act('rejectClaim', { note }, `${c.key} sent back to draft`)}>Reject</Button> : null}
              {c.evidence && c.evidence.pageId ? <Button isDisabled={busy} onClick={() => act('recheckEvidence', { pageId: c.evidence.pageId }, 'Evidence re-checked')}>Re-check evidence</Button> : null}
              <Button isDisabled={busy} onClick={() => { setMsg(null); setEdit({
                canonical: c.canonical, aliases: (c.aliases || []).join('\n'),
                prohibited: (c.prohibitedVariants || []).map((v) => (typeof v === 'string' ? v : v.text)).join('\n'),
                requiredQualifier: c.requiredQualifier || '', channels: (c.channels || []).join(', '), expiresAt: c.expiresAt ? c.expiresAt.slice(0, 10) : '',
                pageId: (c.evidence && c.evidence.pageId) || '', quote: (c.evidence && c.evidence.quote) || '', jiraVersion: (c.evidence && c.evidence.jiraVersion) || '',
              }); }}>Edit</Button>
              {c.status !== 'retired' && !retiring ? <Button appearance="subtle" isDisabled={busy} onClick={() => setRetiring({ reason: '' })}>Retire</Button> : null}
              <Button appearance="subtle" isDisabled={busy} onClick={onClose}>Close</Button>
            </ButtonGroup>
          ) : edit ? (
            <ButtonGroup>
              <LoadingButton appearance="primary" isLoading={busy} isDisabled={busy} onClick={saveEdit}>Save</LoadingButton>
              <Button appearance="subtle" isDisabled={busy} onClick={() => setEdit(null)}>Cancel</Button>
            </ButtonGroup>
          ) : <Button appearance="subtle" onClick={onClose}>Close</Button>}
        </ModalFooter>
      </Modal>
    </ModalTransition>
  );
}

// ---------------- Propose ----------------

export function ProposeModal({ initial, onClose, onDone, call, categories }) {
  const [form, setForm] = useState({
    text: (initial && initial.text) || '', category: null, channels: [], evidenceUrl: '', rationale: (initial && initial.rationale) || '',
  });
  const [touched, setTouched] = useState(false);
  const [msg, setMsg] = useState(null);
  const { busy, run } = useMutation(call);
  const errors = validateProposal(form);
  const cats = [...new Set([...(categories || []), ...CATEGORIES])].map((c) => ({ label: prettyCategory(c), value: c }));

  const submit = async () => {
    setTouched(true); setMsg(null);
    if (Object.keys(errors).length) return;
    const r = await run('proposeClaim', proposalPayload(form), {
      onError: setMsg,
      success: (res) => (res && res.created === false ? null : { title: 'Claim proposed', description: res && res.message }),
    });
    if (r == null) return;
    if (r.created === false) { setMsg(r.message || 'This wording is already registered.'); return; }
    onDone(r);
  };

  return (
    <ModalTransition>
      <Modal onClose={busy ? () => {} : onClose} width="medium">
        <ModalHeader><ModalTitle>Propose a claim</ModalTitle></ModalHeader>
        <ModalBody>
          <Stack space="space.150">
            <Text>Write the exact wording you want teams to reuse. With an evidence link it goes straight to an approver; without one it stays a draft.</Text>
            <Stack space="space.050">
              <Label labelFor="pw">Wording<RequiredAsterisk /></Label>
              <TextArea id="pw" value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} placeholder="Payouts settle in under 2 hours" />
              {touched && errors.text ? <ErrorMessage>{errors.text}</ErrorMessage> : null}
            </Stack>
            <Inline space="space.200" shouldWrap>
              <Stack space="space.050">
                <Label labelFor="pc">Category</Label>
                <Box xcss={w220}><Select id="pc" options={cats} value={form.category} isClearable placeholder="Detect from wording" onChange={(v) => setForm({ ...form, category: v })} /></Box>
              </Stack>
              <Stack space="space.050">
                <Label labelFor="pch">Channels</Label>
                <Box xcss={w260}><Select id="pch" isMulti options={CHANNELS.map((c) => ({ label: c, value: c }))} value={form.channels} placeholder="Any channel" onChange={(v) => setForm({ ...form, channels: v || [] })} /></Box>
              </Stack>
            </Inline>
            <Stack space="space.050">
              <Label labelFor="pe">Evidence link</Label>
              <Textfield id="pe" value={form.evidenceUrl} onChange={(e) => setForm({ ...form, evidenceUrl: e.target.value })} placeholder="https://..." />
              {touched && errors.evidenceUrl ? <ErrorMessage>{errors.evidenceUrl}</ErrorMessage> : <HelperMessage>A Confluence page, report or dashboard that proves it.</HelperMessage>}
            </Stack>
            <Stack space="space.050">
              <Label labelFor="pr">Why we need it</Label>
              <Textfield id="pr" value={form.rationale} onChange={(e) => setForm({ ...form, rationale: e.target.value })} placeholder="For the payouts launch page" />
            </Stack>
            {msg ? <SectionMessage appearance="warning"><Text>{msg}</Text></SectionMessage> : null}
          </Stack>
        </ModalBody>
        <ModalFooter>
          <ButtonGroup>
            <LoadingButton appearance="primary" isLoading={busy} isDisabled={busy} onClick={submit}>Propose</LoadingButton>
            <Button appearance="subtle" isDisabled={busy} onClick={onClose}>Cancel</Button>
          </ButtonGroup>
        </ModalFooter>
      </Modal>
    </ModalTransition>
  );
}

// ---------------- Record publication ----------------

export function RecordModal({ text, channel, onClose, onDone, call }) {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState(String(text || '').split('\n')[0].slice(0, 80));
  const [msg, setMsg] = useState(null);
  const { busy, run } = useMutation(call);
  const urlBad = url.trim() && !/^https?:\/\/\S+$/i.test(url.trim());

  const submit = async () => {
    setMsg(null);
    const r = await run('recordPublication', { text, channel, url: url.trim() || null, title: title.trim() || null }, {
      onError: setMsg,
      success: (res) => (res && res.recorded ? { title: 'Publication recorded', description: res.message } : null),
    });
    if (r == null) return;
    if (!r.recorded) { setMsg(r.message); return; }
    onDone(r);
  };

  return (
    <ModalTransition>
      <Modal onClose={busy ? () => {} : onClose} width="medium">
        <ModalHeader><ModalTitle>Record as published</ModalTitle></ModalHeader>
        <ModalBody>
          <Stack space="space.150">
            <Text>Tell ProofLedger where this copy went live. If a claim in it goes stale later, the recall task links straight to this place.</Text>
            <Label labelFor="ru">Where was it published?</Label>
            <Textfield id="ru" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://lumora.example/launch" />
            {urlBad ? <ErrorMessage>Use a full link that starts with https://</ErrorMessage> : <HelperMessage>Optional, but recall tasks are far more useful with a link.</HelperMessage>}
            <Label labelFor="rt">Title</Label>
            <Textfield id="rt" value={title} onChange={(e) => setTitle(e.target.value)} />
            {msg ? <SectionMessage appearance="warning"><Text>{msg}</Text></SectionMessage> : null}
          </Stack>
        </ModalBody>
        <ModalFooter>
          <ButtonGroup>
            <LoadingButton appearance="primary" isLoading={busy} isDisabled={busy || !!urlBad} onClick={submit}>Record</LoadingButton>
            <Button appearance="subtle" isDisabled={busy} onClick={onClose}>Cancel</Button>
          </ButtonGroup>
        </ModalFooter>
      </Modal>
    </ModalTransition>
  );
}
