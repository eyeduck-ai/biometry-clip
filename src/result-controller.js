import {resultCsvHeader, resultCsvRows, resultExportMetadata} from './result-model.js';
import {resultHistoryMarkup, resultDetailMarkup, associationLabel, examFilter, matchesExam} from './result-ui.js';
import {resultComparisonMarkup, bindResultComparison} from './result-comparison.js';
import {selectExamHistory, loadHistoryRuns} from './exam-history.js';
import {examHistoryMarkup, bindExamHistory} from './exam-history-ui.js';
import * as resultPlatform from './result-platform.js';

function download(parts, filename, type) {
  const url = URL.createObjectURL(new Blob(parts, {type}));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export function createResultController({
  sites, hostTabId, preferredTab, patients, imports = () => [], currentSelection, sessionGuard,
  isVisible, hasDialog, redraw, showDialog, closeDialog, toast, flush, platform = resultPlatform,
}) {
  const {resultRequest, resultTabs, subscribeResults, resultExtension} = platform;
  const state = {
    targets: [], targetId: hostTabId != null ? String(hostTabId) : '', watch: {}, scope: 'current',
    runs: [], filter: {}, cursor: null, pages: 0, loading: false, historyError: false,
  };
  let generation = 0, refreshTimer, detail, selectionKey, comparison = {};
  let history, historyState = {};
  const active = () => isVisible() && !hasDialog();
  const isHistory = () => state.scope === 'history';
  const historyContext = () => selectExamHistory(currentSelection(), patients(), imports());
  function selectedKey() {
    const selection = currentSelection();
    return JSON.stringify([sessionGuard().caseToken, selection?.patientId, selection?.measurementId, selection?.importId]);
  }
  const viewKey = () => JSON.stringify([selectedKey(), state.scope, state.filter, isHistory() && historyContext().key]);
  function readyExams() {
    if (!isHistory() || state.loading || state.historyError || !history || selectedKey() !== selectionKey) return null;
    // Filing or reassigning a sibling can change the group without changing
    // the selected record. Never pair that new group with the old runs.
    const current = historyContext();
    return current.key === history.key ? current.exams : null;
  }
  function resetList() {
    generation++;
    Object.assign(state, {runs: [], cursor: null, pages: 0, loading: false, historyError: false});
    detail = undefined;
    comparison = {};
    history = undefined;
    historyState = {};
  }
  function syncSelection() {
    const next = selectedKey();
    if (selectionKey === next) return;
    selectionKey = next;
    resetList();
    state.scope = 'current';
    state.filter = {};
  }
  function selectionChanged() {
    syncSelection();
    if (isVisible()) return refresh();
  }
  function query() {
    // No exact measurement means no query, never an unfiltered history request.
    if (state.scope === 'current') return examFilter(currentSelection());
    if (state.scope !== 'all') return null;
    const filter = {...state.filter};
    if (filter.patientId?.startsWith('import:')) {
      filter.importId = filter.patientId.slice(7);
      delete filter.patientId;
    }
    return filter;
  }
  function comparable() {
    if (state.scope !== 'current' || state.loading || state.cursor) return [];
    const selection = currentSelection();
    return state.runs.filter(run => run.association?.status === 'confirmed' && matchesExam(run, selection));
  }
  function repaint() {
    if (!active()) return;
    const focusedId = document.activeElement?.id;
    redraw();
    if (focusedId) document.getElementById(focusedId)?.focus({preventScroll:true});
  }

  async function refresh({more = false, complete = false} = {}) {
    if (!isVisible()) return;
    syncSelection();
    clearTimeout(refreshTimer);
    const epoch = ++generation;
    const request = isHistory() ? historyContext() : null;
    const valid = () => epoch === generation && selectionKey === selectedKey() &&
      (!request || request.key === historyContext().key);
    const filter = query();
    state.loading = true;
    if (request) {
      if (request.ownerKey !== history?.ownerKey) historyState = {};
      history = request;
      state.historyError = false;
      state.runs = [];
    }
    repaint();
    try {
      if (request) {
        const runs = await loadHistoryRuns(request.exams, resultRequest, valid);
        if (valid()) state.runs = runs;
        return;
      }
      const targets = await resultTabs(hostTabId).catch(() => []);
      if (!valid()) return;
      state.targets = hostTabId != null ? targets.filter(tab => tab.id === hostTabId) : targets;
      const ids = state.targets.map(tab => String(tab.id));
      if (!ids.includes(state.targetId)) {
        const preferred = String(preferredTab() ?? '');
        state.targetId = ids.includes(preferred) ? preferred : String(state.targets.find(tab => tab.active)?.id ?? ids[0] ?? '');
      }
      const id = state.targetId;
      const watching = id ? resultRequest('status', {tabId: Number(id)}).catch(() => ({})) : {};
      // Re-read previously loaded pages after updates. A comparison must never
      // cover only the latest page simply because an annotation changed.
      const append = (more || complete) && state.cursor;
      let cursor = append ? state.cursor : null;
      let pages = append ? state.pages : 0;
      const runs = append ? [...state.runs] : [];
      const limit = complete ? Infinity : append ? pages + 1 : Math.max(1, state.pages);
      if (filter) {
        do {
          const page = await resultRequest('list', {cursor, filter});
          if (!valid()) return;
          runs.push(...page.runs);
          cursor = page.cursor;
          pages++;
        } while (cursor && pages < limit);
      }
      const watch = await watching;
      if (!valid()) return;
      Object.assign(state, {watch, runs, cursor, pages});
    } catch (error) {
      if (valid()) {
        state.runs = [];
        state.cursor = null;
        state.historyError = Boolean(request);
        toast(error.message, true);
      }
    } finally {
      if (valid()) {state.loading = false; repaint();}
      else if (request && epoch === generation) scheduleRefresh();
    }
  }
  function scheduleRefresh() {
    if (!active()) return;
    if (isHistory() && history?.key !== historyContext().key) repaint();
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {if (active()) refresh();}, 180);
  }
  function open(run) {
    if (isHistory() && (run.association?.status !== 'confirmed' ||
        !readyExams()?.some(exam => matchesExam(run, exam)))) {
      // A choice update can return a record that was refiled in another tab.
      if (hasDialog()) closeDialog();
      scheduleRefresh();
      return;
    }
    const selection = currentSelection();
    detail = {id: run.id, key: viewKey()};
    showDialog('計算紀錄', resultDetailMarkup(run, {
      associationLabel: associationLabel(run.association, patients(), imports()),
      currentSelectionLabel: associationLabel(selection, patients(), imports()),
      canLink: Boolean(selection?.importId || selection?.patientId),
    }));
  }
  async function exportResults(format) {
    const filter = query();
    if (!filter) return;
    const view = viewKey();
    const parts = format === 'csv' ? ['\uFEFF', resultCsvHeader()] : [
      JSON.stringify(resultExportMetadata()).slice(0, -1), ',"runs":[',
    ];
    let cursor = null, count = 0;
    do {
      const page = await resultRequest('list', {cursor, pageSize: 40, filter});
      if (viewKey() !== view) throw new Error('檢查或篩選條件已變更，請重新匯出。');
      for (const run of page.runs) {
        if (state.scope === 'current' && !matchesExam(run, filter)) continue;
        if (format === 'csv') parts.push(...resultCsvRows(run));
        else parts.push(count ? ',' : '', JSON.stringify(run));
        count++;
      }
      cursor = page.cursor;
    } while (cursor);
    if (!count) {toast('沒有符合篩選的計算紀錄。', true); return;}
    if (format === 'json') parts.push(']}');
    download(parts, `biometry-calculations-${new Date().toISOString().slice(0, 10)}.${format}`,
      format === 'json' ? 'application/json' : 'text/csv;charset=utf-8');
    toast('已匯出計算紀錄。');
  }
  async function action(button) {
    const key = button.dataset.resultAction;
    if (selectionKey !== selectedKey()) return selectionChanged();
    if (key === 'current' || key === 'all' || key === 'history') {
      if (state.scope === key) return;
      state.scope = key;
      resetList();
      return refresh();
    }
    if (key === 'open') {
      const run = state.runs.find(item => item.id === button.dataset.resultId);
      if (run && (state.scope !== 'current' || matchesExam(run, currentSelection()))) open(run);
      return;
    }
    if (['refresh', 'more', 'complete'].includes(key)) return refresh({more: key === 'more', complete: key === 'complete'});
    if (key === 'export-json' || key === 'export-csv') return exportResults(key.slice(7));
    if (key === 'capture' || key === 'watch') {
      if (isHistory()) return;
      const tabId = Number(state.targetId);
      if (!state.targetId) throw new Error('請選擇支援的計算網站分頁。');
      const view = viewKey();
      const valid = () => view === viewKey() && Number(state.targetId) === tabId && active();
      await flush();
      if (!valid()) return;
      if (key === 'watch') {
        const watch = await resultRequest('watch', {tabId, enabled: !state.watch.watching});
        if (valid()) {state.watch = watch; repaint();}
        return;
      }
      const outcome = await resultRequest('capture', {tabId});
      if (!valid()) return;
      if (!outcome.saved) {
        toast(outcome.duplicate ? '此頁的相同結果已保存。' : '尚未辨識到計算結果，請確認網站已完成計算。', !outcome.duplicate);
        return;
      }
      await refresh();
      if (!valid()) return;
      const association = outcome.run.association;
      if (state.scope === 'current' && (association?.patientId || association?.importId) &&
          !matchesExam(outcome.run, currentSelection())) {
        toast('擷取結果的關聯與目前檢查不同，請到全部紀錄核對。', true);
        return;
      }
      open(outcome.run);
      return;
    }
    const editing = detail;
    if (!editing || editing.key !== viewKey()) return;
    const {id} = editing;
    const valid = () => detail === editing && editing.key === viewKey() && hasDialog() && isVisible();
    if (key === 'delete') {
      showDialog('刪除計算紀錄', '<p>要刪除這次擷取的計算紀錄嗎？</p><div class="dialog-actions"><button class="button" data-close>取消</button><button class="button danger" data-result-action="confirm-delete">刪除</button></div>');
      return;
    }
    if (key === 'confirm-delete') {
      await resultRequest('remove', {id});
      if (valid()) {closeDialog(); await refresh();}
      return;
    }
    if (key === 'save-choices') {
      const choices = [...document.querySelectorAll('#review-dialog [data-result-choice]:checked')].map(input => ({
        groupIndex: Number(input.dataset.groupIndex), rowIndex: Number(input.dataset.rowIndex),
      }));
      const updated = await resultRequest('choices', {id, choices});
      if (valid()) {open(updated); toast('已儲存選擇紀錄。');}
      return;
    }
    if (key === 'link' || key === 'unlink') {
      if (key === 'link') await flush();
      if (!valid()) return;
      const updated = key === 'link' ? await resultRequest('confirm-association', {id, ...sessionGuard()}) :
        await resultRequest('unlink', {id});
      if (valid()) {
        if (isHistory()) {closeDialog(); await refresh();}
        else open(updated);
      }
    }
  }
  function handleClick(event) {
    const button = event.target.closest?.('[data-result-action]');
    if (!button || button.disabled) return false;
    button.disabled = true;
    action(button).catch(error => toast(error.message, true)).finally(() => {if (button.isConnected) button.disabled = false;});
    return true;
  }
  function handleChange(event) {
    const key = event.target.dataset.resultControl;
    if (!key) return;
    const value = event.target.value;
    if (key === 'target') {
      state.targetId = value;
      state.watch = {};
    } else {
      state.filter = {...state.filter, [key]: value};
      if (key === 'status' && value === 'unlinked') delete state.filter.patientId;
      if (key === 'patientId' && value && state.filter.status === 'unlinked') delete state.filter.status;
      resetList();
    }
    refresh();
  }
  const disposeListener = subscribeResults(scheduleRefresh);
  return {
    markup() {
      syncSelection();
      const runs = comparable(), selection = currentSelection();
      const exams = readyExams();
      return resultHistoryMarkup({
        ...state, sites, patients: patients(), imports: imports(), isExtension: resultExtension,
        floating: hostTabId != null, selection,
        history: exams ? examHistoryMarkup(exams, state.runs, historyState) : '',
        ...(isHistory() && !exams ? {runs: [], loading: !state.historyError} : {}),
        comparison: runs.length ? resultComparisonMarkup(runs, comparison, {selection}) : '',
      });
    },
    bind(root) {
      const exams = readyExams();
      if (exams) bindExamHistory(root, exams, state.runs, historyState);
      if (root.querySelector('.result-comparison-slot')) {
        bindResultComparison(root, comparable(), comparison, {selection: currentSelection()});
      }
    },
    refresh, scheduleRefresh, selectionChanged, handleChange, handleClick, isHistory,
    dispose() {generation++; disposeListener(); clearTimeout(refreshTimer);},
  };
}
