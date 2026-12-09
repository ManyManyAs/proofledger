import React, { useEffect, useState } from 'react';
import { Box, Button, DynamicTable, EmptyState, Inline, Link, Lozenge, Pressable, SectionMessage, Spinner, Stack, Text, xcss } from '@forge/react';
import { STATUS_APPEARANCE, card, fmtDate, fmtTime, openPath } from './shared';
import { issuePath, timeline, blastRadiusSummary } from './logic';
import { EvidenceChange } from './evidence-change';

const pressText = xcss({ width: '100%', padding: 'space.0', backgroundColor: 'color.background.neutral.subtle', borderRadius: 'border.radius' });

function Timeline({ call, claimKey, refreshKey }) {
  const [steps, setSteps] = useState(null);
  useEffect(() => {
    let alive = true;
    call('getAudit', { claimKey, limit: 60 }, { quiet: true })
      .then((r) => { if (alive) setSteps(timeline((r && r.events) || [])); })
      .catch(() => { if (alive) setSteps([]); });
    return () => { alive = false; };
  }, [claimKey, refreshKey]);
  if (!steps) return <Spinner size="small" />;
  if (!steps.length) return null;
  return (
    <Inline space="space.050" alignBlock="center" shouldWrap>
      {steps.map((s, i) => (
        <Inline key={i} space="space.050" alignBlock="center">
          {i ? <Text color="color.text.subtlest">then</Text> : null}
          <Lozenge appearance={s.appearance}>{`${s.label} ${fmtDate(s.at).slice(5)}`}</Lozenge>
        </Inline>
      ))}
    </Inline>
  );
}

function Usages({ usages }) {
  if (!usages.length) return <Text size="small" color="color.text.subtle">No recorded publications.</Text>;
  const head = { cells: ['Where', 'Channel', 'Recorded'].map((h) => ({ key: h, content: h })) };
  const rows = usages.map((u, i) => ({
    key: `u${i}`,
    cells: [
      { key: 'w', content: u.url ? <Link href={u.url} openNewTab>{u.title || u.url}</Link> : <Text>{u.title || 'untitled (no link recorded)'}</Text> },
      { key: 'c', content: <Text>{u.channel || 'any'}</Text> },
      { key: 'r', content: <Text>{fmtTime(u.at || u.createdAt)}</Text> },
    ],
  }));
  return <DynamicTable head={head} rows={rows} />;
}

// Pages and issues that still carry the claim's wording, found by a Confluence and Jira text search.
function UnrecordedCopies({ call, claimKey }) {
  const [state, setState] = useState({ busy: false, data: null, error: null });
  const search = async () => {
    setState({ busy: true, data: null, error: null });
    try {
      const data = await call('blastRadius', { claimKey }, { quiet: true });
      setState({ busy: false, data, error: null });
    } catch (e) {
      setState({ busy: false, data: null, error: String((e && e.message) || e) });
    }
  };
  const { busy, data, error } = state;
  const head = { cells: ['Where', 'Type', 'Matched wording', 'Recorded'].map((h) => ({ key: h, content: h })) };
  const rows = data ? data.results.map((r, i) => ({
    key: `b${i}`,
    cells: [
      { key: 'w', content: r.url ? <Link href={r.url} openNewTab>{r.key ? `${r.key}: ${r.title}` : r.title}</Link> : <Text>{r.title}</Text> },
      { key: 't', content: <Text>{r.kind === 'page' ? 'Confluence page' : 'Jira issue'}</Text> },
      { key: 'm', content: <Text>{r.matched && r.matched.length ? r.matched.map((m) => `"${m}"`).join(', ') : 'similar wording'}</Text> },
      { key: 'r', content: r.recorded ? <Lozenge appearance="success">recorded</Lozenge> : <Lozenge appearance="removed">not recorded</Lozenge> },
    ],
  })) : [];
  return (
    <Stack space="space.100">
      <Inline space="space.100" alignBlock="center">
        <Button spacing="compact" onClick={search} isDisabled={busy}>{data ? 'Search again' : 'Find unrecorded copies'}</Button>
        {busy ? <Spinner size="small" /> : null}
        {data ? <Text size="small" color="color.text.subtle">{blastRadiusSummary(data)}</Text> : null}
      </Inline>
      {error ? <SectionMessage appearance="error" title="Search did not work"><Text>{error}</Text></SectionMessage> : null}
      {data && data.errors && data.errors.length ? (
        <SectionMessage appearance="warning" title="Part of the search did not work">
          {data.errors.map((e, i) => <Text key={i}>{e.message}</Text>)}
        </SectionMessage>
      ) : null}
      {rows.length ? <DynamicTable head={head} rows={rows} /> : null}
    </Stack>
  );
}

export function RecallTab({ call, onOpen, refreshKey, reload }) {
  const [items, setItems] = useState(null);
  const [localTick, setLocalTick] = useState(0);
  useEffect(() => { call('getRecall', {}).then((r) => setItems((r && r.items) || [])).catch(() => setItems([])); }, [refreshKey, localTick]);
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
              {it.recallIssue ? <Button spacing="compact" onClick={() => openPath(issuePath(it.recallIssue), it.recallIssue)}>{`Recall task ${it.recallIssue}`}</Button> : <Lozenge>no recall task</Lozenge>}
            </Inline>
            <Pressable xcss={pressText} onClick={() => onOpen(it.claimKey)}><Text weight="semibold">{it.canonical}</Text></Pressable>
            {it.status === 'stale' && it.evidenceQuote
              ? <EvidenceChange call={call} claimKey={it.claimKey} reason={it.reason} refreshKey={refreshKey} onRepinned={() => { setLocalTick((n) => n + 1); if (reload) reload(); }} />
              : <Text>{it.reason || 'No reason recorded.'}</Text>}
            <Timeline call={call} claimKey={it.claimKey} refreshKey={refreshKey} />
            <Usages usages={it.usages || []} />
            <UnrecordedCopies call={call} claimKey={it.claimKey} />
          </Stack>
        </Box>
      ))}
    </Stack>
  );
}
