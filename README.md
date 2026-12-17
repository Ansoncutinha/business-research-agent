# Business Research Agent

An autonomous research agent web app that takes any company name, queries live public sources concurrently, and generates a **cited 1-page company brief** while explicitly flagging anything it could not verify.

## What It Produces
1. **What They Sell** — products, services, positioning, and public pricing/plan signals
2. **Who Their Customers Are** — buyer segments, developer/B2B/consumer cues, and customer page evidence
3. **Online Presence** — verified official website & subpages, social channels, GitHub engineering footprint, Google News press, and Hacker News discussions
4. **Three Growth Ideas** — actionable growth plays tied to verified evidence and flagged research gaps
5. **Unverified Points & Research Gaps** — explicit audit of missing/blocked/unverifiable claims (pricing, named customers, financials, social handles, etc.) with recommended next checks
6. **Numbered Citations** — clickable `[1]`, `[2]`, ... references linked to exact URLs and retrieved snippets

## Public Sources Queried
- Official Website HTML + high-signal subpages (`/pricing`, `/customers`, `/products`, `/about`)
- Wikipedia Search & REST Summary API
- Wikidata Entity & Claims API
- DuckDuckGo Instant Answer API
- Clearbit Company Autocomplete API
- Google News RSS
- Hacker News Algolia API
- GitHub Public Organizations API

## Running Locally
```bash
npm start
```
Then open `http://localhost:3050`.

## Running Tests
```bash
npm test
```

## Optional LLM Enhancement
Set `GEMINI_API_KEY` in `.env` to optionally polish the executive summary and growth ideas with Gemini 2.5 Flash while keeping all citations and unverified-point flags strictly grounded. Without an API key, the deterministic grounded synthesis engine runs 100% locally.
