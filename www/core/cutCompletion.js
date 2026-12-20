import { completeCut } from './api.js?v=revert-eq-2';
import { batchPieceLabel } from './batchView.js?v=card-text-1';
import { computeCutMetrics, computeFridgeScheduleInfo, getLatestCutWeight, hasCuringBaseline } from './curingMath.js?v=batch-summary-1';

export function createCutCompletion({
  state, bindDialogBackdrop, closeInspectorSheet, openConfirmModal, refreshWorkspace,
  showToast, CLOCK_SVG, COMPLETE_TICK_SVG,
}) {
  let completionPromptBusy = false;
  let completionPromptTimer = null;
  let completionPromptMemory = {};

  function completionPromptKey() {
    return 'curing-chamber.completion-prompt.' + (state.session?.user?.id || 'local');
  }

  function completionSignature(cut) {
    const logs = (cut.logs || []).map(log => [log.id || '', Number(log.weight_g), log.logged_date || ''].join(':'))
      .sort().join('|');
    return [
      cut.zone, cut.status, cut.sheet_status || '', cut.eq_only ? '1' : '0',
      cut.start_weight_g || '', cut.current_weight_g || '', cut.green_weight_g || '',
      cut.target_min_pct ?? '', cut.target_max_pct ?? '',
      cut.chamber_start_date || '', cut.start_date || '', cut.ready_date || '',
      JSON.stringify(cut.eq_rests || []), logs,
    ].join('~');
  }

  function readCompletionPromptAsked() {
    try {
      const value = JSON.parse(localStorage.getItem(completionPromptKey()) || '{}');
      return value && typeof value === 'object' ? value : {};
    } catch {
      return completionPromptMemory;
    }
  }

  function markCompletionPromptAsked(cuts) {
    const asked = readCompletionPromptAsked();
    for (const cut of cuts) asked[cut.id] = completionSignature(cut);
    completionPromptMemory = asked;
    try { localStorage.setItem(completionPromptKey(), JSON.stringify(asked)); } catch { /* Keep it in memory. */ }
  }

  function isCompletionPromptAsked(cut) {
    return readCompletionPromptAsked()[cut.id] === completionSignature(cut);
  }

  function isCutReadyToComplete(cut, source = 'curing') {
    if (!cut || cut.status !== 'active' || !(Number(cut.start_weight_g) > 0)) return false;
    if (source === 'fridge') {
      if (cut.zone !== 'fridge' || cut.eq_only || !hasCuringBaseline(cut)) return false;
      const schedule = computeFridgeScheduleInfo(cut);
      if (schedule.daysRemaining == null || schedule.daysRemaining > 0) return false;
    } else if (cut.zone !== 'curing') return false;
    const metrics = computeCutMetrics(cut, cut.logs);
    return metrics.lossPct >= metrics.lossMin;
  }

  function completionPromptDetail(cut, source) {
    const latest = getLatestCutWeight(cut, cut.logs);
    const metrics = computeCutMetrics(cut, cut.logs);
    const range = metrics.lossMin === metrics.lossMax ? `${metrics.lossMin}%` : `${metrics.lossMin}–${metrics.lossMax}%`;
    return `${latest > 0 ? latest + ' g' : 'No weight'} · Loss ${metrics.lossPct.toFixed(1)}% · Target ${range}${source === 'fridge' ? ' · EQ done' : ''}`;
  }

  function openCompletionPrompt(readyCuts, { total = null, source = 'curing', groupBatches = false } = {}) {
    if (!readyCuts.length || completionPromptBusy) return Promise.resolve(false);
    completionPromptBusy = true;
    markCompletionPromptAsked(readyCuts);
    const multi = readyCuts.length > 1 || (Number.isFinite(total) && total > 1);
    const chamber = source === 'fridge' ? 'EQ Fridge' : 'curing';
    return new Promise(resolve => {
      const dialog = document.createElement('dialog');
      dialog.id = 'completion-prompt-dialog';
      dialog.className = 'app-dialog';
      dialog.setAttribute('aria-labelledby', 'completion-prompt-title');

      const head = document.createElement('div');
      head.className = 'modal-head';
      const title = document.createElement('h2');
      title.className = 'modal-title';
      title.id = 'completion-prompt-title';
      title.textContent = multi ? 'Ready to complete' : 'Complete cut?';
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'icon-btn-muted';
      close.setAttribute('aria-label', 'Close move to completed');
      close.textContent = '✕';
      head.append(title, close);

      const message = document.createElement('p');
      message.className = 'sheet-meta';
      if (multi) {
        const count = readyCuts.length;
        const one = count === 1;
        if (source === 'fridge') {
          message.textContent = `${count} piece${one ? '' : 's'} finished EQ and ${one ? 'is' : 'are'} ready to complete. Uncheck ${one ? 'the piece' : 'pieces'} to keep in ${chamber}.`;
        } else {
          message.textContent = `${count} piece${one ? '' : 's'} ${one ? 'is' : 'are'} ready to complete. Uncheck ${one ? 'the piece' : 'pieces'} to keep in curing.`;
        }
      } else {
        message.textContent = source === 'fridge'
          ? 'Your cut finished EQ and is within target range. Move it to Completed?'
          : 'Your cut is within curing range. Move it to Completed?';
      }
      dialog.append(head, message);

      let rows = [];
      if (multi) {
        const list = document.createElement('div');
        list.className = 'completion-list';
        const groups = new Map();
        const sorted = [...readyCuts].sort((a, b) =>
          String(a.batch_name || '').localeCompare(String(b.batch_name || ''), undefined, { numeric: true })
          || batchPieceLabel(a).localeCompare(batchPieceLabel(b), undefined, { numeric: true }));
        if (groupBatches) {
          for (const cut of sorted) {
            const key = cut.batch_id || '__single';
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(cut);
          }
        } else {
          groups.set('__all', sorted);
        }
        for (const [key, cuts] of groups) {
          if (groupBatches) {
            const heading = document.createElement('h3');
            heading.className = 'batch-delete-group';
            heading.textContent = key === '__single' ? 'Single cuts' : (cuts[0].batch_name || 'Batch');
            list.append(heading);
          }
          for (const cut of cuts) {
            const row = document.createElement('label');
            row.className = 'batch-check-row';
            const check = document.createElement('input');
            check.type = 'checkbox';
            check.checked = true;
            const copy = document.createElement('span');
            copy.className = 'batch-check-text';
            const name = document.createElement('span');
            name.textContent = batchPieceLabel(cut);
            const detail = document.createElement('small');
            detail.className = 'batch-check-detail';
            detail.textContent = completionPromptDetail(cut, source);
            copy.append(name, detail);
            row.append(check, copy);
            list.append(row);
            rows.push({ cut, check });
          }
        }
        dialog.append(list);
      } else {
        const detail = document.createElement('p');
        detail.className = 'sheet-meta completion-single';
        detail.textContent = `${batchPieceLabel(readyCuts[0])} · ${completionPromptDetail(readyCuts[0], source)}`;
        dialog.append(detail);
      }

      const status = document.createElement('p');
      status.className = 'error-banner hidden';
      status.setAttribute('role', 'status');
      const footer = document.createElement('div');
      footer.className = 'completion-footer';
      const keep = document.createElement('button');
      keep.type = 'button';
      keep.className = 'btn-secondary';
      keep.innerHTML = CLOCK_SVG + (source === 'fridge' ? 'Keep in EQ Fridge' : 'Keep in curing');
      const confirm = document.createElement('button');
      confirm.type = 'button';
      confirm.className = 'btn-emerald btn-tick';
      confirm.innerHTML = COMPLETE_TICK_SVG;
      const confirmLabel = document.createElement('span');
      confirmLabel.textContent = 'Complete cut';
      confirm.append(confirmLabel);
      footer.append(keep, confirm);
      dialog.append(status, footer);
      document.body.append(dialog);
      bindDialogBackdrop(dialog);

      let saving = false;
      let settled = false;
      let result = false;
      const updateConfirm = () => {
        if (!rows.length) {
          confirm.disabled = saving;
          return;
        }
        const count = rows.filter(row => row.check.checked).length;
        confirm.disabled = saving || count === 0;
        confirmLabel.textContent = count === 0 ? 'Complete cut' : count === 1 ? 'Complete cut' : `Complete ${count} cuts`;
        keep.disabled = saving;
        close.disabled = saving;
      };
      for (const row of rows) row.check.addEventListener('change', updateConfirm);
      updateConfirm();

      close.onclick = () => { if (!saving) dialog.close(); };
      keep.onclick = () => { if (!saving) dialog.close(); };
      dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
      dialog.addEventListener('close', () => {
        if (dialog.isConnected) dialog.remove();
        if (settled) return;
        settled = true;
        completionPromptBusy = false;
        resolve(result);
      }, { once: true });

      confirm.onclick = async () => {
        if (saving) return;
        const selected = rows.length
          ? rows.filter(row => row.check.checked).map(row => row.cut)
          : [readyCuts[0]];
        if (!selected.length) return;
        saving = true;
        updateConfirm();
        status.classList.add('hidden');
        try {
          for (const cut of selected) await completeCut(cut, cut.notes || '');
          result = true;
          if (dialog.open) dialog.close();
          if (selected.some(cut => cut.id === state.selectedCutId)) closeInspectorSheet(false);
          await refreshWorkspace();
          showToast(selected.length === 1 ? 'Moved cut to Completed.' : `Moved ${selected.length} cuts to Completed.`);
        } catch (error) {
          saving = false;
          updateConfirm();
          status.textContent = error.message || 'Could not move the cut to Completed.';
          status.classList.remove('hidden');
          refreshWorkspace().catch(() => {});
        }
      };
      dialog.showModal();
    });
  }

  function maybePromptReadyCuts(cuts, { total = null, source = 'curing', groupBatches = false } = {}) {
    const ready = cuts.filter(cut => cut && isCutReadyToComplete(cut, source) && !isCompletionPromptAsked(cut));
    if (!ready.length) return Promise.resolve(false);
    return openCompletionPrompt(ready, { total, source, groupBatches });
  }

  function scheduleReadyEqCompletionPrompt(delay = 350) {
    clearTimeout(completionPromptTimer);
    completionPromptTimer = setTimeout(() => {
      completionPromptTimer = null;
      if (document.hidden || state.drag || completionPromptBusy) return;
      if (document.querySelector('dialog[open], .modal-backdrop:not(.hidden)')) return;
      const sheet = document.getElementById('inspector-sheet');
      const sheetOpen = sheet && !sheet.classList.contains('hidden');
      if (sheetOpen) {
        const cut = state.cuts.find(item => item.id === state.selectedCutId && item.status === 'active');
        if (cut && cut.zone === 'fridge' && isCutReadyToComplete(cut, 'fridge') && !isCompletionPromptAsked(cut)) {
          openCompletionPrompt([cut], { source: 'fridge', total: 1 });
        }
        return;
      }
      if (state.activeTab !== 'fridge') return;
      const ready = state.cuts.filter(cut => isCutReadyToComplete(cut, 'fridge') && !isCompletionPromptAsked(cut));
      if (ready.length) openCompletionPrompt(ready, { source: 'fridge', groupBatches: true });
    }, delay);
  }

  async function completeCutWithConfirm(cut) {
    if (!cut || cut.status === 'completed') return;
    const confirmed = await openConfirmModal({
      title: 'Complete cut?',
      message: `Mark "${cut.name}" as completed?`,
      confirmLabel: 'Complete cut',
      danger: false,
      complete: true,
    });
    if (!confirmed) return;
    try {
      await completeCut(cut, cut.notes || '');
      closeInspectorSheet(false);
      await refreshWorkspace();
    } catch (error) {
      showToast(error.message || 'Could not complete the cut.');
    }
  }

  return { completeCutWithConfirm, maybePromptReadyCuts, scheduleReadyEqCompletionPrompt };
}
