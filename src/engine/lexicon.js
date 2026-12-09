// Risk lexicon: phrases that usually signal an objective claim needing substantiation.
// Each entry: category, a regex over the ORIGINAL text (case-insensitive), and an optional
// entity id used to make sure a sentence and a registered claim talk about the same thing.

const L = (category, pattern, entity = null, note = null) => ({
  category,
  re: new RegExp(pattern, 'gi'),
  entity,
  note,
});

export const RISK_LEXICON = [
  // Certifications, attestations, regulatory standards
  L('certification', String.raw`\bSOC[\s-]?(?:2|II)\b(?:\s+Type\s+(?:II|2|I|1))?`, 'soc2'),
  L('certification', String.raw`\bSOC[\s-]?1\b`, 'soc1'),
  L('certification', String.raw`\bISO(?:[\s/-]?IEC)?[\s/-]?27001\b`, 'iso27001'),
  L('certification', String.raw`\bISO(?:[\s/-]?IEC)?[\s/-]?27017\b`, 'iso27017'),
  L('certification', String.raw`\bISO(?:[\s/-]?IEC)?[\s/-]?27018\b`, 'iso27018'),
  L('certification', String.raw`\bISO(?:[\s/-]?IEC)?[\s/-]?27701\b`, 'iso27701'),
  L('certification', String.raw`\bISO(?:[\s/-]?IEC)?[\s/-]?9001\b`, 'iso9001'),
  L('certification', String.raw`\bISO(?:[\s/-]?IEC)?[\s/-]?42001\b`, 'iso42001'),
  L('certification', String.raw`\bHIPAA\b`, 'hipaa'),
  L('certification', String.raw`\bHITRUST\b`, 'hitrust'),
  L('certification', String.raw`\bPCI(?:[\s-]?DSS)?\b`, 'pcidss'),
  L('certification', String.raw`\bFedRAMP\b`, 'fedramp'),
  L('certification', String.raw`\bGDPR\b`, 'gdpr'),
  L('certification', String.raw`\bCCPA\b|\bCPRA\b`, 'ccpa'),
  L('certification', String.raw`\bDORA\b`, 'dora'),
  L('certification', String.raw`\bNIS\s?2\b`, 'nis2'),
  L('certification', String.raw`\bCSA\s+STAR\b`, 'csastar'),
  L('certification', String.raw`\bCyber\s+Essentials\b`, 'cyberessentials'),
  L('certification', String.raw`\bWCAG\s?2(?:\.[0-2])?\b|\bSection\s+508\b|\bADA[- ]compliant\b`, 'accessibility'),
  L('certification', String.raw`\b(?:certified|accredited|certification)\b`),
  L('certification', String.raw`\b(?:compliant|compliance)\b`),

  // Security & privacy
  L('security', String.raw`\bAES[\s-]?256\b`, 'aes256'),
  L('security', String.raw`\bTLS\s?1\.[23]\b`, 'tls'),
  L('security', String.raw`\bend[\s-]to[\s-]end\s+encrypt\w*`, 'e2e'),
  L('security', String.raw`\bencrypt(?:ed|ion|s)?\b(?:\s+at\s+rest|\s+in\s+transit)?`, 'encryption'),
  L('security', String.raw`\bzero[\s-]trust\b`, 'zerotrust'),
  L('security', String.raw`\bpenetration[\s-]test\w*|\bpen[\s-]test\w*`, 'pentest'),
  L('security', String.raw`\b(?:bank|military)[\s-]grade\b`),
  L('security', String.raw`\b(?:unhackable|hack[\s-]proof|100%\s+secure|completely\s+secure|fully\s+secure)\b`),
  L('security', String.raw`\bSSO\b|\bSAML\b|\bSCIM\b`, 'sso'),
  L('security', String.raw`\bMFA\b|\b2FA\b|\bmulti[\s-]factor\b`, 'mfa'),
  L('privacy', String.raw`\bdata\s+residency\b|\b(?:EU|US|UK)[\s-](?:hosted|data\s+centers?|region)\b|\bstored\s+in\s+the\s+(?:EU|US|UK)\b`, 'residency'),
  L('privacy', String.raw`\bnever\s+(?:sell|share)\s+(?:your\s+)?data\b|\bwe\s+do\s+not\s+sell\b`, 'nosell'),
  L('privacy', String.raw`\bno\s+(?:AI\s+)?training\s+on\s+(?:your|customer)\s+data\b|\bnot\s+used\s+(?:to|for)\s+train\w*`, 'notraining'),
  L('privacy', String.raw`\banonymi[sz]ed\b|\bde[\s-]identified\b`, 'anonymized'),

  // Reliability & performance
  L('performance', String.raw`\b\d{2}(?:\.\d+)?%\s*(?:uptime|availability|SLA)\b|\buptime\b|\bavailability\s+SLA\b`, 'uptime'),
  L('performance', String.raw`\b\d+(?:\.\d+)?\s?(?:x|times)\s+(?:faster|quicker|more|better|cheaper)\b`, 'speed'),
  L('performance', String.raw`\b\d+(?:\.\d+)?\s?%\s+(?:faster|quicker|cheaper|less|more|fewer|lower|higher|reduction|increase|improvement|savings?)\b`, 'speed'),
  L('performance', String.raw`\b(?:faster|quicker)\s+than\b`, 'speed'),
  L('performance', String.raw`\b(?:sub[\s-]second|instant(?:ly)?|real[\s-]time|zero\s+downtime|no\s+downtime)\b`, 'latency'),
  L('performance', String.raw`\b\d+\s?ms\b`, 'latency'),
  L('performance', String.raw`\bscales?\s+to\s+\d`, 'scale'),

  // Comparative & superlative
  L('superlative', String.raw`\b(?:#\s?1|number\s+one|no\.\s?1)\b`),
  L('superlative', String.raw`\b(?:the\s+)?(?:best|leading|largest|fastest|most\s+(?:secure|trusted|popular|advanced|reliable|accurate))\b`),
  L('superlative', String.raw`\b(?:only|first)\s+(?:platform|solution|tool|company|provider|vendor|app)\b`),
  L('superlative', String.raw`\b(?:industry[\s-]leading|world[\s-]class|best[\s-]in[\s-]class|market[\s-]leading|unmatched|unrivall?ed|unparalleled)\b`),
  L('comparative', String.raw`\b(?:better|cheaper|safer|more\s+secure)\s+than\b`),
  L('comparative', String.raw`\b(?:vs\.?|versus|compared\s+to)\s+[A-Z]\w+`),

  // Absolutes & guarantees
  L('absolute', String.raw`\b(?:guarantee[sd]?|guaranteed)\b`),
  L('absolute', String.raw`\b(?:never|always|zero|100%)\s+(?:fail|lose|loses|lost|breach|downtime|errors?|risk|accurate|secure|uptime|data\s+loss)\b`),
  L('absolute', String.raw`\brisk[\s-]free\b|\berror[\s-]free\b|\bbug[\s-]free\b`),

  // Environmental (EU 2024/825 style generic claims)
  L('environmental', String.raw`\bcarbon[\s-](?:neutral|negative|zero)\b|\bnet[\s-]zero\b|\bclimate[\s-](?:neutral|positive)\b`, 'carbon'),
  L('environmental', String.raw`\b(?:eco[\s-]friendly|green(?:er)?\s+(?:hosting|cloud|product)|sustainable|environmentally\s+friendly)\b`, 'green'),
  L('environmental', String.raw`\b100%\s+renewable\b|\brenewable\s+energy\b`, 'renewable'),

  // Pricing & availability
  L('pricing', String.raw`\bfree\s+(?:forever|for\s+life)\b|\bno\s+hidden\s+fees\b|\bsave\s+(?:up\s+to\s+)?\$?\d`, 'pricing'),
  L('pricing', String.raw`\$\s?\d[\d,]*(?:\.\d+)?\s*(?:/|per)\s*(?:user|seat|month|mo)\b`, 'pricing'),
  L('availability', String.raw`\b(?:now\s+available|generally\s+available|available\s+(?:now|today)|launch(?:ed|es|ing)?\s+today|GA\b)`, 'ga'),

  // Customer proof & social proof
  L('social_proof', String.raw`\btrusted\s+by\s+(?:over\s+|more\s+than\s+)?\d[\d,]*\+?`, 'customers'),
  L('social_proof', String.raw`\b\d[\d,]*\+?\s+(?:customers|companies|teams|users|businesses)\b`, 'customers'),
  L('social_proof', String.raw`\bG2\b|\bGartner\b|\bForrester\b|\baward[\s-]winning\b`, 'analyst'),
  L('ai', String.raw`\bAI[\s-]powered\b|\bpowered\s+by\s+AI\b|\b(?:hallucination[\s-]free|no\s+hallucinations)\b`, 'ai'),
];

export const CATEGORIES = [
  'certification', 'security', 'privacy', 'performance', 'superlative', 'comparative',
  'absolute', 'environmental', 'pricing', 'availability', 'social_proof', 'ai',
];

// Find risk-term hits in a piece of text. Returns [{category, entity, start, end, match}].
export function findRiskTerms(text, extraTerms = []) {
  const src = String(text || '');
  const hits = [];
  const all = RISK_LEXICON.concat(
    extraTerms
      .filter((t) => t && t.term)
      .map((t) => L(t.category || 'custom', escapeRe(t.term), t.entity || null)),
  );
  for (const entry of all) {
    entry.re.lastIndex = 0;
    let m;
    while ((m = entry.re.exec(src)) !== null) {
      if (!m[0]) { entry.re.lastIndex++; continue; }
      hits.push({ category: entry.category, entity: entry.entity, start: m.index, end: m.index + m[0].length, match: m[0] });
    }
  }
  // Drop hits fully contained in a longer hit of the same category.
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  return hits.filter((h, i) => !hits.some((o, j) => j !== i && o.start <= h.start && o.end >= h.end
    && (o.end - o.start) > (h.end - h.start) && (o.category === h.category || o.entity === h.entity)));
}

export function entitiesIn(text, extraTerms = []) {
  const set = new Set();
  for (const h of findRiskTerms(text, extraTerms)) if (h.entity) set.add(h.entity);
  return set;
}

function escapeRe(s) {
  return String.raw`\b` + String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + String.raw`\b`;
}
