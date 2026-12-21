import {
  computeCutMetrics, computeFermentationInfo, computeFridgeScheduleInfo,
  formatShortSlashedDate, getLatestCutWeight, parseDateFlexible, suggestedWeighInDate, todayIsoDate,
} from './curingMath.js?v=batch-summary-1';

export function createWorkshop({
  state, getBatchView, switchToTabWithDirection, pushView, openInspectorSheet,
  computeVisualDimensions, renderCutArtwork, renderListThumbnail, escapeCardName,
  getBatchCardSummary, renderCompletedWeights, formatShortDate, originalCutStart,
  COMPLETE_TICK_SVG, SCALE_SVG, HANG_SVG, ROTATE_CCW_SVG,
}) {
  function renderWorkshopFeaturedArt(cuts) {
    const visible = (cuts || []).slice(0, 3);
    if (!visible.length) return '';
    if (visible.length === 1) {
      const dim = computeVisualDimensions(visible[0]);
      return dim ? renderCutArtwork(dim.artwork, dim.widthPx, dim.heightPx) : '';
    }
    return `<div class="cut-list-thumbnail cut-list-thumbnail--stack" style="width:100%;height:100%;display:grid;place-items:center;">${visible.map((cut, index) => {
      const { artwork } = computeVisualDimensions(cut);
      const offset = index - (visible.length - 1) / 2;
      return `<span class="cut-list-thumb-layer" style="--thumb-offset:${offset};transform:translate(calc(${offset} * 12px), calc(${offset} * 8px))">${renderCutArtwork(artwork, 52, 52)}</span>`;
    }).join('')}</div>`;
  }

  function renderWorkshop() {
    const grid = document.getElementById('cuts-grid');
    if (!grid) return;
    const cabinet = grid.closest('.fridge-cabinet-shell');
    if (cabinet?.parentNode) {
      cabinet.parentNode.insertBefore(grid, cabinet);
      cabinet.remove();
    }
    grid.style.display = 'block';
    grid.style.gridTemplateColumns = 'minmax(0, 1fr)';
    grid.style.paddingTop = '0';
    document.getElementById('workshop-archive-bar')?.classList.remove('hidden');
    const today = todayIsoDate();
    const nowMs = Date.now();
    const actionLabels = { return: 'Return cut', complete: 'Complete cut', hang: 'Hang cut', weigh: 'Log weigh-in' };
    function workshopTask(cut) {
      if (cut.status !== 'active') return null;
      if (cut.zone === 'fridge') {
        const timing = dateTiming(computeFridgeScheduleInfo(cut, today).daysRemaining);
        if (!timing) return null;
        const action = cut.sheet_status === 'Mid-Cure EQ' ? 'return'
          : cut.sheet_status === 'Post-Cure EQ' || cut.eq_only ? 'complete' : 'hang';
        return { action, timing };
      }
      if (cut.zone === 'fermentation') {
        const timing = computeFermentationInfo(cut, nowMs);
        if (timing?.remainingHours !== 0) return null;
        const hours = timing.overdueHours;
        return {
          action: 'hang',
          timing: {
            overdueHours: hours,
            label: hours >= 1 ? `${Math.floor(hours)} h overdue` : hours > 0 ? '<1 h overdue' : 'Due now',
          },
        };
      }
      const metrics = computeCutMetrics(cut, cut.logs);
      const weighIn = suggestedWeighInDate(cut, metrics);
      if (weighIn && weighIn <= today) {
        const timing = dateTiming(computeFridgeScheduleInfo({ ready_date: weighIn }, today).daysRemaining);
        return timing ? { action: 'weigh', timing } : null;
      }
      return metrics.lossMin > 0 && metrics.lossPct >= metrics.lossMin
        ? { action: 'complete', timing: { overdueHours: 0, label: 'In target range' } }
        : null;
    }
    function dateTiming(days) {
      if (days === null || days > 0) return null;
      return {
        overdueHours: -days * 24,
        label: days === 0 ? 'Due today' : `${-days} day${days === -1 ? '' : 's'} overdue`,
      };
    }
    const due = state.cuts.flatMap(cut => {
      const task = workshopTask(cut);
      return task ? [{ cut, ...task }] : [];
    });

    function workshopZoneLabel(cut) { return cut.zone === 'fridge' ? 'EQ Fridge' : cut.zone === 'fermentation' ? 'Fermentation' : 'Curing'; }
    function workshopActionIcon(key) {
      if (key === 'complete') return COMPLETE_TICK_SVG;
      if (key === 'weigh') return SCALE_SVG;
      if (key === 'hang') return HANG_SVG;
      if (key === 'return') return ROTATE_CCW_SVG;
      return '';
    }
    function workshopActionClass(key) {
      if (key === 'complete') return 'btn-emerald btn-tick';
      if (key === 'weigh') return 'btn-primary';
      if (key === 'hang' || key === 'return') return 'btn-primary';
      return 'btn-secondary';
    }

    const name = state.session?.user?.user_metadata?.name || state.session?.user?.email?.split('@')[0] || 'Guest';
    const groups = [];
    const groupMap = new Map();
    for (const { cut, action, timing } of due) {
      const batchId = cut.batch_id || cut.id;
      const key = batchId + '|' + cut.zone + '|' + action;
      if (!groupMap.has(key)) {
        groupMap.set(key, { batchId, zone: cut.zone, action, cuts: [], timing });
        groups.push(groupMap.get(key));
      }
      const group = groupMap.get(key);
      group.cuts.push(cut);
      if (timing.overdueHours > group.timing.overdueHours) group.timing = timing;
    }
    groups.sort((a, b) => b.timing.overdueHours - a.timing.overdueHours);
    function workshopMeta(cut, timing) {
      return `${workshopZoneLabel(cut)}<br><span class="${timing.overdueHours > 0 ? 'workshop-overdue' : ''}">${escapeCardName(timing.label)}</span>`;
    }
    const featuredGroup = groups[0] || null;
    const featured = featuredGroup ? featuredGroup.cuts[0] : null;
    const featuredDim = featured ? computeVisualDimensions(featured) : null;
    const featuredAttrs = (featuredGroup && (featuredGroup.batchId !== featured?.id || featuredGroup.cuts.length > 1))
      ? `data-cut-ids="${featuredGroup.cuts.map(c => c.id).join(',')}"`
      : '';
    const featuredCardHtml = featuredGroup ? `<div class="workshop-featured" data-cut-id="${featured.id}" data-batch-id="${featuredGroup.batchId}" data-zone="${featuredGroup.zone}" data-action="${featuredGroup.batchId === featured.id ? 'open' : 'batch'}" ${featuredAttrs}>
          <div>
            <div class="name">${escapeCardName(featured.batch_name || featured.name)}${featured.batch_id ? ' · ' + featuredGroup.cuts.length + (featuredGroup.cuts.length === 1 ? ' piece' : ' pieces') : ''}</div>
            <div class="meta">${workshopMeta(featured, featuredGroup.timing)}</div>
            ${featuredGroup.batchId === featured.id ? `<div class="metrics"><span>${getLatestCutWeight(featured, featured.logs) || '—'} g</span></div>` : ''}
          </div>
          <div class="art">${featuredGroup ? renderWorkshopFeaturedArt(featuredGroup.cuts) : ''}</div>
          <button class="action ${workshopActionClass(featuredGroup.action)}" type="button" data-cut-id="${featured.id}" data-batch-id="${featuredGroup.batchId}" data-zone="${featuredGroup.zone}" data-workshop-action="${featuredGroup.action}">${workshopActionIcon(featuredGroup.action)}<span>${actionLabels[featuredGroup.action]}</span></button>
        </div>` : '';
    grid.innerHTML = `
      <div class="workshop-view">
        <div class="workshop-welcome">Welcome, ${escapeCardName(name)}</div>
        <div class="workshop-sub">${due.length === 1 ? '1 cut needs attention today' : `${due.length} cuts need attention today`}</div>
        ${featuredCardHtml}
        ${groups.slice(1).map((g) => { const c = g.cuts[0]; const d = computeVisualDimensions(c); const k = g.action; const isBatch = g.batchId !== c.id || g.cuts.length > 1; return `<div class="workshop-small" data-batch-id="${g.batchId}" data-zone="${g.zone}" data-action="${isBatch ? 'batch' : 'open'}" ${isBatch ? '' : 'data-cut-id="' + c.id + '"'}><div class="thumb">${g.cuts.length > 1 ? renderListThumbnail(g.cuts) : renderCutArtwork(d.artwork, 36, 48)}</div><div><div class="name">${escapeCardName(c.batch_name || c.name)}${g.cuts.length > 1 ? ' · ' + g.cuts.length + ' pieces' : ''}</div><div class="meta">${workshopMeta(c, g.timing)}</div></div><button class="action ${workshopActionClass(k)}" type="button" data-cut-id="${c.id}" data-batch-id="${g.batchId}" data-zone="${g.zone}" data-workshop-action="${k}">${workshopActionIcon(k)}<span>${actionLabels[k]}</span></button></div>`; }).join('')}
      </div>
    `;
    grid.querySelectorAll('[data-action="open"]').forEach((el) => {
      el.addEventListener('click', () => {
        const cutId = el.getAttribute('data-cut-id');
        const cut = state.cuts.find((c) => c.id === cutId);
        if (!cut) return;
        const sourceTab = state.activeTab;
        const grid = document.getElementById('cuts-grid');
        if (sourceTab === 'workshop' && grid) state.savedWorkshopScrollTop = grid.scrollTop;
        if (cut.status !== 'completed') switchToTabWithDirection(cut.zone);
        state.selectedCutId = cut.id;
        pushView(() => {
          switchToTabWithDirection(sourceTab);
          if (sourceTab === 'workshop') {
            const g = document.getElementById('cuts-grid');
            if (g) g.scrollTop = state.savedWorkshopScrollTop;
          }
        });
        history.pushState({ ...history.state }, '');
        openInspectorSheet();
      });
    });
      grid.querySelectorAll('[data-action="batch"]').forEach((el) => {
      el.addEventListener('click', () => {
        const batchId = el.getAttribute('data-batch-id');
        const zone = el.getAttribute('data-zone');
        if (!batchId || !getBatchView()) return;
        getBatchView().open(batchId, zone || undefined);
      });
    });
    grid.querySelectorAll('[data-workshop-action]').forEach((el) => {
      el.addEventListener('click', (event) => {
        event.stopPropagation();
        const cutId = el.getAttribute('data-cut-id');
        const batchId = el.getAttribute('data-batch-id');
        const zone = el.getAttribute('data-zone');
        const cut = state.cuts.find((c) => c.id === cutId) || state.cuts.find((c) => c.batch_id === batchId);
        if (!cut) return;
        const action = el.getAttribute('data-workshop-action');
        const card = el.closest('[data-cut-ids]');
        let cutIds = (card?.getAttribute('data-cut-ids') || el.getAttribute('data-cut-ids') || '').split(',').filter(Boolean);
        if (!cutIds.length && action) {
          const group = groups.find((g) => g.batchId === batchId && g.zone === (zone || cut.zone) && g.action === action);
          if (group) cutIds = group.cuts.map((c) => c.id);
        }
        if (batchId && cut.batch_id) {
          if (action === 'weigh') { getBatchView()?.weigh(batchId, zone || cut.zone, cutIds.length ? cutIds : null); return; }
          if (action === 'complete') { getBatchView()?.move(batchId, zone || cut.zone, 'completed', cutIds.length ? cutIds : null); return; }
          if (action === 'hang' || action === 'return') { getBatchView()?.move(batchId, zone || cut.zone, 'curing', cutIds.length ? cutIds : null); return; }
          if (getBatchView()) getBatchView().open(batchId, zone || cut.zone);
          return;
        }
        if (action === 'weigh') window.workshopWeighIn?.(cutId);
        else if (action === 'hang' || action === 'return') window.workshopPrepHang?.(cutId, 'curing');
        else if (action === 'complete') window.workshopComplete?.(cutId);
        else {
          const sourceTab = state.activeTab;
          if (cut.status !== 'completed') switchToTabWithDirection(cut.zone);
          state.selectedCutId = cut.id;
          pushView(() => switchToTabWithDirection(sourceTab));
          history.pushState({ ...history.state }, '');
          openInspectorSheet();
        }
      });
    });
  }

  function renderWorkshopArchiveList(list) {
    list.replaceChildren();
    const completed = state.cuts.filter((c) => c.status === 'completed');
    if (!completed.length) {
      const empty = document.createElement('p');
      empty.className = 'sheet-meta';
      empty.textContent = 'No completed cuts yet.';
      list.append(empty);
    } else {
      const groups = new Map();
      for (const cut of completed) {
        const key = cut.batch_id || cut.id;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(cut);
      }
      const orderedGroups = [...groups.values()].sort((a, b) => {
        const aDate = Math.max(...a.map((c) => parseDateFlexible(c.completed_at)?.getTime() || 0));
        const bDate = Math.max(...b.map((c) => parseDateFlexible(c.completed_at)?.getTime() || 0));
        return bDate - aDate;
      });
      for (const members of orderedGroups) {
        const batchId = members[0]?.batch_id || null;
        if (batchId) {
          const summary = getBatchCardSummary(members, 'completed');
          const name = escapeCardName(members[0]?.batch_name || 'Batch');
          const count = members.length;
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'archive-item archive-item--batch';
          item.innerHTML = `
            <div class="archive-item-top"><span title="Start date">${escapeCardName(summary.date || '—')}</span><span class="pill-badge emerald" title="Completion date">${summary.doneDate}</span></div>
            ${renderListThumbnail(members)}
            <div class="archive-item-info">
              <div class="cut-name">${name} · ${count} ${count === 1 ? 'piece' : 'pieces'}</div>
              ${renderCompletedWeights(summary.start, summary.final, summary.loss)}
            </div>`;
          item.addEventListener('click', () => {
            getBatchView().open(batchId, 'completed');
          });
          list.append(item);
        } else {
          const cut = members[0];
          const w = getLatestCutWeight(cut, cut.logs);
          const startWeight = Number(cut.start_weight_g);
          const weightChange = startWeight > 0 && w > 0 ? (startWeight - w) / startWeight * 100 : null;
          const completedAt = parseDateFlexible(cut.completed_at);
          const doneDate = completedAt ? formatShortSlashedDate(completedAt) : '—';
          const startDate = formatShortDate(originalCutStart(cut)) || '—';
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'archive-item';
          item.innerHTML = `
            <div class="archive-item-top"><span title="Start date">${startDate}</span><span class="pill-badge emerald" title="Completion date">${doneDate}</span></div>
            ${renderListThumbnail([cut])}
            <div class="archive-item-info">
              <div class="cut-name">${escapeCardName(cut.name)}</div>
              ${renderCompletedWeights(startWeight, w, weightChange)}
            </div>`;
          item.addEventListener('click', () => {
            state.selectedCutId = cut.id;
            openInspectorSheet();
          });
          list.append(item);
        }
      }
    }
  }

  function refreshWorkshopArchiveIfOpen() {
    const overlay = document.getElementById('workshop-archive-overlay');
    const list = document.getElementById('workshop-archive-list');
    if (!overlay || !list || overlay.classList.contains('hidden') || !overlay.classList.contains('is-open')) return;
    const panel = overlay.querySelector('.archive-panel');
    const scroll = panel ? panel.scrollTop : 0;
    renderWorkshopArchiveList(list);
    if (panel) panel.scrollTop = scroll;
  }

  function openWorkshopArchive() {
    const overlay = document.getElementById('workshop-archive-overlay');
    const list = document.getElementById('workshop-archive-list');
    if (!overlay || !list) return;
    const welcome = document.querySelector('.workshop-welcome');
    const rect = welcome?.getBoundingClientRect();
    overlay.style.top = rect ? `${Math.max(0, Math.round(rect.top))}px` : '0';
    renderWorkshopArchiveList(list);
    const panel = overlay.querySelector('.archive-panel');
    if (panel) panel.scrollTop = 0;
    overlay.classList.remove('hidden');
    void overlay.offsetWidth;
    overlay.classList.add('is-open');
  }
  function closeWorkshopArchive(immediate = false) {
    const overlay = document.getElementById('workshop-archive-overlay');
    if (!overlay) return;
    overlay.classList.remove('is-open');
    if (immediate) {
      overlay.classList.add('hidden');
      overlay.style.top = '';
      return;
    }
    setTimeout(() => { overlay.classList.add('hidden'); overlay.style.top = ''; }, 250);
  }

  return { renderWorkshop, refreshWorkshopArchiveIfOpen, openWorkshopArchive, closeWorkshopArchive };
}
