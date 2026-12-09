// Risk lexicon: phrases that usually signal an objective claim needing substantiation.
// Each entry: category, a regex over the ORIGINAL text (case-insensitive), an optional entity id
// used to make sure a sentence and a registered claim talk about the same thing, and an optional
// note. The note is shown to the user when nothing in the register covers the phrase, so it should
// say what is wrong with the wording and what to write instead.
//
// opts.negatable: a negation just before the phrase turns it into a disclaimer, not a claim
// ("results are not guaranteed", "no system is 100% secure"). Only puffery and absolutes are
// negatable. Standards, figures and pricing promises are not: "not every provider is PCI DSS
// compliant, but we are" still makes a claim, and "we never charge hidden fees" is the claim itself.
// When a negatable phrase is denied, topic words inside it go too: in "we do not guarantee 100%
// uptime" the bare word "uptime" is part of the denied phrase, not a claim of its own.

import { maskUrls } from './normalize.js';

const L = (category, pattern, entity = null, note = null, opts = {}) => ({
  category,
  re: new RegExp(pattern, 'gi'),
  entity,
  note,
  negatable: Boolean(opts.negatable),
});

const NOTES = {
  gdprCert: 'GDPR has no official certification, so "GDPR certified" cannot be true. Say "GDPR compliant" and back it with your DPA and records of processing.',
  ccpaCert: 'There is no official CCPA or CPRA certification. Describe what you do (for example, honoring opt-out requests) and register that.',
  hipaaCert: 'There is no official HIPAA certification. Describe what you actually do, such as signing a BAA, and register that wording.',
  soc2Cert: 'SOC 2 is an audit report (an attestation), not a certification. If you have one, say "has a SOC 2 Type II report".',
  pciCert: 'PCI DSS compliance is validated with a Report or Attestation of Compliance, not a certificate. Use the level from your attestation, for example "PCI DSS Level 1 service provider".',
  fullyCompliant: '"Fully compliant" without a named law or standard gives readers nothing to check. Name the regulation or standard and register the claim with evidence.',
  regulator: 'Regulatory status is a legal statement. Use the exact wording from your license or registration and register it with the reference number.',
  fdic: 'Deposit insurance claims are tightly regulated. Name the partner bank that holds the funds and say coverage applies only if that bank fails, then register the wording with Legal.',
  grade: '"Bank-grade" and "military-grade" have no technical meaning. Name the actual control instead, for example "encrypted at rest with AES-256".',
  absSecure: 'No system can be proven fully secure, so this wording cannot be backed up. Describe the specific controls you use instead.',
  uptime: 'No service can promise zero downtime. Quote your actual uptime SLA instead, for example "99.95% uptime SLA".',
  vagueCount: 'Vague counts like "thousands" still need proof. Use the exact, current figure from a sourced metric and register it.',
  fortune: 'Naming Fortune 500 customers needs a current customer list and permission to say so. Register the claim with that evidence.',
  hiddenFees: '"No hidden fees" is a promise about every fee you charge. Check the full price list (FX, payout and card fees included) before using it, and register the exact wording.',
  freeForever: '"Free forever" is a long-term pricing promise. Say what is free and on which plan, and register it with the price list.',
  guarantee: 'A guarantee is a binding promise. Link the terms that define it, or drop the word.',
  only: '"The only" and "the first" need current proof that covers every competitor. Use a specific, sourced fact instead.',
  numberOne: '"#1" and "number one" need a named, current ranking. Cite the ranking (for example a G2 category report) or use a measurable fact.',
  leading: 'Words like "industry-leading" imply a ranking. Back them with a named, current source or replace them with a measurable fact.',
  carbon: 'Under EU Directive 2024/825, claims of carbon neutrality based on offsets are banned from September 2026. State the measured reduction instead, with evidence.',
  green: 'Generic green claims such as "eco-friendly" are banned in the EU unless you can show recognised excellent environmental performance. Name the specific, measured action instead.',
  noRival: 'Saying nobody beats you ("there is no faster platform", "no one offers lower fees") is a superlative in disguise. It needs current proof that covers every competitor, so use a specific, sourced fact instead.',
  noOutage: '"Never" and "always" promises cannot be proven. Quote a measured figure instead, such as your uptime SLA or on-time rate.',
};

export const RISK_LEXICON = [
  // Certifications, attestations, regulatory standards. Specific misuses first: they carry a note
  // and swallow the generic hits they contain.
  L('certification', String.raw`\bGDPR[\s-](?:certified|certification|certificate|accredited)\b|\b(?:certified|accredited)\s+(?:for|under|to|against)\s+(?:the\s+)?GDPR\b`, 'gdpr', NOTES.gdprCert),
  L('certification', String.raw`\b(?:CCPA|CPRA)[\s-](?:certified|certification|certificate)\b`, 'ccpa', NOTES.ccpaCert),
  L('certification', String.raw`\bHIPAA[\s-](?:certified|certification|certificate|accredited)\b|\bcertified\s+(?:for|under|to)\s+HIPAA\b`, 'hipaa', NOTES.hipaaCert),
  L('certification', String.raw`\bSOC[\s-]?(?:2|II)(?:\s+Type\s+(?:II|2|I|1))?[\s-](?:certified|certification|certificate)\b|\bcertified\s+(?:for|to|against)\s+SOC[\s-]?(?:2|II)\b`, 'soc2', NOTES.soc2Cert),
  L('certification', String.raw`\bPCI(?:[\s-]?DSS)?[\s-](?:certified|certification|certificate)\b`, 'pcidss', NOTES.pciCert),
  L('certification', String.raw`\b(?:fully|100%|completely|totally|always)\s+compliant\b|\bcompliant\s+with\s+(?:all|every|any)\s+(?:applicable\s+|relevant\s+)?(?:laws?|regulations?|rules|standards|requirements)\b|\bmeets?\s+(?:all|every)\s+(?:regulatory|compliance|legal|security)\s+(?:requirements?|standards?)\b`, null, NOTES.fullyCompliant),
  L('certification', String.raw`\b(?:FCA|PRA|SEC|FINRA|BaFin|OCC|FinCEN|MAS|ASIC)[\s-](?:regulated|authori[sz]ed|licensed|registered|approved)\b|\b(?:regulated|authori[sz]ed|licensed|supervised)\s+by\s+the\s+(?:FCA|PRA|SEC|FINRA|BaFin|OCC|FinCEN|MAS|ASIC|ECB|Central\s+Bank)\b`, 'regulator', NOTES.regulator),
  L('certification', String.raw`\bFDIC(?:[\s-]insured)?\b`, 'fdic', NOTES.fdic),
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
  // Generic words. "Compliance team" and "certification process" are about the topic, not a claim.
  L('certification', String.raw`\b(?:certified|accredited|certification)\b(?!\s+(?:process|page|status|program(?:me)?|exams?|course|track|details|faq|partners?)\b)`, null, null, { negatable: true }),
  L('certification', String.raw`\b(?:compliant|compliance)\b(?!\s+(?:team|teams|officers?|department|lead|managers?|questions?|page|portal|hub|center|centre|contacts?|inbox|email|faq|docs?|documentation|requests?|forms?|checklists?|workflows?|tasks?|reporting|training)\b)`, null, null, { negatable: true }),

  // Security & privacy
  L('security', String.raw`\bAES[\s-]?256\b`, 'aes256'),
  L('security', String.raw`\bTLS\s?1\.[23]\b`, 'tls'),
  L('security', String.raw`\bend[\s-]to[\s-]end\s+encrypt\w*`, 'e2e'),
  L('security', String.raw`\bencrypt(?:ed|ion|s)?\b(?:\s+at\s+rest|\s+in\s+transit)?`, 'encryption'),
  L('security', String.raw`\bzero[\s-]trust\b`, 'zerotrust'),
  L('security', String.raw`\bpenetration[\s-]test\w*|\bpen[\s-]test\w*`, 'pentest'),
  L('security', String.raw`\b(?:bank|military|government|defen[cs]e)[\s-]grade\b|\benterprise[\s-]grade\s+(?:security|encryption|protection)\b`, null, NOTES.grade, { negatable: true }),
  L('security', String.raw`\b(?:unhackable|unbreakable|uncrackable|impenetrable|bullet[\s-]?proof|hack[\s-]proof|breach[\s-]proof)\b|(?<![\w.])100%\s+(?:secure|safe|protected)\b|\b(?:completely|fully|totally|perfectly|absolutely)\s+(?:secure|safe)\b`, null, NOTES.absSecure, { negatable: true }),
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
  L('performance', String.raw`\b(?:zero|no)[\s-]downtime\b`, 'latency', NOTES.uptime, { negatable: true }),
  L('performance', String.raw`\b(?:zero|no)\s+(?:outages?|service\s+interruptions?)\b|\b(?:outage|downtime|interruption)[\s-]free\b`, 'latency', NOTES.noOutage, { negatable: true }),
  L('performance', String.raw`\b(?:sub[\s-]second|instant(?:ly)?|real[\s-]time)\b`, 'latency'),
  L('performance', String.raw`\b\d+\s?ms\b`, 'latency'),
  L('performance', String.raw`\bscales?\s+to\s+\d`, 'scale'),

  // Comparative & superlative
  L('superlative', String.raw`(?<![\w&#])(?<!\b(?:issue|step|ticket|item|bug|PR|part|page|slide|tip|rule|question|chapter|section|episode|vol)\s)#\s?1(?![\w.,]\d|\d)|\bnumber[\s-]one\b(?!\s+(?:priority|concern|goal|focus|rule|question|reason)\b)|\bno\.\s?1(?!\d)`, null, NOTES.numberOne, { negatable: true }),
  L('superlative', String.raw`(?<!\bat\s|\ball\s|\ball\sthe\s|\bdo\s(?:your|our)\s|\btry\s(?:your|our)\s)\b(?:the\s+)?best\b(?![\s-](?:practices?|regards|wishes|of\s+luck|out\s+of|fit\s+for\s+you|for\s+you|way\s+to|ways\s+to|time\s+to|effort|efforts)\b)`, null, null, { negatable: true }),
  L('superlative', String.raw`\b(?:the\s+)?leading\b(?!\s+(?:up\s+to|to|zeros?|cause|edge\s+of|questions?|spaces?|whitespace|indicators?)\b)`, null, null, { negatable: true }),
  L('superlative', String.raw`\b(?:the\s+)?(?:largest|fastest|cheapest|safest|most\s+(?:secure|trusted|popular|advanced|reliable|accurate|affordable)|lowest\s+(?:fees|prices?|rates?|costs?))\b`, null, null, { negatable: true }),
  L('superlative', String.raw`\bthe\s+only\s+(?:[\w-]+\s+){0,3}?(?:platform|solution|tool|company|provider|vendor|app|product|service|bank|software|system|API|network|wallet|processor|gateway|one)\b`, null, NOTES.only, { negatable: true }),
  L('superlative', String.raw`(?<!\b(?:your|my|their|its|our)\s)\b(?:the\s+)?first\s+(?:[\w-]+\s+){0,2}?(?:platform|solution|tool|company|provider|vendor|app|product|bank|API|wallet)\s+(?:to|that|with|in|for)\b`, null, NOTES.only, { negatable: true }),
  L('superlative', String.raw`\b(?:industry|world|market|category)[\s-]leading\b|\b(?:world[\s-]class|best[\s-]in[\s-]class|unmatched|unrivall?ed|unparalleled|unbeatable|second\s+to\s+none)\b`, null, NOTES.leading, { negatable: true }),
  // Superlatives phrased as a denial: the negation is part of the claim, so these are never
  // negatable ("there is no faster platform", "no one offers lower fees than us").
  L('superlative', String.raw`\b(?:there\s+is|there's|there\s+are)\s+no\s+(?:better|faster|cheaper|safer|easier|lower[\s-]cost|more\s+(?:secure|reliable|trusted|affordable|accurate|advanced))\s+(?:[\w-]+\s+){0,2}?(?:platform|provider|company|vendor|tool|bank|app|solution|service|product|wallet|processor|gateway|API|option|alternative|way\s+to\s+(?:pay|get\s+paid|send|move|reconcile|manage))s?\b|\b(?:no(?:\s+one|\s+other|body)?|nothing|none)\b(?:\s+[\w-]+){0,3}?\s+(?:is|are|offers?|provides?|charges?|gets?|delivers?|has|have)\s+(?:an?\s+)?(?:better|faster|cheaper|safer|lower|easier|more\s+(?:secure|reliable|trusted|affordable|accurate|advanced))\b(?:\s+[\w-]+){0,2}?\s+than\b|\bno\s+(?:[\w-]+\s+){0,2}?(?:platform|provider|company|competitor|rival|vendor|tool|bank|app|solution|service|product|wallet|processor|gateway)s?\s+(?:is|are|offers?)\s+(?:better|faster|cheaper|safer|more\s+(?:secure|reliable|trusted|affordable|accurate|advanced))\b|\bbeats?\s+(?:every|all|any)\s+(?:other\s+)?(?:competitors?|rivals?|providers?|platforms?|banks?)\b`, null, NOTES.noRival),
  L('comparative', String.raw`\b(?:better|cheaper|safer|more\s+secure)\s+than\b`),
  L('comparative', String.raw`\b(?:vs\.?|versus|compared\s+to)\s+[A-Z]\w+`),

  // Absolutes & guarantees
  L('absolute', String.raw`\b(?:guarantee[sd]?|guaranteed)\b`, null, NOTES.guarantee, { negatable: true }),
  L('absolute', String.raw`\b(?:never|always|zero|100%)\s+(?:fails?|failed|lose|loses|lost|breach(?:es)?|downtime|errors?|risk|accurate|secure|uptime|data\s+loss)\b`, null, null, { negatable: true }),
  L('absolute', String.raw`\bnever\s+(?:goes|go|went|gone)\s+(?:down|offline)\b|\b(?:always|forever)[\s-](?:on|online|available|up)\b(?!\s+(?:top|hand|the|your|our|call|board|during|when|whenever|if|to|for|by)\b)|\bnever\s+(?:has\s+|had\s+)?(?:an?\s+)?(?:outages?|downtime)\b|\bno\s+outages?\s+ever\b|\b(?:24\/7|round[\s-]the[\s-]clock)\s+(?:uptime|availability)\b`, null, NOTES.noOutage, { negatable: true }),
  L('absolute', String.raw`\bnever\s+(?:crash(?:es|ed)?|(?:is|was|been)\s+(?:down|offline)|down\b)|\bnever\s+(?:experiences?|experienced|suffers?|suffered|sees?|saw|has|had)\s+(?:an?\s+|any\s+)?(?:outages?|downtime|crash(?:es)?|interruptions?)\b`, null, NOTES.noOutage, { negatable: true }),
  L('absolute', String.raw`\b(?:never|not\s+once)\s+(?:(?:has|have|had)\s+)?(?:been\s+)?(?:breached|hacked|compromised)\b`, null, null, { negatable: true }),
  L('absolute', String.raw`\brisk[\s-]free\b|\berror[\s-]free\b|\bbug[\s-]free\b`, null, null, { negatable: true }),

  // Environmental (EU 2024/825 style generic claims)
  L('environmental', String.raw`\bcarbon[\s-](?:neutral|negative|zero|free|positive)\b|\bnet[\s-]zero\b|\bclimate[\s-](?:neutral|positive)\b|\bzero[\s-](?:emissions?|carbon)\b|\bCO2[\s-]neutral\b`, 'carbon', NOTES.carbon),
  L('environmental', String.raw`\b(?:eco[\s-]friendly|planet[\s-]friendly|climate[\s-]friendly|green(?:er)?\s+(?:hosting|cloud|product|payments?|platform)|sustainable(?!\s+(?:growth|business|pace|revenue|scale|scaling|profitability|model|habits?))|environmentally\s+friendly|100%\s+green)\b`, 'green', NOTES.green),
  L('environmental', String.raw`\b100%\s+renewable\b|\brenewable\s+energy\b`, 'renewable'),

  // Pricing & availability
  L('pricing', String.raw`\b(?:no|zero|without(?:\s+any)?|never\s+any)\s+(?:hidden|surprise|extra|additional|secret|sneaky)\s+(?:fees?|charges?|costs?)\b|\bhidden[\s-](?:fees?|charges?|costs?|extras?|catch(?:es)?)\b|\bnothing\s+hidden\b`, 'pricing', NOTES.hiddenFees),
  L('pricing', String.raw`\bfree\s+(?:forever|for\s+life)\b|\bforever\s+free\b`, 'pricing', NOTES.freeForever),
  L('pricing', String.raw`\bsave\s+(?:up\s+to\s+)?\$?\d`, 'pricing'),
  L('pricing', String.raw`\$\s?\d[\d,]*(?:\.\d+)?\s*(?:/|per)\s*(?:user|seat|month|mo)\b`, 'pricing'),
  L('availability', String.raw`\b(?:now\s+available|generally\s+available|available\s+(?:now|today)|launch(?:ed|es|ing)?\s+today|GA\b)`, 'ga'),

  // Customer proof & social proof
  L('social_proof', String.raw`\btrusted\s+by\s+(?:over\s+|more\s+than\s+)?\d[\d,]*\+?`, 'customers'),
  L('social_proof', String.raw`\b\d[\d,]*\+?\s+(?:customers|companies|teams|users|businesses)\b`, 'customers'),
  L('social_proof', String.raw`\b(?:thousands|millions|hundreds|tens\s+of\s+thousands|hundreds\s+of\s+thousands)\s+of\s+(?:(?!(?:for|to|by|in|on|at|with|from|and|or|the|a|an)\b)[a-z-]+\s+)?(?:businesses|customers|companies|teams|users|merchants|clients|developers|brands|organi[sz]ations|startups|people)\b`, 'customers', NOTES.vagueCount),
  L('social_proof', String.raw`\b(?:countless|innumerable|untold|tons\s+of|lots\s+of|loads\s+of)\s+(?:(?!(?:for|to|by|in|on|at|with|from|and|or|the|a|an)\b)[a-z-]+\s+)?(?:businesses|customers|companies|teams|users|merchants|clients|developers|brands|organi[sz]ations|startups)\b|\b(?:trusted|used|loved|chosen|backed)\s+by\s+(?:thousands|millions|hundreds)\b(?!\s+of\b)`, 'customers', NOTES.vagueCount),
  L('social_proof', String.raw`\bFortune\s+(?:50|100|500|1000)\b`, 'customers', NOTES.fortune),
  L('social_proof', String.raw`\bG2\b|\bGartner\b|\bForrester\b|\baward[\s-]winning\b`, 'analyst'),
  L('ai', String.raw`\bAI[\s-]powered\b|\bpowered\s+by\s+AI\b|\b(?:hallucination[\s-]free|no\s+hallucinations)\b`, 'ai'),
];

export const CATEGORIES = [
  'certification', 'security', 'privacy', 'performance', 'superlative', 'comparative',
  'absolute', 'environmental', 'pricing', 'availability', 'social_proof', 'ai',
];

// Short, plain advice per category, used when a phrase has no note of its own.
export const CATEGORY_GUIDANCE = {
  certification: 'Name the exact standard and scope, and register the claim with the certificate or audit report as evidence.',
  security: 'Describe the specific control (for example "AES-256 encryption at rest") and register it with evidence from your security team.',
  privacy: 'Register this privacy statement with the policy or DPA that backs it.',
  performance: 'Add the measured figure and how it was measured, and register the claim with the test results or SLA as evidence.',
  superlative: 'Superlatives need a named, current ranking. Use a specific, sourced fact instead, or register the claim with that proof.',
  comparative: 'A comparison needs a like-for-like test against the named alternative. Register it with the test results.',
  absolute: 'Absolute words promise more than anyone can prove. Soften the wording, or register the exact promise with the terms that back it.',
  environmental: 'Environmental claims need specific, measured evidence. Name what you did and register it.',
  pricing: 'Pricing claims must match the current price list. Register the exact wording and link the pricing page as evidence.',
  availability: 'Check the feature is live where the copy says it is, then register the launch claim.',
  social_proof: 'Use an exact, current figure from a sourced metric and register it.',
  ai: 'AI claims need a documented basis. Describe what the feature does and register that wording.',
  custom: 'This is one of your team\'s custom risk terms. Register an approved wording for it.',
};

// When a sentence has several unexplained phrases, advise on the most serious one.
const CATEGORY_PRIORITY = ['certification', 'environmental', 'security', 'absolute', 'pricing', 'privacy', 'comparative', 'superlative', 'performance', 'social_proof', 'ai', 'availability', 'custom'];
export function guidanceFor(hits) {
  const list = (hits || []).filter(Boolean);
  if (!list.length) return null;
  const rank = (h) => {
    const i = CATEGORY_PRIORITY.indexOf(h.category);
    return (h.note ? 0 : 100) + (i < 0 ? 50 : i);
  };
  const top = [...list].sort((a, b) => rank(a) - rank(b))[0];
  return top.note || CATEGORY_GUIDANCE[top.category] || CATEGORY_GUIDANCE.custom;
}

// Words that turn the phrase after them into a denial. "Not only" and "no other" do the opposite.
const NEGATORS = new Set(['not', 'no', 'never', 'cannot', 'without', 'nothing', 'nobody', 'none', 'neither', 'nor']);
const INTENSIFIERS = new Set(['only', 'just', 'merely', 'other', 'else', 'one']);

// Is the hit at `start` denied by a negation earlier in the same clause, within five words?
export function negatedBefore(src, start) {
  let pre = String(src || '').slice(Math.max(0, start - 80), start);
  pre = pre.split(/[,;:.!?()\n•]|\s-\s|\bbut\b|\bwhile\b|\bunlike\b/i).pop();
  const words = pre.toLowerCase().replace(/n['’]t\b/g, ' not').replace(/\bcan\s+not\b/g, 'cannot')
    .split(/[^a-z']+/).filter(Boolean).slice(-5);
  for (let i = 0; i < words.length; i++) {
    if (!NEGATORS.has(words[i])) continue;
    if (INTENSIFIERS.has(words[i + 1])) continue;
    return true;
  }
  return false;
}

// Sentences that point at content about a topic ("Read our guide to GDPR", "What is SOC 2?")
// mention a standard without claiming it. Only bare standard names are dropped, and only when the
// sentence has no claim word of its own.
const INFO_LEAD = /^\W*(?:(?:read|learn|see|download|watch|join|register\s+for|attend|explore|check\s+out|get|browse)\b.{0,80}\b(?:guides?|webinars?|whitepapers?|white\s+papers?|checklists?|e-?books?|articles?|blog|posts?|faqs?|overview|primer|explainer|course|sessions?|talk|templates?|introduction|glossary)\b|(?:what\s+is|what's|what\s+are|how\s+does|how\s+do|how\s+to)\b)/i;
const CLAIM_WORD = /\b(?:certified|compliant|audited|accredited|authori[sz]ed|attested|approved|secure|encrypted|guarantee\w*|ready|validated|insured|regulated|we\s+are|we're|is\s+now|has\s+(?:a|an|passed|achieved))\b/i;
export function informational(text) {
  const t = String(text || '');
  return INFO_LEAD.test(t) && !CLAIM_WORD.test(t);
}

// Find risk-term hits in a piece of text. Returns [{category, entity, start, end, match, note}].
export function findRiskTerms(text, extraTerms = []) {
  const src = maskUrls(String(text || ''));
  const hits = [];
  const all = RISK_LEXICON.concat(
    extraTerms
      .filter((t) => t && t.term)
      .map((t) => L(t.category || 'custom', escapeRe(t.term), t.entity || null, t.note || null)),
  );
  const denied = [];
  for (const entry of all) {
    entry.re.lastIndex = 0;
    let m;
    while ((m = entry.re.exec(src)) !== null) {
      if (!m[0]) { entry.re.lastIndex++; continue; }
      if (entry.negatable && negatedBefore(src, m.index)) { denied.push([m.index, m.index + m[0].length]); continue; }
      hits.push({ category: entry.category, entity: entry.entity, start: m.index, end: m.index + m[0].length, match: m[0], note: entry.note });
    }
  }
  // Drop hits fully contained in a longer hit of the same category, and hits that sit wholly inside
  // a longer phrase the sentence denies ("uptime" inside a denied "100% uptime").
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept = hits.filter((h, i) => !hits.some((o, j) => j !== i && o.start <= h.start && o.end >= h.end
    && (o.end - o.start) > (h.end - h.start) && (o.category === h.category || o.entity === h.entity))
    && !denied.some(([a, b]) => a <= h.start && b >= h.end && (b - a) > (h.end - h.start)));
  const out = informational(src)
    ? kept.filter((h) => !(h.category === 'certification' && h.entity && !h.note))
    : kept;
  // Spans of phrases the text denies, so callers can ignore figures inside them ("100%" in "we do
  // not guarantee 100% uptime"). Not enumerable: the result still looks like a plain list of hits.
  Object.defineProperty(out, 'denied', { value: denied, enumerable: false });
  return out;
}

// Is [start, end) inside a phrase that findRiskTerms found denied?
export function insideDenied(hits, start, end) {
  return Boolean(hits && hits.denied && hits.denied.some(([a, b]) => a <= start && b >= end));
}

export function entitiesIn(text, extraTerms = []) {
  const set = new Set();
  for (const h of findRiskTerms(text, extraTerms)) if (h.entity) set.add(h.entity);
  return set;
}

function escapeRe(s) {
  return String.raw`\b` + String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + String.raw`\b`;
}
