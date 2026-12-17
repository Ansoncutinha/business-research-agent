'use strict';

(function () {
  const form = document.getElementById('research-form');
  const companyInput = document.getElementById('company-input');
  const websiteInput = document.getElementById('website-input');
  const runBtn = document.getElementById('run-btn');
  const runBtnText = document.getElementById('run-btn-text');
  const errorBanner = document.getElementById('error-banner');
  const healthPill = document.getElementById('health-pill');
  const engineBadge = document.getElementById('engine-badge');
  const traceList = document.getElementById('trace-list');
  const traceSummary = document.getElementById('trace-summary');
  const historyList = document.getElementById('history-list');
  const historyCount = document.getElementById('history-count');

  const briefToolbar = document.getElementById('brief-toolbar');
  const toolbarVerifiedPill = document.getElementById('toolbar-verified-pill');
  const toolbarUnverifiedPill = document.getElementById('toolbar-unverified-pill');
  const copyMdBtn = document.getElementById('copy-md-btn');
  const downloadMdBtn = document.getElementById('download-md-btn');
  const printBtn = document.getElementById('print-btn');

  const emptyState = document.getElementById('empty-state');
  const loadingState = document.getElementById('loading-state');
  const loadingTitle = document.getElementById('loading-title');
  const briefSheet = document.getElementById('brief-sheet');

  let currentBrief = null;
  let savedBriefs = [];

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showError(msg) {
    if (!msg) {
      errorBanner.hidden = true;
      errorBanner.textContent = '';
      return;
    }
    errorBanner.hidden = false;
    errorBanner.textContent = msg;
  }

  function renderCitationsInline(citationIds) {
    if (!Array.isArray(citationIds) || citationIds.length === 0) return '';
    return citationIds
      .map((id) => `<a href="#cite-${id}" class="cite-link" data-cite-id="${id}" title="Jump to source [${id}]">[${id}]</a>`)
      .join('');
  }

  function statusTagClass(status) {
    if (status === 'ok') return 'status-ok';
    if (status === 'partial') return 'status-partial';
    if (status === 'failed' || status === 'blocked_or_unreachable') return 'status-fail';
    return 'status-missing';
  }

  function renderTrace(sourceTrace) {
    if (!Array.isArray(sourceTrace) || sourceTrace.length === 0) {
      traceList.innerHTML = '<li class="trace-empty">No source trace available.</li>';
      traceSummary.textContent = 'Idle';
      return;
    }
    const okCount = sourceTrace.filter((s) => s.status === 'ok').length;
    traceSummary.textContent = `${okCount}/${sourceTrace.length} matched`;

    traceList.innerHTML = sourceTrace
      .map((item) => {
        const label = item.status.replace(/_/g, ' ');
        return `
          <li class="trace-item" title="${escapeHtml(item.error || item.url || '')}">
            <span class="trace-name">${escapeHtml(item.source)}</span>
            <span class="trace-right">
              <span class="trace-latency">${Number(item.latencyMs || 0)}ms</span>
              <span class="status-tag ${statusTagClass(item.status)}">${escapeHtml(label)}</span>
            </span>
          </li>
        `;
      })
      .join('');
  }

  function renderSection(title, section, extraHtml = '') {
    const statusClass = `verify-${section.status || 'unverified'}`;
    const bulletsHtml = (section.bullets || [])
      .map((b) => {
        const unvFlag = b.verification === 'unverified'
          ? ' <span class="verify-pill verify-unverified">Unverified</span>'
          : '';
        return `<li>${escapeHtml(b.text)}${renderCitationsInline(b.citations)}${unvFlag}</li>`;
      })
      .join('');

    return `
      <section class="brief-section">
        <div class="brief-section-head">
          <h3 class="brief-section-title">${escapeHtml(title)}</h3>
          <span class="verify-pill ${statusClass}">${escapeHtml(section.status)}</span>
        </div>
        <ul class="bullet-list">${bulletsHtml}</ul>
        ${extraHtml}
      </section>
    `;
  }

  function renderBrief(brief) {
    currentBrief = brief;
    emptyState.hidden = true;
    loadingState.hidden = true;
    briefSheet.hidden = false;
    briefToolbar.hidden = false;

    toolbarVerifiedPill.textContent = `${brief.verification.verifiedCount} checks verified`;
    toolbarUnverifiedPill.textContent = `${brief.verification.unverifiedCount} unverified point${brief.verification.unverifiedCount === 1 ? '' : 's'} flagged`;
    engineBadge.textContent = brief.engine === 'gemini-grounded' ? '+200 XP · Gemini + Grounded' : '+200 XP · Grounded Engine';

    const metaChips = [];
    if (brief.metadata?.industries?.length) {
      metaChips.push(`<span class="meta-chip">Industry: ${escapeHtml(brief.metadata.industries.join(', '))}</span>`);
    }
    if (brief.metadata?.foundedYear) {
      metaChips.push(`<span class="meta-chip">Founded: ${escapeHtml(brief.metadata.foundedYear)}</span>`);
    }
    if (brief.metadata?.headquarters?.length) {
      metaChips.push(`<span class="meta-chip">HQ: ${escapeHtml(brief.metadata.headquarters.join(', '))}</span>`);
    }
    if (brief.metadata?.employees) {
      metaChips.push(`<span class="meta-chip">Headcount: ${escapeHtml(brief.metadata.employees)}</span>`);
    }
    if (brief.citations?.length) {
      metaChips.push(`<span class="meta-chip">${brief.citations.length} cited sources</span>`);
    }

    const socialPills = (brief.sections.onlinePresence.verifiedSocials || []).length
      ? `<div class="social-pills">${brief.sections.onlinePresence.verifiedSocials
          .map((s) => `<a class="social-pill" href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.platform)} ↗</a>`)
          .join('')}</div>`
      : '';

    const ideasHtml = (brief.growthIdeas || [])
      .map((idea, idx) => `
        <div class="idea-card">
          <span class="idea-num">GROWTH IDEA 0${idx + 1}</span>
          <h4 class="idea-title">${escapeHtml(idea.title)}</h4>
          <p class="idea-body">${escapeHtml(idea.rationale)}${renderCitationsInline(idea.citations)}</p>
          ${idea.dependsOnUnverified ? `<div class="idea-gap-note">Flagged assumption: ${escapeHtml(idea.unverifiedNote)}</div>` : ''}
          <div class="idea-step"><strong>First step:</strong> ${escapeHtml(idea.firstStep)}</div>
        </div>
      `)
      .join('');

    const unverifiedHtml = (brief.verification.unverifiedPoints || []).length === 0
      ? '<p class="trace-empty">All checked dimensions were verified from public sources.</p>'
      : `<div class="unverified-list">${brief.verification.unverifiedPoints
          .map((u) => `
            <div class="unverified-item">
              <div class="unverified-head">
                <span class="unverified-field">${escapeHtml(u.field)}</span>
                <span class="severity-tag sev-${escapeHtml(u.severity || 'medium')}">${escapeHtml(u.severity || 'medium')}</span>
              </div>
              <p class="unverified-reason">${escapeHtml(u.reason)}</p>
              <p class="unverified-next"><strong>How to verify:</strong> ${escapeHtml(u.howToVerify)}</p>
            </div>
          `)
          .join('')}</div>`;

    const citationsHtml = (brief.citations || []).length === 0
      ? '<p class="trace-empty">No verifiable external citations were found during this run.</p>'
      : `<div class="citations-grid">${brief.citations
          .map((c) => `
            <div class="citation-card" id="cite-${c.id}">
              <div class="citation-top">
                <span class="citation-id">[${c.id}]</span>
                <a class="citation-title" href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.title)} ↗</a>
              </div>
              <div class="citation-meta">${escapeHtml(c.sourceType)} · ${escapeHtml(c.publisher)}</div>
              ${c.snippet ? `<p class="citation-snippet">${escapeHtml(c.snippet)}</p>` : ''}
            </div>
          `)
          .join('')}</div>`;

    const domainLinkHtml = brief.resolvedUrl
      ? `<a class="sheet-domain-link" href="${escapeHtml(brief.resolvedUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(brief.resolvedUrl)} ↗</a>`
      : '<span class="verify-pill verify-unverified">Official Domain Unverified</span>';

    briefSheet.innerHTML = `
      <header class="sheet-header">
        <div class="sheet-kicker-row">
          <span class="sheet-kicker">1-PAGE COMPANY RESEARCH BRIEF</span>
          <span class="sheet-timestamp">Generated ${escapeHtml(new Date(brief.generatedAt).toLocaleString())}</span>
        </div>
        <div class="sheet-company-row">
          <h2 class="sheet-company-name">${escapeHtml(brief.companyName)}</h2>
          ${domainLinkHtml}
        </div>
        ${metaChips.length ? `<div class="meta-chips">${metaChips.join('')}</div>` : ''}
        <div class="exec-summary-box">
          <strong>Executive Summary:</strong> ${escapeHtml(brief.executiveSummary)}
        </div>
      </header>

      <div class="brief-two-col">
        ${renderSection('1. What They Sell', brief.sections.whatTheySell)}
        ${renderSection('2. Who Their Customers Are', brief.sections.whoCustomersAre)}
      </div>

      ${renderSection('3. Online Presence', brief.sections.onlinePresence, socialPills)}

      <section class="brief-section">
        <div class="brief-section-head">
          <h3 class="brief-section-title">4. Three Growth Ideas</h3>
          <span class="verify-pill verify-verified">Actionable</span>
        </div>
        <div class="ideas-grid">${ideasHtml}</div>
      </section>

      <section class="unverified-panel" aria-label="Unverified points">
        <div class="brief-section-head">
          <h3 class="brief-section-title">5. Unverified Points &amp; Research Gaps</h3>
          <span class="verify-pill verify-unverified">${brief.verification.unverifiedCount} Flagged</span>
        </div>
        ${unverifiedHtml}
      </section>

      <section class="brief-section">
        <div class="brief-section-head">
          <h3 class="brief-section-title">6. Citations &amp; Public Sources</h3>
          <span class="mono-meta">${brief.citations.length} source(s)</span>
        </div>
        ${citationsHtml}
      </section>
    `;

    renderTrace(brief.sourceTrace);
    renderHistory();
  }

  function renderHistory() {
    historyCount.textContent = `${savedBriefs.length} saved`;
    if (savedBriefs.length === 0) {
      historyList.innerHTML = '<li class="trace-empty">No saved briefs yet.</li>';
      return;
    }

    historyList.innerHTML = savedBriefs
      .map((b) => {
        const activeClass = currentBrief && currentBrief.id === b.id ? 'active' : '';
        const dateLabel = new Date(b.generatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        return `
          <li class="history-item ${activeClass}" data-brief-id="${escapeHtml(b.id)}">
            <div class="history-main">
              <div class="history-name">${escapeHtml(b.companyName)}</div>
              <div class="history-meta">${dateLabel} · ${b.citations?.length || 0} cites · ${b.verification?.unverifiedCount || 0} gaps</div>
            </div>
            <button type="button" class="icon-delete-btn" data-delete-id="${escapeHtml(b.id)}" title="Delete brief" aria-label="Delete ${escapeHtml(b.companyName)}">✕</button>
          </li>
        `;
      })
      .join('');
  }

  async function loadInitialState() {
    try {
      const [healthRes, briefsRes] = await Promise.all([
        fetch('/api/health'),
        fetch('/api/briefs')
      ]);
      if (healthRes.ok) {
        const health = await healthRes.json();
        healthPill.textContent = `${health.sources.length} PUBLIC SOURCES · READY`;
      }
      if (briefsRes.ok) {
        const data = await briefsRes.json();
        savedBriefs = data.briefs || [];
        renderHistory();
        if (savedBriefs.length > 0) {
          renderBrief(savedBriefs[0]);
        }
      }
    } catch {
      healthPill.textContent = 'OFFLINE / RETRY';
    }
  }

  async function runResearch(companyName, websiteHint) {
    showError('');
    runBtn.disabled = true;
    runBtnText.textContent = 'Searching public sources...';
    emptyState.hidden = true;
    briefSheet.hidden = true;
    briefToolbar.hidden = true;
    loadingState.hidden = false;
    loadingTitle.textContent = `Researching "${companyName}" across public sources...`;

    try {
      const res = await fetch('/api/research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyName, websiteHint })
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Research run failed');
      }

      const brief = data.brief;
      savedBriefs = [brief, ...savedBriefs.filter((b) => b.id !== brief.id)];
      renderBrief(brief);
    } catch (err) {
      loadingState.hidden = true;
      if (currentBrief) {
        briefSheet.hidden = false;
        briefToolbar.hidden = false;
      } else {
        emptyState.hidden = false;
      }
      showError(err.message || 'Could not complete research.');
    } finally {
      runBtn.disabled = false;
      runBtnText.textContent = 'Research & Write 1-Page Brief';
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const companyName = companyInput.value.trim();
    const websiteHint = websiteInput.value.trim();
    if (!companyName) {
      showError('Please enter a company name.');
      return;
    }
    runResearch(companyName, websiteHint);
  });

  document.querySelectorAll('.chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      companyInput.value = btn.dataset.company || '';
      websiteInput.value = btn.dataset.website || '';
      runResearch(companyInput.value.trim(), websiteInput.value.trim());
    });
  });

  historyList.addEventListener('click', async (e) => {
    const deleteBtn = e.target.closest('[data-delete-id]');
    if (deleteBtn) {
      e.stopPropagation();
      const id = deleteBtn.dataset.deleteId;
      const res = await fetch(`/api/briefs/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (res.ok) {
        savedBriefs = savedBriefs.filter((b) => b.id !== id);
        if (currentBrief && currentBrief.id === id) {
          currentBrief = savedBriefs[0] || null;
          if (currentBrief) {
            renderBrief(currentBrief);
          } else {
            briefSheet.hidden = true;
            briefToolbar.hidden = true;
            emptyState.hidden = false;
            renderTrace([]);
            renderHistory();
          }
        } else {
          renderHistory();
        }
      }
      return;
    }

    const row = e.target.closest('[data-brief-id]');
    if (row) {
      const found = savedBriefs.find((b) => b.id === row.dataset.briefId);
      if (found) renderBrief(found);
    }
  });

  briefSheet.addEventListener('click', (e) => {
    const citeLink = e.target.closest('.cite-link');
    if (!citeLink) return;
    const id = citeLink.dataset.citeId;
    const target = document.getElementById(`cite-${id}`);
    if (target) {
      e.preventDefault();
      document.querySelectorAll('.citation-card.highlighted').forEach((el) => el.classList.remove('highlighted'));
      target.classList.add('highlighted');
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });

  copyMdBtn.addEventListener('click', async () => {
    if (!currentBrief?.markdown) return;
    try {
      await navigator.clipboard.writeText(currentBrief.markdown);
      const prev = copyMdBtn.textContent;
      copyMdBtn.textContent = 'Copied!';
      setTimeout(() => { copyMdBtn.textContent = prev; }, 1500);
    } catch {
      showError('Clipboard write failed — use Download .md instead.');
    }
  });

  downloadMdBtn.addEventListener('click', () => {
    if (!currentBrief) return;
    window.location.href = `/api/briefs/${encodeURIComponent(currentBrief.id)}/markdown`;
  });

  printBtn.addEventListener('click', () => {
    window.print();
  });

  loadInitialState();
})();
