import React, { useEffect, useState } from 'react';
import {
  Box, Button, DonutChart, Heading, Inline, Label, LoadingButton, Lozenge, Pressable, SectionMessage, Select, Spinner,
  StackBarChart, Stack, Text, xcss,
} from '@forge/react';
import { STATUS_APPEARANCE, fmtDate, openPath, useMutation } from './shared';
import {
  categoryBarData, daysUntil, donutData, kpis, normalizeOverview, onboardingSteps, overviewFromClaims,
  evidencePage, simulateMessage, statusPalette, STATUS_ORDER, totalClaims,
} from './logic';

const TONE_TEXT = { success: 'color.text.success', danger: 'color.text.danger', warning: 'color.text.warning', information: 'color.text.information', neutral: 'color.text.subtle' };

const tile = xcss({
  padding: 'space.200', width: '220px', backgroundColor: 'elevation.surface.raised', boxShadow: 'elevation.shadow.raised',
  borderRadius: 'border.radius',
});
const half = xcss({ width: '48%' });
const panel = xcss({
  width: '48%', padding: 'space.200', backgroundColor: 'elevation.surface', borderColor: 'color.border',
  borderWidth: 'border.width', borderStyle: 'solid', borderRadius: 'border.radius',
});
const row = xcss({ width: '100%', paddingBlock: 'space.075', paddingInline: 'space.050', borderRadius: 'border.radius', backgroundColor: 'color.background.neutral.subtle' });

function Kpi({ k }) {
  return (
    <Box xcss={tile}>
      <Stack space="space.050">
        <Text size="small" weight="medium" color="color.text.subtle">{k.label}</Text>
        <Heading size="xlarge">{String(k.value)}</Heading>
        <Text size="small" color={TONE_TEXT[k.tone] || 'color.text.subtle'}>{k.hint}</Text>
      </Stack>
    </Box>
  );
}

// Calls simulateEvidenceChange: removes the pinned sentence from the demo page, then re-checks it.
export function SimulateButton({ call, onDone, appearance = 'default', label = 'Simulate evidence change' }) {
  const { busy, run } = useMutation(call);
  const go = async () => {
    const r = await run('simulateEvidenceChange', {}, { success: (res) => ({ title: 'Evidence changed', description: simulateMessage(res) }) });
    if (r != null && onDone) onDone(r);
  };
  return <LoadingButton appearance={appearance} isLoading={busy} isDisabled={busy} onClick={go}>{label}</LoadingButton>;
}

export function OverviewTab({ call, claims, onOpen, refreshKey, reload, goTo }) {
  const [ov, setOv] = useState(null);
  useEffect(() => {
    let alive = true;
    call('getOverview', {}, { quiet: true })
      .then((r) => { if (alive) setOv(normalizeOverview(r && r.counts ? r : overviewFromClaims(claims))); })
      .catch(() => { if (alive) setOv(normalizeOverview(overviewFromClaims(claims))); });
    return () => { alive = false; };
  }, [refreshKey]);

  if (!ov) return <Spinner size="large" />;
  const total = totalClaims(ov.counts);
  const donut = donutData(ov.counts);
  const bars = categoryBarData(ov.byCategory);
  const latest = ov.recentStale[0];
  const usedStatuses = STATUS_ORDER.filter((s) => ov.counts[s] > 0);

  return (
    <Stack space="space.300">
      <Inline space="space.200" shouldWrap>
        {kpis(ov).map((k) => <Kpi key={k.key} k={k} />)}
      </Inline>

      {total ? (
        <Inline space="space.200" shouldWrap alignBlock="start">
          <Box xcss={half}>
            <DonutChart
              title="Claims by status" subtitle={`${total} claims in the register`}
              data={donut} colorAccessor="label" labelAccessor="label" valueAccessor="value"
              colorPalette={statusPalette(donut.map((d) => d.status))} height={320} hideMenu
            />
          </Box>
          <Box xcss={half}>
            <StackBarChart
              title="Claims by category" subtitle="Where the risk sits"
              data={bars} xAccessor="category" yAccessor="n" colorAccessor="status"
              colorPalette={statusPalette(usedStatuses)} height={320} hideMenu
            />
          </Box>
        </Inline>
      ) : null}

      <Inline space="space.200" shouldWrap alignBlock="start">
        <Box xcss={panel}>
          <Stack space="space.150">
            <Inline space="space.100" alignBlock="center" spread="space-between">
              <Heading size="small">Latest cascade</Heading>
              {latest ? <Lozenge appearance={STATUS_APPEARANCE[latest.status] || 'removed'} isBold>{latest.status}</Lozenge> : null}
            </Inline>
            {latest ? (
              <Stack space="space.100">
                <Pressable xcss={row} onClick={() => onOpen(latest.claimKey)}>
                  <Stack space="space.050">
                    <Text weight="semibold">{latest.claimKey}: {latest.canonical}</Text>
                    <Text color="color.text.subtle">{latest.reason || 'Evidence changed.'}</Text>
                    <Text size="small" color="color.text.subtlest">since {fmtDate(latest.since)}</Text>
                  </Stack>
                </Pressable>
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  {latest.recallIssue ? <Button onClick={() => openPath(`/browse/${latest.recallIssue}`, latest.recallIssue)}>Open recall {latest.recallIssue}</Button> : null}
                  <Button appearance="subtle" onClick={() => goTo('recall')}>See all recalls</Button>
                  <SimulateButton call={call} onDone={reload} />
                </Inline>
              </Stack>
            ) : (
              <Stack space="space.100">
                <Text color="color.text.subtle">No evidence has changed. When a pinned quote disappears from Confluence or a claim expires, the claim goes stale here and every recorded publication gets a recall task.</Text>
                <Inline space="space.100"><SimulateButton call={call} onDone={reload} appearance="primary" /></Inline>
              </Stack>
            )}
          </Stack>
        </Box>

        <Box xcss={panel}>
          <Stack space="space.150">
            <Heading size="small">Expiring in the next 30 days</Heading>
            {ov.expiringSoon.length ? ov.expiringSoon.slice(0, 6).map((e) => {
              const d = daysUntil(e.expiresAt);
              return (
                <Pressable key={e.key} xcss={row} onClick={() => onOpen(e.key)}>
                  <Stack space="space.050" alignInline="start">
                    <Lozenge appearance={d != null && d <= 7 ? 'removed' : 'moved'}>{d != null ? `expires in ${d} day${d === 1 ? '' : 's'}` : fmtDate(e.expiresAt)}</Lozenge>
                    <Text>{e.key}: {e.canonical}</Text>
                  </Stack>
                </Pressable>
              );
            }) : <Text color="color.text.subtle">Nothing expires in the next 30 days.</Text>}
          </Stack>
        </Box>
      </Inline>
      {ov.fallback ? <Text size="small" color="color.text.subtlest">Figures computed from the register in your browser.</Text> : null}
    </Stack>
  );
}

// Dismissible checklist shown above the tabs until setup is done or someone hides it.
export function GettingStarted({ call, claims, settings, onSettings, reload }) {
  const [projects, setProjects] = useState(null);
  const { busy, run } = useMutation(call);
  const steps = onboardingSteps({ claims, settings });
  const needProject = !steps[1].done;
  useEffect(() => {
    if (!needProject || projects) return;
    call('getSettings', {}, { quiet: true }).then((r) => setProjects((r && r.projects) || [])).catch(() => setProjects([]));
  }, [needProject]);

  if (!settings || settings.onboardingDismissed) return null;
  const allDone = steps.every((s) => s.done);
  const page = evidencePage(claims);
  const save = async (patch, success) => {
    const r = await run('saveSettings', { settings: patch }, { success });
    if (r != null) onSettings(r);
  };
  const projectOptions = (projects || []).map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));

  return (
    <SectionMessage appearance={allDone ? 'success' : 'discovery'} title={allDone ? 'You are set up' : 'Getting started'}>
      <Stack space="space.100">
        {steps.map((s) => (
          <Inline key={s.key} space="space.100" alignBlock="center">
            <Lozenge appearance={s.done ? 'success' : 'default'}>{s.done ? 'done' : 'to do'}</Lozenge>
            <Text>{s.label}</Text>
          </Inline>
        ))}
        {needProject && claims.length ? (
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Label labelFor="gs-project">Recall project</Label>
            <Box xcss={xcss({ width: '300px' })}>
              <Select id="gs-project" isLoading={!projects} isDisabled={busy} options={projectOptions} placeholder="Pick a Jira project"
                onChange={(o) => o && save({ recallProjectKey: o.value }, `Recall tasks will go to ${o.value}`)} />
            </Box>
          </Inline>
        ) : null}
        {allDone ? <Text>Try it: open Check, paste copy, then press Simulate evidence change on the Overview and watch the recall appear.</Text> : null}
        <Inline space="space.100" shouldWrap>
          {page && page.url ? <Button onClick={() => openPath(page.url, 'the evidence page')}>Open evidence page</Button> : null}
          <Button appearance="subtle" isDisabled={busy} onClick={() => save({ onboardingDismissed: true })}>Hide this</Button>
        </Inline>
      </Stack>
    </SectionMessage>
  );
}

export function demoSetupMessage(r) {
  if (!r) return '';
  return `${r.claims} claims loaded, evidence page ready${r.pinned && r.pinned.length ? ` (backs ${r.pinned.join(', ')})` : ''}, sample publication recorded${r.demoTask ? `, launch copy task ${r.demoTask} ready for the Claims check panel` : ''}.`;
}

