import {
  MAX_LEVEL,
  WILDCARD_MAX_LEVEL,
  ROULETTE_ODDS,
  STRATEGY_MODES,
  ROMAN_LEVELS,
  cardPoints,
  requiredWildcardLevel
} from '../engine/constants.js';
import {
  computeGoalProgress,
  computeSurplusMetrics,
  computePureFusionMissingL1,
  computeFrontier,
  evaluatePolicy,
  interpolateDaysForExtraBudget,
  solveExtraBudgetForTargetDays,
  solveExtraBudgetForTargetSelinhos
} from '../engine/markov.js';
import { runMonteCarlo, probabilityWithinBudget } from '../engine/montecarlo.js';
import { getNextAction } from '../engine/advisor.js';
import { PlannerStore } from '../state/store.js';
import {
  getCurrentVersion,
  checkForUpdates
} from '../updater/updater.js';
import {
  renderObraEmptyState,
  renderObraNowTab,
  renderObraStrategyTab,
  renderObraEconomyTab,
  resetUnpinnedRosterState
} from './obraView.js';

const store = new PlannerStore();

let currentTab = 'now';
let simBudgetSlider = 20;
let addObraCardsTargetId = null;
let soloWildcardsOpen = false;
let updateInfo = { status: 'idle', currentVersion: getCurrentVersion(), hasUpdate: false };
let mcCacheKey = null;
let mcCacheResult = null;
let mcBaseSsssKey = null;
let mcBaseSsssResult = null;
let toastTimer = null;

// DOM refs
const $ = (id) => document.getElementById(id);
const els = {
  cardBar: $('cardBar'),
  btnModeCard: $('btnModeCard'),
  btnModeObra: $('btnModeObra'),
  cardSelectorGroup: $('cardSelectorGroup'),
  obraSelectorGroup: $('obraSelectorGroup'),
  activeCardSelect: $('activeCardSelect'),
  activeObraSelect: $('activeObraSelect'),
  tabsNav: $('tabsNav'),
  mainContent: $('mainContent'),
  btnThemeToggle: $('btnThemeToggle'),
  btnOpenTab: $('btnOpenTab'),
  btnNewCardTop: $('btnNewCardTop'),
  btnEditCard: $('btnEditCard'),
  btnNewObraTop: $('btnNewObraTop'),
  btnEditObra: $('btnEditObra'),
  toast: $('toast'),
  // Card modal
  cardModal: $('cardModal'),
  cardModalTitle: $('cardModalTitle'),
  cardForm: $('cardForm'),
  formCardId: $('formCardId'),
  formCardName: $('formCardName'),
  formCardSeries: $('formCardSeries'),
  formTargetLevel: $('formTargetLevel'),
  formStrategyRow: $('formStrategyRow'),
  formStrategyMode: $('formStrategyMode'),
  formCardFoil: $('formCardFoil'),
  formInventorySection: $('formInventorySection'),
  formInventoryGrid: $('formInventoryGrid'),
  btnDeleteCard: $('btnDeleteCard'),
  btnCloseCardModal: $('btnCloseCardModal'),
  btnCancelCardModal: $('btnCancelCardModal'),
  // Update banner & modal
  versionBadge: $('versionBadge'),
  updateModal: $('updateModal'),
  updateModalTitle: $('updateModalTitle'),
  updateNotesBox: $('updateNotesBox'),
  btnCloseUpdateModal: $('btnCloseUpdateModal'),
  btnCloseUpdateModalFooter: $('btnCloseUpdateModalFooter'),
  btnOpenReleasePage: $('btnOpenReleasePage'),
  btnModalDownloadUpdate: $('btnModalDownloadUpdate'),
  // Obra modal
  obraModal: $('obraModal'),
  obraModalTitle: $('obraModalTitle'),
  obraForm: $('obraForm'),
  formObraId: $('formObraId'),
  formObraName: $('formObraName'),
  formObraTarget: $('formObraTarget'),
  formObraMode: $('formObraMode'),
  formObraStrategyRow: $('formObraStrategyRow'),
  formObraStrategy: $('formObraStrategy'),
  formObraFoil: $('formObraFoil'),
  formObraApplyWrap: $('formObraApplyWrap'),
  formObraApplyAll: $('formObraApplyAll'),
  formObraCreateSection: $('formObraCreateSection'),
  formObraExistingWrap: $('formObraExistingWrap'),
  formObraExistingList: $('formObraExistingList'),
  formObraNewCards: $('formObraNewCards'),
  btnDeleteObra: $('btnDeleteObra'),
  btnCloseObraModal: $('btnCloseObraModal'),
  btnCancelObraModal: $('btnCancelObraModal'),
  // Add cards to Obra modal
  addObraCardsModal: $('addObraCardsModal'),
  addObraCardsTitle: $('addObraCardsTitle'),
  addObraCardsForm: $('addObraCardsForm'),
  addObraExistingWrap: $('addObraExistingWrap'),
  addObraExistingList: $('addObraExistingList'),
  addObraNewNames: $('addObraNewNames'),
  btnCloseAddObraCards: $('btnCloseAddObraCards'),
  btnCancelAddObraCards: $('btnCancelAddObraCards'),
  // Import file
  importFileInput: $('importFileInput')
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtNum(val, decimals = 0) {
  if (!Number.isFinite(val)) return '0';
  return val.toLocaleString('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

function fmtSelinhos(val) {
  if (!Number.isFinite(val)) return '0';
  if (val >= 1000000) {
    const m = val / 1000000;
    const formatted = m.toLocaleString('pt-BR', {
      minimumFractionDigits: 0,
      maximumFractionDigits: m >= 10 ? 1 : 2
    });
    return `${formatted}M`;
  }
  if (val >= 100000) return `${fmtNum(val / 1000, 0)}k`;
  if (val >= 10000) return `${fmtNum(val / 1000, 1)}k`;
  return fmtNum(Math.round(val), 0);
}

function fmtTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function fmtDateTime(ts) {
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm} ${fmtTime(ts)}`;
}

function parseDaysInput(raw) {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[~d\s]|dias?/g, '')
    .replace(',', '.');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function parseSelinhosInput(raw) {
  let s = String(raw || '')
    .toLowerCase()
    .replace(/[~$\s]/g, '');
  if (!s) return null;
  let mult = 1;
  if (s.endsWith('m')) {
    mult = 1000000;
    s = s.slice(0, -1);
  } else if (s.endsWith('k')) {
    mult = 1000;
    s = s.slice(0, -1);
  }
  if (mult === 1 && /^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, '');
  } else {
    s = s.replace(',', '.');
  }
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n * mult : null;
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, 2800);
}

function getPanelUrl() {
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    return chrome.runtime.getURL('panel.html');
  }
  return window.location.href;
}

function buildMcCacheKey(card, account, policyOverride = null) {
  const invStr = Array.from({ length: 10 }, (_, i) => card.inventory[i + 1] || 0).join(',');
  return `${card.id}|${card.targetLevel}|${policyOverride || card.strategyMode}|${account.dailyLimit}|${account.upgradesUsedToday}|${invStr}`;
}

function getCachedMonteCarlo(card, account) {
  const key = buildMcCacheKey(card, account);
  if (key !== mcCacheKey) {
    mcCacheKey = key;
    mcCacheResult = runMonteCarlo({
      inventory: card.inventory,
      targetLevel: card.targetLevel,
      policyCode: card.strategyMode || 'ADAPTIVE',
      dailyLimit: account.dailyLimit,
      upgradesUsedToday: account.upgradesUsedToday,
      iterations: 1500
    });
  }
  return mcCacheResult;
}

function getCachedSsssMonteCarlo(card, account) {
  const key = buildMcCacheKey(card, account, 'SSSS');
  if (key !== mcBaseSsssKey) {
    mcBaseSsssKey = key;
    mcBaseSsssResult = runMonteCarlo({
      inventory: card.inventory,
      targetLevel: card.targetLevel,
      policyCode: 'SSSS',
      dailyLimit: account.dailyLimit,
      upgradesUsedToday: account.upgradesUsedToday,
      iterations: 1500
    });
  }
  return mcBaseSsssResult;
}

// ============================================================
// Render principal
// ============================================================

const SUN_ICON_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>`;
const MOON_ICON_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`;

function applyTheme(theme) {
  const isLight = theme === 'light';
  document.documentElement.setAttribute('data-theme', isLight ? 'light' : 'dark');
  if (els.btnThemeToggle) {
    els.btnThemeToggle.innerHTML = isLight ? MOON_ICON_SVG : SUN_ICON_SVG;
    els.btnThemeToggle.title = isLight ? 'Mudar para modo escuro' : 'Mudar para modo claro';
    els.btnThemeToggle.setAttribute('aria-label', els.btnThemeToggle.title);
  }
}

function render(state, canUndo) {
  applyTheme(state.account?.theme || 'dark');

  const viewMode = state.viewMode === 'obra' ? 'obra' : 'card';
  const activeCard = store.getActiveCard();
  const activeObra = store.getActiveObra();

  // Tela inicial se não houver nem cartas nem obras ainda
  if (state.cards.length === 0 && state.obras.length === 0) {
    els.cardBar.classList.add('hidden');
    els.tabsNav.classList.add('hidden');
    renderWelcome();
    return;
  }

  els.cardBar.classList.remove('hidden');
  els.btnModeCard.classList.toggle('active', viewMode === 'card');
  els.btnModeObra.classList.toggle('active', viewMode === 'obra');
  els.cardSelectorGroup.classList.toggle('hidden', viewMode !== 'card');
  els.obraSelectorGroup.classList.toggle('hidden', viewMode !== 'obra');

  // Preenche dropdown de cartas (APENAS cartas solo, fora de obras)
  const soloCards = store.getStandaloneCards();
  els.activeCardSelect.innerHTML = soloCards.length
    ? soloCards
        .map((c) => {
          const doneTag = c.inventory[c.targetLevel] >= 1 ? ' ✓' : '';
          const foilTag = c.isFoil ? ' ✨ Foil' : '';
          const label = c.series ? `${c.name}${foilTag} (${c.series}) → Nv ${c.targetLevel}${doneTag}` : `${c.name}${foilTag} → Nv ${c.targetLevel}${doneTag}`;
          return `<option value="${escapeHtml(c.id)}" ${c.id === activeCard?.id ? 'selected' : ''}>${escapeHtml(label)}</option>`;
        })
        .join('')
    : '<option value="">Nenhuma carta solo</option>';
  els.btnEditCard.disabled = !activeCard;

  // Preenche dropdown de obras
  els.activeObraSelect.innerHTML = state.obras.length
    ? state.obras
        .map((o) => {
          const oCards = store.getObraCards(o.id);
          const doneCnt = oCards.filter((c) => (c.inventory[c.targetLevel] || 0) >= 1).length;
          const label = `${o.name} (${doneCnt}/${oCards.length} • Nv ${o.targetLevel})`;
          return `<option value="${escapeHtml(o.id)}" ${o.id === activeObra?.id ? 'selected' : ''}>${escapeHtml(label)}</option>`;
        })
        .join('')
    : '<option value="">Nenhuma obra</option>';
  els.btnEditObra.disabled = !activeObra;

  // Atualiza aba ativa
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === currentTab);
  });

  if (viewMode === 'obra') {
    if (!activeObra) {
      els.tabsNav.classList.add('hidden');
      renderObraEmptyState(els.mainContent, { openObraModal });
      return;
    }
    els.tabsNav.classList.remove('hidden');
    const obraCards = store.getObraCards(activeObra.id);
    const obraCtx = {
      escapeHtml,
      fmtNum,
      fmtSelinhos,
      fmtTime,
      fmtDateTime,
      parseDaysInput,
      parseSelinhosInput,
      store,
      showToast,
      handleUndo,
      openAddObraCardsModal,
      openCardModal,
      copyVivaldiUrl,
      exportBackup,
      importFileInput: els.importFileInput,
      updateInfo,
      formatUpdateStatusText,
      onCheckUpdatesNow: handleCheckUpdatesNow,
      openUpdateDownload,
      rerender: () => render(store.state, store.canUndo())
    };
    if (currentTab === 'now') {
      renderObraNowTab(els.mainContent, activeObra, obraCards, state.account, canUndo, obraCtx);
    } else if (currentTab === 'strategy') {
      renderObraStrategyTab(els.mainContent, activeObra, obraCards, state.account, obraCtx);
    } else {
      renderObraEconomyTab(els.mainContent, activeObra, obraCards, state.account, obraCtx);
    }
    return;
  }

  // Modo Carta Individual (Solo)
  if (!activeCard) {
    els.tabsNav.classList.add('hidden');
    renderSoloEmptyState(state.obras.length);
    return;
  }
  els.tabsNav.classList.remove('hidden');

  if (currentTab === 'now') {
    renderNowTab(activeCard, state.account, canUndo);
  } else if (currentTab === 'strategy') {
    renderStrategyTab(activeCard, state.account);
  } else {
    renderEconomyTab(activeCard, state.account);
  }
}

function renderSoloEmptyState(obrasCount) {
  els.mainContent.innerHTML = `
    <div class="welcome-card">
      <img src="icons/icon128.png" alt="Cartas Solo" style="width:52px;height:52px;border-radius:12px;" />
      <h2>Nenhuma Carta Solo cadastrada</h2>
      <p>
        Aqui aparecem apenas personagens individuais que não pertencem a nenhuma obra (ex.: um artista ou personagem solo).
        ${obrasCount > 0 ? `Suas cartas de obra estão organizadas na aba <strong>Obra</strong>.` : ''}
      </p>
      <div class="welcome-actions">
        <button id="btnEmptyAddSolo" class="btn-primary">+ Adicionar Carta Solo</button>
        ${obrasCount > 0 ? `<button id="btnGoToObras" class="btn-ghost">Ir para minhas Obras (${obrasCount})</button>` : ''}
      </div>
    </div>
  `;
  $('btnEmptyAddSolo')?.addEventListener('click', () => openCardModal(null));
  $('btnGoToObras')?.addEventListener('click', () => store.setViewMode('obra'));
}

function renderWelcome() {
  els.mainContent.innerHTML = `
    <div class="welcome-card">
      <img src="icons/icon128.png" alt="Cartinhas Planner" style="width:56px;height:56px;border-radius:12px;" />
      <h2>Bem-vindo ao Cartinhas Planner</h2>
      <p>
        Planeje uma carta por vez ou uma <strong>obra inteira</strong> estilo <strong>seelie.me</strong>: informe seu estoque por nível e descubra exatamente
        qual carta roletar ou fundir agora.
      </p>
      <div class="welcome-actions">
        <button id="btnWelcomeCreate" class="btn-primary">+ Adicionar Minha Carta</button>
        <button id="btnWelcomeCreateObra" class="btn-ghost">+ Maximizar uma Obra Inteira</button>
        <button id="btnWelcomeClaire" class="btn-ghost">Importar Exemplo: Claire Aoki (PDF)</button>
      </div>
      <div class="compliance-box">
        <strong>Segurança total para sua conta:</strong> esta extensão não acessa, não lê e não clica em nenhum site.
        Você faz cada giro manualmente no jogo e registra o resultado aqui com 1 clique.
      </div>
    </div>
  `;

  $('btnWelcomeCreate').addEventListener('click', () => openCardModal(null));
  $('btnWelcomeCreateObra').addEventListener('click', () => openObraModal(null));
  $('btnWelcomeClaire').addEventListener('click', async () => {
    await store.importClaireTemplate();
    showToast('Claire Aoki (PDF) carregada! Ajuste o estoque se ganhou +1 cópia.');
  });
}

// ============================================================
// ABA 1: AGORA (Copiloto Diário + Inventário)
// ============================================================

function renderNowTab(card, account, canUndo) {
  const action = getNextAction(card, account);
  const progress = action.progress;
  const surplus = action.surplus;
  const pureFusion = computePureFusionMissingL1(card.inventory, card.targetLevel);
  const mc = getCachedMonteCarlo(card, account);

  // Maior nível já possuído
  let highestOwned = 0;
  for (let lvl = MAX_LEVEL; lvl >= 1; lvl--) {
    if ((card.inventory[lvl] || 0) > 0) {
      highestOwned = lvl;
      break;
    }
  }

  // Texto do card Hero
  let heroClass = 'kind-roll';
  if (action.type === 'MERGE') heroClass = 'kind-merge';
  else if (action.type === 'DAILY_LIMIT') heroClass = 'kind-limit';
  else if (action.type === 'COMPLETE') heroClass = 'kind-complete';
  else if (action.type === 'NEED_COPIES') heroClass = 'kind-need';

  let heroControlsHtml = '';
  if (action.type === 'ROLL') {
    const o = action.odds;
    const warningHtml = action.lowSelinhos
      ? `<div class="warning-banner">
           <span>Saldo manual (${fmtNum(account.selinhos)}) menor que ${o.cost} selinhos.</span>
           <button id="btnQuickClaimHero" class="kpi-mini-btn">+${fmtNum(account.selinhosPerWindow)} Janela</button>
         </div>`
      : '';

    const plus2Btn = o.bonusLevel
      ? `<button class="outcome-btn ob-plus2" data-outcome="plus2">
           <span class="ob-main">Bônus +2 → Nv ${o.bonusLevel}</span>
           <span class="ob-sub">${Math.round(o.plus2 * 100)}% • 1 upgrade</span>
         </button>`
      : `<div class="outcome-btn" style="opacity:0.4;cursor:default;background:var(--surface-2);border-color:var(--border);">
           <span class="ob-main">Sem Bônus +2</span>
           <span class="ob-sub">Nível 4 não dá +2</span>
         </div>`;

    heroControlsHtml = `
      ${warningHtml}
      <div class="outcome-grid">
        <button class="outcome-btn ob-plus1" data-outcome="plus1">
          <span class="ob-main">Subiu +1 → Nv ${o.nextLevel}</span>
          <span class="ob-sub">${Math.round(o.plus1 * 100)}% • 1 upgrade</span>
        </button>
        ${plus2Btn}
        <button class="outcome-btn ob-nothing" data-outcome="nothing">
          <span class="ob-main">Nada aconteceu (-${o.cost} selinhos)</span>
          <span class="ob-sub">${Math.round(o.nothing * 100)}% • 0 upgrade • opcional registrar</span>
        </button>
        <button class="outcome-btn ob-drop1" data-outcome="drop1">
          <span class="ob-main">${o.dropDestroys ? 'Desceu -1 (Destrói)' : `Desceu -1 → Nv ${o.level - 1}`}</span>
          <span class="ob-sub">${Math.round(o.drop1 * 100)}% • 0 upgrade</span>
        </button>
        <button class="outcome-btn ob-destroy" data-outcome="destroy">
          <span class="ob-main">Destruída</span>
          <span class="ob-sub">${Math.round(o.destroy * 100)}% • 0 upgrade</span>
        </button>
      </div>
    `;
  } else if (action.type === 'MERGE') {
    const multiBtn =
      action.availablePairs > 1
        ? `<button id="btnMergeAllSafe" class="btn-ghost">Fundir ${action.availablePairs} pares (${action.availablePairs * 2}→${action.availablePairs})</button>`
        : '';
    heroControlsHtml = `
      <div class="merge-actions">
        <button id="btnMergeOne" class="btn-success">Confirmar Fusão (2× Nv ${action.level} → 1× Nv ${action.nextLevel})</button>
        ${multiBtn}
      </div>
    `;
  } else if (action.type === 'DAILY_LIMIT') {
    heroControlsHtml = `
      <div class="merge-actions">
        <button id="btnNewDayHero" class="btn-primary">Iniciar Novo Dia (Resetar 0/${account.dailyLimit})</button>
      </div>
    `;
  } else if (action.type === 'NEED_COPIES') {
    heroControlsHtml = action.hasSingleMergeCards
      ? `<div class="merge-actions"><button id="btnSwitchAdaptiveHero" class="btn-ghost">Mudar para Adaptativo</button></div>`
      : '';
  } else if (action.type === 'COMPLETE') {
    heroControlsHtml = `
      <div class="merge-actions">
        <button id="btnCompleteNewCard" class="btn-primary">+ Planejar Próxima Carta</button>
      </div>
    `;
  }

  // Indicador de pontos de excedente seguro
  const surplusGap = surplus.thresholdL1Remaining - surplus.lowLevelPoints;
  const surplusSub =
    progress.remainingNeeded === 0
      ? 'Meta de Nv 5 atingida!'
      : surplus.canSafeMergeL2
        ? 'Fusão 1→2 e 2→3 liberadas!'
        : surplus.canSafeMergeL1
          ? 'Fusão 1→2 segura liberada!'
          : surplusGap <= 0.05
            ? 'Excedente OK (precisa 2× Nv 1)'
            : `Faltam ${fmtNum(surplusGap, 1)} pts p/ fundir 1→2`;

  // Grade de inventário em 2 colunas verticais: Esquerda (1..5) e Direita (6..10)
  const visibleLevels = Array.from({ length: MAX_LEVEL }, (_, i) => i + 1).filter(
    (lvl) => lvl <= card.targetLevel || (card.inventory[lvl] || 0) > 0
  );
  const renderInvItem = (lvl) => {
    const qty = card.inventory[lvl] || 0;
    const isTarget = lvl === card.targetLevel;
    const isActiveAction = (action.type === 'ROLL' || action.type === 'MERGE') && action.level === lvl;
    return `
      <div class="inv-item ${isTarget ? `is-target target-lvl-${lvl}` : ''} ${isActiveAction ? 'is-active-level' : ''}">
        <span class="inv-lvl-tag lvl-${lvl}">Nv ${lvl}${isTarget ? ' ★' : ''}</span>
        <div class="inv-controls">
          <button class="inv-step-btn" data-inv-delta="-1" data-lvl="${lvl}" aria-label="Remover Nv ${lvl}">−</button>
          <input class="inv-num-input" type="number" min="0" max="9999" value="${qty}" data-inv-input="${lvl}" aria-label="Quantidade Nv ${lvl}" />
          <button class="inv-step-btn" data-inv-delta="1" data-lvl="${lvl}" aria-label="Adicionar Nv ${lvl}">+</button>
        </div>
      </div>
    `;
  };
  const leftLevels = visibleLevels.filter((lvl) => lvl <= 5);
  const rightLevels = visibleLevels.filter((lvl) => lvl >= 6);
  const invLevelsHtml = `
    <div class="inv-col">${leftLevels.map(renderInvItem).join('')}</div>
    ${rightLevels.length ? `<div class="inv-col">${rightLevels.map(renderInvItem).join('')}</div>` : ''}
  `;
  const invGridClass = rightLevels.length ? 'inv-grid' : 'inv-grid inv-grid-single';

  // Cartão recolhível de Coringas na aba Agora (fechado por padrão, com ? no canto superior direito)
  const totalWc = [1, 2, 3, 4, 5].reduce((sum, lvl) => sum + (account.wildcards[lvl] || 0), 0);
  const wcButtons = [1, 2, 3, 4, 5]
    .map((cardLvl) => {
      const reqWc = requiredWildcardLevel(cardLvl, Boolean(card.isFoil));
      if (reqWc === null) return null;
      const wcQty = account.wildcards[reqWc] || 0;
      if (wcQty < 1 || (card.inventory[cardLvl] || 0) < 1 || cardLvl >= card.targetLevel) return null;
      return `<button class="kpi-mini-btn" data-use-wc="${cardLvl}">Nv ${cardLvl} + Nv ${reqWc} → Nv ${cardLvl + 1} (${wcQty})</button>`;
    })
    .filter(Boolean)
    .join('');

  const wildcardBarHtml = `
    <section class="card">
      <div class="card-header roster-header" style="margin-bottom:${soloWildcardsOpen ? '8px' : '0'};">
        <button id="btnToggleSoloWildcards" class="roster-collapse-btn" type="button" aria-expanded="${soloWildcardsOpen}">
          <span class="collapse-chevron">${soloWildcardsOpen ? '▾' : '▸'}</span>
          <span class="card-title">Coringas</span>
          ${totalWc > 0 ? `<span class="muted-text" style="font-size:11px;">• ${totalWc}</span>` : ''}
        </button>
        <div class="help-tip-wrap">
          <button class="help-tip-btn" type="button" aria-label="Regras dos Coringas">?</button>
          <div class="help-tip-popover" role="tooltip">
            <strong>Regras dos Coringas:</strong><br/>
            • <strong>Normal:</strong> Nv k + Coringa Nv k → Nv k+1 (máx. Nv 5 → Nv 6).<br/>
            • <strong>Foil:</strong> exige Coringa +1 nível (máx. Nv 4 + Coringa 5 → Nv 5; não existe Coringa 6).
          </div>
        </div>
      </div>
      ${
        soloWildcardsOpen
          ? `
        <div class="switch-row" style="padding:2px 0 8px;">
          <span class="muted-text">Permitir usar coringas com ${escapeHtml(card.name)}</span>
          <input id="chkUseWildcards" type="checkbox" ${card.useWildcards ? 'checked' : ''} />
        </div>
        <div class="mini-inv-grid" style="grid-template-columns:repeat(5,1fr);margin:0;">
          ${Array.from({ length: WILDCARD_MAX_LEVEL }, (_, i) => i + 1)
            .map(
              (lvl) => `
              <div class="mini-inv-cell mini-lvl-${lvl}">
                <span class="inv-lvl-tag lvl-${lvl}">Nv ${lvl}</span>
                <input type="number" min="0" value="${account.wildcards[lvl] || 0}" data-wc-input="${lvl}" aria-label="Coringa Nv ${lvl}" />
                <div class="mini-inv-steps">
                  <button class="mini-step-btn" type="button" data-wc-delta="-1" data-lvl="${lvl}" aria-label="Remover Coringa Nv ${lvl}">−</button>
                  <button class="mini-step-btn" type="button" data-wc-delta="1" data-lvl="${lvl}" aria-label="Adicionar Coringa Nv ${lvl}">+</button>
                </div>
              </div>`
            )
            .join('')}
        </div>
        ${
          card.useWildcards
            ? wcButtons
              ? `<div class="kpi-inline-btns" style="flex-wrap:wrap;margin-top:8px;">${wcButtons}</div>`
              : `<p class="muted-text" style="font-size:11px;margin-top:7px;">Nenhum coringa compatível disponível para ${escapeHtml(card.name)} agora.</p>`
            : ''
        }
      `
          : ''
      }
    </section>
  `;

  const highestPtsLabel =
    highestOwned > 0
      ? `Nv ${highestOwned} (${fmtNum(cardPoints(highestOwned, Boolean(card.isFoil)))} pts)`
      : 'Nenhuma';

  els.mainContent.innerHTML = `
    <!-- Progresso da Carta -->
    <section class="card">
      <div class="progress-top">
        <div class="progress-title-wrap">
          <span class="progress-name">${escapeHtml(card.name)}</span>
          ${card.isFoil ? '<span class="foil-badge">✨ Foil</span>' : ''}
          ${card.series ? `<span class="progress-series">• ${escapeHtml(card.series)}</span>` : ''}
        </div>
        <span class="progress-goal">Meta: Nv ${card.targetLevel}</span>
      </div>
      <div class="progress-bar-track">
        <div class="progress-bar-fill" style="width:${progress.progressPct.toFixed(1)}%"></div>
      </div>
      <div class="progress-sub">
        <span>${progress.ownedAtGoal} / ${progress.totalNeeded} × Nv ${progress.goalCap} (${fmtNum(progress.progressPct, 1)}%)</span>
        <span>Maior carta: ${highestPtsLabel}</span>
      </div>
    </section>

    <div class="now-layout">
      <div style="display:flex;flex-direction:column;gap:12px;">
        <!-- Hero: Próxima Ação -->
        <section class="hero-card ${heroClass}">
          <div class="hero-badge-row">
            <span class="hero-badge">${escapeHtml(action.badge)}</span>
            <span class="muted-text" style="font-size:11px;">Estratégia: ${escapeHtml(card.strategyMode)}</span>
          </div>
          <h2 class="hero-title">${escapeHtml(action.title)}</h2>
          <p class="hero-subtitle">${escapeHtml(action.subtitle)}</p>
          ${action.reason ? `<p class="hero-reason">${escapeHtml(action.reason)}</p>` : ''}
          ${heroControlsHtml}
          <div class="hero-footer">
            <span class="hero-footer-hint">Clicou errado? Desfaça instantaneamente.</span>
            <button id="btnUndoHero" class="btn-ghost btn-sm" ${canUndo ? '' : 'disabled'}>↶ Desfazer</button>
          </div>
        </section>

        <!-- KPIs -->
        <section class="kpi-grid">
          <div class="kpi-card">
            <span class="kpi-label">Upgrades Hoje</span>
            <span class="kpi-value">${account.upgradesUsedToday} / ${account.dailyLimit}</span>
            <div class="kpi-inline-btns">
              <button id="btnUpMinus" class="kpi-mini-btn">−1</button>
              <button id="btnUpPlus" class="kpi-mini-btn">+1</button>
            </div>
          </div>

          <div class="kpi-card">
            <span class="kpi-label">Dias Restantes</span>
            <span class="kpi-value">${mc.days.mean === 0 ? '0 d' : `~${fmtNum(mc.days.mean, 1)} d`}</span>
            <span class="kpi-sub">${mc.days.mean === 0 ? 'Pronto por fusão!' : `P10–P90: ${mc.days.p10}–${mc.days.p90} d`}</span>
          </div>

          <div class="kpi-card">
            <span class="kpi-label">Cópias L1 Extras</span>
            <span class="kpi-value">${mc.extraL1.mean < 0.05 ? '0' : `~${fmtNum(mc.extraL1.mean, 1)}`}</span>
            <span class="kpi-sub">${mc.extraL1.mean < 0.05 ? `Estoque fecha (${fmtNum(mc.probZeroExtra, 0)}%)` : `P90: ${mc.extraL1.p90} • Selinhos: ~${fmtSelinhos(mc.selinhos.mean)}`}</span>
            <span class="kpi-sub" style="color:${pureFusion.missingL1 === 0 ? 'var(--emerald-text)' : 'var(--text-muted)'};">
              ${pureFusion.missingL1 === 0 ? `Fusão pura (Nv ${card.targetLevel}): garantida!` : `Fusão pura (Nv ${card.targetLevel}): faltam ${fmtNum(pureFusion.missingL1)} L1`}
            </span>
          </div>

          <div class="kpi-card">
            <span class="kpi-label">Pontos Seguros</span>
            <span class="kpi-value">${fmtNum(surplus.lowLevelPoints, 1)} / ${progress.remainingNeeded}</span>
            <span class="kpi-sub">${surplusSub}</span>
          </div>
        </section>
      </div>

      <div style="display:flex;flex-direction:column;gap:10px;">
        ${wildcardBarHtml}

        <!-- Inventário Rápido -->
        <section class="card">
          <div class="card-header">
            <h3 class="card-title">Inventário — ${escapeHtml(card.name)}</h3>
          </div>
          <div class="${invGridClass}">
            ${invLevelsHtml}
          </div>
        </section>
      </div>
    </div>
  `;

  // Bindings da Aba Agora
  els.mainContent.querySelectorAll('[data-outcome]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const outcome = btn.dataset.outcome;
      await store.recordRollOutcome(card.id, action.level, outcome);
      const msgs = {
        plus1: `Subiu para Nv ${action.level + 1}! (+1 upgrade diário)`,
        plus2: `BÔNUS +2! Subiu direto para Nv ${action.level + 2}!`,
        nothing: `Nada registrado (-${action.cost} selinhos).`,
        drop1: action.level === 1 ? 'Desceu no Nv 1 (destruída).' : `Desceu para Nv ${action.level - 1}.`,
        destroy: `Carta Nv ${action.level} destruída.`
      };
      showToast(msgs[outcome] || 'Giro registrado.');
    });
  });

  $('btnMergeOne')?.addEventListener('click', async () => {
    await store.recordMerge(card.id, action.level, 1);
    const gained = cardPoints(action.nextLevel, Boolean(card.isFoil));
    const reward = account.trackSelinhos ? ` (+${fmtNum(gained)} selinhos)` : '';
    showToast(`Fusão feita: 2× Nv ${action.level} → 1× Nv ${action.nextLevel}${reward}!`);
  });

  $('btnMergeAllSafe')?.addEventListener('click', async () => {
    await store.recordMerge(card.id, action.level, action.availablePairs);
    const gained = action.availablePairs * cardPoints(action.nextLevel, Boolean(card.isFoil));
    const reward = account.trackSelinhos ? ` (+${fmtNum(gained)} selinhos)` : '';
    showToast(`${action.availablePairs} fusões feitas: ${action.availablePairs * 2}× Nv ${action.level} → ${action.availablePairs}× Nv ${action.nextLevel}${reward}!`);
  });

  $('btnQuickClaimHero')?.addEventListener('click', async () => {
    await store.claimSelinhosWindow();
    showToast(`+${fmtNum(account.selinhosPerWindow)} selinhos adicionados!`);
  });

  $('btnNewDayHero')?.addEventListener('click', async () => {
    await store.startNewDay();
    showToast('Novo dia iniciado! Upgrades resetados para 0.');
  });

  $('btnUpMinus')?.addEventListener('click', () => {
    store.updateAccount({ upgradesUsedToday: Math.max(0, account.upgradesUsedToday - 1) }, 'Ajustar upgrades hoje (-1)');
  });

  $('btnUpPlus')?.addEventListener('click', () => {
    store.updateAccount({ upgradesUsedToday: account.upgradesUsedToday + 1 }, 'Ajustar upgrades hoje (+1)');
  });

  $('btnCompleteNewCard')?.addEventListener('click', () => openCardModal(null));
  $('btnSwitchAdaptiveHero')?.addEventListener('click', async () => {
    await store.updateCardMeta(card.id, { strategyMode: 'ADAPTIVE' });
    showToast('Estratégia alterada para Adaptativo!');
  });

  $('btnUndoHero')?.addEventListener('click', handleUndo);

  els.mainContent.querySelectorAll('[data-inv-delta]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lvl = Number(btn.dataset.lvl);
      const delta = Number(btn.dataset.invDelta);
      store.adjustInventory(card.id, lvl, delta);
    });
  });

  els.mainContent.querySelectorAll('[data-inv-input]').forEach((inp) => {
    inp.addEventListener('change', () => {
      const lvl = Number(inp.dataset.invInput);
      const val = Math.max(0, Math.floor(Number(inp.value) || 0));
      store.setInventoryLevel(card.id, lvl, val);
    });
  });

  $('btnToggleSoloWildcards')?.addEventListener('click', () => {
    soloWildcardsOpen = !soloWildcardsOpen;
    render(store.state, store.canUndo());
  });

  $('chkUseWildcards')?.addEventListener('change', (e) => {
    store.updateCardMeta(card.id, { useWildcards: e.target.checked });
  });

  els.mainContent.querySelectorAll('[data-wc-input]').forEach((inp) => {
    inp.addEventListener('change', () => {
      const lvl = Number(inp.dataset.wcInput);
      store.updateAccount({ wildcards: { [lvl]: Number(inp.value) } });
    });
  });

  els.mainContent.querySelectorAll('[data-wc-delta]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lvl = Number(btn.dataset.lvl);
      const delta = Number(btn.dataset.wcDelta);
      const cur = account.wildcards[lvl] || 0;
      const next = Math.max(0, cur + delta);
      if (next !== cur) {
        store.updateAccount({ wildcards: { [lvl]: next } });
      }
    });
  });

  els.mainContent.querySelectorAll('[data-use-wc]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const lvl = Number(btn.dataset.useWc);
      const reqWc = requiredWildcardLevel(lvl, Boolean(card.isFoil));
      const ok = await store.useWildcardMerge(card.id, lvl);
      if (ok) {
        const gained = cardPoints(lvl + 1, Boolean(card.isFoil));
        const reward = account.trackSelinhos ? ` (+${fmtNum(gained)} selinhos)` : '';
        showToast(`Coringa Nv ${reqWc} usado: Nv ${lvl} → Nv ${lvl + 1}${reward}!`);
      }
    });
  });
}

// ============================================================
// ABA 2: ESTRATÉGIA (Fronteira Ótima + Simulador de Cópias Extras)
// ============================================================

function renderStrategyTab(card, account) {
  const frontier = computeFrontier(card.inventory, card.targetLevel, account.dailyLimit, account.upgradesUsedToday);
  const mcSsss = getCachedSsssMonteCarlo(card, account);
  const mmmmRow = frontier.find((r) => r.code === 'MMMM');
  const saved = card.simProjection || null;

  const maxSlider = Math.max(40, saved ? saved.extraL1 : 0, Math.ceil(mmmmRow?.extraL1 || 150));
  if (saved) {
    simBudgetSlider = saved.extraL1;
  } else if (simBudgetSlider > maxSlider) {
    simBudgetSlider = Math.round(maxSlider / 2);
  }

  const liveInterp = interpolateDaysForExtraBudget(
    card.inventory,
    card.targetLevel,
    simBudgetSlider,
    account.dailyLimit,
    account.upgradesUsedToday
  );
  const liveChance = probabilityWithinBudget(mcSsss.extrasSorted, simBudgetSlider);

  const shownDays = saved ? saved.days : liveInterp.days;
  const shownChance = saved && saved.chanceSsss != null ? saved.chanceSsss : liveChance;
  const shownSelinhos = saved ? saved.selinhos : liveInterp.selinhos;
  const shownMix = saved ? saved.mixLabel : liveInterp.mixLabel;
  const statusNoteText = saved
    ? `Base congelada em ${fmtDateTime(saved.savedAt)} — não muda ao alterar o inventário.`
    : 'Prévia no inventário atual — clique em "Simular e salvar" para congelar esta projeção.';

  const modeOptions = STRATEGY_MODES.map(
    (m) => `<option value="${m.id}" ${card.strategyMode === m.id ? 'selected' : ''}>${escapeHtml(m.label)}</option>`
  ).join('');
  const currentModeObj = STRATEGY_MODES.find((m) => m.id === card.strategyMode) || STRATEGY_MODES[0];

  const rowsHtml = frontier
    .map((row) => {
      const isHighlight = card.strategyMode === row.code || (card.strategyMode === 'ADAPTIVE' && (row.code === 'MSSS' || row.code === 'MMSS'));
      const costPerDay =
        row.code === 'SSSS'
          ? 'Base'
          : row.copiesPerDaySaved
            ? `${fmtNum(row.copiesPerDaySaved, 1)} L1/d`
            : row.daysSaved < 0
              ? 'Mais lenta'
              : '—';
      return `
        <tr class="${isHighlight ? 'row-highlight' : ''}">
          <td><strong>${row.code}</strong><span class="badge-mini">${escapeHtml(row.badge)}</span></td>
          <td>${fmtNum(row.extraL1, 1)}</td>
          <td><strong>${fmtNum(row.expectedDays, 1)} d</strong></td>
          <td>${fmtSelinhos(row.expectedSelinhos)}</td>
          <td>${costPerDay}</td>
        </tr>
      `;
    })
    .join('');

  els.mainContent.innerHTML = `
    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Estratégia</h3>
      </div>
      <div class="form-row" style="margin-bottom:6px;">
        <select id="strategyModeSelect">${modeOptions}</select>
      </div>
      <p class="muted-text">${escapeHtml(currentModeObj.description)}</p>
    </section>

    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Simulador</h3>
        ${saved ? `<span id="simSavedBadge" class="sim-saved-badge">Salva • ${escapeHtml(fmtDateTime(saved.savedAt))}</span>` : ''}
      </div>
      <div class="sim-box">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span class="muted-text">Cópias Nv 1 extras a partir de agora:</span>
          <strong id="simBudgetVal" style="font-size:15px;color:var(--accent-text);">+${simBudgetSlider} L1</strong>
        </div>
        <input id="simBudgetInput" class="sim-slider" type="range" min="0" max="${maxSlider}" step="1" value="${simBudgetSlider}" />
        <div class="sim-stats">
          <div class="sim-stat sim-stat-editable" title="Clique para digitar o prazo desejado (ex.: 7)">
            <label class="sim-stat-lbl" for="simDaysOut">Prazo Mínimo ✎</label>
            <input id="simDaysOut" class="sim-stat-input" type="text" inputmode="decimal" value="~${fmtNum(shownDays, 1)} d" aria-label="Prazo mínimo em dias" />
          </div>
          <div class="sim-stat">
            <span class="sim-stat-lbl">Chance sob SSSS</span>
            <span id="simChanceOut" class="sim-stat-val">${fmtNum(shownChance, 1)}%</span>
          </div>
          <div class="sim-stat sim-stat-editable" title="Clique para digitar os selinhos desejados (ex.: 50k ou 50000)">
            <label class="sim-stat-lbl" for="simSelinhosOut">Selinhos Médios ✎</label>
            <input id="simSelinhosOut" class="sim-stat-input" type="text" value="~${fmtSelinhos(shownSelinhos)}" aria-label="Selinhos médios desejados" />
          </div>
        </div>
        <p id="simMixOut" class="muted-text" style="margin-top:8px;text-align:center;">Mistura ótima: <strong>${escapeHtml(shownMix)}</strong></p>
        <p id="simStatusNote" class="sim-status-note">${escapeHtml(statusNoteText)}</p>
        <div class="sim-actions">
          <button id="btnSaveSimProjection" class="btn-primary btn-sm" type="button">Simular e salvar</button>
          ${saved ? '<button id="btnClearSimProjection" class="btn-ghost btn-sm" type="button">Limpar</button>' : ''}
        </div>
      </div>
    </section>

    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Fronteira Ótima</h3>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Política</th>
              <th>Extras L1</th>
              <th>Dias</th>
              <th>Selinhos</th>
              <th>Custo/Dia</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
      </div>
    </section>
  `;

  $('strategyModeSelect').addEventListener('change', async (e) => {
    await store.updateCardMeta(card.id, { strategyMode: e.target.value });
    showToast(`Estratégia atualizada para ${e.target.value}.`);
  });

  let currentShownDays = shownDays;
  let currentShownSelinhos = shownSelinhos;

  const applySimBudget = (budgetVal) => {
    const cleanBudget = Math.max(0, Math.round(Number(budgetVal) || 0));
    simBudgetSlider = cleanBudget;
    const sliderEl = $('simBudgetInput');
    if (sliderEl) {
      if (cleanBudget > Number(sliderEl.max)) sliderEl.max = String(cleanBudget);
      sliderEl.value = String(cleanBudget);
    }
    const nextInterp = interpolateDaysForExtraBudget(
      card.inventory,
      card.targetLevel,
      cleanBudget,
      account.dailyLimit,
      account.upgradesUsedToday
    );
    const nextChance = probabilityWithinBudget(mcSsss.extrasSorted, cleanBudget);
    currentShownDays = nextInterp.days;
    currentShownSelinhos = nextInterp.selinhos;
    $('simBudgetVal').textContent = `+${cleanBudget} L1`;
    $('simDaysOut').value = `~${fmtNum(nextInterp.days, 1)} d`;
    $('simChanceOut').textContent = `${fmtNum(nextChance, 1)}%`;
    $('simSelinhosOut').value = `~${fmtSelinhos(nextInterp.selinhos)}`;
    $('simMixOut').innerHTML = `Mistura ótima: <strong>${escapeHtml(nextInterp.mixLabel)}</strong>`;
    $('simStatusNote').textContent = 'Prévia no inventário atual — clique em "Simular e salvar" para fixar.';
  };

  $('simBudgetInput').addEventListener('input', (e) => {
    applySimBudget(e.target.value);
  });

  const daysInputEl = $('simDaysOut');
  daysInputEl?.addEventListener('focus', () => {
    daysInputEl.value = fmtNum(currentShownDays, 1);
    daysInputEl.select();
  });
  daysInputEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      daysInputEl.blur();
    } else if (e.key === 'Escape') {
      daysInputEl.value = `~${fmtNum(currentShownDays, 1)} d`;
      daysInputEl.blur();
    }
  });
  daysInputEl?.addEventListener('blur', () => {
    const parsed = parseDaysInput(daysInputEl.value);
    if (parsed === null || Math.abs(parsed - currentShownDays) < 0.05) {
      daysInputEl.value = `~${fmtNum(currentShownDays, 1)} d`;
      return;
    }
    const needed = solveExtraBudgetForTargetDays(
      card.inventory,
      card.targetLevel,
      parsed,
      account.dailyLimit,
      account.upgradesUsedToday
    );
    applySimBudget(needed);
  });

  const selInputEl = $('simSelinhosOut');
  selInputEl?.addEventListener('focus', () => {
    selInputEl.value = fmtSelinhos(currentShownSelinhos);
    selInputEl.select();
  });
  selInputEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      selInputEl.blur();
    } else if (e.key === 'Escape') {
      selInputEl.value = `~${fmtSelinhos(currentShownSelinhos)}`;
      selInputEl.blur();
    }
  });
  selInputEl?.addEventListener('blur', () => {
    const parsed = parseSelinhosInput(selInputEl.value);
    if (parsed === null || Math.abs(parsed - currentShownSelinhos) < 50) {
      selInputEl.value = `~${fmtSelinhos(currentShownSelinhos)}`;
      return;
    }
    const needed = solveExtraBudgetForTargetSelinhos(
      card.inventory,
      card.targetLevel,
      parsed,
      account.dailyLimit,
      account.upgradesUsedToday
    );
    applySimBudget(needed);
  });

  $('btnSaveSimProjection')?.addEventListener('click', async () => {
    const budget = Number($('simBudgetInput')?.value ?? simBudgetSlider);
    simBudgetSlider = budget;
    const snapInterp = interpolateDaysForExtraBudget(
      card.inventory,
      card.targetLevel,
      budget,
      account.dailyLimit,
      account.upgradesUsedToday
    );
    const snapChance = probabilityWithinBudget(mcSsss.extrasSorted, budget);
    await store.saveCardSimProjection(card.id, {
      extraL1: budget,
      savedAt: Date.now(),
      days: snapInterp.days,
      chanceSsss: snapChance,
      selinhos: snapInterp.selinhos,
      mixLabel: snapInterp.mixLabel
    });
    showToast(`Projeção (+${budget} L1) congelada com o inventário atual!`);
  });

  $('btnClearSimProjection')?.addEventListener('click', async () => {
    await store.saveCardSimProjection(card.id, null);
    showToast('Projeção salva removida.');
  });
}

// ============================================================
// ABA 3: ECONOMIA & HISTÓRICO (100% Manual + Sorte Real + Vivaldi)
// ============================================================

function renderEconomyTab(card, account) {
  const dailyIncome = (account.selinhosPerWindow || 0) * (account.windowsPerDay || 4);
  const evalCur = evaluatePolicy(
    card.inventory,
    card.targetLevel,
    card.strategyMode === 'ADAPTIVE' ? 'SSSS' : card.strategyMode,
    account.dailyLimit,
    account.upgradesUsedToday
  );
  const totalExpectedIncome = dailyIncome * Math.max(1, evalCur.expectedDays);
  const selinhosSafe = !account.trackSelinhos || account.selinhos + totalExpectedIncome >= evalCur.expectedSelinhos;

  // Tabela de sorte real vs teórica
  const luckRows = [1, 2, 3, 4]
    .map((lvl) => {
      const st = card.stats.byLevel[lvl];
      const o = ROULETTE_ODDS[lvl];
      const realSuccessPct = st.spins > 0 ? ((st.plus1 + st.plus2) / st.spins) * 100 : null;
      const theoSuccessPct = (o.plus1 + o.plus2) * 100;
      const realBadPct = st.spins > 0 ? ((st.drop1 + st.destroyed) / st.spins) * 100 : null;
      const theoBadPct = (o.drop1 + o.destroy) * 100;
      return `
        <tr>
          <td><span class="inv-lvl-tag lvl-${lvl}">Nv ${ROMAN_LEVELS[lvl]}</span></td>
          <td>${st.spins}</td>
          <td>${realSuccessPct === null ? '—' : `${fmtNum(realSuccessPct, 1)}%`} <span class="muted-text">(${fmtNum(theoSuccessPct, 0)}%)</span></td>
          <td>${realBadPct === null ? '—' : `${fmtNum(realBadPct, 1)}%`} <span class="muted-text">(${fmtNum(theoBadPct, 0)}%)</span></td>
        </tr>
      `;
    })
    .join('');

  // Histórico recente
  const histHtml = card.history.length
    ? card.history
        .slice(0, 40)
        .map((h) => {
          let cls = 'hist-add';
          if (h.kind === 'MERGE' || h.kind === 'WILDCARD') cls = 'hist-merge';
          else if (h.outcome === 'plus1' || h.outcome === 'plus2') cls = 'hist-plus1';
          else if (h.outcome === 'drop1') cls = 'hist-drop1';
          else if (h.outcome === 'destroy') cls = 'hist-destroy';
          return `
            <div class="history-item ${cls}">
              <span>${escapeHtml(h.text)}</span>
              <span class="history-time">${fmtTime(h.ts)}</span>
            </div>
          `;
        })
        .join('')
    : '<p class="muted-text">Nenhuma ação registrada ainda nesta carta.</p>';

  els.mainContent.innerHTML = `
    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Selinhos & Limite Diário</h3>
        <button id="btnClaimWindow" class="btn-success btn-sm">+${fmtNum(account.selinhosPerWindow)} Janela</button>
      </div>
      <div class="switch-row">
        <span class="muted-text">Rastrear saldo de selinhos e avisar se faltar</span>
        <input id="chkTrackSelinhos" type="checkbox" ${account.trackSelinhos ? 'checked' : ''} />
      </div>
      <div class="form-grid-2" style="margin-top:6px;">
        <div class="form-row">
          <label for="inpSelinhos">Saldo Atual</label>
          <input id="inpSelinhos" type="number" min="0" value="${account.selinhos}" />
        </div>
        <div class="form-row">
          <label for="inpDailyLimit">Limite Upgrades/Dia</label>
          <input id="inpDailyLimit" type="number" min="1" max="50" value="${account.dailyLimit}" />
        </div>
      </div>
      <div class="form-grid-2">
        <div class="form-row">
          <label for="inpSelinhosWindow">Selinhos / Janela</label>
          <input id="inpSelinhosWindow" type="number" min="0" value="${account.selinhosPerWindow}" />
        </div>
        <div class="form-row">
          <label for="inpWindowsDay">Janelas / Dia (00h/08h/14h/20h)</label>
          <input id="inpWindowsDay" type="number" min="1" max="24" value="${account.windowsPerDay}" />
        </div>
      </div>
      <div class="callout-info" style="margin-top:4px;">
        Renda configurada: <strong>${fmtNum(dailyIncome)} selinhos/dia</strong>.
        ${selinhosSafe
          ? `Fluxo confortável: selinhos <strong>não são gargalo</strong> para esta meta (custo estimado ~${fmtSelinhos(evalCur.expectedSelinhos)}).`
          : `Atenção: o custo estimado (~${fmtSelinhos(evalCur.expectedSelinhos)}) supera a renda prevista para o prazo.`}
      </div>
    </section>

    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Sorte Real vs. Probabilidade Oficial</h3>
        <span class="muted-text">${card.stats.spins} giros • ${card.stats.merges} fusões</span>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Nível</th>
              <th>Giros</th>
              <th>Sucesso (Oficial)</th>
              <th>Queda/Destr. (Oficial)</th>
            </tr>
          </thead>
          <tbody>${luckRows}</tbody>
        </table>
      </div>
    </section>

    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Histórico Local (${escapeHtml(card.name)})</h3>
      </div>
      <div class="history-list">${histHtml}</div>
    </section>

    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Painel Web do Vivaldi & Backup</h3>
      </div>
      <p class="muted-text" style="margin-bottom:8px;">
        No <strong>Vivaldi</strong>, copie a URL abaixo e cole no botão <strong>+</strong> da sua barra lateral (Painel Web) para deixar o planejador fixo ao lado do jogo!
      </p>
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        <button id="btnCopyUrlEcon" class="btn-primary btn-sm">📌 Copiar URL p/ Painel Web</button>
        <button id="btnExportJson" class="btn-ghost btn-sm">Exportar Backup JSON</button>
        <button id="btnImportJson" class="btn-ghost btn-sm">Importar JSON</button>
      </div>
    </section>

    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Atualizações da Extensão</h3>
        <span class="muted-text">Versão atual: <strong>v${escapeHtml(getCurrentVersion())}</strong></span>
      </div>
      <p id="updateStatusText" class="muted-text" style="margin-bottom:8px;">${escapeHtml(formatUpdateStatusText(updateInfo))}</p>
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        <button id="btnCheckUpdatesNow" class="btn-ghost btn-sm">Verificar atualizações agora</button>
        ${updateInfo.hasUpdate ? `<button id="btnEconDownloadUpdate" class="btn-success btn-sm">Baixar v${escapeHtml(updateInfo.latestVersion)} (.zip)</button>` : ''}
      </div>
    </section>
  `;

  $('btnClaimWindow').addEventListener('click', async () => {
    await store.claimSelinhosWindow();
    showToast(`+${fmtNum(account.selinhosPerWindow)} selinhos adicionados!`);
  });

  $('chkTrackSelinhos').addEventListener('change', (e) => {
    store.updateAccount({ trackSelinhos: e.target.checked });
  });
  $('inpSelinhos').addEventListener('change', (e) => {
    store.updateAccount({ selinhos: Number(e.target.value) });
  });
  $('inpDailyLimit').addEventListener('change', (e) => {
    store.updateAccount({ dailyLimit: Number(e.target.value) });
  });
  $('inpSelinhosWindow').addEventListener('change', (e) => {
    store.updateAccount({ selinhosPerWindow: Number(e.target.value) });
  });
  $('inpWindowsDay').addEventListener('change', (e) => {
    store.updateAccount({ windowsPerDay: Number(e.target.value) });
  });

  $('btnCopyUrlEcon').addEventListener('click', copyVivaldiUrl);
  $('btnExportJson').addEventListener('click', exportBackup);
  $('btnImportJson').addEventListener('click', () => els.importFileInput.click());
  $('btnCheckUpdatesNow').addEventListener('click', handleCheckUpdatesNow);
  $('btnEconDownloadUpdate')?.addEventListener('click', () => openUpdateDownload(true));
}

async function handleCheckUpdatesNow() {
  const btn = $('btnCheckUpdatesNow');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Verificando...';
  }
  updateInfo = await checkForUpdates({ force: true });
  renderUpdateBanner();
  if (currentTab === 'economy') {
    render(store.state, store.canUndo());
  }
  if (updateInfo.status === 'update_available') {
    showToast(`Nova versão v${updateInfo.latestVersion} disponível!`);
  } else if (updateInfo.status === 'up_to_date') {
    showToast(`Você já está na versão mais recente (v${updateInfo.currentVersion}).`);
  } else if (updateInfo.status === 'unconfigured') {
    showToast('Configure o repositório GitHub em src/updater/updater.js.');
  } else {
    showToast(updateInfo.error || 'Não foi possível verificar atualizações agora.');
  }
}

function formatUpdateStatusText(info) {
  if (!info || info.status === 'unconfigured') {
    return 'Checagem automática pronta — falta apenas configurar o repositório (usuario/repo) em src/updater/updater.js.';
  }
  if (info.status === 'update_available') {
    return `Nova versão v${info.latestVersion} disponível no GitHub Releases!`;
  }
  if (info.status === 'up_to_date') {
    return `Você está na versão mais recente (v${info.currentVersion}).`;
  }
  if (info.status === 'no_releases') {
    return 'Nenhum release publicado ainda no repositório configurado.';
  }
  if (info.status === 'error') {
    return `Não foi possível verificar agora (${info.error || 'sem conexão'}).`;
  }
  return `Repositório configurado: ${info.repo || '—'}.`;
}

function renderUpdateBanner() {
  const curVer = getCurrentVersion();
  const isOutdated = Boolean(updateInfo?.hasUpdate);

  if (els.versionBadge) {
    els.versionBadge.classList.toggle('is-outdated', isOutdated);
    els.versionBadge.textContent = isOutdated ? `v${curVer} • desatualizada` : `v${curVer}`;
    els.versionBadge.title = isOutdated
      ? `Nova versão v${updateInfo.latestVersion} disponível — clique para atualizar`
      : `Cartinhas Planner v${curVer} (versão instalada)`;
  }
}

function openUpdateModal() {
  if (!updateInfo?.hasUpdate) return;
  els.updateModalTitle.textContent = `Atualizar para v${updateInfo.latestVersion}`;
  if (updateInfo.notes) {
    els.updateNotesBox.textContent = `Novidades:\n${updateInfo.notes}`;
    els.updateNotesBox.classList.remove('hidden');
  } else {
    els.updateNotesBox.classList.add('hidden');
  }
  els.updateModal.classList.remove('hidden');
}

function closeUpdateModal() {
  els.updateModal.classList.add('hidden');
}

function openUpdateDownload(alsoOpenGuide = false) {
  const targetUrl = updateInfo?.downloadUrl || updateInfo?.releaseUrl;
  if (!targetUrl) return;
  window.open(targetUrl, '_blank', 'noopener,noreferrer');
  if (alsoOpenGuide) {
    openUpdateModal();
  }
}

// ============================================================
// Modais (Criar/Editar Carta e Recebi Cartas)
// ============================================================

function populateModalSelects() {
  const lvlOpts = Array.from({ length: 9 }, (_, i) => i + 2)
    .map((lvl) => `<option value="${lvl}" ${lvl === 10 ? 'selected' : ''}>Nível ${lvl}</option>`)
    .join('');
  els.formTargetLevel.innerHTML = lvlOpts;
  els.formObraTarget.innerHTML = lvlOpts;

  const stratOpts = STRATEGY_MODES.map(
    (m) => `<option value="${m.id}">${escapeHtml(m.label)}</option>`
  ).join('');
  els.formStrategyMode.innerHTML = stratOpts;
  els.formObraStrategy.innerHTML = stratOpts;
}

function parseLines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function openObraModal(obraToEdit = null) {
  const isEdit = Boolean(obraToEdit);
  els.obraModalTitle.textContent = isEdit ? `Editar Obra: ${obraToEdit.name}` : 'Nova Obra';
  els.formObraId.value = isEdit ? obraToEdit.id : '';
  els.formObraName.value = isEdit ? obraToEdit.name : '';
  els.formObraTarget.value = String(isEdit ? obraToEdit.targetLevel : 10);
  els.formObraMode.value = isEdit ? obraToEdit.mode : 'FOCUS_ONE';
  els.formObraStrategy.value = isEdit ? obraToEdit.strategyMode : 'ADAPTIVE';
  els.formObraStrategyRow.classList.toggle('hidden', isEdit);
  els.formObraFoil.checked = isEdit ? Boolean(obraToEdit.isFoil) : false;
  els.formObraApplyAll.checked = true;

  els.btnDeleteObra.classList.toggle('hidden', !isEdit);
  els.formObraApplyWrap.classList.toggle('hidden', !isEdit);
  els.formObraCreateSection.classList.toggle('hidden', isEdit);

  if (!isEdit) {
    els.formObraNewCards.value = '';
    const existingCards = store.getStandaloneCards();
    els.formObraExistingWrap.classList.toggle('hidden', existingCards.length === 0);
    els.formObraExistingList.innerHTML = existingCards
      .map(
        (c) => `
        <label class="check-item">
          <input type="checkbox" value="${escapeHtml(c.id)}" data-card-series="${escapeHtml((c.series || '').toLowerCase())}" />
          <span>${escapeHtml(c.name)}${c.series ? ` <span class="muted-text">(${escapeHtml(c.series)})</span>` : ''}</span>
        </label>`
      )
      .join('');
  }

  els.obraModal.classList.remove('hidden');
  els.formObraName.focus();
}

function closeObraModal() {
  els.obraModal.classList.add('hidden');
}

function openAddObraCardsModal(obra) {
  addObraCardsTargetId = obra.id;
  els.addObraCardsTitle.textContent = `+ Personagens em ${obra.name}`;
  els.addObraNewNames.value = '';

  const available = store.getStandaloneCards();
  els.addObraExistingWrap.classList.toggle('hidden', available.length === 0);
  els.addObraExistingList.innerHTML = available
    .map((c) => {
      const autoCheck = c.series && c.series.trim().toLowerCase() === obra.name.trim().toLowerCase();
      return `
        <label class="check-item">
          <input type="checkbox" value="${escapeHtml(c.id)}" ${autoCheck ? 'checked' : ''} />
          <span>${escapeHtml(c.name)}${c.series ? ` <span class="muted-text">(${escapeHtml(c.series)})</span>` : ''}</span>
        </label>`;
    })
    .join('');

  els.addObraCardsModal.classList.remove('hidden');
  els.addObraNewNames.focus();
}

function closeAddObraCardsModal() {
  els.addObraCardsModal.classList.add('hidden');
  addObraCardsTargetId = null;
}

function openCardModal(cardToEdit = null) {
  const isEdit = Boolean(cardToEdit);
  els.cardModalTitle.textContent = isEdit ? `Editar ${cardToEdit.name}` : 'Nova Carta';
  els.formCardId.value = isEdit ? cardToEdit.id : '';
  els.formCardName.value = isEdit ? cardToEdit.name : '';
  els.formCardSeries.value = isEdit ? cardToEdit.series : '';
  els.formTargetLevel.value = String(isEdit ? cardToEdit.targetLevel : 10);
  els.formStrategyMode.value = isEdit ? cardToEdit.strategyMode : 'ADAPTIVE';
  els.formStrategyRow.classList.toggle('hidden', isEdit);
  els.formCardFoil.checked = isEdit ? Boolean(cardToEdit.isFoil) : false;

  els.btnDeleteCard.classList.toggle('hidden', !isEdit);
  els.formInventorySection.classList.toggle('hidden', isEdit);

  if (!isEdit) {
    els.formInventoryGrid.innerHTML = Array.from({ length: 10 }, (_, i) => i + 1)
      .map(
        (lvl) => `
        <div class="mini-inv-cell mini-lvl-${lvl}">
          <span class="inv-lvl-tag lvl-${lvl}">Nv ${lvl}</span>
          <input type="number" min="0" max="9999" value="0" data-new-inv="${lvl}" />
        </div>`
      )
      .join('');
  }

  els.cardModal.classList.remove('hidden');
  els.formCardName.focus();
}

function closeCardModal() {
  els.cardModal.classList.add('hidden');
}

// ============================================================
// Ações globais (Undo, Vivaldi URL, Backup)
// ============================================================

async function handleUndo() {
  const undone = await store.undo();
  if (undone) {
    showToast(`Desfeito: ${undone}`);
  }
}

async function copyVivaldiUrl() {
  const url = getPanelUrl();
  try {
    await navigator.clipboard.writeText(url);
    showToast('URL copiada! No Vivaldi, clique em "+" na barra lateral e cole.');
  } catch {
    prompt('Copie esta URL e adicione no Painel Web (+) do Vivaldi:', url);
  }
}

function openFullTab() {
  const url = getPanelUrl();
  if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
    chrome.tabs.create({ url });
  } else {
    window.open(url, '_blank');
  }
}

function exportBackup() {
  const json = store.exportJson();
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `cartinhas-planner-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Backup JSON exportado!');
}

// ============================================================
// Inicialização e Event Listeners
// ============================================================

populateModalSelects();

els.btnThemeToggle.addEventListener('click', () => {
  const nextTheme = store.state.account?.theme === 'light' ? 'dark' : 'light';
  store.updateAccount({ theme: nextTheme });
});

els.btnOpenTab.addEventListener('click', openFullTab);
els.btnModeCard.addEventListener('click', () => store.setViewMode('card'));
els.btnModeObra.addEventListener('click', () => store.setViewMode('obra'));

els.btnNewCardTop.addEventListener('click', () => openCardModal(null));
els.btnEditCard.addEventListener('click', () => {
  const active = store.getActiveCard();
  if (active) openCardModal(active);
});
els.btnNewObraTop.addEventListener('click', () => openObraModal(null));
els.btnEditObra.addEventListener('click', () => {
  const active = store.getActiveObra();
  if (active) openObraModal(active);
});

els.activeCardSelect.addEventListener('change', (e) => {
  store.setActiveCard(e.target.value);
});
els.activeObraSelect.addEventListener('change', (e) => {
  store.setActiveObra(e.target.value);
});

// Auto-seleciona cartas com a mesma obra ao digitar o nome da Nova Obra
els.formObraName.addEventListener('input', () => {
  if (els.formObraId.value) return;
  const typed = els.formObraName.value.trim().toLowerCase();
  if (!typed) return;
  els.formObraExistingList.querySelectorAll('input[type="checkbox"]').forEach((chk) => {
    const s = chk.dataset.cardSeries || '';
    if (s && s === typed) chk.checked = true;
  });
});

// Modal Obra
els.btnCloseObraModal.addEventListener('click', closeObraModal);
els.btnCancelObraModal.addEventListener('click', closeObraModal);
els.obraModal.addEventListener('click', (e) => {
  if (e.target === els.obraModal) closeObraModal();
});

els.obraForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = els.formObraId.value;
  const name = els.formObraName.value.trim();
  if (!name) return;

  const targetLevel = Number(els.formObraTarget.value);
  const mode = els.formObraMode.value;
  const isFoil = els.formObraFoil.checked;

  if (id) {
    const applyAll = els.formObraApplyAll.checked;
    await store.updateObra(id, {
      name,
      targetLevel,
      mode,
      isFoil,
      applyTargetToCards: applyAll,
      applyFoilToCards: applyAll
    });
    showToast(`Obra "${name}" atualizada.`);
  } else {
    const existingCardIds = Array.from(els.formObraExistingList.querySelectorAll('input[type="checkbox"]:checked')).map(
      (el) => el.value
    );
    const newCardNames = parseLines(els.formObraNewCards.value);
    await store.createObra({
      name,
      targetLevel,
      mode,
      strategyMode: els.formObraStrategy.value || 'ADAPTIVE',
      isFoil,
      newCardNames,
      existingCardIds
    });
    const total = existingCardIds.length + newCardNames.length;
    showToast(`Obra "${name}" criada com ${total} personagem(ns)!`);
  }
  closeObraModal();
});

els.btnDeleteObra.addEventListener('click', async () => {
  const id = els.formObraId.value;
  if (!id) return;
  if (confirm('Excluir esta obra? (As cartas individuais continuam salvas na aba Carta.)')) {
    await store.deleteObra(id, false);
    closeObraModal();
    showToast('Obra removida.');
  }
});

// Modal Adicionar Personagens na Obra
els.btnCloseAddObraCards.addEventListener('click', closeAddObraCardsModal);
els.btnCancelAddObraCards.addEventListener('click', closeAddObraCardsModal);
els.addObraCardsModal.addEventListener('click', (e) => {
  if (e.target === els.addObraCardsModal) closeAddObraCardsModal();
});

els.addObraCardsForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!addObraCardsTargetId) return;
  const existingCardIds = Array.from(els.addObraExistingList.querySelectorAll('input[type="checkbox"]:checked')).map(
    (el) => el.value
  );
  const newCardNames = parseLines(els.addObraNewNames.value);
  if (existingCardIds.length === 0 && newCardNames.length === 0) {
    showToast('Digite pelo menos 1 nome ou marque uma carta existente.');
    return;
  }
  await store.addCardsToObra(addObraCardsTargetId, { newCardNames, existingCardIds });
  closeAddObraCardsModal();
  showToast(`${existingCardIds.length + newCardNames.length} personagem(ns) adicionado(s)!`);
});

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    currentTab = btn.dataset.tab;
    if (currentTab !== 'now') {
      resetUnpinnedRosterState();
    }
    render(store.state, store.canUndo());
  });
});

// Modal Carta
els.btnCloseCardModal.addEventListener('click', closeCardModal);
els.btnCancelCardModal.addEventListener('click', closeCardModal);
els.cardModal.addEventListener('click', (e) => {
  if (e.target === els.cardModal) closeCardModal();
});

els.cardForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = els.formCardId.value;
  const name = els.formCardName.value.trim();
  if (!name) return;

  const payload = {
    name,
    series: els.formCardSeries.value.trim(),
    targetLevel: Number(els.formTargetLevel.value),
    isFoil: els.formCardFoil.checked
  };

  if (id) {
    await store.updateCardMeta(id, payload);
    showToast(`Carta "${name}" atualizada.`);
  } else {
    const inventory = {};
    els.formInventoryGrid.querySelectorAll('[data-new-inv]').forEach((inp) => {
      inventory[Number(inp.dataset.newInv)] = Math.max(0, Math.floor(Number(inp.value) || 0));
    });
    await store.createCard({ ...payload, strategyMode: els.formStrategyMode.value || 'ADAPTIVE', inventory });
    showToast(`Carta "${name}" criada!`);
  }
  closeCardModal();
});

els.btnDeleteCard.addEventListener('click', async () => {
  const id = els.formCardId.value;
  if (!id) return;
  if (confirm('Remover esta carta e o histórico local dela?')) {
    await store.deleteCard(id);
    closeCardModal();
    showToast('Carta removida.');
  }
});

// Importar JSON
els.importFileInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    await store.importJson(text);
    showToast('Backup importado com sucesso!');
  } catch (err) {
    showToast(err.message || 'Erro ao importar JSON.');
  }
});

// Atalho Ctrl+Z para Desfazer quando não estiver digitando em um input
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    const tag = document.activeElement?.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && store.canUndo()) {
      e.preventDefault();
      handleUndo();
    }
  }
});

// Badge & Modal de Atualização
els.versionBadge?.addEventListener('click', () => {
  if (updateInfo?.hasUpdate) openUpdateModal();
});
els.btnCloseUpdateModal.addEventListener('click', closeUpdateModal);
els.btnCloseUpdateModalFooter.addEventListener('click', closeUpdateModal);
els.updateModal.addEventListener('click', (e) => {
  if (e.target === els.updateModal) closeUpdateModal();
});
els.btnOpenReleasePage.addEventListener('click', () => {
  if (updateInfo?.releaseUrl) window.open(updateInfo.releaseUrl, '_blank', 'noopener,noreferrer');
});
els.btnModalDownloadUpdate.addEventListener('click', () => openUpdateDownload(false));

renderUpdateBanner();
store.subscribe(render);
store.init().then(async () => {
  updateInfo = await checkForUpdates({ force: false });
  renderUpdateBanner();
  if (currentTab === 'economy') {
    render(store.state, store.canUndo());
  }
});
