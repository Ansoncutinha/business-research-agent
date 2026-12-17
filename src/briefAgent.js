'use strict';

const { gatherPublicEvidence } = require('./sources');

function cleanSentence(text, maxLen = 240) {
  if (!text) return '';
  let out = String(text).replace(/\s+/g, ' ').trim();
  if (out.length > maxLen) {
    out = out.slice(0, maxLen - 3).replace(/\s+\S*$/, '') + '...';
  }
  if (out && !/[.!?]$/.test(out)) out += '.';
  return out;
}

function firstSentences(text, maxSentences = 2, maxLen = 320) {
  if (!text) return '';
  const normalized = String(text).replace(/\s+/g, ' ').trim();
  const parts = normalized.match(/[^.!?]+[.!?]+/g) || [normalized];
  let out = '';
  for (const part of parts.slice(0, maxSentences)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (out && (out.length + trimmed.length + 1) > maxLen) break;
    out = out ? `${out} ${trimmed}` : trimmed;
  }
  return cleanSentence(out || normalized, maxLen);
}

/**
 * Manages deduplicated, sequentially numbered source citations.
 */
class CitationBook {
  constructor(accessedAt) {
    this.accessedAt = accessedAt;
    this.byKey = new Map();
    this.items = [];
  }

  add({ url, title, sourceType, publisher, snippet }) {
    if (!url) return null;
    const key = url.replace(/\/+$/, '').toLowerCase();
    if (this.byKey.has(key)) {
      return this.byKey.get(key).id;
    }
    const id = this.items.length + 1;
    const entry = {
      id,
      url,
      title: title || url,
      sourceType: sourceType || 'Public Source',
      publisher: publisher || sourceType || 'Web',
      snippet: cleanSentence(snippet || '', 220),
      accessedAt: this.accessedAt
    };
    this.byKey.set(key, entry);
    this.items.push(entry);
    return id;
  }

  list() {
    return this.items;
  }
}

function formatCiteTags(ids) {
  const unique = [...new Set((ids || []).filter((n) => Number.isInteger(n) && n > 0))];
  return unique.map((n) => `[${n}]`).join('');
}

function collectCorpusText(evidence) {
  const chunks = [];
  const { wikipedia, wikidata, duckduckgo, officialSite, googleNews, hackerNews, github } = evidence.sources;

  if (wikipedia.match) {
    chunks.push(wikipedia.match.description, wikipedia.match.extract);
  }
  if (wikidata.entity) {
    chunks.push(wikidata.entity.description, ...wikidata.entity.industries, ...wikidata.entity.products);
  }
  if (duckduckgo.abstract) {
    chunks.push(duckduckgo.abstract);
  }
  if (officialSite.homepage) {
    chunks.push(
      officialSite.homepage.title,
      officialSite.homepage.description,
      ...officialSite.homepage.headings,
      ...officialSite.homepage.paragraphs
    );
  }
  for (const sub of officialSite.subpages || []) {
    if (sub.ok) {
      chunks.push(sub.title, sub.description, ...sub.headings, ...sub.paragraphs);
    }
  }
  for (const org of [github.org].filter(Boolean)) {
    chunks.push(org.description);
  }
  for (const art of googleNews.articles || []) {
    chunks.push(art.title);
  }
  for (const st of hackerNews.stories || []) {
    chunks.push(st.title);
  }

  return chunks.filter(Boolean).join(' ');
}

function detectCustomerSignals(corpusText, officialSite) {
  const lower = corpusText.toLowerCase();
  const segments = [];

  const patterns = [
    { label: 'Enterprise & large organizations', regex: /\b(enterprises?|fortune 500|large organizations|global teams|corporate)\b/ },
    { label: 'Small & medium businesses (SMBs)', regex: /\b(small business|small businesses|smbs?|startups?|founders|merchants|local businesses)\b/ },
    { label: 'Software developers & engineering teams', regex: /\b(developers?|engineers?|engineering teams|apis?|sdks?|devops|open[- ]source)\b/ },
    { label: 'B2B product, marketing & operations teams', regex: /\b(b2b|teams|workflows?|marketers|sales teams|finance teams|operations|agencies)\b/ },
    { label: 'Individual consumers & end users', regex: /\b(consumers?|shoppers?|customers worldwide|individuals|subscribers|members|patients|students|learners|outdoor)\b/ },
    { label: 'Creators & independent professionals', regex: /\b(creators?|freelancers?|designers?|writers?|solopreneurs)\b/ }
  ];

  for (const p of patterns) {
    if (p.regex.test(lower)) segments.push(p.label);
  }

  const customerSubpage = (officialSite.subpages || []).find((s) => s.kind === 'customers' && s.ok);
  return {
    segments,
    hasCustomerSubpage: Boolean(customerSubpage),
    customerSubpage
  };
}

function buildWhatTheySell(evidence, citeIds) {
  const { wikipedia, wikidata, duckduckgo, officialSite } = evidence.sources;
  const bullets = [];
  const usedCitations = [];

  if (officialSite.status === 'ok' && officialSite.homepage) {
    const desc = officialSite.homepage.description || officialSite.homepage.paragraphs[0] || officialSite.homepage.headings[0];
    if (desc && citeIds.officialHome) {
      bullets.push({
        text: `Primary positioning (${officialSite.homepage.siteName || evidence.companyName}): ${cleanSentence(desc, 220)}`,
        citations: [citeIds.officialHome],
        verification: 'verified'
      });
      usedCitations.push(citeIds.officialHome);
    }

    const productSub = officialSite.subpages.find((s) => s.kind === 'products' && s.ok);
    if (productSub && citeIds.subpages[productSub.url]) {
      const detail = productSub.description || productSub.headings.slice(0, 3).join('; ') || productSub.paragraphs[0];
      if (detail) {
        bullets.push({
          text: `Product / service scope: ${cleanSentence(detail, 210)}`,
          citations: [citeIds.subpages[productSub.url]],
          verification: 'verified'
        });
        usedCitations.push(citeIds.subpages[productSub.url]);
      }
    }

    const pricingSub = officialSite.subpages.find((s) => s.kind === 'pricing' && s.ok);
    if (pricingSub && citeIds.subpages[pricingSub.url]) {
      const pDetail = pricingSub.description || pricingSub.headings.slice(0, 3).join('; ') || 'Public pricing / plan structure published.';
      bullets.push({
        text: `Monetization & plans: ${cleanSentence(pDetail, 200)}`,
        citations: [citeIds.subpages[pricingSub.url]],
        verification: 'verified'
      });
      usedCitations.push(citeIds.subpages[pricingSub.url]);
    }
  }

  if (wikipedia.match?.extract && citeIds.wikipedia) {
    bullets.push({
      text: `Public reference overview: ${firstSentences(wikipedia.match.extract, 2, 240)}`,
      citations: [citeIds.wikipedia],
      verification: 'verified'
    });
    usedCitations.push(citeIds.wikipedia);
  } else if (duckduckgo.abstract && citeIds.duckduckgo) {
    bullets.push({
      text: `Directory overview: ${firstSentences(duckduckgo.abstract, 2, 220)}`,
      citations: [citeIds.duckduckgo],
      verification: 'verified'
    });
    usedCitations.push(citeIds.duckduckgo);
  }

  if (wikidata.entity && (wikidata.entity.products.length || wikidata.entity.industries.length) && citeIds.wikidata) {
    const parts = [];
    if (wikidata.entity.industries.length) parts.push(`Industry: ${wikidata.entity.industries.join(', ')}`);
    if (wikidata.entity.products.length) parts.push(`Offerings: ${wikidata.entity.products.join(', ')}`);
    bullets.push({
      text: `Structured registry classification — ${parts.join(' · ')}.`,
      citations: [citeIds.wikidata],
      verification: 'verified'
    });
    usedCitations.push(citeIds.wikidata);
  }

  // Fallback JSON-LD offers/description
  if (bullets.length === 0 && officialSite.jsonLd?.length && citeIds.officialHome) {
    const orgNode = officialSite.jsonLd.find((n) => n.description);
    if (orgNode?.description) {
      bullets.push({
        text: `Structured site metadata: ${cleanSentence(orgNode.description, 220)}`,
        citations: [citeIds.officialHome],
        verification: 'verified'
      });
      usedCitations.push(citeIds.officialHome);
    }
  }

  if (bullets.length === 0) {
    return {
      status: 'unverified',
      summary: `Could not verify specific products or services sold by ${evidence.companyName} from accessible public sources.`,
      bullets: [
        {
          text: `No reachable official product copy, Wikipedia entry, or Wikidata offering record was returned for "${evidence.companyName}".`,
          citations: [],
          verification: 'unverified'
        }
      ],
      citations: []
    };
  }

  const uniqueCites = [...new Set(usedCitations)];
  return {
    status: bullets.length >= 2 ? 'verified' : 'partial',
    summary: bullets[0].text,
    bullets: bullets.slice(0, 4),
    citations: uniqueCites
  };
}

function buildWhoCustomersAre(evidence, citeIds, corpusText) {
  const { officialSite, wikipedia, wikidata } = evidence.sources;
  const detection = detectCustomerSignals(corpusText, officialSite);
  const bullets = [];
  const usedCitations = [];

  if (detection.hasCustomerSubpage && citeIds.subpages[detection.customerSubpage.url]) {
    const sub = detection.customerSubpage;
    const cId = citeIds.subpages[sub.url];
    const detail = sub.description || sub.paragraphs[0] || sub.headings.slice(0, 3).join('; ');
    if (detail) {
      bullets.push({
        text: `Dedicated customer page highlights: ${cleanSentence(detail, 220)}`,
        citations: [cId],
        verification: 'verified'
      });
      usedCitations.push(cId);
    }
  }

  if (detection.segments.length > 0) {
    const supportingCites = [
      citeIds.officialHome,
      citeIds.wikipedia,
      citeIds.duckduckgo,
      citeIds.wikidata
    ].filter(Boolean);

    bullets.push({
      text: `Observed buyer & user segments in public messaging: ${detection.segments.join('; ')}.`,
      citations: supportingCites.slice(0, 2),
      verification: detection.hasCustomerSubpage ? 'verified' : 'partial'
    });
    usedCitations.push(...supportingCites.slice(0, 2));
  }

  // Check if Wikipedia / official site explicitly mentions B2B/B2C or customer base sentences
  const sentenceSources = [
    { text: officialSite.homepage?.paragraphs?.join(' ') || '', cite: citeIds.officialHome },
    { text: wikipedia.match?.extract || '', cite: citeIds.wikipedia }
  ];

  for (const src of sentenceSources) {
    if (!src.text || !src.cite) continue;
    const sentences = src.text.match(/[^.!?]+[.!?]+/g) || [];
    const customerSentence = sentences.find((s) =>
      /\b(customers?|clients?|businesses|merchants|users|teams|developers|consumers|organizations|used by|serves?)\b/i.test(s)
    );
    if (customerSentence) {
      const cleaned = cleanSentence(customerSentence, 220);
      if (!bullets.some((b) => b.text.includes(cleaned.slice(0, 40)))) {
        bullets.push({
          text: `Source evidence: ${cleaned}`,
          citations: [src.cite],
          verification: 'verified'
        });
        usedCitations.push(src.cite);
      }
      break;
    }
  }

  if (bullets.length === 0) {
    const hqNote = wikidata.entity?.headquarters?.length
      ? ` Only headquarters location (${wikidata.entity.headquarters.join(', ')}) was found.`
      : '';
    return {
      status: 'unverified',
      summary: `Target customer profile for ${evidence.companyName} could not be verified from accessible public pages.${hqNote}`,
      bullets: [
        {
          text: `No verified customer segments, buyer personas, or public case-study pages were accessible during this run.`,
          citations: citeIds.wikidata ? [citeIds.wikidata] : [],
          verification: 'unverified'
        }
      ],
      citations: citeIds.wikidata ? [citeIds.wikidata] : [],
      segments: []
    };
  }

  const uniqueCites = [...new Set(usedCitations)];
  const overallStatus = detection.hasCustomerSubpage || bullets.some((b) => b.verification === 'verified')
    ? (detection.hasCustomerSubpage ? 'verified' : 'partial')
    : 'partial';

  return {
    status: overallStatus,
    summary: bullets[0].text,
    bullets: bullets.slice(0, 3),
    citations: uniqueCites,
    segments: detection.segments
  };
}

function buildOnlinePresence(evidence, citeIds) {
  const { officialSite, wikidata, googleNews, hackerNews, github } = evidence.sources;
  const bullets = [];
  const usedCitations = [];

  // Merge verified social channels from Official Website and Wikidata
  const socialMap = new Map();
  for (const s of officialSite.socialLinks || []) {
    socialMap.set(s.platform, { ...s, verifiedVia: 'Official Website', cite: citeIds.officialHome });
  }
  for (const s of wikidata.entity?.socialLinks || []) {
    if (!socialMap.has(s.platform)) {
      socialMap.set(s.platform, { ...s, verifiedVia: 'Wikidata', cite: citeIds.wikidata });
    }
  }
  const verifiedSocials = Array.from(socialMap.values());

  if (officialSite.status === 'ok') {
    const inspectedPages = ['Homepage', ...officialSite.subpages.filter((s) => s.ok).map((s) => `/${s.kind}`)];
    bullets.push({
      text: `Official domain active at ${officialSite.url} (inspected ${inspectedPages.join(', ')}; resolved via ${evidence.domainSource}).`,
      citations: [citeIds.officialHome].filter(Boolean),
      verification: 'verified'
    });
    if (citeIds.officialHome) usedCitations.push(citeIds.officialHome);
  } else if (evidence.resolvedUrl) {
    const candidateCites = [citeIds.wikidata, citeIds.clearbit, citeIds.duckduckgo, citeIds.wikipedia].filter(Boolean).slice(0, 1);
    bullets.push({
      text: `Candidate domain ${evidence.resolvedUrl} was referenced via ${evidence.domainSource}, but live HTML inspection failed (${officialSite.error || officialSite.status}).`,
      citations: candidateCites,
      verification: candidateCites.length > 0 ? 'partial' : 'unverified'
    });
    usedCitations.push(...candidateCites);
  }

  if (verifiedSocials.length > 0) {
    const channelNames = verifiedSocials.map((s) => s.platform).join(', ');
    const socialCites = [...new Set(verifiedSocials.map((s) => s.cite).filter(Boolean))];
    bullets.push({
      text: `Verified social & community channels (${verifiedSocials.length}): ${channelNames}.`,
      citations: socialCites,
      verification: 'verified'
    });
    usedCitations.push(...socialCites);
  }

  if (github.status === 'ok' && github.org && citeIds.github) {
    bullets.push({
      text: `GitHub engineering presence (@${github.org.login}): ${github.org.publicRepos} public repositories and ${github.org.followers.toLocaleString()} followers.`,
      citations: [citeIds.github],
      verification: 'verified'
    });
    usedCitations.push(citeIds.github);
  }

  if (googleNews.articles.length > 0) {
    const newsCites = citeIds.news.slice(0, 2);
    const headlines = googleNews.articles.slice(0, 2).map((a) => `"${a.title}"`).join(' · ');
    bullets.push({
      text: `Recent public press (${googleNews.articles.length} articles indexed): ${cleanSentence(headlines, 200)}`,
      citations: newsCites,
      verification: 'verified'
    });
    usedCitations.push(...newsCites);
  }

  if (hackerNews.stories.length > 0) {
    const hnCites = citeIds.hackerNews.slice(0, 2);
    const topStory = hackerNews.stories[0];
    bullets.push({
      text: `Tech & founder discussion on Hacker News (${hackerNews.stories.length} stories found; top thread "${topStory.title}" with ${topStory.points} pts).`,
      citations: hnCites,
      verification: 'verified'
    });
    usedCitations.push(...hnCites);
  }

  if (bullets.length === 0) {
    return {
      status: 'unverified',
      summary: `Online footprint for ${evidence.companyName} could not be verified across website, social, press, or developer channels.`,
      bullets: [
        {
          text: `No reachable official website, verified social profiles, or indexed press coverage could be confirmed.`,
          citations: [],
          verification: 'unverified'
        }
      ],
      verifiedSocials: [],
      citations: []
    };
  }

  const hasAnyVerified = bullets.some((b) => b.verification === 'verified');
  const hasAnyPartial = bullets.some((b) => b.verification === 'partial');
  const status = officialSite.status === 'ok' && verifiedSocials.length > 0
    ? 'verified'
    : (hasAnyVerified || hasAnyPartial ? 'partial' : 'unverified');

  return {
    status,
    summary: bullets[0].text,
    bullets: bullets.slice(0, 5),
    verifiedSocials,
    citations: [...new Set(usedCitations)]
  };
}

/**
 * Audit every due-diligence checkpoint and explicitly flag anything that could not be verified.
 */
function buildVerificationReport(evidence, whatTheySell, whoCustomersAre, onlinePresence) {
  const { wikipedia, wikidata, officialSite, googleNews, hackerNews, github, duckduckgo } = evidence.sources;
  const unverifiedPoints = [];
  const verifiedCheckpoints = [];

  // 1. Official website reachability
  if (officialSite.status === 'ok') {
    verifiedCheckpoints.push(`Official website (${officialSite.url}) fetched and parsed live.`);
  } else {
    unverifiedPoints.push({
      field: 'Official Website Content',
      severity: 'high',
      reason: evidence.resolvedUrl
        ? `Domain ${evidence.resolvedUrl} was identified (${evidence.domainSource}) but could not be scraped (${officialSite.error || officialSite.status}).`
        : `No official website domain could be verified for "${evidence.companyName}" from Wikidata, Clearbit, DuckDuckGo, or Wikipedia.`,
      howToVerify: 'Supply the exact company website URL in the domain hint field and re-run, or inspect the site manually in a browser.'
    });
  }

  // 2. Pricing & packaging transparency
  const hasPricingSubpage = (officialSite.subpages || []).some((s) => s.kind === 'pricing' && s.ok);
  const mentionsPricing = /\b(\$\d+|pricing|per month|\/mo|free tier|enterprise plan|subscription)\b/i.test(
    [officialSite.homepage?.description, ...(officialSite.homepage?.paragraphs || [])].filter(Boolean).join(' ')
  );
  if (hasPricingSubpage) {
    verifiedCheckpoints.push('Public pricing/plans page inspected.');
  } else {
    unverifiedPoints.push({
      field: 'Pricing & Unit Economics',
      severity: mentionsPricing ? 'low' : 'medium',
      reason: officialSite.status === 'ok'
        ? 'No dedicated public /pricing or /plans page was detected or accessible from the homepage navigation.'
        : 'Pricing model could not be checked because the official website was not accessible.',
      howToVerify: 'Check whether the business uses custom sales quotes ("Contact Sales"), gated checkout, or third-party marketplaces.'
    });
  }

  // 3. Customer roster & case studies
  const hasCustomerPage = (officialSite.subpages || []).some((s) => s.kind === 'customers' && s.ok);
  if (hasCustomerPage) {
    verifiedCheckpoints.push('Public customers / case-studies page verified.');
  } else {
    unverifiedPoints.push({
      field: 'Named Customers & Case Studies',
      severity: whoCustomersAre.status === 'unverified' ? 'high' : 'medium',
      reason: whoCustomersAre.status === 'unverified'
        ? 'Target customer segments could not be verified from any public source.'
        : 'No dedicated /customers or /case-studies page was accessible; buyer profile is inferred from product copy rather than verified customer lists.',
      howToVerify: 'Review G2/Trustpilot reviews, LinkedIn customer mentions, or press releases announcing client deployments.'
    });
  }

  // 4. Financials, revenue & headcount
  const hasEmployees = Boolean(wikidata.entity?.employees);
  const wikiHasFinancials = /\b(revenue|valuation|employees|million|billion)\b/i.test(wikipedia.match?.extract || '');
  if (hasEmployees || wikiHasFinancials) {
    verifiedCheckpoints.push('Partial scale/headcount context found in open encyclopedic sources.');
  } else {
    unverifiedPoints.push({
      field: 'Revenue, Funding & Exact Headcount',
      severity: 'medium',
      reason: 'Open public APIs (Wikidata P1128 and Wikipedia intro) did not list verified revenue, funding, or employee count.',
      howToVerify: 'Check SEC EDGAR (if public), Crunchbase, PitchBook, or official annual/impact reports.'
    });
  }

  // 5. Social media channel coverage
  const foundPlatforms = new Set((onlinePresence.verifiedSocials || []).map((s) => s.platform));
  const missingKeyChannels = ['LinkedIn', 'X / Twitter'].filter((p) => !foundPlatforms.has(p));
  if (missingKeyChannels.length > 0) {
    unverifiedPoints.push({
      field: `Unverified Social Channels (${missingKeyChannels.join(', ')})`,
      severity: 'low',
      reason: `Official links to ${missingKeyChannels.join(' and ')} were not present in homepage HTML links or Wikidata properties.`,
      howToVerify: 'Search those platforms directly and cross-check that the profile links back to the official domain.'
    });
  } else {
    verifiedCheckpoints.push('Primary social channels (LinkedIn & X / Twitter) verified from official links.');
  }

  // 6. Encyclopedic / press / developer coverage gaps
  if (wikipedia.status !== 'ok') {
    unverifiedPoints.push({
      field: 'Wikipedia / Independent Encyclopedia Entry',
      severity: wikipedia.ambiguityCount > 1 ? 'medium' : 'low',
      reason: wikipedia.ambiguityCount > 1
        ? `Multiple Wikipedia pages matched "${evidence.companyName}" without a single unambiguous company article.`
        : `No Wikipedia company article was found (${wikipedia.error || wikipedia.status}).`,
      howToVerify: 'Confirm founding year, legal entity name, and parent ownership via corporate registries (e.g., OpenCorporates).'
    });
  } else {
    verifiedCheckpoints.push(`Wikipedia article verified (${wikipedia.match.title}).`);
  }

  if (googleNews.status !== 'ok') {
    unverifiedPoints.push({
      field: 'Recent Public Press Coverage',
      severity: 'low',
      reason: `Google News RSS returned no verified recent articles (${googleNews.error || googleNews.status}).`,
      howToVerify: 'Query industry trade publications or the company’s own /blog or /newsroom.'
    });
  }

  if (github.status !== 'ok' && /\b(software|saas|api|developer|ai|tech|cloud|platform)\b/i.test(whatTheySell.summary)) {
    unverifiedPoints.push({
      field: 'GitHub / Open-Source Footprint',
      severity: 'low',
      reason: `No GitHub organization could be unambiguously tied to ${evidence.companyName} (${github.error || github.status}).`,
      howToVerify: 'Check whether engineering repos live under a different org handle or are fully closed-source.'
    });
  }

  // 7. Source fetch errors (if any upstream API errored out)
  const failedSources = Object.values(evidence.sources)
    .filter((s) => s.status === 'failed')
    .map((s) => `${s.source} (${s.error})`);
  if (failedSources.length > 0) {
    unverifiedPoints.push({
      field: 'Upstream Source Connectivity',
      severity: 'medium',
      reason: `One or more public sources failed during retrieval: ${failedSources.join('; ')}.`,
      howToVerify: 'Re-run the brief or inspect the failed source endpoints directly.'
    });
  }

  if (duckduckgo.status === 'ok') verifiedCheckpoints.push('DuckDuckGo Instant Answer queried.');
  if (wikidata.status === 'ok') verifiedCheckpoints.push(`Wikidata entity verified (${wikidata.entity.id}).`);

  return {
    verifiedCount: verifiedCheckpoints.length,
    unverifiedCount: unverifiedPoints.length,
    verifiedCheckpoints,
    unverifiedPoints
  };
}

/**
 * Generate 3 tailored growth ideas grounded in verified findings and explicit research gaps.
 */
function buildGrowthIdeas(evidence, citeIds, whatTheySell, whoCustomersAre, onlinePresence, verification) {
  const name = evidence.companyName;
  const ideas = [];
  const hasPricingGap = verification.unverifiedPoints.some((u) => u.field.includes('Pricing'));
  const hasCustomerGap = verification.unverifiedPoints.some((u) => u.field.includes('Customers'));
  const hasPress = evidence.sources.googleNews.articles.length > 0;
  const hasGitHub = evidence.sources.github.status === 'ok';
  const hasHN = evidence.sources.hackerNews.stories.length > 0;
  const homeCite = citeIds.officialHome || citeIds.wikipedia || citeIds.wikidata || citeIds.duckduckgo;

  // Idea 1: Conversion & Positioning / Proof Loop
  if (hasCustomerGap) {
    ideas.push({
      title: 'Publish Verticalized Customer Proof & Quantified ROI Case Studies',
      rationale: `Public sources confirm ${name}'s positioning${formatCiteTags([homeCite])}, yet no accessible /customers or case-study hub was verified during research. Turning buyer outcomes into searchable proof pages closes trust gaps for prospects evaluating alternatives.`,
      firstStep: 'Ship 3 concise, metric-backed customer stories on /customers targeting your highest-converting segment.',
      citations: [homeCite].filter(Boolean),
      dependsOnUnverified: true,
      unverifiedNote: 'Assumes existing customer deployments can be publicly named or anonymized with metrics.'
    });
  } else {
    const custCite = whoCustomersAre.citations[0] || homeCite;
    ideas.push({
      title: 'Build Self-Serve Segment Landing Pages Around Proven Buyer Use Cases',
      rationale: `${name} already communicates clear buyer segments${formatCiteTags([custCite])}. Dedicated comparison and workflow pages per segment capture high-intent search traffic and shorten sales cycles.`,
      firstStep: 'Create tailored solution pages for the top 2 customer segments with interactive product walkthroughs.',
      citations: [custCite].filter(Boolean),
      dependsOnUnverified: false,
      unverifiedNote: ''
    });
  }

  // Idea 2: Monetization / Packaging or Developer/Community Flywheel
  if (hasPricingGap) {
    ideas.push({
      title: 'Introduce Transparent Starter Packaging & Self-Serve Onboarding',
      rationale: `Public pricing tiers could not be verified on ${name}'s site${formatCiteTags([homeCite])}. Adding clear entry-level packaging, an interactive estimator, or a low-friction trial reduces evaluation drop-off from smaller buyers.`,
      firstStep: 'Publish a transparent /pricing overview with clear tier differentiation alongside enterprise quote paths.',
      citations: [homeCite].filter(Boolean),
      dependsOnUnverified: true,
      unverifiedNote: 'Pricing structure is currently unverified externally; assumes sales-led or custom quoting today.'
    });
  } else if (hasGitHub || hasHN) {
    const devCite = citeIds.github || citeIds.hackerNews[0] || homeCite;
    ideas.push({
      title: 'Convert Technical & Community Mindshare Into Bottom-Up Adoption',
      rationale: `${name} shows measurable developer/community visibility${formatCiteTags([devCite])}. Packaging open-source starter kits, templates, and runnable examples turns organic technical interest into product signups.`,
      firstStep: 'Launch 2-3 one-click starter repositories linked directly from docs and community threads.',
      citations: [devCite].filter(Boolean),
      dependsOnUnverified: false,
      unverifiedNote: ''
    });
  } else {
    const prodCite = whatTheySell.citations[0] || homeCite;
    ideas.push({
      title: 'Launch Interactive Product Diagnostics & Freemium Entry Wedge',
      rationale: `Building on ${name}'s core offering${formatCiteTags([prodCite])}, an un-gated free tool or diagnostic checklist lets prospective buyers experience value before committing to a full purchase.`,
      firstStep: 'Extract one high-frequency workflow from the core product into a free web utility.',
      citations: [prodCite].filter(Boolean),
      dependsOnUnverified: false,
      unverifiedNote: ''
    });
  }

  // Idea 3: Distribution, Press & Channel Expansion
  const missingSocial = verification.unverifiedPoints.find((u) => u.field.includes('Social Channels'));
  if (hasPress && citeIds.news[0]) {
    ideas.push({
      title: 'Syndicate Press Momentum Into Owned Benchmark Reports & Partner Co-Marketing',
      rationale: `${name} already earns external news coverage${formatCiteTags([citeIds.news[0]])}. Pairing press hooks with proprietary quarterly industry benchmarks creates durable backlinks and co-marketing leverage with ecosystem partners.`,
      firstStep: 'Repurpose recent press themes into an annual data benchmark and pitch 3 ecosystem partners for joint webinars.',
      citations: [citeIds.news[0], homeCite].filter(Boolean),
      dependsOnUnverified: false,
      unverifiedNote: ''
    });
  } else if (missingSocial) {
    ideas.push({
      title: 'Close Discoverable Social & Ecosystem Distribution Gaps',
      rationale: `Public verification showed missing or unlinked social profiles (${missingSocial.field})${formatCiteTags(onlinePresence.citations.slice(0, 1))}. Linking verified LinkedIn/X profiles from the homepage and publishing weekly customer/product insights improves organic discoverability and entity trust.`,
      firstStep: 'Audit footer/header social links, add Organization JSON-LD sameAs schema, and run a 2x/week distribution cadence.',
      citations: onlinePresence.citations.slice(0, 1),
      dependsOnUnverified: true,
      unverifiedNote: 'Profiles may exist under alternate handles not linked from the homepage.'
    });
  } else {
    const presenceCite = onlinePresence.citations[0] || homeCite;
    ideas.push({
      title: 'Activate Ecosystem Integrations & Partner Marketplace Listings',
      rationale: `With an established online footprint${formatCiteTags([presenceCite])}, listing integrations in adjacent SaaS/commerce marketplaces unlocks high-intent referral traffic at low marginal CAC.`,
      firstStep: 'Identify top 5 complementary tools used by target customers and ship co-marketed integration guides.',
      citations: [presenceCite].filter(Boolean),
      dependsOnUnverified: false,
      unverifiedNote: ''
    });
  }

  return ideas.slice(0, 3);
}

/**
 * Optional Gemini refinement that preserves citations and unverified points.
 */
async function maybeEnhanceWithGemini(brief, evidence, fetchFn = globalThis.fetch) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'your_gemini_api_key_here') {
    return { brief, engine: 'grounded-deterministic' };
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const prompt = [
    'You are a rigorous business research analyst.',
    'Refine the executive summary and the 3 growth ideas for clarity and crispness using ONLY the verified citations below.',
    'STRICT RULES:',
    '1. Never invent facts, numbers, URLs, or customers not in the provided citations.',
    '2. Keep citation numbers [1], [2], etc. exact and valid.',
    '3. Return strict JSON with shape: { "executiveSummary": string, "growthIdeas": [ { "title": string, "rationale": string, "firstStep": string } ] }',
    '',
    `Company: ${brief.companyName}`,
    `Citations: ${JSON.stringify(brief.citations.map((c) => ({ id: c.id, title: c.title, snippet: c.snippet })))}`,
    `What They Sell: ${JSON.stringify(brief.sections.whatTheySell.bullets)}`,
    `Customers: ${JSON.stringify(brief.sections.whoCustomersAre.bullets)}`,
    `Online Presence: ${JSON.stringify(brief.sections.onlinePresence.bullets)}`,
    `Unverified Points: ${JSON.stringify(brief.verification.unverifiedPoints.map((u) => u.field + ': ' + u.reason))}`
  ].join('\n');

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetchFn(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.2 }
      })
    });
    clearTimeout(timer);
    if (!res.ok) return { brief, engine: 'grounded-deterministic' };

    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return { brief, engine: 'grounded-deterministic' };

    const parsed = JSON.parse(rawText);
    if (typeof parsed.executiveSummary === 'string' && parsed.executiveSummary.trim().length > 25) {
      brief.executiveSummary = parsed.executiveSummary.trim();
    }
    if (Array.isArray(parsed.growthIdeas) && parsed.growthIdeas.length === 3) {
      brief.growthIdeas = brief.growthIdeas.map((orig, idx) => ({
        ...orig,
        title: parsed.growthIdeas[idx]?.title || orig.title,
        rationale: parsed.growthIdeas[idx]?.rationale || orig.rationale,
        firstStep: parsed.growthIdeas[idx]?.firstStep || orig.firstStep
      }));
    }
    return { brief, engine: 'gemini-grounded' };
  } catch {
    return { brief, engine: 'grounded-deterministic' };
  }
}

/**
 * Format a completed brief object into a clean 1-page Markdown document.
 */
function formatBriefAsMarkdown(brief) {
  const lines = [];
  lines.push(`# Business Research Brief: ${brief.companyName}`);
  lines.push(`*Generated ${new Date(brief.generatedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })} · Domain: ${brief.resolvedUrl || 'Unverified'} · Engine: ${brief.engine}*`);
  lines.push('');
  lines.push(`> **Executive Summary:** ${brief.executiveSummary}`);
  lines.push('');

  const addSection = (title, section) => {
    lines.push(`## ${title} (${section.status.toUpperCase()})`);
    for (const b of section.bullets) {
      const tag = b.verification === 'unverified' ? ' [UNVERIFIED]' : '';
      lines.push(`- ${b.text} ${formatCiteTags(b.citations)}${tag}`.trim());
    }
    lines.push('');
  };

  addSection('1. What They Sell', brief.sections.whatTheySell);
  addSection('2. Who Their Customers Are', brief.sections.whoCustomersAre);
  addSection('3. Online Presence', brief.sections.onlinePresence);

  lines.push('## 4. Three Growth Ideas');
  brief.growthIdeas.forEach((idea, i) => {
    const gapFlag = idea.dependsOnUnverified ? ` *(Note: ${idea.unverifiedNote})*` : '';
    lines.push(`${i + 1}. **${idea.title}** — ${idea.rationale} ${formatCiteTags(idea.citations)} First step: ${idea.firstStep}${gapFlag}`);
  });
  lines.push('');

  lines.push(`## 5. Unverified Points & Research Gaps (${brief.verification.unverifiedCount})`);
  if (brief.verification.unverifiedPoints.length === 0) {
    lines.push('- All checked research dimensions were verified.');
  } else {
    for (const u of brief.verification.unverifiedPoints) {
      lines.push(`- **[${u.severity.toUpperCase()}] ${u.field}:** ${u.reason} *Next check:* ${u.howToVerify}`);
    }
  }
  lines.push('');

  lines.push('## 6. Citations');
  if (brief.citations.length === 0) {
    lines.push('- No public citations could be verified.');
  } else {
    for (const c of brief.citations) {
      lines.push(`[${c.id}] **${c.title}** (${c.publisher}) — ${c.url}`);
    }
  }

  return lines.join('\n');
}

/**
 * Execute the full research agent pipeline for a company name.
 */
async function runResearchAgent({ companyName, websiteHint = '', fetchFn = globalThis.fetch } = {}) {
  const trimmedName = String(companyName || '').trim();
  if (!trimmedName) {
    throw new Error('Company name is required.');
  }

  const evidence = await gatherPublicEvidence(trimmedName, { websiteHint, fetchFn });
  const citations = new CitationBook(evidence.retrievedAt);

  const citeIds = {
    officialHome: null,
    subpages: {},
    wikipedia: null,
    wikidata: null,
    duckduckgo: null,
    clearbit: null,
    github: null,
    news: [],
    hackerNews: []
  };

  const { officialSite, wikipedia, wikidata, duckduckgo, clearbit, googleNews, hackerNews, github } = evidence.sources;

  if (officialSite.status === 'ok' && officialSite.homepage) {
    citeIds.officialHome = citations.add({
      url: officialSite.url,
      title: officialSite.homepage.title || `${trimmedName} Official Website`,
      sourceType: 'Official Website',
      publisher: evidence.websiteRoot || 'Official Site',
      snippet: officialSite.homepage.description || officialSite.homepage.paragraphs[0] || officialSite.homepage.headings[0]
    });
    for (const sub of officialSite.subpages) {
      if (sub.ok) {
        citeIds.subpages[sub.url] = citations.add({
          url: sub.url,
          title: sub.title || `${trimmedName} — /${sub.kind}`,
          sourceType: `Official /${sub.kind}`,
          publisher: evidence.websiteRoot || 'Official Site',
          snippet: sub.description || sub.paragraphs[0] || sub.headings[0]
        });
      }
    }
  }

  if (wikipedia.match?.url) {
    citeIds.wikipedia = citations.add({
      url: wikipedia.match.url,
      title: `${wikipedia.match.title} — Wikipedia`,
      sourceType: 'Encyclopedia',
      publisher: 'Wikipedia',
      snippet: firstSentences(wikipedia.match.extract, 2, 200) || wikipedia.match.description
    });
  }

  if (wikidata.entity?.url) {
    citeIds.wikidata = citations.add({
      url: wikidata.entity.url,
      title: `${wikidata.entity.label} (${wikidata.entity.id}) — Wikidata`,
      sourceType: 'Knowledge Graph',
      publisher: 'Wikidata',
      snippet: wikidata.entity.description || `Structured entity record for ${wikidata.entity.label}`
    });
  }

  if (duckduckgo.status === 'ok' && (duckduckgo.abstractUrl || duckduckgo.officialUrl)) {
    citeIds.duckduckgo = citations.add({
      url: duckduckgo.abstractUrl || duckduckgo.officialUrl,
      title: `${trimmedName} (${duckduckgo.abstractSource || 'DuckDuckGo Instant Answer'})`,
      sourceType: 'Search Summary',
      publisher: duckduckgo.abstractSource || 'DuckDuckGo',
      snippet: duckduckgo.abstract || `Official URL pointer: ${duckduckgo.officialUrl}`
    });
  }

  if (clearbit.status === 'ok' && clearbit.url) {
    citeIds.clearbit = citations.add({
      url: clearbit.url,
      title: `${clearbit.name || trimmedName} (${clearbit.domain})`,
      sourceType: 'Company Directory',
      publisher: 'Clearbit Directory',
      snippet: `Resolved domain ${clearbit.domain} for ${clearbit.name || trimmedName}.`
    });
  }

  if (github.status === 'ok' && github.org) {
    citeIds.github = citations.add({
      url: github.org.url,
      title: `${github.org.name} (@${github.org.login}) — GitHub`,
      sourceType: 'Developer Platform',
      publisher: 'GitHub',
      snippet: `${github.org.publicRepos} public repos, ${github.org.followers} followers. ${github.org.description}`.trim()
    });
  }

  for (const art of (googleNews.articles || []).slice(0, 3)) {
    const id = citations.add({
      url: art.link,
      title: art.title,
      sourceType: 'Press Coverage',
      publisher: art.source || 'Google News',
      snippet: `${art.title}${art.pubDate ? ` (${art.pubDate})` : ''}`
    });
    if (id) citeIds.news.push(id);
  }

  for (const st of (hackerNews.stories || []).slice(0, 2)) {
    const id = citations.add({
      url: st.hnLink,
      title: `${st.title} — Hacker News`,
      sourceType: 'Community Discussion',
      publisher: 'Hacker News',
      snippet: `${st.points} points, ${st.numComments} comments.`
    });
    if (id) citeIds.hackerNews.push(id);
  }

  const corpusText = collectCorpusText(evidence);
  const whatTheySell = buildWhatTheySell(evidence, citeIds);
  const whoCustomersAre = buildWhoCustomersAre(evidence, citeIds, corpusText);
  const onlinePresence = buildOnlinePresence(evidence, citeIds);
  const verification = buildVerificationReport(evidence, whatTheySell, whoCustomersAre, onlinePresence);
  const growthIdeas = buildGrowthIdeas(evidence, citeIds, whatTheySell, whoCustomersAre, onlinePresence, verification);

  const primaryFact = whatTheySell.status !== 'unverified'
    ? whatTheySell.summary.replace(/^Primary positioning \([^)]+\):\s*/i, '')
    : `${trimmedName} had limited verifiable public data across queried registries.`;

  const executiveSummary = `${primaryFact} ${verification.verifiedCount} verification checks passed and ${verification.unverifiedCount} unverified point(s) were flagged across ${citations.list().length} public citation(s).`;

  const sourceTrace = Object.values(evidence.sources).map((s) => ({
    source: s.source,
    status: s.status,
    latencyMs: s.latencyMs,
    error: s.error || null,
    url: s.url || s.queryUrl || ''
  }));

  const brief = {
    id: `brief_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    companyName: trimmedName,
    resolvedUrl: evidence.resolvedUrl,
    domainSource: evidence.domainSource,
    generatedAt: evidence.retrievedAt,
    engine: 'grounded-deterministic',
    executiveSummary,
    metadata: {
      foundedYear: wikidata.entity?.foundedYear || '',
      headquarters: wikidata.entity?.headquarters || [],
      industries: wikidata.entity?.industries || [],
      employees: wikidata.entity?.employees || ''
    },
    sections: {
      whatTheySell,
      whoCustomersAre,
      onlinePresence
    },
    growthIdeas,
    verification,
    citations: citations.list(),
    sourceTrace
  };

  const enhanced = await maybeEnhanceWithGemini(brief, evidence, fetchFn);
  enhanced.brief.engine = enhanced.engine;
  enhanced.brief.markdown = formatBriefAsMarkdown(enhanced.brief);

  return enhanced.brief;
}

module.exports = {
  CitationBook,
  runResearchAgent,
  formatBriefAsMarkdown
};
