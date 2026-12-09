// Demo register for the fictional company "Lumora Pay" (a B2B payments platform).
// Used by golden tests and by the in-app "Load demo data" seeder.

const ev = (label, quote, extra = {}) => ({ label, quote, url: null, pageId: null, version: null, ...extra });

export const LUMORA_CLAIMS = [
  {
    key: 'CLM-1', category: 'certification', status: 'approved', approver: 'Dana Ortiz (Legal)', owner: 'Security',
    canonical: 'Lumora Pay has a SOC 2 Type II report',
    aliases: ['SOC 2 Type II audited', 'completed a SOC 2 Type II audit', 'independently audited against SOC 2 Type II'],
    prohibitedVariants: [
      { text: 'SOC 2 certified', replacement: 'Lumora Pay has a SOC 2 Type II report', reason: 'SOC 2 is an attestation, not a certification' },
      { text: 'SOC 2 compliant', replacement: 'Lumora Pay has a SOC 2 Type II report', reason: 'implies a certification that does not exist' },
    ],
    channels: [], expiresAt: '2027-09-30T00:00:00Z',
    evidence: ev('Security & Compliance Facts', 'Lumora Pay received an unqualified SOC 2 Type II report covering Oct 2025 to Sep 2026.'),
  },
  {
    key: 'CLM-2', category: 'certification', status: 'approved', approver: 'Dana Ortiz (Legal)', owner: 'Security',
    canonical: 'Lumora Pay is ISO 27001 certified',
    aliases: ['ISO/IEC 27001 certified', 'certified to ISO 27001'],
    prohibitedVariants: [], channels: [], expiresAt: '2028-03-31T00:00:00Z',
    evidence: ev('Security & Compliance Facts', 'Certificate IS 771234 issued under ISO/IEC 27001:2022.'),
  },
  {
    key: 'CLM-3', category: 'certification', status: 'approved', approver: 'Dana Ortiz (Legal)', owner: 'Payments',
    canonical: 'Lumora Pay is a PCI DSS Level 1 service provider',
    aliases: ['PCI DSS Level 1', 'PCI Level 1 service provider'],
    prohibitedVariants: [{ text: 'PCI certified', replacement: 'Lumora Pay is a PCI DSS Level 1 service provider' }],
    channels: [], expiresAt: null,
    evidence: ev('Security & Compliance Facts', 'Attestation of Compliance as a Level 1 Service Provider under PCI DSS v4.0.'),
  },
  {
    key: 'CLM-4', category: 'certification', status: 'stale', approver: 'Dana Ortiz (Legal)', owner: 'Security',
    canonical: 'Lumora Pay supports HIPAA-compliant workflows with a signed BAA',
    aliases: ['HIPAA compliant', 'HIPAA-ready', 'sign a BAA'],
    prohibitedVariants: [], channels: [], expiresAt: null,
    evidence: ev('Security & Compliance Facts', 'We sign Business Associate Agreements for Enterprise customers.', { staleReason: 'the quoted BAA sentence was removed from the Security & Compliance Facts page (v14)' }),
  },
  {
    key: 'CLM-5', category: 'security', status: 'approved', approver: 'Priya Raman (Security)', owner: 'Security',
    canonical: 'Customer data is encrypted at rest with AES-256 and in transit with TLS 1.2+',
    aliases: ['AES-256 encryption at rest', 'encrypted at rest and in transit', 'data encrypted with AES-256'],
    prohibitedVariants: [
      { text: 'military-grade encryption', replacement: 'Customer data is encrypted at rest with AES-256 and in transit with TLS 1.2+' },
      { text: 'unhackable', replacement: 'Customer data is encrypted at rest with AES-256 and in transit with TLS 1.2+' },
    ],
    channels: [], expiresAt: null,
    evidence: ev('Security & Compliance Facts', 'All customer data is encrypted at rest using AES-256 and in transit using TLS 1.2 or higher.'),
  },
  {
    key: 'CLM-6', category: 'security', status: 'approved', approver: 'Priya Raman (Security)', owner: 'Identity',
    canonical: 'Lumora Pay supports SAML SSO and SCIM provisioning on the Enterprise plan',
    aliases: ['SAML single sign-on', 'SSO and SCIM'],
    requiredQualifier: 'Enterprise', prohibitedVariants: [], channels: [], expiresAt: null,
    evidence: ev('Plans & Packaging', 'SAML SSO and SCIM are included in Enterprise.'),
  },
  {
    key: 'CLM-7', category: 'performance', status: 'approved', approver: 'Marcus Lee (Product Marketing)', owner: 'Payments',
    canonical: 'Lumora Pay reconciles payouts up to 40% faster than manual reconciliation',
    aliases: ['reconciliation up to 40% faster', 'reconcile payouts 40% faster'],
    numbers: [{ value: 40, unit: '%', qualifier: 'up_to', tolerance: 0 }],
    prohibitedVariants: [], channels: ['web', 'sales', 'social'], expiresAt: '2027-06-30T00:00:00Z',
    evidence: ev('Benchmark: Reconciliation Study 2026', 'median time to reconcile fell by up to 40% compared with spreadsheet-based reconciliation'),
  },
  {
    key: 'CLM-8', category: 'performance', status: 'approved', approver: 'Marcus Lee (Product Marketing)', owner: 'Platform',
    canonical: 'The Lumora Pay API has a 99.95% uptime SLA',
    aliases: ['99.95% uptime', '99.95% availability SLA', 'uptime SLA of 99.95%'],
    numbers: [{ value: 99.95, unit: '%', qualifier: 'exact', tolerance: 0 }],
    prohibitedVariants: [{ text: '100% uptime', replacement: 'The Lumora Pay API has a 99.95% uptime SLA' }, { text: 'zero downtime', replacement: 'The Lumora Pay API has a 99.95% uptime SLA' }],
    channels: [], expiresAt: null,
    evidence: ev('Service Level Agreement', 'Lumora Pay commits to 99.95% monthly API availability.'),
  },
  {
    key: 'CLM-9', category: 'performance', status: 'approved', approver: 'Marcus Lee (Product Marketing)', owner: 'Payments',
    canonical: 'Instant payouts arrive in under 30 minutes for supported banks',
    aliases: ['payouts in under 30 minutes', 'instant payouts'],
    numbers: [{ value: 30, unit: 'min', qualifier: 'up_to', tolerance: 0 }],
    requiredQualifier: 'supported banks', prohibitedVariants: [], channels: [], expiresAt: null,
    evidence: ev('Benchmark: Payout Speed', '95% of instant payouts to supported banks settled in under 30 minutes.'),
  },
  {
    key: 'CLM-10', category: 'social_proof', status: 'approved', approver: 'Marcus Lee (Product Marketing)', owner: 'Marketing',
    canonical: 'Trusted by more than 4,000 businesses',
    aliases: ['over 4,000 businesses', 'more than 4,000 customers', '4,000+ businesses'],
    numbers: [{ value: 4000, unit: '', qualifier: 'at_least', tolerance: 0 }],
    prohibitedVariants: [], channels: [], expiresAt: '2027-03-31T00:00:00Z',
    evidence: ev('Customer Metrics Q3', 'Active paying businesses at end of Q3: 4,212.'),
  },
  {
    key: 'CLM-11', category: 'pricing', status: 'approved', approver: 'Dana Ortiz (Legal)', owner: 'Finance',
    canonical: 'No setup fees on any plan',
    aliases: ['no setup fees', 'zero setup fees'],
    prohibitedVariants: [{ text: 'no hidden fees', replacement: 'No setup fees on any plan', reason: 'FX and payout fees apply' }, { text: 'free forever', replacement: 'No setup fees on any plan' }],
    channels: [], expiresAt: null,
    evidence: ev('Plans & Packaging', 'There are no setup fees on any plan.'),
  },
  {
    key: 'CLM-12', category: 'availability', status: 'approved', approver: 'Marcus Lee (Product Marketing)', owner: 'Payments',
    canonical: 'Multi-currency wallets are generally available in 32 countries',
    aliases: ['multi-currency wallets available in 32 countries', 'wallets in 32 countries'],
    numbers: [{ value: 32, unit: 'countries', qualifier: 'exact', tolerance: 0 }],
    prohibitedVariants: [], channels: [], expiresAt: null,
    evidence: ev('Release: Multi-currency Wallets', 'jira:version:Wallets GA', { jiraVersion: 'Wallets GA' }),
  },
  {
    key: 'CLM-13', category: 'availability', status: 'stale', approver: 'Marcus Lee (Product Marketing)', owner: 'Payments',
    canonical: 'Real-time FX hedging is now available',
    aliases: ['FX hedging is live', 'real-time FX hedging', 'hedge FX in real time'],
    prohibitedVariants: [], channels: [], expiresAt: null,
    evidence: ev('Release: FX Hedging', 'jira:version:FX Hedging 1.0', { jiraVersion: 'FX Hedging 1.0', staleReason: 'Jira version "FX Hedging 1.0" was un-released' }),
  },
  {
    key: 'CLM-14', category: 'environmental', status: 'expired', approver: 'Dana Ortiz (Legal)', owner: 'Sustainability',
    canonical: 'Lumora Pay offset 100% of its 2024 cloud emissions',
    aliases: ['carbon neutral cloud', 'offset our cloud emissions'],
    prohibitedVariants: [{ text: 'carbon neutral', replacement: 'Lumora Pay offset 100% of its 2024 cloud emissions', reason: 'generic carbon-neutral claims based on offsets are not allowed' }],
    channels: [], expiresAt: '2025-12-31T00:00:00Z',
    evidence: ev('Sustainability Report 2024', 'We purchased verified offsets equal to 100% of 2024 cloud emissions.'),
  },
  {
    key: 'CLM-15', category: 'privacy', status: 'approved', approver: 'Dana Ortiz (Legal)', owner: 'Privacy',
    canonical: 'We never sell customer data',
    aliases: ['we do not sell customer data', 'never sell your data'],
    prohibitedVariants: [], channels: [], expiresAt: null,
    evidence: ev('Privacy Policy', 'Lumora Pay does not sell personal data.'),
  },
  {
    key: 'CLM-16', category: 'privacy', status: 'approved', approver: 'Dana Ortiz (Legal)', owner: 'Privacy',
    canonical: 'EU customer data is stored in EU data centers',
    aliases: ['EU data residency', 'data stored in the EU', 'EU-hosted data'],
    // Expires 10 days after DEMO_NOW, so the renewal task shows up on a demo reset (see demoClaims).
    prohibitedVariants: [], channels: [], expiresAt: '2026-12-20T00:00:00Z',
    evidence: ev('Data Residency', 'Customers on EU accounts have their data stored in Frankfurt and Dublin.'),
  },
  {
    key: 'CLM-17', category: 'ai', status: 'approved', approver: 'Priya Raman (Security)', owner: 'AI',
    canonical: 'Customer data is not used to train AI models',
    aliases: ['no training on customer data', 'we do not train AI on your data'],
    prohibitedVariants: [{ text: 'hallucination-free', replacement: 'Customer data is not used to train AI models' }],
    channels: [], expiresAt: null,
    evidence: ev('AI Use Policy', 'Customer data is never used to train or fine-tune models.'),
  },
  {
    key: 'CLM-18', category: 'performance', status: 'approved', approver: 'Marcus Lee (Product Marketing)', owner: 'Payments',
    canonical: 'Smart routing reduces failed payments by up to 18%',
    aliases: ['reduce failed payments by up to 18%', 'up to 18% fewer failed payments'],
    numbers: [{ value: 18, unit: '%', qualifier: 'up_to', tolerance: 0 }],
    prohibitedVariants: [], channels: ['web', 'sales'], expiresAt: '2027-12-31T00:00:00Z',
    evidence: ev('Benchmark: Smart Routing', 'Across 210 merchants, failed payments dropped by up to 18%.'),
  },
  {
    key: 'CLM-19', category: 'superlative', status: 'approved', approver: 'Dana Ortiz (Legal)', owner: 'Marketing',
    canonical: 'Rated 4.8 out of 5 on G2',
    aliases: ['4.8/5 on G2', 'rated 4.8 on G2'],
    prohibitedVariants: [{ text: 'best payments platform', replacement: 'Rated 4.8 out of 5 on G2' }, { text: '#1 payments platform', replacement: 'Rated 4.8 out of 5 on G2' }],
    channels: [], expiresAt: '2027-01-31T00:00:00Z',
    evidence: ev('Analyst & Review Proof', 'G2 rating 4.8 (312 reviews) as of Nov 2026.'),
  },
  {
    key: 'CLM-20', category: 'performance', status: 'approved', approver: 'Marcus Lee (Product Marketing)', owner: 'Platform',
    canonical: 'Payment API median latency is under 200 ms',
    aliases: ['under 200 ms median latency', 'sub-200 ms API latency'],
    numbers: [{ value: 200, unit: 'ms', qualifier: 'up_to', tolerance: 0 }],
    prohibitedVariants: [], channels: ['web', 'sales', 'docs'], expiresAt: null,
    evidence: ev('Benchmark: API Latency', 'p50 latency 142 ms, p95 380 ms.'),
  },
  {
    key: 'CLM-21', category: 'pricing', status: 'approved', approver: 'Dana Ortiz (Legal)', owner: 'Finance',
    canonical: 'Save up to 2% on cross-border fees compared with card networks',
    aliases: ['save up to 2% on cross-border fees'],
    numbers: [{ value: 2, unit: '%', qualifier: 'up_to', tolerance: 0 }],
    prohibitedVariants: [], channels: ['sales'], expiresAt: null,
    evidence: ev('Pricing Benchmark', 'Typical savings range 0.4% to 2.0% versus card cross-border fees.'),
  },
  {
    key: 'CLM-22', category: 'certification', status: 'approved', approver: 'Dana Ortiz (Legal)', owner: 'Privacy',
    canonical: 'Lumora Pay is GDPR compliant with a signed DPA available',
    aliases: ['GDPR compliant', 'GDPR-ready DPA'],
    prohibitedVariants: [{ text: 'GDPR certified', replacement: 'Lumora Pay is GDPR compliant with a signed DPA available', reason: 'there is no GDPR certification' }],
    channels: [], expiresAt: null,
    evidence: ev('Privacy Policy', 'A Data Processing Addendum is available to all customers.'),
  },
  {
    key: 'CLM-23', category: 'availability', status: 'draft', approver: null, owner: 'Payments',
    canonical: 'Lumora Pay supports stablecoin settlement',
    aliases: ['stablecoin settlement', 'settle in stablecoins'],
    prohibitedVariants: [], channels: [], expiresAt: null,
    evidence: ev('Release: Stablecoin Settlement', 'jira:version:Stablecoin Beta', { jiraVersion: 'Stablecoin Beta' }),
  },
  {
    key: 'CLM-24', category: 'social_proof', status: 'approved', approver: 'Marcus Lee (Product Marketing)', owner: 'Marketing',
    canonical: 'Processed more than $12 billion in payments in 2025',
    aliases: ['over $12 billion processed', '$12B in annual payment volume'],
    prohibitedVariants: [], channels: [], expiresAt: '2027-04-30T00:00:00Z',
    evidence: ev('Customer Metrics Q3', 'Total processed volume FY2025: $12.6B.'),
  },
  {
    key: 'CLM-25', category: 'performance', status: 'approved', approver: 'Marcus Lee (Product Marketing)', owner: 'Integrations',
    canonical: 'Lumora Pay integrates with more than 60 accounting and ERP tools',
    aliases: ['60+ integrations', 'over 60 integrations'],
    numbers: [{ value: 60, unit: 'integrations', qualifier: 'at_least', tolerance: 0 }],
    prohibitedVariants: [], channels: [], expiresAt: null,
    evidence: ev('Integrations Directory', '63 live integrations as of Nov 2026.'),
  },
];

export const DEMO_NOW = '2026-12-10T12:00:00Z';

// A fake colleague, so a single judge can approve a claim someone else asked for.
// The launch copy used in the Check tab and in the demo Jira task.
export const DEMO_COPY = `Introducing Lumora Pay Wallets. It is the best payments platform for global finance teams.
Lumora Pay is SOC 2 certified and protects your money with AES-256 encryption at rest and in transit.
Reconcile payouts 3x faster than manual reconciliation, and real-time FX hedging is now available.
Multi-currency wallets are generally available in 32 countries. Trusted by more than 4,000 businesses.`;
export const DEMO_TASK_SUMMARY = 'Launch page copy: Lumora Pay Wallets';

export const DEMO_REQUESTER = { id: 'demo-marcus-lee', name: 'Marcus Lee (Product Marketing)' };

// Seeded waiting for approval, requested by the fake colleague above. Kept out of LUMORA_CLAIMS so
// the golden tests run against the same 25 claims.
export const LUMORA_PENDING = [
  {
    key: 'CLM-26', category: 'availability', status: 'pending', approver: null, owner: 'Payments',
    canonical: 'Apple Pay and Google Pay are available in Lumora hosted checkout',
    aliases: ['Apple Pay and Google Pay in hosted checkout', 'hosted checkout supports Apple Pay and Google Pay'],
    prohibitedVariants: [], channels: ['web', 'sales', 'email'], expiresAt: '2027-12-31T00:00:00Z',
    createdBy: DEMO_REQUESTER.id, createdByName: DEMO_REQUESTER.name,
    approvalRequest: { by: DEMO_REQUESTER.id, byName: DEMO_REQUESTER.name, at: DEMO_NOW, note: 'Needed for the hosted checkout launch page and sales deck.', from: 'draft' },
    rationale: 'Launch page and sales deck for hosted checkout wallets.',
    evidence: ev('Release notes: Hosted Checkout', 'Apple Pay and Google Pay are enabled by default in hosted checkout for all plans.'),
  },
];

const DAY_MS = 24 * 60 * 60 * 1000;

// The demo register as seeded by Load demo / Reset demo: dates that matter for the walkthrough are
// moved relative to `now`, so the renewal task and the pending request look fresh whenever it runs.
export function demoClaims(now = new Date()) {
  const t = new Date(now).getTime();
  return [...LUMORA_CLAIMS, ...LUMORA_PENDING].map((c) => {
    const out = structuredClone(c);
    if (c.key === 'CLM-16') out.expiresAt = new Date(t + 10 * DAY_MS).toISOString();
    if (out.approvalRequest) out.approvalRequest.at = new Date(t).toISOString();
    return out;
  });
}
