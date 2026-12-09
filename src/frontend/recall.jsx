import React, { useEffect, useState } from 'react';
import { Box, Button, DynamicTable, EmptyState, Inline, Link, Lozenge, Pressable, Spinner, Stack, Text, xcss } from '@forge/react';
import { STATUS_APPEARANCE, card, fmtDate, fmtTime, openPath } from './shared';
import { issuePath, timeline } from './logic';

const pressText = xcss({ width: '100%', padding: 'space.0', backgroundColor: 'color.background.neutral.subtle', borderRadius: 'border.radius' });

function Timeline({ call, claimKey, refreshKey }) {
  const [steps, setSteps] = useState(null);
  useEffect(() => {
    let alive = true;
    call('getAudit', { claimKey, limit: 20 }, { quiet: true })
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

export function RecallTab({ call, onOpen, refreshKey }) {
  const [items, setItems] = useState(null);
  useEffect(() => { call('getRecall', {}).then((r) => setItems((r && r.items) || [])).catch(() => setItems([])); }, [refreshKey]);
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
            <Text>{it.reason || 'No reason recorded.'}</Text>
            <Timeline call={call} claimKey={it.claimKey} refreshKey={refreshKey} />
            <Usages usages={it.usages || []} />
          </Stack>
        </Box>
      ))}
    </Stack>
  );
}
