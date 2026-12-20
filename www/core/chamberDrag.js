import { supabase } from './supabaseClient.js';
import { deleteCut } from './api.js?v=revert-eq-2';
import { canEnterPostCureEq } from './curingMath.js?v=batch-summary-1';

export function createChamberDrag({
  state, viewStack, CHAMBERS_ORDER, getChamberMeta, switchToTabWithDirection,
  gridHighlightSelected, openInspectorSheet, getChamberView, getBatchView, cutsForTab,
  renderAll, openConfirmModal, ensureSelectedCut, showToast, completeCutWithConfirm,
  openPullModalForCut, openPrepHangModalForCut,
}) {
  function triggerCardWiggle(card) {
    card.classList.remove('is-wiggling');
    void card.offsetWidth;
    card.classList.add('is-wiggling');
    setTimeout(() => card.classList.remove('is-wiggling'), 480);
  }

  function clearHoldTimer() {
    if (state.holdState?.timer) {
      clearTimeout(state.holdState.timer);
    }
  }

  /* Tap = Open Log Sheet | Hold = Wiggle (and arm drag) */
  function bindCardPressGestures(card, cutId) {
    const batchId = card.dataset.batchId;
    const sourceZone = state.activeTab;
    card.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      clearHoldTimer();

      const holdEntry = {
        pointerId: e.pointerId,
        cutId,
        batchId,
        sourceZone,
        card,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
        wiggled: false,
        timer: null,
      };

      holdEntry.timer = setTimeout(() => {
        if (!state.holdState || state.holdState.pointerId !== e.pointerId || state.holdState.moved) return;
        holdEntry.wiggled = true;
        card.style.touchAction = 'none';
        document.body.classList.add('is-wiggling-armed');
        state.selectedCutId = cutId;
        gridHighlightSelected(cutId);
        triggerCardWiggle(card);
        window.onboarding?.lessonEvent?.('cutDragArmed');
        if (document.body.classList.contains('show-lesson-drag-guides')) {
          syncDragTargets();
          updateEdgeGuideLabels();
        }
      }, 360);

      state.holdState = holdEntry;
    });

    card.addEventListener('click', () => {
      if (Date.now() < state.suppressClickUntil) return;
      if (state.drag) return;
      if (batchId) {
        viewStack.length = 0;
        getBatchView().open(batchId, sourceZone);
        return;
      }
      state.selectedCutId = cutId;
      gridHighlightSelected(cutId);
      viewStack.length = 0;
      openInspectorSheet();
    });
    if (batchId) card.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      card.click();
    });
  }

  function chamberDisplayLabel(tabKey) {
    if (tabKey === 'completed') return 'Completed';
    const meta = getChamberMeta(tabKey);
    return meta?.title || tabKey;
  }

  function clearDragAutoScroll() {
    if (state.dragScrollTimer) {
      clearInterval(state.dragScrollTimer);
      state.dragScrollTimer = null;
    }
    state.dragScrollDir = 0;
  }

  function clearEdgeState() {
    state.edgeDir = 0;
    if (state.edgeTimer) {
      clearInterval(state.edgeTimer);
      state.edgeTimer = null;
    }
    clearDragAutoScroll();
    clearHoveredNavTabs();
    setEdgeGuideTargetTheme(document.getElementById('edge-guide-left'), null, false);
    setEdgeGuideTargetTheme(document.getElementById('edge-guide-right'), null, false);
    removeDragGhost();
        document.body.classList.remove('is-dragging-cut');
    const leftEl = document.getElementById('edge-guide-left');
    const rightEl = document.getElementById('edge-guide-right');
    if (leftEl) {
      leftEl.classList.remove('is-hot');
      leftEl.textContent = '';
    }
    if (rightEl) {
      rightEl.classList.remove('is-hot');
      rightEl.textContent = '';
    }
    const trashEl = document.getElementById('drag-trash-zone');
    if (trashEl) trashEl.classList.remove('is-hot');
    document.querySelectorAll('.bottom-nav .nav-tab').forEach((b) => b.classList.remove('is-edge-target'));
  }

  function syncDragTargets() {
    const area = document.getElementById('chamber-scroll-area').getBoundingClientRect();
    const nav = document.querySelector('.bottom-nav').getBoundingClientRect();
    const top = Math.round(area.top + 8);
    const bottom = Math.round(window.innerHeight - nav.top + 8);
    document.body.style.setProperty('--drag-guide-top', `${top}px`);
    document.body.style.setProperty('--drag-target-bottom', `${bottom}px`);
  }

  function setEdgeGuideTargetTheme(el, targetTab, isHot) {
    if (!el) return;
    el.classList.remove(
      'is-hot',
      'edge-theme--fridge',
      'edge-theme--curing',
      'edge-theme--fermentation',
      'edge-theme--completed'
    );
    if (targetTab && ['fridge', 'curing', 'fermentation', 'completed'].includes(targetTab)) {
      el.classList.add(`edge-theme--${targetTab}`);
    }
    if (isHot) {
      el.classList.add('is-hot');
    }
  }


  function getActiveEdgeTargetTab() {
    if (!state.edgeDir) return null;
    const curIdx = Math.max(0, CHAMBERS_ORDER.indexOf(state.activeTab));
    const nextIdx = (curIdx + state.edgeDir + CHAMBERS_ORDER.length) % CHAMBERS_ORDER.length;
    return CHAMBERS_ORDER[nextIdx] || null;
  }

  function abortRunawayDrag() {
    if (!state.drag && !state.holdState && !state.edgeDir && !state.edgeTimer) return;
    const d = state.drag;
    state.drag = null;
    clearHoldTimer();
    if (state.holdState?.card) state.holdState.card.style.touchAction = '';
    state.holdState = null;
    if (d?.card) {
      d.card.style.touchAction = '';
      d.card.classList.remove('is-dragging');
    }
    document.body.classList.remove('is-dragging-cut', 'is-wiggling-armed');
    clearCardHoverFeedback();
    clearEdgeState();
  }

  function stepChamberFromEdge(dir) {
    if (!state.drag || !dir) {
      clearEdgeState();
      return;
    }
    const curIdx = Math.max(0, CHAMBERS_ORDER.indexOf(state.activeTab));
    const nextIdx = (curIdx + dir + CHAMBERS_ORDER.length) % CHAMBERS_ORDER.length;
    const targetTab = CHAMBERS_ORDER[nextIdx];
    const activeDragCutId = state.drag?.cutId || null;
    switchToTabWithDirection(targetTab, dir);
    if (state.drag && activeDragCutId) {
      const nextCard = document.querySelector(`#cuts-grid .cut-card[data-cut-id="${activeDragCutId}"]`);
      if (nextCard) {
        state.drag.card = nextCard;
        nextCard.classList.add('is-dragging');
      }
    }
    updateEdgeGuideLabels(dir);
  }

  function updateEdgeGuideLabels(activeDir = 0) {
    const curIdx = Math.max(0, CHAMBERS_ORDER.indexOf(state.activeTab));
    const prevTab = CHAMBERS_ORDER[(curIdx - 1 + CHAMBERS_ORDER.length) % CHAMBERS_ORDER.length];
    const nextTab = CHAMBERS_ORDER[(curIdx + 1) % CHAMBERS_ORDER.length];

    const leftEl = document.getElementById('edge-guide-left');
    const rightEl = document.getElementById('edge-guide-right');
    if (leftEl) {
      leftEl.textContent = `‹ ${chamberDisplayLabel(prevTab)}`;
      leftEl.classList.toggle('hidden', activeDir !== -1);
      setEdgeGuideTargetTheme(leftEl, prevTab, activeDir === -1);
    }
    if (rightEl) {
      rightEl.textContent = `${chamberDisplayLabel(nextTab)} ›`;
      rightEl.classList.toggle('hidden', activeDir !== 1);
      setEdgeGuideTargetTheme(rightEl, nextTab, activeDir === 1);
    }

    const targetTab = activeDir === -1 ? prevTab : (activeDir === 1 ? nextTab : null);
    document.querySelectorAll('.bottom-nav .nav-tab').forEach((btn) => {
      const t = btn.getAttribute('data-nav-tab');
      btn.classList.toggle('is-edge-target', Boolean(targetTab && t === targetTab));
    });
  }

  function updateEdgeSwitch(clientX, clientY) {
    syncDragTargets();
    const vw = window.innerWidth || 390;
    const guideTop = document.getElementById('chamber-scroll-area').getBoundingClientRect().top + 8;
    const guideBottom = document.getElementById('drag-trash-zone').getBoundingClientRect().top - 8;
    const edgePx = 38;
    let dir = 0;
    if (clientY >= guideTop && clientY <= guideBottom) {
      if (clientX <= edgePx) dir = -1;
      else if (clientX >= vw - edgePx) dir = 1;
    }

    updateEdgeGuideLabels(dir);

    if (dir !== state.edgeDir) {
      state.edgeDir = dir;
      if (state.edgeTimer) {
        clearInterval(state.edgeTimer);
        state.edgeTimer = null;
      }
      if (dir !== 0) {
        state.edgeTimer = setInterval(() => {
          if (!state.drag || state.edgeDir !== dir) return;
          stepChamberFromEdge(dir);
        }, 850);
      }
    }
  }


  function getHoveredNavTab(clientX, clientY) {
    let matchedTab = null;
    document.querySelectorAll('.bottom-nav .nav-tab[data-nav-tab]').forEach((btn) => {
      const tab = btn.getAttribute('data-nav-tab');
      const rect = btn.getBoundingClientRect();
      const isHit = rect.width > 0 && rect.height > 0 &&
        clientX >= rect.left - 4 && clientX <= rect.right + 4 &&
        clientY >= rect.top - 8 && clientY <= rect.bottom + 8;
      btn.classList.toggle('is-drop-hot', Boolean(isHit));
      if (isHit && CHAMBERS_ORDER.includes(tab)) {
        matchedTab = tab;
      }
    });
    const completeEl = document.getElementById('drag-complete-zone');
    if (completeEl) {
      const rect = completeEl.getBoundingClientRect();
      const isHit = rect.width > 0 && rect.height > 0 &&
        clientX >= rect.left && clientX <= rect.right &&
        clientY >= rect.top && clientY <= rect.bottom;
      completeEl.classList.toggle('is-hot', Boolean(isHit));
      if (isHit) matchedTab = 'complete';
    }
    return matchedTab;
  }

  function clearHoveredNavTabs() {
    document.querySelectorAll('.bottom-nav .nav-tab[data-nav-tab]').forEach((btn) => {
      btn.classList.remove('is-drop-hot');
    });
  }

  function isOverTrashZone(clientX, clientY) {
    const trashEl = document.getElementById('drag-trash-zone');
    if (!trashEl) return false;
    const rect = trashEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    const over = clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
    trashEl.classList.toggle('is-hot', over);
    return over;
  }

  function updateDragAutoScroll(clientY) {
    const grid = document.getElementById('cuts-grid');
    const scrollArea = document.getElementById('chamber-scroll-area');
    const scroller = (grid && grid.scrollHeight > grid.clientHeight + 4) ? grid : scrollArea;
    if (!scroller) return;

    const rect = scroller.getBoundingClientRect();
    const trashEl = document.getElementById('drag-trash-zone');
    const trashRect = trashEl ? trashEl.getBoundingClientRect() : null;
    const bottomSafeEdge = trashRect && trashRect.top > 0 ? Math.min(rect.bottom, trashRect.top - 14) : rect.bottom;

    let dir = 0;
    if (clientY < rect.top + 56) dir = -1;
    else if (clientY > bottomSafeEdge - 56 && clientY < bottomSafeEdge + 24) dir = 1;

    if (dir !== state.dragScrollDir) {
      state.dragScrollDir = dir;
      if (state.dragScrollTimer) {
        clearInterval(state.dragScrollTimer);
        state.dragScrollTimer = null;
      }
      if (dir !== 0) {
        state.dragScrollTimer = setInterval(() => {
          scroller.scrollTop += dir * 14;
        }, 24);
      }
    }
  }

  function clearCardHoverFeedback() {
    document.querySelectorAll('#cuts-grid .cut-card').forEach((el) => {
      el.classList.remove('is-drop-target', 'is-swap-target', 'is-shoved-left', 'is-shoved-right');
    });
    if (state.drag) {
      state.drag.hoverTargetId = null;
      state.drag.hoverSide = null;
    }
  }

  function updateCardHoverOnly(targetCard, clientX, clientY) {
    const targetCutId = targetCard?.getAttribute('data-cut-id') || null;
    if (!targetCard || !targetCutId || !state.drag || targetCutId === state.drag.cutId) {
      clearCardHoverFeedback();
      return;
    }
    const rect = targetCard.getBoundingClientRect();
    const midX = rect.left + rect.width / 2;
    const listMode = getChamberView().get().view === 'list';
    const placeBefore = !listMode && Math.abs(clientX - midX) > 4
      ? clientX < midX
      : clientY < rect.top + rect.height / 2;
    const source = state.cuts.find(cut => cut.id === state.drag.cutId);
    const sourceTab = source?.status === 'completed' ? 'completed' : source?.zone;
    const centered = !listMode && Math.abs(clientX - midX) <= rect.width * 0.22
      && clientY >= rect.top && clientY <= rect.bottom;
    const side = centered && sourceTab === state.activeTab ? 'swap' : placeBefore ? 'before' : 'after';

    if (state.drag.hoverTargetId === targetCutId && state.drag.hoverSide === side) {
      return;
    }

    clearCardHoverFeedback();
    targetCard.classList.add('is-drop-target');
    targetCard.classList.add(side === 'swap' ? 'is-swap-target' : placeBefore ? 'is-shoved-right' : 'is-shoved-left');
    state.drag.hoverTargetId = targetCutId;
    state.drag.hoverSide = side;
  }

  function findNearestCutCard(clientX, clientY, excludeCutId = null, maxDist = 96) {
    let bestCard = null;
    let bestDist = maxDist;
    document.querySelectorAll('#cuts-grid .cut-card[data-cut-id]').forEach((card) => {
      const id = card.getAttribute('data-cut-id');
      if (!id || id === excludeCutId) return;
      const r = card.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const dist = Math.hypot(clientX - cx, clientY - cy);
      if (dist < bestDist) {
        bestDist = dist;
        bestCard = card;
      }
    });
    return bestCard;
  }

  async function commitHoverReorderIfAny(hoverTargetId = null, hoverSide = null, draggedCutId = null) {
    const targetCutId = hoverTargetId || state.drag?.hoverTargetId;
    const sourceCutId = draggedCutId || state.drag?.cutId;
    const side = hoverSide || state.drag?.hoverSide || 'after';
    if (!targetCutId || !sourceCutId || targetCutId === sourceCutId) return false;

    const tabCuts = getChamberView().sort(cutsForTab(state.activeTab));
    const groups = new Map();
    for (const cut of tabCuts) {
      const key = cut.batch_id ? `batch:${cut.batch_id}` : cut.id;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(cut);
    }
    const reorderedGroups = [...groups.values()];
    const fromIdx = reorderedGroups.findIndex(group => group[0].id === sourceCutId);
    const targetIdx = reorderedGroups.findIndex(group => group[0].id === targetCutId);
    if (fromIdx === -1 || targetIdx === -1) return false;

    if (side === 'swap') {
      [reorderedGroups[fromIdx], reorderedGroups[targetIdx]] = [reorderedGroups[targetIdx], reorderedGroups[fromIdx]];
    } else {
      const [moved] = reorderedGroups.splice(fromIdx, 1);
      let insertIdx = side === 'before' ? targetIdx : targetIdx + 1;
      if (fromIdx < targetIdx) insertIdx -= 1;
      insertIdx = Math.max(0, Math.min(reorderedGroups.length, insertIdx));
      if (insertIdx === fromIdx) return false;
      reorderedGroups.splice(insertIdx, 0, moved);
    }
    const reordered = reorderedGroups.flat();
    const tab = state.activeTab;
    const { error } = await supabase.rpc('reorder_chamber_cuts', {
      chamber_tab: tab, ordered_ids: reordered.map(item => item.id),
    });
    if (error) throw error;
    reordered.forEach((item, index) => { item.sort_order = index + 1; });
    if (getChamberView().get(tab).sort !== 'manual') getChamberView().useManual(tab);
    return true;
  }

  document.addEventListener('touchmove', (e) => {
    if (state.drag || state.holdState?.wiggled) {
      if (e.cancelable) e.preventDefault();
    }
  }, { passive: false });

  document.addEventListener('click', (e) => {
    if (Date.now() < state.suppressClickUntil && !e.target.closest?.('#batch-dialog')) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  let _dragGhostEl = null;
  let _dragGhostOffsetX = 0;
  let _dragGhostOffsetY = 0;

  function ensureDragGhost(sourceCard, clientX, clientY) {
    removeDragGhost();
    if (!sourceCard) return;
    const rect = sourceCard.getBoundingClientRect();
    const cx = Number.isFinite(clientX) ? clientX : rect.left + rect.width / 2;
    const cy = Number.isFinite(clientY) ? clientY : rect.top + rect.height / 2;
    const w = Math.max(1, sourceCard.offsetWidth);
    const h = Math.max(1, sourceCard.offsetHeight);

    const ghost = sourceCard.cloneNode(true);
    ghost.id = 'drag-floating-ghost';
    ghost.setAttribute('aria-hidden', 'true');
    ghost.removeAttribute('tabindex');
    ghost.removeAttribute('role');
    const layoutProperties = [
      'display', 'grid-template-rows', 'grid-template-columns', 'grid-auto-rows', 'grid-auto-columns',
      'grid-row', 'grid-column', 'align-items', 'align-content', 'justify-content',
      'flex-direction', 'row-gap', 'column-gap', 'padding', 'text-align',
    ];
    const preserveLayout = (source, clone) => {
      const layout = getComputedStyle(source);
      for (const property of layoutProperties) clone.style.setProperty(property, layout.getPropertyValue(property));
    };
    preserveLayout(sourceCard, ghost);
    [...sourceCard.children].forEach((child, index) => preserveLayout(child, ghost.children[index]));
    const progress = sourceCard.querySelector('.batch-card-progress');
    if (progress) preserveLayout(progress, ghost.querySelector('.batch-card-progress'));
    ghost.classList.remove('is-selected', 'is-dragging', 'is-wiggling', 'is-drop-target', 'is-swap-target', 'is-shoved-left', 'is-shoved-right');
    ghost.classList.add('is-floating-ghost');
    ghost.style.position = 'fixed';
    ghost.style.left = '0px';
    ghost.style.top = '0px';
    ghost.style.width = `${w}px`;
    ghost.style.height = `${h}px`;
    ghost.style.margin = '0';
    ghost.style.boxSizing = 'border-box';
    ghost.style.touchAction = 'none';
    ghost.style.pointerEvents = 'none';
    ghost.style.transition = 'none';
    ghost.style.animation = 'none';
    ghost.style.transformOrigin = 'center center';
    ghost.style.zIndex = '95';

    _dragGhostOffsetX = cx - (rect.left + rect.width / 2);
    _dragGhostOffsetY = cy - (rect.top + rect.height / 2);
    document.body.appendChild(ghost);
    _dragGhostEl = ghost;
    moveDragGhost(cx, cy);
  }

  function moveDragGhost(clientX, clientY) {
    if (!_dragGhostEl || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return;
    const gw = _dragGhostEl.offsetWidth || 0;
    const gh = _dragGhostEl.offsetHeight || 0;
    const x = Math.round(clientX - _dragGhostOffsetX - gw / 2);
    const y = Math.round(clientY - _dragGhostOffsetY - gh / 2);
    _dragGhostEl.style.transform = `translate3d(${x}px, ${y}px, 0) scale(1.04) rotate(-1.5deg)`;
  }

  function removeDragGhost() {
    if (_dragGhostEl && _dragGhostEl.parentNode) {
      _dragGhostEl.parentNode.removeChild(_dragGhostEl);
    }
    _dragGhostEl = null;
    _dragGhostOffsetX = 0;
    _dragGhostOffsetY = 0;
  }

  function bindGlobalDrag() {
    document.addEventListener('pointermove', (e) => {
      if (state.holdState && e.pointerId === state.holdState.pointerId && !state.drag) {
        const dist = Math.hypot(e.clientX - state.holdState.startX, e.clientY - state.holdState.startY);
        if (dist > 6) {
          state.holdState.moved = true;
          if (!state.holdState.wiggled) {
            clearHoldTimer();
            state.holdState = null;
            return;
          }
          if (e.cancelable) e.preventDefault();
          state.drag = {
            pointerId: e.pointerId,
            cutId: state.holdState.cutId,
            batchId: state.holdState.batchId,
            sourceZone: state.holdState.sourceZone,
            card: state.holdState.card,
            hoverTargetId: null,
            hoverSide: null,
          };
        ensureDragGhost(state.holdState.card, e.clientX, e.clientY);
          state.holdState.card.classList.add('is-dragging');
          document.body.classList.add('is-dragging-cut');
          state.suppressClickUntil = Date.now() + 500;
        }
      }

      if (state.drag && e.pointerId === state.drag.pointerId) {
        const vw = window.innerWidth || 390;
        const vh = window.innerHeight || 844;
        if (!Number.isFinite(e.clientX) || !Number.isFinite(e.clientY) || e.clientX < -24 || e.clientX > vw + 24 || e.clientY < -24 || e.clientY > vh + 24) {
          abortRunawayDrag();
          return;
        }
        if (e.cancelable) e.preventDefault();
        moveDragGhost(e.clientX, e.clientY);
        updateEdgeSwitch(e.clientX, e.clientY);
        const hoveredNavTab = getHoveredNavTab(e.clientX, e.clientY);
        updateDragAutoScroll(e.clientY);
        const overTrash = isOverTrashZone(e.clientX, e.clientY);
        if (!overTrash && !hoveredNavTab && state.edgeDir === 0) {
          const hitEl = document.elementFromPoint(e.clientX, e.clientY);
          const hitCard = hitEl?.closest('#cuts-grid .cut-card[data-cut-id]');
          if (hitCard?.dataset.batchId && !state.drag.batchId && state.drag.sourceZone === state.activeTab) {
            clearCardHoverFeedback();
            hitCard.classList.add('is-drop-target');
          } else {
            const targetCard = hitCard || findNearestCutCard(e.clientX, e.clientY, state.drag.cutId);
            updateCardHoverOnly(targetCard, e.clientX, e.clientY);
          }
        } else {
          clearCardHoverFeedback();
        }
      }
    }, { passive: false });

    const finishPressOrDrag = async (e, commit) => {
      if (!state.drag && state.holdState && e.pointerId === state.holdState.pointerId) {
        clearHoldTimer();
        if (state.holdState.card) state.holdState.card.style.touchAction = '';
        state.holdState = null;
        document.body.classList.remove('is-wiggling-armed');
      }
      if (state.drag && e.pointerId === state.drag.pointerId) {
        const d = state.drag;
        const droppedOnTrash = commit && isOverTrashZone(e.clientX, e.clientY);
        const navDropTab = commit && !droppedOnTrash ? getHoveredNavTab(e.clientX, e.clientY) : null;
        const edgeTargetTab = commit && !droppedOnTrash && !navDropTab ? getActiveEdgeTargetTab() : null;
        const targetChamberTab = navDropTab || edgeTargetTab || null;
        const landedTab = targetChamberTab || state.activeTab;
        const savedHoverTargetId = targetChamberTab ? null : (d.hoverTargetId || null);
        const savedHoverSide = targetChamberTab ? null : (d.hoverSide || null);
        const savedDraggedCutId = d.cutId;
        const dropBatchId = commit && !droppedOnTrash && !targetChamberTab
          ? document.elementFromPoint(e.clientX, e.clientY)?.closest('#cuts-grid .cut-card[data-batch-id]')?.dataset.batchId
          : null;
        state.drag = null;
        state.holdState = null;
        removeDragGhost();
        document.body.classList.remove('is-dragging-cut', 'is-wiggling-armed');
        if (d.card) {
          d.card.style.touchAction = '';
          d.card.classList.remove('is-dragging');
        }
        clearCardHoverFeedback();
        updateEdgeGuideLabels(0);
        clearEdgeState();

        if (!commit) return;
        if (d.batchId) {
          if (droppedOnTrash) {
            await getBatchView().deletePieces(d.batchId, d.sourceZone);
          } else if (landedTab === 'complete') {
            return;
          } else if (landedTab !== d.sourceZone) {
            getBatchView().move(d.batchId, d.sourceZone, landedTab);
          } else if (await commitHoverReorderIfAny(savedHoverTargetId, savedHoverSide, savedDraggedCutId)) {
            renderAll();
          }
          return;
        }
        const cut = state.cuts.find((c) => c.id === d.cutId);
        if (!cut) return;
        if (dropBatchId && !cut.batch_id && landedTab === d.sourceZone) {
          getBatchView().confirmAdd(cut, dropBatchId, landedTab);
          return;
        }

        if (droppedOnTrash) {
          const confirmed = await openConfirmModal({
            title: 'Delete Cut',
            message: `Delete "${cut.name}"? This cannot be undone.`,
            confirmLabel: 'Delete cut',
          });
          if (!confirmed) return;
          try {
            await deleteCut(cut.id);
            state.cuts = state.cuts.filter((c) => c.id !== cut.id);
            if (state.selectedCutId === cut.id) state.selectedCutId = '';
            ensureSelectedCut();
            renderAll();
          } catch (err) {
            console.error('Failed to delete cut:', err);
            showToast(err.message || 'Failed to delete cut.');
          }
          return;
        }

        if (landedTab === 'complete') {
          if (cut.status !== 'completed') {
            state.selectedCutId = cut.id;
            gridHighlightSelected(cut.id);
            await completeCutWithConfirm(cut);
          }
          return;
        }
        if (landedTab === 'completed') {
          if (cut.status !== 'completed') {
            state.selectedCutId = cut.id;
            gridHighlightSelected(cut.id);
            await completeCutWithConfirm(cut);
          } else if (await commitHoverReorderIfAny(savedHoverTargetId, savedHoverSide, savedDraggedCutId)) {
            renderAll();
          }
          return;
        }

        if (cut.status === 'completed') {
          state.selectedCutId = cut.id;
          if (landedTab === 'fridge') {
            openPullModalForCut(cut, canEnterPostCureEq(cut) ? 'eq_post_cure' : 'eq_mid_cure', { equalizationOnly: true });
          } else {
            openPrepHangModalForCut(cut, landedTab);
          }
          return;
        }

        if (cut.zone === landedTab) {
          if (await commitHoverReorderIfAny(savedHoverTargetId, savedHoverSide, savedDraggedCutId)) {
            renderAll();
          }
          return;
        }

        if ((cut.zone === 'curing' || cut.zone === 'fermentation') && (landedTab === 'curing' || landedTab === 'fermentation')) {
          state.selectedCutId = cut.id;
          gridHighlightSelected(cut.id);
          openPrepHangModalForCut(cut, landedTab);
          return;
        }

        if ((cut.zone === 'curing' || cut.zone === 'fermentation') && landedTab === 'fridge') {
          if (targetChamberTab && state.activeTab !== landedTab) {
            switchToTabWithDirection(landedTab, -1);
          }
          const draggedId = cut.id;
          state.selectedCutId = draggedId;
          const pm = document.getElementById('pull-modal');
          if (pm) {
            pm.dataset.dropHoverTargetId = savedHoverTargetId || '';
            pm.dataset.dropHoverSide = savedHoverSide || '';
          }
          openPullModalForCut(cut, 'eq_mid_cure', { equalizationOnly: true });
          return;
        }

        if (cut.zone === 'fridge' && (landedTab === 'curing' || landedTab === 'fermentation')) {
          if (edgeTargetTab && state.activeTab !== landedTab) {
            switchToTabWithDirection(landedTab, state.edgeDir || 1);
          }
          state.selectedCutId = cut.id;
          gridHighlightSelected(cut.id);
          openPrepHangModalForCut(cut, landedTab);
          return;
        }
        return;
      }
    };

    const finishDrop = (e) => {
      finishPressOrDrag(e, true).catch((err) => {
        renderAll();
        showToast(err.message || 'Failed to save the drop.');
      });
    };
    document.addEventListener('pointerup', finishDrop);
    window.addEventListener('pointerup', (e) => {
      if (state.drag && e.pointerId === state.drag.pointerId) finishDrop(e);
    });
    document.addEventListener('pointercancel', (e) => finishPressOrDrag(e, false));
    window.addEventListener('pointercancel', () => abortRunawayDrag());
    window.addEventListener('blur', () => abortRunawayDrag());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) abortRunawayDrag();
    });
  }

  return { bindCardPressGestures, bindGlobalDrag, clearHoldTimer };
}
