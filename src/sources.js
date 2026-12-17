'use strict';

const {
  stripTags,
  extractMetaTags,
  extractJsonLd,
  extractLinks,
  extractContentSnippets,
  parseRssItems
} = require('./htmlExtractor');

const DEFAULT_HEADERS = {
  'User-Agent': 'BusinessResearchAgent/1.0 (+https://localhost; public-source-verifier)',
  'Accept-Language': 'en-US,en;q=0.9'
};

function normalizeUrl(raw) {
  if (!raw) return '';
  let trimmed = String(raw).trim();
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `https://${trimmed}`;
  }
  try {
    const u = new URL(trimmed);
    if (!['http:', 'https:'].includes(u.protocol)) return '';
    return u.toString();
  } catch {
    return '';
  }
}

function getHostnameRoot(urlStr) {
  try {
    return new URL(urlStr).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * Fetch a URL with timeout and normalized error reporting.
 */
async function fetchWithTimeout(url, { timeoutMs = 7000, accept = '*/*', fetchFn = globalThis.fetch } = {}) {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchFn(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        ...DEFAULT_HEADERS,
        Accept: accept
      }
    });
    const text = await res.text();
    const latencyMs = Date.now() - startedAt;
    const contentType = res.headers?.get ? (res.headers.get('content-type') || '') : '';
    return {
      ok: res.ok,
      status: res.status,
      finalUrl: res.url || url,
      contentType,
      text,
      error: res.ok ? null : `HTTP ${res.status}`,
      latencyMs
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const isAbort = err && (err.name === 'AbortError' || /abort/i.test(err.message));
    return {
      ok: false,
      status: 0,
      finalUrl: url,
      contentType: '',
      text: '',
      error: isAbort ? `Timeout after ${timeoutMs}ms` : (err?.message || 'Network request failed'),
      latencyMs
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonSafe(url, opts = {}) {
  const res = await fetchWithTimeout(url, {
    ...opts,
    accept: 'application/json, text/plain;q=0.9, */*;q=0.8'
  });
  if (!res.ok) return { ...res, data: null };
  try {
    return { ...res, data: JSON.parse(res.text) };
  } catch {
    return { ...res, ok: false, data: null, error: 'Invalid JSON response' };
  }
}

function scoreWikiCandidate(item, companyName) {
  const title = (item.title || '').toLowerCase();
  const snippet = stripTags(item.snippet || '').toLowerCase();
  const needle = companyName.toLowerCase().trim();
  let score = 0;

  if (title === needle) score += 50;
  else if (title.startsWith(needle)) score += 30;
  else if (title.includes(needle)) score += 15;

  if (/\b(company|corporation|inc\.|llc|software|platform|brand|retailer|startup|manufacturer|provider|fintech|saas|services|business)\b/.test(snippet)) {
    score += 25;
  }
  if (/\b(disambiguation|album|film|song|novel|episode|mythology|river|village)\b/.test(title + ' ' + snippet)) {
    score -= 35;
  }
  return score;
}

/**
 * Search Wikipedia and pull structured intro extract + official external links.
 */
async function searchWikipedia(companyName, fetchFn = globalThis.fetch) {
  const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(companyName)}&srlimit=5&format=json&origin=*`;
  const searchRes = await fetchJsonSafe(searchUrl, { fetchFn });

  if (!searchRes.ok || !searchRes.data?.query?.search?.length) {
    return {
      source: 'Wikipedia',
      status: searchRes.ok ? 'no_results' : 'failed',
      error: searchRes.error || 'No Wikipedia article matched',
      latencyMs: searchRes.latencyMs,
      queryUrl: searchUrl,
      match: null,
      ambiguityCount: 0
    };
  }

  const candidates = searchRes.data.query.search
    .map((item) => ({ item, score: scoreWikiCandidate(item, companyName) }))
    .sort((a, b) => b.score - a.score);

  const best = candidates[0];
  if (!best || best.score < 10) {
    return {
      source: 'Wikipedia',
      status: 'no_confident_match',
      error: 'Wikipedia results were ambiguous or unrelated to a business entity',
      latencyMs: searchRes.latencyMs,
      queryUrl: searchUrl,
      match: null,
      ambiguityCount: candidates.length
    };
  }

  const pageTitle = best.item.title;
  const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(pageTitle.replace(/ /g, '_'))}`;
  const extractUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts|extlinks&exintro=1&explaintext=1&ellimit=15&titles=${encodeURIComponent(pageTitle)}&format=json&origin=*`;

  const [summaryRes, extractRes] = await Promise.all([
    fetchJsonSafe(summaryUrl, { fetchFn }),
    fetchJsonSafe(extractUrl, { fetchFn })
  ]);

  const pageObj = extractRes.data?.query?.pages
    ? Object.values(extractRes.data.query.pages)[0]
    : null;

  const extractText = (pageObj?.extract || summaryRes.data?.extract || '').trim();
  const pageUrl = summaryRes.data?.content_urls?.desktop?.page
    || `https://en.wikipedia.org/wiki/${encodeURIComponent(pageTitle.replace(/ /g, '_'))}`;

  const extlinks = Array.isArray(pageObj?.extlinks)
    ? pageObj.extlinks.map((e) => e['*']).filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u))
    : [];

  return {
    source: 'Wikipedia',
    status: extractText ? 'ok' : 'partial',
    error: null,
    latencyMs: searchRes.latencyMs + Math.max(summaryRes.latencyMs, extractRes.latencyMs),
    queryUrl: pageUrl,
    ambiguityCount: candidates.filter((c) => c.score >= 15).length,
    match: {
      title: pageTitle,
      description: summaryRes.data?.description || '',
      extract: extractText,
      url: pageUrl,
      extlinks
    }
  };
}

const WIKIDATA_SOCIAL_PROPS = [
  { prop: 'P2002', platform: 'X / Twitter', buildUrl: (v) => `https://x.com/${v}` },
  { prop: 'P4264', platform: 'LinkedIn', buildUrl: (v) => `https://www.linkedin.com/company/${v}` },
  { prop: 'P2037', platform: 'GitHub', buildUrl: (v) => `https://github.com/${v}` },
  { prop: 'P2003', platform: 'Instagram', buildUrl: (v) => `https://www.instagram.com/${v}` },
  { prop: 'P2397', platform: 'YouTube', buildUrl: (v) => `https://www.youtube.com/channel/${v}` }
];

function getClaimStrings(claims, prop) {
  const list = claims?.[prop];
  if (!Array.isArray(list)) return [];
  return list
    .map((c) => c?.mainsnak?.datavalue?.value)
    .filter((v) => typeof v === 'string' && v.trim().length > 0);
}

function getClaimEntityIds(claims, prop) {
  const list = claims?.[prop];
  if (!Array.isArray(list)) return [];
  return list
    .map((c) => c?.mainsnak?.datavalue?.value?.id)
    .filter((id) => typeof id === 'string');
}

/**
 * Search Wikidata for structured corporate attributes (official URL, HQ, industry, products, social handles).
 */
async function searchWikidata(companyName, fetchFn = globalThis.fetch) {
  const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(companyName)}&language=en&limit=4&format=json&origin=*`;
  const searchRes = await fetchJsonSafe(searchUrl, { fetchFn });

  if (!searchRes.ok || !searchRes.data?.search?.length) {
    return {
      source: 'Wikidata',
      status: searchRes.ok ? 'no_results' : 'failed',
      error: searchRes.error || 'No Wikidata entity matched',
      latencyMs: searchRes.latencyMs,
      queryUrl: searchUrl,
      entity: null
    };
  }

  const best = searchRes.data.search.find((entry) =>
    /\b(company|business|enterprise|software|platform|corporation|brand|organization|retailer|fintech|bank)\b/i.test(entry.description || '')
  ) || searchRes.data.search[0];

  const entityUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(best.id)}&props=claims|descriptions|labels&languages=en&format=json&origin=*`;
  const entityRes = await fetchJsonSafe(entityUrl, { fetchFn });
  const entity = entityRes.data?.entities?.[best.id];
  if (!entity) {
    return {
      source: 'Wikidata',
      status: 'failed',
      error: entityRes.error || 'Could not load Wikidata entity details',
      latencyMs: searchRes.latencyMs + entityRes.latencyMs,
      queryUrl: entityUrl,
      entity: null
    };
  }

  const claims = entity.claims || {};
  const officialWebsite = getClaimStrings(claims, 'P856')[0] || '';
  const inceptionRaw = claims.P571?.[0]?.mainsnak?.datavalue?.value?.time || '';
  const foundedYear = inceptionRaw.match(/\+?(\d{4})/)?.[1] || '';
  const employeesAmount = claims.P1128?.[0]?.mainsnak?.datavalue?.value?.amount || '';
  const employees = employeesAmount ? employeesAmount.replace(/^\+/, '') : '';

  const industryIds = getClaimEntityIds(claims, 'P452').slice(0, 3);
  const hqIds = getClaimEntityIds(claims, 'P159').slice(0, 2);
  const productIds = getClaimEntityIds(claims, 'P1056').slice(0, 4);
  const allResolveIds = [...new Set([...industryIds, ...hqIds, ...productIds])];

  let labelMap = {};
  if (allResolveIds.length > 0) {
    const labelsUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(allResolveIds.join('|'))}&props=labels&languages=en&format=json&origin=*`;
    const labelsRes = await fetchJsonSafe(labelsUrl, { fetchFn });
    const resolvedEntities = labelsRes.data?.entities || {};
    for (const id of allResolveIds) {
      const lbl = resolvedEntities[id]?.labels?.en?.value;
      if (lbl) labelMap[id] = lbl;
    }
  }

  const socialLinks = [];
  for (const spec of WIKIDATA_SOCIAL_PROPS) {
    const handle = getClaimStrings(claims, spec.prop)[0];
    if (handle) {
      socialLinks.push({ platform: spec.platform, url: spec.buildUrl(handle), handle });
    }
  }

  return {
    source: 'Wikidata',
    status: 'ok',
    error: null,
    latencyMs: searchRes.latencyMs + entityRes.latencyMs,
    queryUrl: `https://www.wikidata.org/wiki/${best.id}`,
    entity: {
      id: best.id,
      label: entity.labels?.en?.value || best.label || companyName,
      description: entity.descriptions?.en?.value || best.description || '',
      officialWebsite: normalizeUrl(officialWebsite),
      foundedYear,
      employees,
      industries: industryIds.map((id) => labelMap[id]).filter(Boolean),
      headquarters: hqIds.map((id) => labelMap[id]).filter(Boolean),
      products: productIds.map((id) => labelMap[id]).filter(Boolean),
      socialLinks,
      url: `https://www.wikidata.org/wiki/${best.id}`
    }
  };
}

/**
 * Query DuckDuckGo Instant Answer and Clearbit Autocomplete for domain & summary clues.
 */
async function queryDiscoveryApis(companyName, fetchFn = globalThis.fetch) {
  const ddgUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(companyName)}&format=json&no_html=1&skip_disambig=1`;
  const clearbitUrl = `https://autocomplete.clearbit.com/v1/companies/suggest?query=${encodeURIComponent(companyName)}`;

  const [ddgRes, clearbitRes] = await Promise.all([
    fetchJsonSafe(ddgUrl, { fetchFn, timeoutMs: 5500 }),
    fetchJsonSafe(clearbitUrl, { fetchFn, timeoutMs: 5000 })
  ]);

  let ddgOfficialUrl = '';
  if (ddgRes.ok && ddgRes.data) {
    const results = Array.isArray(ddgRes.data.Results) ? ddgRes.data.Results : [];
    const officialResult = results.find((r) => /official/i.test(r.Text || '') && r.FirstURL);
    if (officialResult) ddgOfficialUrl = normalizeUrl(officialResult.FirstURL);
    else if (ddgRes.data.AbstractURL && !/wikipedia\.org/i.test(ddgRes.data.AbstractURL)) {
      ddgOfficialUrl = normalizeUrl(ddgRes.data.AbstractURL);
    }
  }

  let clearbitMatch = null;
  if (clearbitRes.ok && Array.isArray(clearbitRes.data) && clearbitRes.data.length > 0) {
    const needle = companyName.toLowerCase().trim();
    clearbitMatch = clearbitRes.data.find((c) => (c.name || '').toLowerCase() === needle)
      || clearbitRes.data[0];
  }

  return {
    duckduckgo: {
      source: 'DuckDuckGo Instant Answer',
      status: ddgRes.ok && (ddgRes.data?.AbstractText || ddgOfficialUrl) ? 'ok' : (ddgRes.ok ? 'no_results' : 'failed'),
      error: ddgRes.error,
      latencyMs: ddgRes.latencyMs,
      queryUrl: ddgUrl,
      abstract: ddgRes.data?.AbstractText || '',
      abstractSource: ddgRes.data?.AbstractSource || '',
      abstractUrl: ddgRes.data?.AbstractURL || '',
      officialUrl: ddgOfficialUrl
    },
    clearbit: {
      source: 'Clearbit Company Directory',
      status: clearbitMatch ? 'ok' : (clearbitRes.ok ? 'no_results' : 'failed'),
      error: clearbitRes.error,
      latencyMs: clearbitRes.latencyMs,
      queryUrl: clearbitUrl,
      name: clearbitMatch?.name || '',
      domain: clearbitMatch?.domain || '',
      url: clearbitMatch?.domain ? normalizeUrl(clearbitMatch.domain) : ''
    }
  };
}

/**
 * Inspect the company's official homepage and up to 2 high-value subpages (pricing/products/customers/about).
 */
async function inspectOfficialWebsite(officialUrl, fetchFn = globalThis.fetch) {
  if (!officialUrl) {
    return {
      source: 'Official Website',
      status: 'not_found',
      error: 'No verified official website URL could be discovered from public directories',
      latencyMs: 0,
      url: '',
      homepage: null,
      subpages: [],
      socialLinks: [],
      jsonLd: []
    };
  }

  const homeRes = await fetchWithTimeout(officialUrl, {
    fetchFn,
    timeoutMs: 7500,
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
  });

  if (!homeRes.ok) {
    return {
      source: 'Official Website',
      status: 'blocked_or_unreachable',
      error: homeRes.error || 'Could not retrieve homepage HTML',
      latencyMs: homeRes.latencyMs,
      url: officialUrl,
      homepage: null,
      subpages: [],
      socialLinks: [],
      jsonLd: []
    };
  }

  const meta = extractMetaTags(homeRes.text);
  const jsonLd = extractJsonLd(homeRes.text);
  const { headings, paragraphs } = extractContentSnippets(homeRes.text);
  const { socialLinks, subpages: discoveredSubpages } = extractLinks(homeRes.text, homeRes.finalUrl);

  // Inspect up to 2 highest-priority subpages (pricing, customers, products, about)
  const priorityOrder = ['pricing', 'customers', 'products', 'about'];
  const subpagesToFetch = [...discoveredSubpages]
    .sort((a, b) => priorityOrder.indexOf(a.kind) - priorityOrder.indexOf(b.kind))
    .slice(0, 2);

  const subpageResults = await Promise.all(
    subpagesToFetch.map(async (sub) => {
      const res = await fetchWithTimeout(sub.url, {
        fetchFn,
        timeoutMs: 5500,
        accept: 'text/html,application/xhtml+xml'
      });
      if (!res.ok) {
        return { kind: sub.kind, url: sub.url, ok: false, error: res.error, headings: [], paragraphs: [], description: '' };
      }
      const subMeta = extractMetaTags(res.text);
      const subContent = extractContentSnippets(res.text, 4);
      return {
        kind: sub.kind,
        url: res.finalUrl || sub.url,
        ok: true,
        error: null,
        title: subMeta.title,
        description: subMeta.description || subMeta.ogDescription,
        headings: subContent.headings,
        paragraphs: subContent.paragraphs
      };
    })
  );

  return {
    source: 'Official Website',
    status: 'ok',
    error: null,
    latencyMs: homeRes.latencyMs,
    url: homeRes.finalUrl || officialUrl,
    homepage: {
      url: homeRes.finalUrl || officialUrl,
      title: meta.title || meta.ogTitle,
      description: meta.description || meta.ogDescription,
      siteName: meta.siteName,
      headings,
      paragraphs
    },
    subpages: subpageResults,
    socialLinks,
    jsonLd
  };
}

/**
 * Search Google News RSS for recent public press articles on the company.
 */
async function searchGoogleNews(companyName, fetchFn = globalThis.fetch) {
  const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(`"${companyName}"`)}&hl=en-US&gl=US&ceid=US:en`;
  const res = await fetchWithTimeout(rssUrl, {
    fetchFn,
    timeoutMs: 6500,
    accept: 'application/rss+xml, application/xml, text/xml'
  });

  if (!res.ok) {
    return {
      source: 'Google News RSS',
      status: 'failed',
      error: res.error,
      latencyMs: res.latencyMs,
      queryUrl: rssUrl,
      articles: []
    };
  }

  const articles = parseRssItems(res.text, 5);
  return {
    source: 'Google News RSS',
    status: articles.length ? 'ok' : 'no_results',
    error: articles.length ? null : 'No recent press articles returned for exact query',
    latencyMs: res.latencyMs,
    queryUrl: rssUrl,
    articles
  };
}

/**
 * Search Hacker News public stories for launches, discussions, and developer footprint.
 */
async function searchHackerNews(companyName, fetchFn = globalThis.fetch) {
  const hnUrl = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(companyName)}&tags=story&hitsPerPage=5`;
  const res = await fetchJsonSafe(hnUrl, { fetchFn, timeoutMs: 5500 });

  if (!res.ok || !Array.isArray(res.data?.hits)) {
    return {
      source: 'Hacker News',
      status: 'failed',
      error: res.error || 'Hacker News search unavailable',
      latencyMs: res.latencyMs,
      queryUrl: hnUrl,
      stories: []
    };
  }

  const needle = companyName.toLowerCase().trim();
  const stories = res.data.hits
    .filter((h) => (h.title || '').toLowerCase().includes(needle) || (h.url || '').toLowerCase().includes(needle.replace(/\s+/g, '')))
    .slice(0, 4)
    .map((h) => ({
      title: h.title,
      url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
      hnLink: `https://news.ycombinator.com/item?id=${h.objectID}`,
      points: h.points || 0,
      numComments: h.num_comments || 0,
      createdAt: h.created_at
    }));

  return {
    source: 'Hacker News',
    status: stories.length ? 'ok' : 'no_results',
    error: stories.length ? null : 'No matching stories found on Hacker News',
    latencyMs: res.latencyMs,
    queryUrl: hnUrl,
    stories
  };
}

/**
 * Search GitHub public organizations for open-source / engineering presence.
 */
async function searchGitHubOrg(companyName, websiteRoot, fetchFn = globalThis.fetch) {
  const ghSearchUrl = `https://api.github.com/search/users?q=${encodeURIComponent(companyName)}+type:org&per_page=3`;
  const searchRes = await fetchJsonSafe(ghSearchUrl, { fetchFn, timeoutMs: 5500 });

  if (!searchRes.ok || !searchRes.data?.items?.length) {
    return {
      source: 'GitHub',
      status: searchRes.ok ? 'no_results' : 'failed',
      error: searchRes.error || 'No GitHub organization found',
      latencyMs: searchRes.latencyMs,
      queryUrl: ghSearchUrl,
      org: null
    };
  }

  const topLogin = searchRes.data.items[0].login;
  const orgUrl = `https://api.github.com/orgs/${encodeURIComponent(topLogin)}`;
  const orgRes = await fetchJsonSafe(orgUrl, { fetchFn, timeoutMs: 5000 });
  if (!orgRes.ok || !orgRes.data) {
    return {
      source: 'GitHub',
      status: 'no_results',
      error: orgRes.error || 'Could not verify GitHub organization profile',
      latencyMs: searchRes.latencyMs + orgRes.latencyMs,
      queryUrl: ghSearchUrl,
      org: null
    };
  }

  const org = orgRes.data;
  const orgBlogRoot = getHostnameRoot(normalizeUrl(org.blog));
  const orgNameLower = (org.name || org.login || '').toLowerCase();
  const needle = companyName.toLowerCase().trim();
  const domainMatches = websiteRoot && orgBlogRoot && (orgBlogRoot === websiteRoot || orgBlogRoot.endsWith(`.${websiteRoot}`));
  const nameMatches = orgNameLower === needle || (org.login || '').toLowerCase() === needle.replace(/\s+/g, '');

  if (!domainMatches && !nameMatches) {
    return {
      source: 'GitHub',
      status: 'no_confident_match',
      error: 'GitHub org match could not be tied unambiguously to the company domain or exact name',
      latencyMs: searchRes.latencyMs + orgRes.latencyMs,
      queryUrl: ghSearchUrl,
      org: null
    };
  }

  return {
    source: 'GitHub',
    status: 'ok',
    error: null,
    latencyMs: searchRes.latencyMs + orgRes.latencyMs,
    queryUrl: org.html_url,
    org: {
      login: org.login,
      name: org.name || org.login,
      description: org.description || '',
      publicRepos: org.public_repos ?? 0,
      followers: org.followers ?? 0,
      blog: normalizeUrl(org.blog),
      url: org.html_url
    }
  };
}

/**
 * Orchestrate multi-source public research for a company name.
 */
async function gatherPublicEvidence(companyName, { websiteHint = '', fetchFn = globalThis.fetch } = {}) {
  const cleanName = String(companyName || '').trim();
  const normalizedHint = normalizeUrl(websiteHint);

  // Wave 1: Parallel public directory, knowledge graph, search & press queries
  const [wikipedia, wikidata, discovery, googleNews, hackerNews] = await Promise.all([
    searchWikipedia(cleanName, fetchFn),
    searchWikidata(cleanName, fetchFn),
    queryDiscoveryApis(cleanName, fetchFn),
    searchGoogleNews(cleanName, fetchFn),
    searchHackerNews(cleanName, fetchFn)
  ]);

  // Resolve highest-confidence official website URL
  let domainSource = '';
  let resolvedUrl = '';
  if (normalizedHint) {
    resolvedUrl = normalizedHint;
    domainSource = 'User-provided URL';
  } else if (wikidata.entity?.officialWebsite) {
    resolvedUrl = wikidata.entity.officialWebsite;
    domainSource = 'Wikidata (P856)';
  } else if (discovery.clearbit.url) {
    resolvedUrl = discovery.clearbit.url;
    domainSource = 'Clearbit Company Directory';
  } else if (discovery.duckduckgo.officialUrl) {
    resolvedUrl = discovery.duckduckgo.officialUrl;
    domainSource = 'DuckDuckGo Instant Answer';
  } else if (wikipedia.match?.extlinks?.length) {
    const candidate = wikipedia.match.extlinks.find((u) => !/(wikipedia|wikimedia|wikidata|archive\.org|youtube|twitter|facebook|linkedin)/i.test(u));
    if (candidate) {
      resolvedUrl = normalizeUrl(candidate);
      domainSource = 'Wikipedia External Links';
    }
  }

  const websiteRoot = getHostnameRoot(resolvedUrl);

  // Wave 2: Inspect official website + subpages & verify GitHub presence against domain/name
  const [officialSite, github] = await Promise.all([
    inspectOfficialWebsite(resolvedUrl, fetchFn),
    searchGitHubOrg(cleanName, websiteRoot, fetchFn)
  ]);

  return {
    companyName: cleanName,
    retrievedAt: new Date().toISOString(),
    resolvedUrl,
    domainSource,
    websiteRoot,
    sources: {
      wikipedia,
      wikidata,
      duckduckgo: discovery.duckduckgo,
      clearbit: discovery.clearbit,
      officialSite,
      googleNews,
      hackerNews,
      github
    }
  };
}

module.exports = {
  normalizeUrl,
  getHostnameRoot,
  fetchWithTimeout,
  searchWikipedia,
  searchWikidata,
  queryDiscoveryApis,
  inspectOfficialWebsite,
  searchGoogleNews,
  searchHackerNews,
  searchGitHubOrg,
  gatherPublicEvidence
};
