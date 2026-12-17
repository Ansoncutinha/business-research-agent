'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  decodeHtmlEntities,
  extractMetaTags,
  extractJsonLd,
  extractLinks,
  parseRssItems
} = require('../src/htmlExtractor');
const { runResearchAgent, formatBriefAsMarkdown } = require('../src/briefAgent');
const { createStorage } = require('../src/storage');
const { createAppServer } = require('../src/server');

function makeResponse({ ok = true, status = 200, url = 'https://example.com', contentType = 'text/html', body = '' }) {
  return {
    ok,
    status,
    url,
    headers: {
      get: (name) => (name.toLowerCase() === 'content-type' ? contentType : null)
    },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
  };
}

function createRichMockFetch() {
  return async (url) => {
    const u = String(url);

    if (u.includes('en.wikipedia.org/w/api.php') && u.includes('list=search')) {
      return makeResponse({
        contentType: 'application/json',
        body: {
          query: {
            search: [
              {
                title: 'Acme Cloud',
                snippet: 'Acme Cloud is a software company providing payment and billing APIs for businesses.'
              }
            ]
          }
        }
      });
    }

    if (u.includes('en.wikipedia.org/api/rest_v1/page/summary')) {
      return makeResponse({
        contentType: 'application/json',
        body: {
          title: 'Acme Cloud',
          description: 'American software company',
          extract: 'Acme Cloud is a software company that builds billing and payment infrastructure for online businesses and developers.',
          content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Acme_Cloud' } }
        }
      });
    }

    if (u.includes('en.wikipedia.org/w/api.php') && u.includes('prop=extracts')) {
      return makeResponse({
        contentType: 'application/json',
        body: {
          query: {
            pages: {
              '123': {
                extract: 'Acme Cloud is a software company that builds billing and payment infrastructure for online businesses and developers. Founded in 2018, it serves startups and global enterprises.',
                extlinks: [{ '*': 'https://acmecloud.example.com' }]
              }
            }
          }
        }
      });
    }

    if (u.includes('wikidata.org') && u.includes('wbsearchentities')) {
      return makeResponse({
        contentType: 'application/json',
        body: {
          search: [{ id: 'Q999', label: 'Acme Cloud', description: 'software company' }]
        }
      });
    }

    if (u.includes('wikidata.org') && u.includes('ids=Q999')) {
      return makeResponse({
        contentType: 'application/json',
        body: {
          entities: {
            Q999: {
              labels: { en: { value: 'Acme Cloud' } },
              descriptions: { en: { value: 'B2B billing software company' } },
              claims: {
                P856: [{ mainsnak: { datavalue: { value: 'https://acmecloud.example.com' } } }],
                P571: [{ mainsnak: { datavalue: { value: { time: '+2018-01-01T00:00:00Z' } } } }],
                P452: [{ mainsnak: { datavalue: { value: { id: 'Q111' } } } }],
                P159: [{ mainsnak: { datavalue: { value: { id: 'Q222' } } } }],
                P1056: [{ mainsnak: { datavalue: { value: { id: 'Q333' } } } }],
                P2002: [{ mainsnak: { datavalue: { value: 'acmecloud' } } }],
                P4264: [{ mainsnak: { datavalue: { value: 'acme-cloud' } } }]
              }
            }
          }
        }
      });
    }

    if (u.includes('wikidata.org') && u.includes('Q111')) {
      return makeResponse({
        contentType: 'application/json',
        body: {
          entities: {
            Q111: { labels: { en: { value: 'Financial technology' } } },
            Q222: { labels: { en: { value: 'San Francisco' } } },
            Q333: { labels: { en: { value: 'Billing API' } } }
          }
        }
      });
    }

    if (u.includes('api.duckduckgo.com')) {
      return makeResponse({
        contentType: 'application/json',
        body: {
          AbstractText: 'Acme Cloud offers developer-first subscription billing tools.',
          AbstractSource: 'Wikipedia',
          AbstractURL: 'https://en.wikipedia.org/wiki/Acme_Cloud',
          Results: [{ Text: 'Official site', FirstURL: 'https://acmecloud.example.com' }]
        }
      });
    }

    if (u.includes('autocomplete.clearbit.com')) {
      return makeResponse({
        contentType: 'application/json',
        body: [{ name: 'Acme Cloud', domain: 'acmecloud.example.com' }]
      });
    }

    if (u === 'https://acmecloud.example.com/' || u === 'https://acmecloud.example.com') {
      return makeResponse({
        url: 'https://acmecloud.example.com/',
        body: `
          <html>
            <head>
              <title>Acme Cloud — Billing &amp; Usage Metering API</title>
              <meta name="description" content="Acme Cloud sells usage-based billing, invoicing, and revenue recognition software for SaaS teams and developers." />
              <script type="application/ld+json">{"@type":"Organization","name":"Acme Cloud","description":"Usage billing APIs"}</script>
            </head>
            <body>
              <h1>Usage-based billing for modern software teams</h1>
              <p>Trusted by startups and global enterprises to meter API calls, send invoices, and automate tax compliance.</p>
              <a href="/pricing">Pricing</a>
              <a href="/customers">Customers</a>
              <a href="https://www.linkedin.com/company/acme-cloud">LinkedIn</a>
              <a href="https://x.com/acmecloud">X</a>
              <a href="https://github.com/acmecloud">GitHub</a>
            </body>
          </html>
        `
      });
    }

    if (u === 'https://acmecloud.example.com/pricing') {
      return makeResponse({
        url: 'https://acmecloud.example.com/pricing',
        body: `
          <html>
            <head><title>Pricing — Acme Cloud</title><meta name="description" content="Free starter tier up to $10k volume, Pro at $99/mo, and custom Enterprise contracts." /></head>
            <body><h1>Transparent Pricing</h1><p>Start free and scale with predictable volume tiers.</p></body>
          </html>
        `
      });
    }

    if (u === 'https://acmecloud.example.com/customers') {
      return makeResponse({
        url: 'https://acmecloud.example.com/customers',
        body: `
          <html>
            <head><title>Customers — Acme Cloud</title><meta name="description" content="See how AI startups and B2B SaaS engineering teams run billing on Acme Cloud." /></head>
            <body><h1>Customer Stories</h1><p>Serving over 1,200 SaaS engineering teams worldwide.</p></body>
          </html>
        `
      });
    }

    if (u.includes('news.google.com/rss')) {
      return makeResponse({
        contentType: 'application/xml',
        body: `
          <rss><channel>
            <item>
              <title>Acme Cloud launches real-time usage metering v2</title>
              <link>https://news.example.com/acme-v2</link>
              <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>
              <source>TechPress</source>
            </item>
          </channel></rss>
        `
      });
    }

    if (u.includes('hn.algolia.com')) {
      return makeResponse({
        contentType: 'application/json',
        body: {
          hits: [
            {
              objectID: '4242',
              title: 'Show HN: Acme Cloud – Open usage metering engine',
              url: 'https://acmecloud.example.com',
              points: 184,
              num_comments: 47,
              created_at: '2026-11-10T12:00:00Z'
            }
          ]
        }
      });
    }

    if (u.includes('api.github.com/search/users')) {
      return makeResponse({
        contentType: 'application/json',
        body: { items: [{ login: 'acmecloud' }] }
      });
    }

    if (u.includes('api.github.com/orgs/acmecloud')) {
      return makeResponse({
        contentType: 'application/json',
        body: {
          login: 'acmecloud',
          name: 'Acme Cloud',
          description: 'Open-source billing & metering SDKs',
          public_repos: 24,
          followers: 510,
          blog: 'https://acmecloud.example.com',
          html_url: 'https://github.com/acmecloud'
        }
      });
    }

    return makeResponse({ ok: false, status: 404, body: '' });
  };
}

test('htmlExtractor parses entities, metadata, JSON-LD, social links, subpages, and RSS', () => {
  assert.equal(decodeHtmlEntities('AT&amp;T &mdash; &#39;Hello&#39;'), "AT&T — 'Hello'");

  const html = `
    <html>
      <head>
        <title>TestCo &amp; Partners</title>
        <meta name="description" content="Cloud analytics platform" />
        <script type="application/ld+json">{"@graph":[{"@type":"Organization","name":"TestCo"}]}</script>
      </head>
      <body>
        <a href="/pricing">Plans</a>
        <a href="https://linkedin.com/company/testco">LinkedIn</a>
        <a href="https://github.com/testco">GitHub</a>
      </body>
    </html>
  `;
  const meta = extractMetaTags(html);
  assert.equal(meta.title, 'TestCo & Partners');
  assert.equal(meta.description, 'Cloud analytics platform');
  assert.equal(extractJsonLd(html).length, 1);

  const links = extractLinks(html, 'https://testco.com');
  assert.equal(links.socialLinks.length, 2);
  assert.equal(links.subpages[0].kind, 'pricing');

  const rss = parseRssItems('<rss><channel><item><title>Launch</title><link>https://a.com/1</link><source>News</source></item></channel></rss>');
  assert.equal(rss.length, 1);
  assert.equal(rss[0].title, 'Launch');
});

test('runResearchAgent produces a cited 1-page brief and flags missing financials', async () => {
  const brief = await runResearchAgent({
    companyName: 'Acme Cloud',
    fetchFn: createRichMockFetch()
  });

  assert.equal(brief.companyName, 'Acme Cloud');
  assert.equal(brief.resolvedUrl, 'https://acmecloud.example.com/');
  assert.equal(brief.sections.whatTheySell.status, 'verified');
  assert.equal(brief.sections.whoCustomersAre.status, 'verified');
  assert.equal(brief.sections.onlinePresence.status, 'verified');
  assert.equal(brief.growthIdeas.length, 3);
  assert.ok(brief.citations.length >= 6);

  // Every bullet with citations must point to valid citation IDs
  for (const section of Object.values(brief.sections)) {
    for (const bullet of section.bullets) {
      for (const id of bullet.citations) {
        assert.ok(brief.citations.some((c) => c.id === id), `Missing citation [${id}]`);
      }
    }
  }

  // Financials were not in mock Wikidata/Wikipedia, so they must be explicitly flagged
  assert.ok(
    brief.verification.unverifiedPoints.some((u) => u.field.includes('Revenue, Funding')),
    'Expected missing revenue/headcount to be flagged'
  );

  const md = formatBriefAsMarkdown(brief);
  assert.match(md, /# Business Research Brief: Acme Cloud/);
  assert.match(md, /## 4\. Three Growth Ideas/);
  assert.match(md, /## 5\. Unverified Points & Research Gaps/);
});

test('runResearchAgent flags unverified points clearly when public sources fail or return empty', async () => {
  const emptyFetch = async () => makeResponse({ ok: false, status: 403, body: 'Forbidden' });

  const brief = await runResearchAgent({
    companyName: 'Mystery Local Shop',
    websiteHint: 'mysterylocal.example.org',
    fetchFn: emptyFetch
  });

  assert.equal(brief.sections.whatTheySell.status, 'unverified');
  assert.equal(brief.sections.whoCustomersAre.status, 'unverified');
  assert.equal(brief.sections.onlinePresence.status, 'unverified');
  assert.equal(brief.growthIdeas.length, 3);
  assert.ok(brief.verification.unverifiedCount >= 5);
  assert.ok(
    brief.verification.unverifiedPoints.some((u) => u.field === 'Official Website Content' && u.severity === 'high')
  );
  assert.ok(
    brief.verification.unverifiedPoints.some((u) => u.field === 'Upstream Source Connectivity')
  );
});

test('HTTP server handles health, research, brief listing, markdown download, and deletion', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bra-test-'));
  const storage = createStorage(tmpDir);

  const server = createAppServer({
    storage,
    researchFn: ({ companyName, websiteHint }) =>
      runResearchAgent({ companyName, websiteHint, fetchFn: createRichMockFetch() })
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);

    const badRes = await fetch(`${baseUrl}/api/research`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyName: 'A' })
    });
    assert.equal(badRes.status, 400);

    const runRes = await fetch(`${baseUrl}/api/research`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyName: 'Acme Cloud' })
    });
    assert.equal(runRes.status, 200);
    const { brief } = await runRes.json();
    assert.equal(brief.companyName, 'Acme Cloud');

    const listRes = await fetch(`${baseUrl}/api/briefs`);
    const listJson = await listRes.json();
    assert.equal(listJson.briefs.length, 1);

    const mdRes = await fetch(`${baseUrl}/api/briefs/${encodeURIComponent(brief.id)}/markdown`);
    assert.equal(mdRes.status, 200);
    const mdText = await mdRes.text();
    assert.match(mdText, /Acme Cloud/);

    const delRes = await fetch(`${baseUrl}/api/briefs/${encodeURIComponent(brief.id)}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);

    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const htmlText = await htmlRes.text();
    assert.match(htmlText, /Business research agent/);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
