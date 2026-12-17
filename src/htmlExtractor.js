'use strict';

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  bull: '•',
  hellip: '...'
};

/**
 * Decode common named and numeric HTML/XML entities.
 */
function decodeHtmlEntities(text) {
  if (!text) return '';
  return String(text).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (full, entity) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    if (entity.startsWith('#')) {
      const code = parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? full;
  });
}

/**
 * Strip HTML/XML tags and non-visible blocks into normalized plain text.
 */
function stripTags(html) {
  if (!html) return '';
  const withoutBlocks = String(html)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|br)\s*>/gi, ' ');
  return decodeHtmlEntities(withoutBlocks.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function parseAttributes(tagStr) {
  const attrs = {};
  const attrRegex = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match;
  while ((match = attrRegex.exec(tagStr)) !== null) {
    const key = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[key] = decodeHtmlEntities(val.trim());
  }
  return attrs;
}

/**
 * Extract page title, meta description, OpenGraph tags, and canonical link.
 */
function extractMetaTags(html) {
  if (!html) return { title: '', description: '', ogTitle: '', ogDescription: '', siteName: '', canonical: '' };

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]) : '';

  const meta = {
    title,
    description: '',
    ogTitle: '',
    ogDescription: '',
    siteName: '',
    canonical: ''
  };

  const metaRegex = /<meta\b[^>]*>/gi;
  let m;
  while ((m = metaRegex.exec(html)) !== null) {
    const attrs = parseAttributes(m[0]);
    const key = (attrs.name || attrs.property || '').toLowerCase();
    const content = attrs.content || '';
    if (!content) continue;
    if (key === 'description' && !meta.description) meta.description = content;
    if (key === 'og:title' && !meta.ogTitle) meta.ogTitle = content;
    if (key === 'og:description' && !meta.ogDescription) meta.ogDescription = content;
    if (key === 'og:site_name' && !meta.siteName) meta.siteName = content;
    if (key === 'twitter:description' && !meta.description) meta.description = content;
  }

  const linkRegex = /<link\b[^>]*>/gi;
  while ((m = linkRegex.exec(html)) !== null) {
    const attrs = parseAttributes(m[0]);
    if ((attrs.rel || '').toLowerCase().includes('canonical') && attrs.href) {
      meta.canonical = attrs.href;
      break;
    }
  }

  return meta;
}

/**
 * Extract structured JSON-LD Organization/Product records from HTML.
 */
function extractJsonLd(html) {
  if (!html) return [];
  const records = [];
  const scriptRegex = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = scriptRegex.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(m[1].trim());
      const items = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed['@graph'])
          ? parsed['@graph']
          : [parsed];
      for (const item of items) {
        if (item && typeof item === 'object') records.push(item);
      }
    } catch {
      // Ignore malformed JSON-LD blocks on public pages
    }
  }
  return records;
}

const SOCIAL_DOMAINS = [
  { platform: 'LinkedIn', hostPattern: /(^|\.)linkedin\.com$/i },
  { platform: 'X / Twitter', hostPattern: /(^|\.)(x\.com|twitter\.com)$/i },
  { platform: 'GitHub', hostPattern: /(^|\.)github\.com$/i },
  { platform: 'YouTube', hostPattern: /(^|\.)(youtube\.com|youtu\.be)$/i },
  { platform: 'Instagram', hostPattern: /(^|\.)instagram\.com$/i },
  { platform: 'Facebook', hostPattern: /(^|\.)facebook\.com$/i },
  { platform: 'TikTok', hostPattern: /(^|\.)tiktok\.com$/i }
];

const KEY_SUBPAGE_PATTERNS = [
  { kind: 'pricing', regex: /^\/(pricing|plans|packages)(\/|$)/i },
  { kind: 'products', regex: /^\/(products?|solutions?|services?|platform|features)(\/|$)/i },
  { kind: 'customers', regex: /^\/(customers?|case-studies|enterprise|who-we-serve|testimonials)(\/|$)/i },
  { kind: 'about', regex: /^\/(about|about-us|company)(\/|$)/i }
];

/**
 * Extract verified social profile URLs and high-value internal subpage links.
 */
function extractLinks(html, baseUrl) {
  const socialLinks = new Map();
  const subpages = new Map();
  if (!html || !baseUrl) return { socialLinks: [], subpages: [] };

  let baseParsed;
  try {
    baseParsed = new URL(baseUrl);
  } catch {
    return { socialLinks: [], subpages: [] };
  }

  const anchorRegex = /<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = anchorRegex.exec(html)) !== null) {
    const rawHref = decodeHtmlEntities((m[1] || m[2] || '').trim());
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:') || rawHref.startsWith('javascript:')) {
      continue;
    }

    let resolved;
    try {
      resolved = new URL(rawHref, baseParsed);
    } catch {
      continue;
    }
    if (!['http:', 'https:'].includes(resolved.protocol)) continue;

    const host = resolved.hostname.toLowerCase();
    for (const spec of SOCIAL_DOMAINS) {
      if (spec.hostPattern.test(host) && resolved.pathname.length > 1) {
        const cleanUrl = `${resolved.origin}${resolved.pathname.replace(/\/+$/, '')}`;
        if (!socialLinks.has(spec.platform)) {
          socialLinks.set(spec.platform, { platform: spec.platform, url: cleanUrl });
        }
      }
    }

    const sameSite = host === baseParsed.hostname.toLowerCase() || host.replace(/^www\./, '') === baseParsed.hostname.toLowerCase().replace(/^www\./, '');
    if (sameSite) {
      for (const pattern of KEY_SUBPAGE_PATTERNS) {
        if (pattern.regex.test(resolved.pathname) && !subpages.has(pattern.kind)) {
          subpages.set(pattern.kind, {
            kind: pattern.kind,
            url: `${resolved.origin}${resolved.pathname}`,
            label: stripTags(m[3]).slice(0, 60) || pattern.kind
          });
        }
      }
    }
  }

  return {
    socialLinks: Array.from(socialLinks.values()),
    subpages: Array.from(subpages.values())
  };
}

/**
 * Extract primary headings and readable paragraphs from an HTML page.
 */
function extractContentSnippets(html, maxParagraphs = 6) {
  if (!html) return { headings: [], paragraphs: [] };
  const cleanedHtml = String(html)
    .replace(/<(script|style|noscript|svg|nav|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');

  const headings = [];
  const hRegex = /<h[12]\b[^>]*>([\s\S]*?)<\/h[12]>/gi;
  let m;
  while ((m = hRegex.exec(cleanedHtml)) !== null && headings.length < 8) {
    const text = stripTags(m[1]);
    if (text.length >= 4 && text.length <= 180 && !headings.includes(text)) {
      headings.push(text);
    }
  }

  const paragraphs = [];
  const pRegex = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  while ((m = pRegex.exec(cleanedHtml)) !== null && paragraphs.length < maxParagraphs) {
    const text = stripTags(m[1]);
    if (
      text.length >= 45 &&
      text.length <= 420 &&
      !/cookie|privacy policy|accept all|javascript is required/i.test(text) &&
      !paragraphs.includes(text)
    ) {
      paragraphs.push(text);
    }
  }

  return { headings, paragraphs };
}

/**
 * Parse RSS <item> or Atom <entry> elements into normalized press records.
 */
function parseRssItems(xml, limit = 5) {
  if (!xml) return [];
  const items = [];
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = itemRegex.exec(xml)) !== null && items.length < limit) {
    const block = m[1];
    const getTag = (tag) => {
      const tagMatch = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return tagMatch ? stripTags(tagMatch[1]) : '';
    };
    const title = getTag('title');
    const link = getTag('link');
    const pubDate = getTag('pubDate');
    const source = getTag('source');
    if (title && link) {
      items.push({ title, link, pubDate, source });
    }
  }
  return items;
}

module.exports = {
  decodeHtmlEntities,
  stripTags,
  extractMetaTags,
  extractJsonLd,
  extractLinks,
  extractContentSnippets,
  parseRssItems
};
