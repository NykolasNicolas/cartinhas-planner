// Renderização das abas do Modo Obra (Agora, Estratégia e Economia & Histórico).

import {
  MAX_LEVEL,
  WILDCARD_MAX_LEVEL,
  STRATEGY_MODES,
  ROMAN_LEVELS,
  ROULETTE_ODDS,
  cardPoints,
  requiredWildcardLevel
} from '../engine/constants.js';
import {
  evaluatePolicy,
  computeGoalProgress,
  computeSurplusMetrics,
  computePureFusionMissingL1,
  computeFrontier,
  interpolateDaysForExtraBudget,
  solveExtraBudgetForTargetDays,
  solveExtraBudgetForTargetSelinhos
} from '../engine/markov.js';
import { runMonteCarlo, probabilityWithinBudget } from '../engine/montecarlo.js';
import {
  computeObraProgress,
  computeObraPureFusionMissingL1,
  computeObraFrontier,
  evaluateObraPolicy,
  interpolateObraDaysForExtraBudget,
  solveObraExtraBudgetForTargetDays,
  solveObraExtraBudgetForTargetSelinhos,
  runObraMonteCarlo,
  getObraNextAction,
  computeRecommendedObraOrder
} from '../engine/obra.js';
import { getCurrentVersion } from '../updater/updater.js';

let obraMcCacheKey = null;
let obraMcCacheResult = null;
let focusCardMcKey = null;
let focusCardMcResult = null;
let focusCardSsssKey = null;
let focusCardSsssResult = null;
let obraSimSlider = 50;
let focusCardSimSlider = 20;
let rosterOpenSession = null; // null = segue account.rosterPinned; true/false = estado manual na sessão
let obraWildcardsOpen = false; // recolhido por padrão na aba Agora
let showFocusCardProgress = false; // alterna entre progresso da Obra e da carta em foco (somente em FOCUS_ONE)
const expandedCardIds = new Set();

const SWAP_TO_CARD_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>`;
const BACK_TO_OBRA_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/></svg>`;

function getCachedFocusCardMc(card, account) {
  const invStr = Array.from({ length: 10 }, (_, i) => card.inventory[i + 1] || 0).join(',');
  const key = `${card.id}|${card.targetLevel}|${card.strategyMode}|${account.dailyLimit}|${account.upgradesUsedToday}|${invStr}`;
  if (key !== focusCardMcKey) {
    focusCardMcKey = key;
    focusCardMcResult = runMonteCarlo({
      inventory: card.inventory,
      targetLevel: card.targetLevel,
      policyCode: card.strategyMode || 'ADAPTIVE',
      dailyLimit: account.dailyLimit,
      upgradesUsedToday: account.upgradesUsedToday,
      iterations: 1200
    });
  }
  return focusCardMcResult;
}

function getCachedFocusCardSsssMc(card, account) {
  const invStr = Array.from({ length: 10 }, (_, i) => card.inventory[i + 1] || 0).join(',');
  const key = `${card.id}|${card.targetLevel}|SSSS|${account.dailyLimit}|${account.upgradesUsedToday}|${invStr}`;
  if (key !== focusCardSsssKey) {
    focusCardSsssKey = key;
    focusCardSsssResult = runMonteCarlo({
      inventory: card.inventory,
      targetLevel: card.targetLevel,
      policyCode: 'SSSS',
      dailyLimit: account.dailyLimit,
      upgradesUsedToday: account.upgradesUsedToday,
      iterations: 1200
    });
  }
  return focusCardSsssResult;
}

/**
 * Retorna a carta em foco atual no modo FOCUS_ONE (ou null se não estiver em FOCUS_ONE).
 */
function resolveFocusedCard(obra, cards) {
  if (obra.mode !== 'FOCUS_ONE' || !cards.length) return null;
  const incomplete = cards.filter((c) => (c.inventory?.[c.targetLevel] || 0) < 1);
  if (!incomplete.length) return null;
  return incomplete.find((c) => c.id === obra.focusCardId) || incomplete[0];
}

function renderScopeSwitchCard(obra, focusCard, escapeHtml) {
  if (!focusCard) return '';
  const showingCard = showFocusCardProgress;
  return `
    <section class="card" style="padding:9px 12px;">
      <div class="progress-top" style="margin-bottom:0;">
        <div class="progress-title-wrap">
          <button id="btnSwapObraScope" class="progress-swap-btn ${showingCard ? 'is-card-view' : ''}" type="button" title="${
            showingCard
              ? `Voltar para status da obra ${escapeHtml(obra.name)}`
              : `Ver status individual de ${escapeHtml(focusCard.name)}`
          }" aria-label="Alternar entre status da obra e da carta em foco">${showingCard ? BACK_TO_OBRA_SVG : SWAP_TO_CARD_SVG}</button>
          <span class="progress-name" style="font-size:13px;">${escapeHtml(showingCard ? focusCard.name : obra.name)}</span>
          ${showingCard && focusCard.isFoil ? '<span class="foil-badge">✨ Foil</span>' : ''}
          ${!showingCard && obra.isFoil ? '<span class="foil-badge">✨ Foil</span>' : ''}
          <span class="progress-series">${showingCard ? '• status individual' : '• status da obra inteira'}</span>
        </div>
      </div>
    </section>
  `;
}

export function resetUnpinnedRosterState() {
  rosterOpenSession = null;
}

function buildObraMcKey(obra, cards, account) {
  const parts = cards.map((c) => {
    const inv = Array.from({ length: 10 }, (_, i) => c.inventory[i + 1] || 0).join(',');
    return `${c.id}:${c.targetLevel}:${c.strategyMode}:${inv}`;
  });
  return `${obra.id}|${obra.mode}|${obra.strategyMode}|${account.dailyLimit}|${account.upgradesUsedToday}|${parts.join(';')}`;
}

function getCachedObraMc(obra, cards, account) {
  const key = buildObraMcKey(obra, cards, account);
  if (key !== obraMcCacheKey) {
    obraMcCacheKey = key;
    obraMcCacheResult = runObraMonteCarlo({
      cards,
      strategyOverride: obra.mode === 'FASTEST_ALL' ? obra.strategyMode : null,
      dailyLimit: account.dailyLimit,
      upgradesUsedToday: account.upgradesUsedToday
    });
  }
  return obraMcCacheResult;
}

function renderCardInvGridHtml(card, activeLevel = null) {
  const visibleLevels = Array.from({ length: MAX_LEVEL }, (_, i) => i + 1).filter(
    (lvl) => lvl <= card.targetLevel || (card.inventory[lvl] || 0) > 0
  );
  const renderItem = (lvl) => {
    const qty = card.inventory[lvl] || 0;
    const isTarget = lvl === card.targetLevel;
    const isActive = activeLevel === lvl;
    return `
      <div class="inv-item ${isTarget ? `is-target target-lvl-${lvl}` : ''} ${isActive ? 'is-active-level' : ''}">
        <span class="inv-lvl-tag lvl-${lvl}">Nv ${lvl}${isTarget ? ' ★' : ''}</span>
        <div class="inv-controls">
          <button class="inv-step-btn" data-obra-inv-delta="-1" data-cid="${card.id}" data-lvl="${lvl}" aria-label="Remover Nv ${lvl}">−</button>
          <input class="inv-num-input" type="number" min="0" max="9999" value="${qty}" data-obra-inv-input="${lvl}" data-cid="${card.id}" aria-label="Quantidade Nv ${lvl}" />
          <button class="inv-step-btn" data-obra-inv-delta="1" data-cid="${card.id}" data-lvl="${lvl}" aria-label="Adicionar Nv ${lvl}">+</button>
        </div>
      </div>
    `;
  };
  const left = visibleLevels.filter((l) => l <= 5);
  const right = visibleLevels.filter((l) => l >= 6);
  const cls = right.length ? 'inv-grid' : 'inv-grid inv-grid-single';
  return `
    <div class="${cls}">
      <div class="inv-col">${left.map(renderItem).join('')}</div>
      ${right.length ? `<div class="inv-col">${right.map(renderItem).join('')}</div>` : ''}
    </div>
  `;
}

export function renderObraEmptyState(mainEl, { openObraModal }) {
  mainEl.innerHTML = `
    <div class="welcome-card">
      <img src="icons/icon128.png" alt="Obras" style="width:52px;height:52px;border-radius:12px;" />
      <h2>Maximizar uma Obra Inteira</h2>
      <p>
        Agrupe todas as cartas de uma obra (ex.: <strong>Gleipnir</strong>, 10 cartas rumo ao Nv 10) e escolha entre
        <strong>focar 1 personagem por vez</strong> ou <strong>maximizar a obra toda o mais rápido possível</strong>.
      </p>
      <div class="welcome-actions">
        <button id="btnEmptyCreateObra" class="btn-primary">+ Criar Minha Primeira Obra</button>
      </div>
    </div>
  `;
  document.getElementById('btnEmptyCreateObra')?.addEventListener('click', () => openObraModal(null));
}

export function renderObraNowTab(mainEl, obra, cards, account, canUndo, ctx) {
  const { escapeHtml, fmtNum, fmtSelinhos, store, showToast, handleUndo, openAddObraCardsModal, openCardModal } = ctx;
  const action = getObraNextAction(obra, cards, account);
  const obraProg = action.obraProgress;
  const mc = getCachedObraMc(obra, cards, account);
  const targetCard = action.targetCard;
  const isRosterPinned = Boolean(account.rosterPinned);
  const isRosterOpen = isRosterPinned ? true : Boolean(rosterOpenSession);

  // Só permite alternar entre progresso da Obra e da carta individual no modo "Focar 1 por vez"
  const canSwapProgress = obra.mode === 'FOCUS_ONE' && Boolean(targetCard);
  if (!canSwapProgress) {
    showFocusCardProgress = false;
  }
  const showingCardProgress = canSwapProgress && showFocusCardProgress;

  // Calcula dados individuais da carta em foco somente se o usuário alternou para vê-la
  let focusProgress = null;
  let focusSurplus = null;
  let focusMc = null;
  let focusHighestOwned = 0;
  if (showingCardProgress && targetCard) {
    focusProgress = computeGoalProgress(targetCard.inventory || {}, targetCard.targetLevel || 10);
    focusSurplus = computeSurplusMetrics(targetCard.inventory || {}, targetCard.targetLevel || 10);
    focusMc = getCachedFocusCardMc(targetCard, account);
    for (let lvl = MAX_LEVEL; lvl >= 1; lvl--) {
      if ((targetCard.inventory?.[lvl] || 0) > 0) {
        focusHighestOwned = lvl;
        break;
      }
    }
  }

  let heroClass = 'kind-roll';
  if (action.type === 'MERGE') heroClass = 'kind-merge';
  else if (action.type === 'DAILY_LIMIT') heroClass = 'kind-limit';
  else if (action.type === 'COMPLETE') heroClass = 'kind-complete';
  else if (action.type === 'NEED_COPIES' || action.type === 'EMPTY_OBRA') heroClass = 'kind-need';

  let heroControlsHtml = '';
  if (action.type === 'ROLL' && targetCard) {
    const o = action.odds;
    const warningHtml = action.lowSelinhos
      ? `<div class="warning-banner">
           <span>Saldo manual (${fmtNum(account.selinhos)}) menor que ${o.cost} selinhos.</span>
           <button id="btnQuickClaimHero" class="kpi-mini-btn">+${fmtNum(account.selinhosPerWindow)} Janela</button>
         </div>`
      : '';
    const plus2Btn = o.bonusLevel
      ? `<button class="outcome-btn ob-plus2" data-obra-outcome="plus2">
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
        <button class="outcome-btn ob-plus1" data-obra-outcome="plus1">
          <span class="ob-main">Subiu +1 → Nv ${o.nextLevel}</span>
          <span class="ob-sub">${Math.round(o.plus1 * 100)}% • 1 upgrade</span>
        </button>
        ${plus2Btn}
        <button class="outcome-btn ob-nothing" data-obra-outcome="nothing">
          <span class="ob-main">Nada aconteceu (-${o.cost} selinhos)</span>
          <span class="ob-sub">${Math.round(o.nothing * 100)}% • 0 upgrade • opcional registrar</span>
        </button>
        <button class="outcome-btn ob-drop1" data-obra-outcome="drop1">
          <span class="ob-main">${o.dropDestroys ? 'Desceu -1 (Destrói)' : `Desceu -1 → Nv ${o.level - 1}`}</span>
          <span class="ob-sub">${Math.round(o.drop1 * 100)}% • 0 upgrade</span>
        </button>
        <button class="outcome-btn ob-destroy" data-obra-outcome="destroy">
          <span class="ob-main">Destruída</span>
          <span class="ob-sub">${Math.round(o.destroy * 100)}% • 0 upgrade</span>
        </button>
      </div>
    `;
  } else if (action.type === 'MERGE' && targetCard) {
    const multiBtn =
      action.availablePairs > 1
        ? `<button id="btnObraMergeAllSafe" class="btn-ghost">Fundir ${action.availablePairs} pares (${action.availablePairs * 2}→${action.availablePairs})</button>`
        : '';
    heroControlsHtml = `
      <div class="merge-actions">
        <button id="btnObraMergeOne" class="btn-success">Confirmar Fusão (2× Nv ${action.level} → 1× Nv ${action.nextLevel})</button>
        ${multiBtn}
      </div>
    `;
  } else if (action.type === 'DAILY_LIMIT') {
    heroControlsHtml = `
      <div class="merge-actions">
        <button id="btnObraNewDayHero" class="btn-primary">Iniciar Novo Dia (Resetar 0/${account.dailyLimit})</button>
      </div>
    `;
  } else if (action.type === 'NEED_COPIES') {
    const switchBtn = action.fallbackCard
      ? `<button id="btnObraSwitchFallback" class="btn-primary">Focar ${escapeHtml(action.fallbackCard.name)}</button>`
      : '';
    heroControlsHtml = switchBtn ? `<div class="merge-actions">${switchBtn}</div>` : '';
  } else if (action.type === 'EMPTY_OBRA') {
    heroControlsHtml = `
      <div class="merge-actions">
        <button id="btnObraAddFromHero" class="btn-primary">+ Adicionar Personagens</button>
      </div>
    `;
  }

  // Lista de personagens da obra
  const rosterHtml = obraProg.perCard
    .map((item, idx) => {
      const { card, progress, surplus } = item;
      const isFocused = obra.mode === 'FOCUS_ONE' && targetCard?.id === card.id;
      const isCurrentTarget = targetCard?.id === card.id;
      const isExpanded = expandedCardIds.has(card.id);
      const evSsss = evaluatePolicy(card.inventory, card.targetLevel, 'SSSS', account.dailyLimit, 0);
      const pfCard = computePureFusionMissingL1(card.inventory, card.targetLevel);

      let statusPill = '';
      if (progress.alreadyCompleted) {
        statusPill = `<span class="roster-pill pill-done">Nv ${card.targetLevel} ✓</span>`;
      } else if (surplus.canSafeMergeL1 || surplus.canSafeMergeL2 || surplus.pureFusionYield >= progress.remainingNeeded) {
        statusPill = `<span class="roster-pill pill-merge">Fusão segura</span>`;
      } else if (evSsss.extraL1 < 0.05) {
        statusPill = `<span class="roster-pill pill-done">Estoque fecha</span>`;
      } else {
        statusPill = `<span class="roster-pill">~${Math.ceil(evSsss.extraL1)} L1</span>`;
      }

      const focusTag = progress.alreadyCompleted
        ? `<span class="roster-pill pill-done-badge">CONCLUÍDO</span>`
        : isFocused
          ? `<span class="roster-pill pill-focus">FOCO</span>`
          : isCurrentTarget && obra.mode === 'FASTEST_ALL'
            ? `<span class="roster-pill pill-focus">AGORA</span>`
            : '';

      const focusBtn =
        obra.mode === 'FOCUS_ONE' && !progress.alreadyCompleted && !isFocused
          ? `<button class="kpi-mini-btn" data-obra-focus="${card.id}" title="Definir como foco atual">Focar</button>`
          : '';

      const activeLvl =
        isCurrentTarget && (action.type === 'ROLL' || action.type === 'MERGE') ? action.level : null;

      // Botões rápidos de coringa dentro do estoque expandido da carta (se tiver coringa elegível)
      const inlineWcButtons = [1, 2, 3, 4, 5]
        .map((cardLvl) => {
          const reqWc = requiredWildcardLevel(cardLvl, Boolean(card.isFoil));
          if (reqWc === null) return null;
          const wcQty = account.wildcards[reqWc] || 0;
          if (wcQty < 1 || (card.inventory[cardLvl] || 0) < 1 || cardLvl >= card.targetLevel) return null;
          return `<button class="kpi-mini-btn" data-obra-use-wc="${cardLvl}" data-cid="${card.id}">Nv ${cardLvl}+Cor.${reqWc}→Nv ${cardLvl + 1} (${wcQty})</button>`;
        })
        .filter(Boolean)
        .join('');

      return `
        <div class="roster-item ${isCurrentTarget ? 'is-focused' : ''} ${progress.alreadyCompleted ? 'is-done' : ''}" draggable="true" data-drag-cid="${card.id}" data-drag-idx="${idx}">
          <div class="roster-top">
            <div class="roster-name-wrap">
              <span class="drag-handle" title="Arraste para reordenar" aria-label="Arrastar">⋮⋮</span>
              <span class="roster-rank">#${idx + 1}</span>
              <span class="roster-name" title="${escapeHtml(card.name)}">${escapeHtml(card.name)}</span>
              ${card.isFoil ? '<span class="foil-badge">Foil</span>' : ''}
              ${focusTag}
            </div>
            <div class="roster-actions">
              ${focusBtn}
              <button class="kpi-mini-btn" data-obra-toggle="${card.id}">${isExpanded ? 'Fechar ▴' : 'Estoque ▾'}</button>
            </div>
          </div>
          <div class="roster-bar">
            <div class="roster-bar-fill" style="width:${progress.progressPct.toFixed(1)}%"></div>
          </div>
          <div class="roster-meta">
            <span>${progress.ownedAtGoal}/${progress.totalNeeded} × Nv ${progress.goalCap} (${fmtNum(progress.progressPct, 0)}%)</span>
            ${statusPill}
          </div>
          ${
            isExpanded
              ? `
            <div class="roster-expand">
              <div class="roster-expand-bar">
                <p class="muted-text" style="font-size:11px;margin:0;color:${pfCard.missingL1 === 0 ? 'var(--emerald-text)' : 'var(--text-dim)'};">
                  ${pfCard.missingL1 === 0 ? `Fusão pura (Nv ${card.targetLevel}): garantida!` : `Fusão pura (Nv ${card.targetLevel}): faltam <strong>${fmtNum(pfCard.missingL1)}</strong> L1`}
                </p>
                <div style="display:flex;gap:5px;">
                  <button class="btn-ghost btn-sm" data-obra-edit-card="${card.id}">✎ Editar</button>
                  <button class="btn-danger btn-sm" data-obra-remove-card="${card.id}">Mover p/ Solo</button>
                </div>
              </div>
              ${
                inlineWcButtons
                  ? `<div class="kpi-inline-btns" style="flex-wrap:wrap;margin:0 0 7px;">${inlineWcButtons}</div>`
                  : ''
              }
              ${renderCardInvGridHtml(card, activeLvl)}
            </div>
          `
              : ''
          }
        </div>
      `;
    })
    .join('');

  const swapBtnHtml = canSwapProgress
    ? `<button id="btnSwapObraProgress" class="progress-swap-btn ${showingCardProgress ? 'is-card-view' : ''}" type="button" title="${
        showingCardProgress
          ? `Voltar para progresso da obra ${escapeHtml(obra.name)}`
          : `Ver progresso individual de ${escapeHtml(targetCard.name)}`
      }" aria-label="Alternar entre progresso da obra e da carta em foco">${showingCardProgress ? BACK_TO_OBRA_SVG : SWAP_TO_CARD_SVG}</button>`
    : '';

  let progressHeaderHtml = '';
  let kpiCardsHtml = '';

  if (showingCardProgress && targetCard && focusProgress && focusSurplus && focusMc) {
    const surplusGap = focusSurplus.thresholdL1Remaining - focusSurplus.lowLevelPoints;
    const surplusSub =
      focusProgress.remainingNeeded === 0
        ? 'Meta de Nv 5 atingida!'
        : focusSurplus.canSafeMergeL2
          ? 'Fusão 1→2 e 2→3 liberadas!'
          : focusSurplus.canSafeMergeL1
            ? 'Fusão 1→2 segura liberada!'
            : surplusGap <= 0.05
              ? 'Excedente OK (precisa 2× Nv 1)'
              : `Faltam ${fmtNum(surplusGap, 1)} pts p/ fundir 1→2`;

    const highestFocusLabel =
      focusHighestOwned > 0
        ? `Nv ${focusHighestOwned} (${fmtNum(cardPoints(focusHighestOwned, Boolean(targetCard.isFoil)))} pts)`
        : 'Nenhuma';

    progressHeaderHtml = `
      <div class="progress-top">
        <div class="progress-title-wrap">
          ${swapBtnHtml}
          <span class="progress-name">${escapeHtml(targetCard.name)}</span>
          ${targetCard.isFoil ? '<span class="foil-badge">✨ Foil</span>' : ''}
          <span class="progress-series">• em foco</span>
        </div>
        <span class="progress-goal">Meta: Nv ${targetCard.targetLevel}</span>
      </div>
      <div class="progress-bar-track">
        <div class="progress-bar-fill" style="width:${focusProgress.progressPct.toFixed(1)}%"></div>
      </div>
      <div class="progress-sub">
        <span>${focusProgress.ownedAtGoal} / ${focusProgress.totalNeeded} × Nv ${focusProgress.goalCap} (${fmtNum(focusProgress.progressPct, 1)}%)</span>
        <span>Maior carta: ${highestFocusLabel}</span>
      </div>
    `;

    const focusPf = computePureFusionMissingL1(targetCard.inventory, targetCard.targetLevel);
    kpiCardsHtml = `
      <div class="kpi-card">
        <span class="kpi-label">Dias (${escapeHtml(targetCard.name)})</span>
        <span class="kpi-value">${focusMc.days.mean === 0 ? '0 d' : `~${fmtNum(focusMc.days.mean, 1)} d`}</span>
        <span class="kpi-sub">${focusMc.days.mean === 0 ? 'Pronta por fusão!' : `P10–P90: ${focusMc.days.p10}–${focusMc.days.p90} d`}</span>
      </div>

      <div class="kpi-card">
        <span class="kpi-label">Extras L1 (${escapeHtml(targetCard.name)})</span>
        <span class="kpi-value">${focusMc.extraL1.mean < 0.05 ? '0' : `~${fmtNum(focusMc.extraL1.mean, 1)}`}</span>
        <span class="kpi-sub">${focusMc.extraL1.mean < 0.05 ? `Estoque fecha (${fmtNum(focusMc.probZeroExtra, 0)}%)` : `P90: ${focusMc.extraL1.p90} • ~${fmtSelinhos(focusMc.selinhos.mean)}`}</span>
        <span class="kpi-sub" style="color:${focusPf.missingL1 === 0 ? 'var(--emerald-text)' : 'var(--text-muted)'};">
          ${focusPf.missingL1 === 0 ? `Fusão pura (Nv ${targetCard.targetLevel}): garantida!` : `Fusão pura (Nv ${targetCard.targetLevel}): faltam ${fmtNum(focusPf.missingL1)} L1`}
        </span>
      </div>

      <div class="kpi-card">
        <span class="kpi-label">Pontos Seguros</span>
        <span class="kpi-value">${fmtNum(focusSurplus.lowLevelPoints, 1)} / ${focusProgress.remainingNeeded}</span>
        <span class="kpi-sub">${surplusSub}</span>
      </div>
    `;
  } else {
    progressHeaderHtml = `
      <div class="progress-top">
        <div class="progress-title-wrap">
          ${swapBtnHtml}
          <span class="progress-name">${escapeHtml(obra.name)}</span>
          ${obra.isFoil ? '<span class="foil-badge">✨ Foil</span>' : ''}
          <span class="progress-series">• ${obraProg.completedCount}/${obraProg.totalCards} cartas concluídas</span>
        </div>
        <span class="progress-goal">Meta: Nv ${obra.targetLevel}</span>
      </div>
      <div class="progress-bar-track">
        <div class="progress-bar-fill" style="width:${obraProg.progressPct.toFixed(1)}%"></div>
      </div>
      <div class="progress-sub">
        <span>${obraProg.ownedAtGoal} / ${obraProg.totalNeeded} × Nv 5 (${fmtNum(obraProg.progressPct, 1)}%)</span>
        <span>${obraProg.remainingCards === 0 ? 'Obra completa!' : `Faltam ${obraProg.remainingCards} carta(s)`}</span>
      </div>
    `;

    const obraPf = computeObraPureFusionMissingL1(cards);
    kpiCardsHtml = `
      <div class="kpi-card">
        <span class="kpi-label">Dias da Obra</span>
        <span class="kpi-value">${mc.days.mean === 0 ? '0 d' : `~${fmtNum(mc.days.mean, 1)} d`}</span>
        <span class="kpi-sub">${mc.days.mean === 0 ? 'Pronta por fusão!' : `P10–P90: ${mc.days.p10}–${mc.days.p90} d`}</span>
      </div>

      <div class="kpi-card">
        <span class="kpi-label">Extras L1 (Obra)</span>
        <span class="kpi-value">${mc.extraL1.mean < 0.05 ? '0' : `~${fmtNum(mc.extraL1.mean, 0)}`}</span>
        <span class="kpi-sub">${mc.extraL1.mean < 0.05 ? `Estoque fecha!` : `P90: ${Math.round(mc.extraL1.p90)} • ~${fmtSelinhos(mc.selinhos.mean)}`}</span>
        <span class="kpi-sub" style="color:${obraPf.missingL1 === 0 ? 'var(--emerald-text)' : 'var(--text-muted)'};">
          ${obraPf.missingL1 === 0 ? `Fusão pura: obra garantida!` : `Fusão pura: faltam ${fmtNum(obraPf.missingL1)} L1`}
        </span>
      </div>

      <div class="kpi-card">
        <span class="kpi-label">Cartas na Obra</span>
        <span class="kpi-value">${obraProg.completedCount} / ${obraProg.totalCards}</span>
        <span class="kpi-sub">${obraProg.safeMergeReadyCount > 0 ? `${obraProg.safeMergeReadyCount} c/ fusão segura` : `Faltam ${obraProg.remainingNeeded} × Nv 5`}</span>
      </div>
    `;
  }

  mainEl.innerHTML = `
    <!-- Progresso Geral da Obra (ou Carta em Foco quando alternado) -->
    <section class="card">
      ${progressHeaderHtml}
      <div class="obra-mode-bar" role="group" aria-label="Modo de evolução da obra">
        <button id="btnObraModeFocus" class="obra-mode-btn ${obra.mode === 'FOCUS_ONE' ? 'active' : ''}" type="button">
          Focar 1 por vez
        </button>
        <button id="btnObraModeFastest" class="obra-mode-btn ${obra.mode === 'FASTEST_ALL' ? 'active' : ''}" type="button">
          Obra toda mais rápido
        </button>
      </div>
    </section>

    <div class="now-layout">
      <div style="display:flex;flex-direction:column;gap:10px;">
        <!-- Hero: Próxima Ação da Obra -->
        <section class="hero-card ${heroClass}">
          <div class="hero-badge-row">
            <span class="hero-badge">${escapeHtml(action.badge)}</span>
            <span class="muted-text" style="font-size:11px;">${obra.mode === 'FASTEST_ALL' ? 'Otimização Global' : 'Foco Individual'}</span>
          </div>
          <h2 class="hero-title">${escapeHtml(action.title)}</h2>
          <p class="hero-subtitle">${escapeHtml(action.subtitle)}</p>
          ${action.reason ? `<p class="hero-reason">${escapeHtml(action.reason)}</p>` : ''}
          ${heroControlsHtml}
          <div class="hero-footer">
            <span class="hero-footer-hint">Clicou errado? Desfaça instantaneamente.</span>
            <button id="btnObraUndoHero" class="btn-ghost btn-sm" ${canUndo ? '' : 'disabled'}>↶ Desfazer</button>
          </div>
        </section>

        <!-- 4 KPIs -->
        <section class="kpi-grid">
          <div class="kpi-card">
            <span class="kpi-label">Upgrades Hoje</span>
            <span class="kpi-value">${account.upgradesUsedToday} / ${account.dailyLimit}</span>
            <div class="kpi-inline-btns">
              <button id="btnObraUpMinus" class="kpi-mini-btn">−1</button>
              <button id="btnObraUpPlus" class="kpi-mini-btn">+1</button>
            </div>
          </div>
          ${kpiCardsHtml}
        </section>
      </div>

      <!-- Coluna Direita: Coringas (recolhido por padrão) + Personagens -->
      <div style="display:flex;flex-direction:column;gap:10px;">
        <section class="card">
          <div class="card-header roster-header" style="margin-bottom:${obraWildcardsOpen ? '8px' : '0'};">
            <button id="btnToggleObraWildcards" class="roster-collapse-btn" type="button" aria-expanded="${obraWildcardsOpen}">
              <span class="collapse-chevron">${obraWildcardsOpen ? '▾' : '▸'}</span>
              <span class="card-title">Coringas</span>
              ${(() => {
                const tot = [1, 2, 3, 4, 5].reduce((s, l) => s + (account.wildcards[l] || 0), 0);
                return tot > 0 ? `<span class="muted-text" style="font-size:11px;">• ${tot}</span>` : '';
              })()}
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
            obraWildcardsOpen
              ? (() => {
                  const focusWcBtns =
                    obra.mode === 'FOCUS_ONE' && targetCard && targetCard.useWildcards
                      ? [1, 2, 3, 4, 5]
                          .map((cardLvl) => {
                            const reqWc = requiredWildcardLevel(cardLvl, Boolean(targetCard.isFoil));
                            if (reqWc === null) return null;
                            const wcQty = account.wildcards[reqWc] || 0;
                            if (wcQty < 1 || (targetCard.inventory[cardLvl] || 0) < 1 || cardLvl >= targetCard.targetLevel) return null;
                            return `<button class="kpi-mini-btn" data-obra-use-wc="${cardLvl}" data-cid="${targetCard.id}">Nv ${cardLvl} + Nv ${reqWc} → Nv ${cardLvl + 1} (${wcQty})</button>`;
                          })
                          .filter(Boolean)
                          .join('')
                      : '';
                  return `
            ${
              obra.mode === 'FOCUS_ONE' && targetCard
                ? `<div class="switch-row" style="padding:2px 0 8px;">
                     <span class="muted-text">Permitir usar coringas com ${escapeHtml(targetCard.name)}</span>
                     <input id="chkObraUseWildcards" type="checkbox" ${targetCard.useWildcards ? 'checked' : ''} />
                   </div>`
                : ''
            }
            <div class="mini-inv-grid" style="grid-template-columns:repeat(5,1fr);margin:0;">
              ${Array.from({ length: WILDCARD_MAX_LEVEL }, (_, i) => i + 1)
                .map(
                  (lvl) => `
                  <div class="mini-inv-cell mini-lvl-${lvl}">
                    <span class="inv-lvl-tag lvl-${lvl}">Nv ${lvl}</span>
                    <input type="number" min="0" value="${account.wildcards[lvl] || 0}" data-obra-wc-input="${lvl}" aria-label="Coringa Nv ${lvl}" />
                    <div class="mini-inv-steps">
                      <button class="mini-step-btn" type="button" data-obra-wc-delta="-1" data-lvl="${lvl}" aria-label="Remover Coringa Nv ${lvl}">−</button>
                      <button class="mini-step-btn" type="button" data-obra-wc-delta="1" data-lvl="${lvl}" aria-label="Adicionar Coringa Nv ${lvl}">+</button>
                    </div>
                  </div>`
                )
                .join('')}
            </div>
            ${
              obra.mode === 'FOCUS_ONE' && targetCard && targetCard.useWildcards
                ? focusWcBtns
                  ? `<div class="kpi-inline-btns" style="flex-wrap:wrap;margin-top:8px;">${focusWcBtns}</div>`
                  : `<p class="muted-text" style="font-size:11px;margin-top:7px;">Nenhum coringa compatível disponível para ${escapeHtml(targetCard.name)} agora.</p>`
                : ''
            }
          `;
                })()
              : ''
          }
        </section>

        <!-- Roster de Personagens da Obra (recolhível + fixável + drag & drop + ordem recomendada) -->
        <section class="card">
          <div class="card-header roster-header" style="margin-bottom:${isRosterOpen ? '8px' : '0'};">
            <button id="btnToggleRosterSection" class="roster-collapse-btn" type="button" aria-expanded="${isRosterOpen}">
              <span class="collapse-chevron">${isRosterOpen ? '▾' : '▸'}</span>
              <span class="card-title">Personagens (${obraProg.totalCards})</span>
              ${!isRosterOpen ? `<span class="muted-text" style="font-size:11px;">• ${obraProg.completedCount}/${obraProg.totalCards} concluídas</span>` : ''}
            </button>
            <div class="roster-header-actions">
              <button id="btnPinRoster" class="icon-btn pin-btn ${isRosterPinned ? 'is-pinned' : ''}" type="button" title="${isRosterPinned ? 'Desafixar lista (inicia recolhida)' : 'Fixar lista sempre aberta'}">📌</button>
              <button id="btnOpenAddObraCards" class="btn-primary btn-sm">+ Personagens</button>
            </div>
          </div>
          ${
            isRosterOpen
              ? `
            <div class="roster-toolbar">
              <button id="btnRecommendedOrder" class="btn-ghost btn-sm" type="button" title="Ordena automaticamente pelos personagens com estoque pronto e mais perto de fechar o Nv ${obra.targetLevel}">✨ Ordem recomendada</button>
              <span class="muted-text" style="font-size:11px;">Arraste ⋮⋮ para reordenar</span>
            </div>
            <div id="obraRosterList" class="roster-list">
              ${rosterHtml || '<p class="muted-text">Nenhum personagem cadastrado ainda nesta obra.</p>'}
            </div>
          `
              : ''
          }
        </section>
      </div>
    </div>
  `;

  // Bindings Modo Obra
  document.getElementById('btnSwapObraProgress')?.addEventListener('click', () => {
    showFocusCardProgress = !showFocusCardProgress;
    ctx.rerender();
  });

  document.getElementById('btnObraModeFocus')?.addEventListener('click', () => {
    if (obra.mode !== 'FOCUS_ONE') {
      store.updateObra(obra.id, { mode: 'FOCUS_ONE' });
      showToast('Modo: Focar 1 personagem por vez.');
    }
  });
  document.getElementById('btnObraModeFastest')?.addEventListener('click', () => {
    if (obra.mode !== 'FASTEST_ALL') {
      showFocusCardProgress = false;
      store.updateObra(obra.id, { mode: 'FASTEST_ALL' });
      showToast('Modo: Maximizar a obra toda o mais rápido possível!');
    }
  });

  mainEl.querySelectorAll('[data-obra-outcome]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!targetCard) return;
      const outcome = btn.dataset.obraOutcome;
      await store.recordRollOutcome(targetCard.id, action.level, outcome);
      const msgs = {
        plus1: `${targetCard.name}: Subiu para Nv ${action.level + 1}!`,
        plus2: `${targetCard.name}: BÔNUS +2 → Nv ${action.level + 2}!`,
        nothing: `${targetCard.name}: Nada (-${action.cost} selinhos).`,
        drop1: action.level === 1 ? `${targetCard.name}: Desceu no Nv 1 (destruída).` : `${targetCard.name}: Desceu → Nv ${action.level - 1}.`,
        destroy: `${targetCard.name} Nv ${action.level} destruída.`
      };
      showToast(msgs[outcome] || 'Giro registrado.');
    });
  });

  document.getElementById('btnObraMergeOne')?.addEventListener('click', async () => {
    if (!targetCard) return;
    await store.recordMerge(targetCard.id, action.level, 1);
    const gained = cardPoints(action.nextLevel, Boolean(targetCard.isFoil));
    const reward = account.trackSelinhos ? ` (+${fmtNum(gained)} selinhos)` : '';
    showToast(`${targetCard.name}: Fusão 2× Nv ${action.level} → 1× Nv ${action.nextLevel}${reward}!`);
  });

  document.getElementById('btnObraMergeAllSafe')?.addEventListener('click', async () => {
    if (!targetCard) return;
    await store.recordMerge(targetCard.id, action.level, action.availablePairs);
    const gained = action.availablePairs * cardPoints(action.nextLevel, Boolean(targetCard.isFoil));
    const reward = account.trackSelinhos ? ` (+${fmtNum(gained)} selinhos)` : '';
    showToast(`${targetCard.name}: ${action.availablePairs} fusões concluídas${reward}!`);
  });

  document.getElementById('btnQuickClaimHero')?.addEventListener('click', async () => {
    await store.claimSelinhosWindow();
    showToast(`+${fmtNum(account.selinhosPerWindow)} selinhos adicionados!`);
  });

  document.getElementById('btnObraNewDayHero')?.addEventListener('click', async () => {
    await store.startNewDay();
    showToast('Novo dia iniciado! Upgrades resetados para 0.');
  });
  document.getElementById('btnObraUpMinus')?.addEventListener('click', () => {
    store.updateAccount({ upgradesUsedToday: Math.max(0, account.upgradesUsedToday - 1) }, 'Ajustar upgrades hoje (-1)');
  });
  document.getElementById('btnObraUpPlus')?.addEventListener('click', () => {
    store.updateAccount({ upgradesUsedToday: account.upgradesUsedToday + 1 }, 'Ajustar upgrades hoje (+1)');
  });

  document.getElementById('btnObraSwitchFallback')?.addEventListener('click', async () => {
    if (action.fallbackCard) {
      await store.updateObra(obra.id, { focusCardId: action.fallbackCard.id });
      showToast(`Foco alterado para ${action.fallbackCard.name}.`);
    }
  });
  document.getElementById('btnObraAddFromHero')?.addEventListener('click', () => openAddObraCardsModal(obra));
  document.getElementById('btnOpenAddObraCards')?.addEventListener('click', () => openAddObraCardsModal(obra));
  document.getElementById('btnObraUndoHero')?.addEventListener('click', handleUndo);

  // Bindings do cabeçalho recolhível de Coringas na aba Agora
  document.getElementById('btnToggleObraWildcards')?.addEventListener('click', () => {
    obraWildcardsOpen = !obraWildcardsOpen;
    ctx.rerender();
  });
  document.getElementById('chkObraUseWildcards')?.addEventListener('change', (e) => {
    if (targetCard) {
      store.updateCardMeta(targetCard.id, { useWildcards: e.target.checked });
    }
  });
  mainEl.querySelectorAll('[data-obra-wc-input]').forEach((inp) => {
    inp.addEventListener('change', () => {
      const lvl = Number(inp.dataset.obraWcInput);
      store.updateAccount({ wildcards: { [lvl]: Number(inp.value) } });
    });
  });
  mainEl.querySelectorAll('[data-obra-wc-delta]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lvl = Number(btn.dataset.lvl);
      const delta = Number(btn.dataset.obraWcDelta);
      const cur = account.wildcards[lvl] || 0;
      const next = Math.max(0, cur + delta);
      if (next !== cur) {
        store.updateAccount({ wildcards: { [lvl]: next } });
      }
    });
  });

  // Bindings do cabeçalho recolhível + fixar + ordem recomendada
  document.getElementById('btnToggleRosterSection')?.addEventListener('click', () => {
    if (isRosterPinned) {
      // Ao clicar para recolher estando fixado, desafixa e recolhe
      rosterOpenSession = false;
      store.updateAccount({ rosterPinned: false });
      return;
    }
    rosterOpenSession = !isRosterOpen;
    ctx.rerender();
  });

  document.getElementById('btnPinRoster')?.addEventListener('click', async () => {
    const nextPinned = !isRosterPinned;
    rosterOpenSession = nextPinned;
    await store.updateAccount({ rosterPinned: nextPinned });
    showToast(nextPinned ? 'Lista de personagens fixada sempre aberta.' : 'Lista desafixada (você pode abrir/fechar pela setinha).');
  });

  document.getElementById('btnRecommendedOrder')?.addEventListener('click', async () => {
    if (cards.length < 2) {
      showToast('Adicione pelo menos 2 personagens para ordenar.');
      return;
    }
    const orderedIds = computeRecommendedObraOrder(cards, account.dailyLimit);
    await store.applyRecommendedObraOrder(obra.id, orderedIds);
    const first = cards.find((c) => c.id === orderedIds[0]);
    showToast(`Ordem recomendada aplicada! #1: ${first?.name || ''} (mais perto de concluir).`);
  });

  // Bindings do Roster (foco, expandir estoque, editar, mover p/ solo, drag & drop)
  mainEl.querySelectorAll('[data-obra-focus]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const cid = btn.dataset.obraFocus;
      await store.updateObra(obra.id, { focusCardId: cid });
      const c = cards.find((x) => x.id === cid);
      if (c) showToast(`Foco atual: ${c.name}.`);
    });
  });

  mainEl.querySelectorAll('[data-obra-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cid = btn.dataset.obraToggle;
      if (expandedCardIds.has(cid)) expandedCardIds.delete(cid);
      else expandedCardIds.add(cid);
      ctx.rerender();
    });
  });

  mainEl.querySelectorAll('[data-obra-edit-card]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const c = cards.find((x) => x.id === btn.dataset.obraEditCard);
      if (c && openCardModal) openCardModal(c);
    });
  });

  mainEl.querySelectorAll('[data-obra-remove-card]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const cid = btn.dataset.obraRemoveCard;
      const c = cards.find((x) => x.id === cid);
      if (confirm(`Mover "${c?.name || 'esta carta'}" para Cartas Solo (fora da obra)?`)) {
        expandedCardIds.delete(cid);
        await store.removeCardFromObra(obra.id, cid, false);
        showToast('Carta movida para o modo Carta (Solo).');
      }
    });
  });

  // Drag & Drop fluido na lista de personagens
  const rosterListEl = document.getElementById('obraRosterList');
  if (rosterListEl) {
    let draggedCid = null;
    let draggedFromIdx = -1;

    const clearDropIndicators = () => {
      rosterListEl.querySelectorAll('.roster-item').forEach((el) => {
        el.classList.remove('drag-over-top', 'drag-over-bottom');
      });
    };

    rosterListEl.querySelectorAll('.roster-item').forEach((itemEl) => {
      itemEl.addEventListener('dragstart', (e) => {
        // Evita iniciar drag quando o usuário está selecionando texto dentro de input
        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') {
          e.preventDefault();
          return;
        }
        draggedCid = itemEl.dataset.dragCid;
        draggedFromIdx = Number(itemEl.dataset.dragIdx);
        itemEl.classList.add('is-dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', draggedCid);
        }
      });

      itemEl.addEventListener('dragend', () => {
        itemEl.classList.remove('is-dragging');
        clearDropIndicators();
        draggedCid = null;
        draggedFromIdx = -1;
      });

      itemEl.addEventListener('dragover', (e) => {
        if (!draggedCid || itemEl.dataset.dragCid === draggedCid) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        const rect = itemEl.getBoundingClientRect();
        const isBottom = e.clientY - rect.top > rect.height / 2;
        clearDropIndicators();
        itemEl.classList.add(isBottom ? 'drag-over-bottom' : 'drag-over-top');
      });

      itemEl.addEventListener('drop', async (e) => {
        if (!draggedCid || itemEl.dataset.dragCid === draggedCid) return;
        e.preventDefault();
        const overIdx = Number(itemEl.dataset.dragIdx);
        const rect = itemEl.getBoundingClientRect();
        const isBottom = e.clientY - rect.top > rect.height / 2;
        const insertPos = isBottom ? overIdx + 1 : overIdx;
        const fromIdx = draggedFromIdx;
        const targetIdx = fromIdx < insertPos ? insertPos - 1 : insertPos;
        const cidToMove = draggedCid;
        clearDropIndicators();
        draggedCid = null;
        draggedFromIdx = -1;
        if (targetIdx !== fromIdx) {
          await store.moveObraCardToIndex(obra.id, cidToMove, targetIdx);
        }
      });
    });
  }

  mainEl.querySelectorAll('[data-obra-inv-delta]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.adjustInventory(btn.dataset.cid, Number(btn.dataset.lvl), Number(btn.dataset.obraInvDelta));
    });
  });

  mainEl.querySelectorAll('[data-obra-inv-input]').forEach((inp) => {
    inp.addEventListener('change', () => {
      const val = Math.max(0, Math.floor(Number(inp.value) || 0));
      store.setInventoryLevel(inp.dataset.cid, Number(inp.dataset.obraInvInput), val);
    });
  });

  mainEl.querySelectorAll('[data-obra-use-wc]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const cid = btn.dataset.cid;
      const lvl = Number(btn.dataset.obraUseWc);
      const c = cards.find((x) => x.id === cid);
      const reqWc = requiredWildcardLevel(lvl, Boolean(c?.isFoil));
      const ok = await store.useWildcardMerge(cid, lvl);
      if (ok) {
        const gained = cardPoints(lvl + 1, Boolean(c?.isFoil));
        const reward = account.trackSelinhos ? ` (+${fmtNum(gained)} selinhos)` : '';
        showToast(`${c?.name || ''}: Coringa Nv ${reqWc} usado → Nv ${lvl + 1}${reward}!`);
      }
    });
  });
}

export function renderObraStrategyTab(mainEl, obra, cards, account, ctx) {
  const { escapeHtml, fmtNum, fmtSelinhos, fmtDateTime, parseDaysInput, parseSelinhosInput, store, showToast } = ctx;
  const focusCard = resolveFocusedCard(obra, cards);
  if (!focusCard) showFocusCardProgress = false;
  const showingCard = Boolean(focusCard && showFocusCardProgress);
  const scopeCardHtml = renderScopeSwitchCard(obra, focusCard, escapeHtml);

  // Modo individual da carta em foco (quando o usuário alternou pelo botão ⇄/↩)
  if (showingCard && focusCard) {
    const frontier = computeFrontier(focusCard.inventory, focusCard.targetLevel, account.dailyLimit, account.upgradesUsedToday);
    const mcSsss = getCachedFocusCardSsssMc(focusCard, account);
    const mmmmRow = frontier.find((r) => r.code === 'MMMM');
    const saved = focusCard.simProjection || null;

    const maxSlider = Math.max(40, saved ? saved.extraL1 : 0, Math.ceil(mmmmRow?.extraL1 || 150));
    if (saved) {
      focusCardSimSlider = saved.extraL1;
    } else if (focusCardSimSlider > maxSlider) {
      focusCardSimSlider = Math.round(maxSlider / 2);
    }

    const liveInterp = interpolateDaysForExtraBudget(
      focusCard.inventory,
      focusCard.targetLevel,
      focusCardSimSlider,
      account.dailyLimit,
      account.upgradesUsedToday
    );
    const liveChance = probabilityWithinBudget(mcSsss.extrasSorted, focusCardSimSlider);

    const shownDays = saved ? saved.days : liveInterp.days;
    const shownChance = saved && saved.chanceSsss != null ? saved.chanceSsss : liveChance;
    const shownSelinhos = saved ? saved.selinhos : liveInterp.selinhos;
    const shownMix = saved ? saved.mixLabel : liveInterp.mixLabel;
    const statusNoteText = saved
      ? `Base congelada em ${fmtDateTime(saved.savedAt)} — não muda ao alterar o inventário.`
      : 'Prévia no inventário atual — clique em "Simular e salvar" para congelar esta projeção.';

    const modeOptions = STRATEGY_MODES.map(
      (m) => `<option value="${m.id}" ${focusCard.strategyMode === m.id ? 'selected' : ''}>${escapeHtml(m.label)}</option>`
    ).join('');
    const curMode = STRATEGY_MODES.find((m) => m.id === focusCard.strategyMode) || STRATEGY_MODES[0];

    const rowsHtml = frontier
      .map((row) => {
        const isHighlight =
          focusCard.strategyMode === row.code ||
          (focusCard.strategyMode === 'ADAPTIVE' && (row.code === 'MSSS' || row.code === 'MMSS'));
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

    mainEl.innerHTML = `
      ${scopeCardHtml}

      <section class="card">
        <div class="card-header">
          <h3 class="card-title">Estratégia</h3>
        </div>
        <div class="form-row" style="margin-bottom:6px;">
          <select id="focusCardStrategySelect">${modeOptions}</select>
        </div>
        <p class="muted-text">${escapeHtml(curMode.description)}</p>
      </section>

      <section class="card">
        <div class="card-header">
          <h3 class="card-title">Simulador</h3>
          ${saved ? `<span id="focusSimSavedBadge" class="sim-saved-badge">Salva • ${escapeHtml(fmtDateTime(saved.savedAt))}</span>` : ''}
        </div>
        <div class="sim-box">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span class="muted-text">Cópias Nv 1 extras a partir de agora:</span>
            <strong id="focusSimBudgetVal" style="font-size:15px;color:var(--accent-text);">+${focusCardSimSlider} L1</strong>
          </div>
          <input id="focusSimInput" class="sim-slider" type="range" min="0" max="${maxSlider}" step="1" value="${focusCardSimSlider}" />
          <div class="sim-stats">
            <div class="sim-stat sim-stat-editable" title="Clique para digitar o prazo desejado (ex.: 7)">
              <label class="sim-stat-lbl" for="focusSimDaysOut">Prazo Mínimo ✎</label>
              <input id="focusSimDaysOut" class="sim-stat-input" type="text" inputmode="decimal" value="~${fmtNum(shownDays, 1)} d" aria-label="Prazo mínimo em dias" />
            </div>
            <div class="sim-stat">
              <span class="sim-stat-lbl">Chance sob SSSS</span>
              <span id="focusSimChanceOut" class="sim-stat-val">${fmtNum(shownChance, 1)}%</span>
            </div>
            <div class="sim-stat sim-stat-editable" title="Clique para digitar os selinhos desejados (ex.: 50k ou 50000)">
              <label class="sim-stat-lbl" for="focusSimSelinhosOut">Selinhos Médios ✎</label>
              <input id="focusSimSelinhosOut" class="sim-stat-input" type="text" value="~${fmtSelinhos(shownSelinhos)}" aria-label="Selinhos médios desejados" />
            </div>
          </div>
          <p id="focusSimMixOut" class="muted-text" style="margin-top:8px;text-align:center;">Mistura ótima: <strong>${escapeHtml(shownMix)}</strong></p>
          <p id="focusSimStatusNote" class="sim-status-note">${escapeHtml(statusNoteText)}</p>
          <div class="sim-actions">
            <button id="btnSaveFocusSim" class="btn-primary btn-sm" type="button">Simular e salvar</button>
            ${saved ? '<button id="btnClearFocusSim" class="btn-ghost btn-sm" type="button">Limpar</button>' : ''}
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
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </section>
    `;

    document.getElementById('btnSwapObraScope')?.addEventListener('click', () => {
      showFocusCardProgress = false;
      ctx.rerender();
    });
    document.getElementById('focusCardStrategySelect')?.addEventListener('change', async (e) => {
      await store.updateCardMeta(focusCard.id, { strategyMode: e.target.value });
      showToast(`Estratégia de ${focusCard.name} atualizada para ${e.target.value}.`);
    });
    let curFocusDays = shownDays;
    let curFocusSelinhos = shownSelinhos;

    const applyFocusBudget = (budgetVal) => {
      const cleanBudget = Math.max(0, Math.round(Number(budgetVal) || 0));
      focusCardSimSlider = cleanBudget;
      const sliderEl = document.getElementById('focusSimInput');
      if (sliderEl) {
        if (cleanBudget > Number(sliderEl.max)) sliderEl.max = String(cleanBudget);
        sliderEl.value = String(cleanBudget);
      }
      const next = interpolateDaysForExtraBudget(
        focusCard.inventory,
        focusCard.targetLevel,
        cleanBudget,
        account.dailyLimit,
        account.upgradesUsedToday
      );
      const nextChance = probabilityWithinBudget(mcSsss.extrasSorted, cleanBudget);
      curFocusDays = next.days;
      curFocusSelinhos = next.selinhos;
      document.getElementById('focusSimBudgetVal').textContent = `+${cleanBudget} L1`;
      document.getElementById('focusSimDaysOut').value = `~${fmtNum(next.days, 1)} d`;
      document.getElementById('focusSimChanceOut').textContent = `${fmtNum(nextChance, 1)}%`;
      document.getElementById('focusSimSelinhosOut').value = `~${fmtSelinhos(next.selinhos)}`;
      document.getElementById('focusSimMixOut').innerHTML = `Mistura ótima: <strong>${escapeHtml(next.mixLabel)}</strong>`;
      document.getElementById('focusSimStatusNote').textContent =
        'Prévia no inventário atual — clique em "Simular e salvar" para fixar.';
    };

    document.getElementById('focusSimInput')?.addEventListener('input', (e) => {
      applyFocusBudget(e.target.value);
    });

    const focusDaysInp = document.getElementById('focusSimDaysOut');
    focusDaysInp?.addEventListener('focus', () => {
      focusDaysInp.value = fmtNum(curFocusDays, 1);
      focusDaysInp.select();
    });
    focusDaysInp?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        focusDaysInp.blur();
      } else if (e.key === 'Escape') {
        focusDaysInp.value = `~${fmtNum(curFocusDays, 1)} d`;
        focusDaysInp.blur();
      }
    });
    focusDaysInp?.addEventListener('blur', () => {
      const parsed = parseDaysInput(focusDaysInp.value);
      if (parsed === null || Math.abs(parsed - curFocusDays) < 0.05) {
        focusDaysInp.value = `~${fmtNum(curFocusDays, 1)} d`;
        return;
      }
      const needed = solveExtraBudgetForTargetDays(
        focusCard.inventory,
        focusCard.targetLevel,
        parsed,
        account.dailyLimit,
        account.upgradesUsedToday
      );
      applyFocusBudget(needed);
    });

    const focusSelInp = document.getElementById('focusSimSelinhosOut');
    focusSelInp?.addEventListener('focus', () => {
      focusSelInp.value = fmtSelinhos(curFocusSelinhos);
      focusSelInp.select();
    });
    focusSelInp?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        focusSelInp.blur();
      } else if (e.key === 'Escape') {
        focusSelInp.value = `~${fmtSelinhos(curFocusSelinhos)}`;
        focusSelInp.blur();
      }
    });
    focusSelInp?.addEventListener('blur', () => {
      const parsed = parseSelinhosInput(focusSelInp.value);
      if (parsed === null || Math.abs(parsed - curFocusSelinhos) < 50) {
        focusSelInp.value = `~${fmtSelinhos(curFocusSelinhos)}`;
        return;
      }
      const needed = solveExtraBudgetForTargetSelinhos(
        focusCard.inventory,
        focusCard.targetLevel,
        parsed,
        account.dailyLimit,
        account.upgradesUsedToday
      );
      applyFocusBudget(needed);
    });
    document.getElementById('btnSaveFocusSim')?.addEventListener('click', async () => {
      const budget = Number(document.getElementById('focusSimInput')?.value ?? focusCardSimSlider);
      focusCardSimSlider = budget;
      const snap = interpolateDaysForExtraBudget(
        focusCard.inventory,
        focusCard.targetLevel,
        budget,
        account.dailyLimit,
        account.upgradesUsedToday
      );
      const snapChance = probabilityWithinBudget(mcSsss.extrasSorted, budget);
      await store.saveCardSimProjection(focusCard.id, {
        extraL1: budget,
        savedAt: Date.now(),
        days: snap.days,
        chanceSsss: snapChance,
        selinhos: snap.selinhos,
        mixLabel: snap.mixLabel
      });
      showToast(`Projeção (+${budget} L1) congelada com o inventário atual!`);
    });
    document.getElementById('btnClearFocusSim')?.addEventListener('click', async () => {
      await store.saveCardSimProjection(focusCard.id, null);
      showToast('Projeção salva removida.');
    });
    return;
  }

  const frontier = computeObraFrontier(cards, account.dailyLimit, account.upgradesUsedToday);
  const mmmmRow = frontier.find((r) => r.code === 'MMMM');
  const savedObra = obra.simProjection || null;

  const maxSlider = Math.max(100, savedObra ? savedObra.extraL1 : 0, Math.ceil(mmmmRow?.extraL1 || 600));
  if (savedObra) {
    obraSimSlider = savedObra.extraL1;
  } else if (obraSimSlider > maxSlider) {
    obraSimSlider = Math.round(maxSlider / 2);
  }

  const prog = computeObraProgress(cards);
  const liveInterp = interpolateObraDaysForExtraBudget(cards, obraSimSlider, account.dailyLimit, account.upgradesUsedToday);

  const shownDays = savedObra ? savedObra.days : liveInterp.days;
  const shownSelinhos = savedObra ? savedObra.selinhos : liveInterp.selinhos;
  const shownRemaining = savedObra && savedObra.remainingCards != null ? savedObra.remainingCards : prog.remainingCards;
  const shownTotal = savedObra && savedObra.totalCards != null ? savedObra.totalCards : prog.totalCards;
  const shownMix = savedObra ? savedObra.mixLabel : liveInterp.mixLabel;
  const obraStatusNote = savedObra
    ? `Base congelada em ${fmtDateTime(savedObra.savedAt)} — não muda ao alterar o inventário.`
    : 'Prévia no inventário atual — clique em "Simular e salvar" para congelar esta projeção.';

  const modeOptions = STRATEGY_MODES.map(
    (m) => `<option value="${m.id}" ${obra.strategyMode === m.id ? 'selected' : ''}>${escapeHtml(m.label)}</option>`
  ).join('');
  const curMode = STRATEGY_MODES.find((m) => m.id === obra.strategyMode) || STRATEGY_MODES[0];

  const rowsHtml = frontier
    .map((row) => {
      const isHighlight =
        obra.strategyMode === row.code || (obra.strategyMode === 'ADAPTIVE' && (row.code === 'MSSS' || row.code === 'MMSS'));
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
          <td>${fmtNum(row.extraL1, 0)}</td>
          <td><strong>${fmtNum(row.expectedDays, 1)} d</strong></td>
          <td>${fmtSelinhos(row.expectedSelinhos)}</td>
          <td>${costPerDay}</td>
        </tr>
      `;
    })
    .join('');

  // Radar de trocas por personagem (ordenado por quem mais precisa de cópias)
  const radarRows = prog.perCard
    .map(({ card, progress, surplus }) => {
      const ev = evaluatePolicy(card.inventory, card.targetLevel, 'SSSS', account.dailyLimit, 0);
      const pf = computePureFusionMissingL1(card.inventory, card.targetLevel);
      return { card, progress, surplus, ev, pf };
    })
    .sort((a, b) => b.ev.extraL1 - a.ev.extraL1)
    .map(({ card, progress, surplus, ev, pf }) => {
      const st = progress.alreadyCompleted
        ? 'Concluída ✓'
        : pf.missingL1 === 0
          ? 'Fusão pura ✓'
          : surplus.canSafeMergeL1 || surplus.canSafeMergeL2
            ? 'Fusão segura'
            : ev.extraL1 < 0.05
              ? 'Estoque fecha'
              : `Faltam ~${Math.ceil(ev.extraL1)} L1`;
      return `
        <tr>
          <td><strong>${escapeHtml(card.name)}</strong></td>
          <td>${progress.ownedAtGoal}/${progress.totalNeeded}</td>
          <td>${progress.alreadyCompleted ? '0' : fmtNum(ev.extraL1, 1)}</td>
          <td>${progress.alreadyCompleted ? '0' : fmtNum(pf.missingL1)}</td>
          <td>${st}</td>
        </tr>
      `;
    })
    .join('');

  mainEl.innerHTML = `
    ${scopeCardHtml}

    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Estratégia Global</h3>
      </div>
      <div class="form-row" style="margin-bottom:6px;">
        <select id="obraStrategySelect">${modeOptions}</select>
      </div>
      <p class="muted-text">${escapeHtml(curMode.description)}</p>
    </section>

    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Simulador da Obra</h3>
        ${savedObra ? `<span id="obraSimSavedBadge" class="sim-saved-badge">Salva • ${escapeHtml(fmtDateTime(savedObra.savedAt))}</span>` : ''}
      </div>
      <div class="sim-box">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span class="muted-text">Cópias Nv 1 extras somadas na obra:</span>
          <strong id="obraSimBudgetVal" style="font-size:15px;color:var(--accent-text);">+${obraSimSlider} L1</strong>
        </div>
        <input id="obraSimInput" class="sim-slider" type="range" min="0" max="${maxSlider}" step="5" value="${obraSimSlider}" />
        <div class="sim-stats">
          <div class="sim-stat sim-stat-editable" title="Clique para digitar o prazo desejado (ex.: 120)">
            <label class="sim-stat-lbl" for="obraSimDaysOut">Prazo da Obra ✎</label>
            <input id="obraSimDaysOut" class="sim-stat-input" type="text" inputmode="decimal" value="~${fmtNum(shownDays, 1)} d" aria-label="Prazo da obra em dias" />
          </div>
          <div class="sim-stat sim-stat-editable" title="Clique para digitar os selinhos desejados (ex.: 1,2M ou 800k)">
            <label class="sim-stat-lbl" for="obraSimSelinhosOut">Selinhos Totais ✎</label>
            <input id="obraSimSelinhosOut" class="sim-stat-input" type="text" value="~${fmtSelinhos(shownSelinhos)}" aria-label="Selinhos totais desejados" />
          </div>
          <div class="sim-stat">
            <span class="sim-stat-lbl">Cartas Restantes</span>
            <span id="obraSimRemOut" class="sim-stat-val">${shownRemaining}/${shownTotal}</span>
          </div>
        </div>
        <p id="obraSimMixOut" class="muted-text" style="margin-top:8px;text-align:center;">Mistura ótima: <strong>${escapeHtml(shownMix)}</strong></p>
        <p id="obraSimStatusNote" class="sim-status-note">${escapeHtml(obraStatusNote)}</p>
        <div class="sim-actions">
          <button id="btnSaveObraSim" class="btn-primary btn-sm" type="button">Simular e salvar</button>
          ${savedObra ? '<button id="btnClearObraSim" class="btn-ghost btn-sm" type="button">Limpar</button>' : ''}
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
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    </section>

    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Radar de Trocas por Personagem</h3>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Personagem</th>
              <th>Nv 5</th>
              <th>Extras L1</th>
              <th>Fusão Pura</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>${radarRows || '<tr><td colspan="5">Sem personagens na obra.</td></tr>'}</tbody>
        </table>
      </div>
    </section>
  `;

  document.getElementById('btnSwapObraScope')?.addEventListener('click', () => {
    showFocusCardProgress = true;
    ctx.rerender();
  });

  document.getElementById('obraStrategySelect')?.addEventListener('change', async (e) => {
    await store.updateObra(obra.id, { strategyMode: e.target.value, applyStrategyToCards: true });
    showToast(`Estratégia da obra atualizada para ${e.target.value}.`);
  });

  let curObraDays = shownDays;
  let curObraSelinhos = shownSelinhos;

  const applyObraBudget = (budgetVal) => {
    const cleanBudget = Math.max(0, Math.round(Number(budgetVal) || 0));
    obraSimSlider = cleanBudget;
    const sliderEl = document.getElementById('obraSimInput');
    if (sliderEl) {
      if (cleanBudget > Number(sliderEl.max)) sliderEl.max = String(cleanBudget);
      sliderEl.value = String(cleanBudget);
    }
    const next = interpolateObraDaysForExtraBudget(cards, cleanBudget, account.dailyLimit, account.upgradesUsedToday);
    curObraDays = next.days;
    curObraSelinhos = next.selinhos;
    document.getElementById('obraSimBudgetVal').textContent = `+${cleanBudget} L1`;
    document.getElementById('obraSimDaysOut').value = `~${fmtNum(next.days, 1)} d`;
    document.getElementById('obraSimSelinhosOut').value = `~${fmtSelinhos(next.selinhos)}`;
    document.getElementById('obraSimRemOut').textContent = `${prog.remainingCards}/${prog.totalCards}`;
    document.getElementById('obraSimMixOut').innerHTML = `Mistura ótima: <strong>${escapeHtml(next.mixLabel)}</strong>`;
    document.getElementById('obraSimStatusNote').textContent =
      'Prévia no inventário atual — clique em "Simular e salvar" para fixar.';
  };

  document.getElementById('obraSimInput')?.addEventListener('input', (e) => {
    applyObraBudget(e.target.value);
  });

  const obraDaysInp = document.getElementById('obraSimDaysOut');
  obraDaysInp?.addEventListener('focus', () => {
    obraDaysInp.value = fmtNum(curObraDays, 1);
    obraDaysInp.select();
  });
  obraDaysInp?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      obraDaysInp.blur();
    } else if (e.key === 'Escape') {
      obraDaysInp.value = `~${fmtNum(curObraDays, 1)} d`;
      obraDaysInp.blur();
    }
  });
  obraDaysInp?.addEventListener('blur', () => {
    const parsed = parseDaysInput(obraDaysInp.value);
    if (parsed === null || Math.abs(parsed - curObraDays) < 0.05) {
      obraDaysInp.value = `~${fmtNum(curObraDays, 1)} d`;
      return;
    }
    const needed = solveObraExtraBudgetForTargetDays(cards, parsed, account.dailyLimit, account.upgradesUsedToday);
    applyObraBudget(needed);
  });

  const obraSelInp = document.getElementById('obraSimSelinhosOut');
  obraSelInp?.addEventListener('focus', () => {
    obraSelInp.value = fmtSelinhos(curObraSelinhos);
    obraSelInp.select();
  });
  obraSelInp?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      obraSelInp.blur();
    } else if (e.key === 'Escape') {
      obraSelInp.value = `~${fmtSelinhos(curObraSelinhos)}`;
      obraSelInp.blur();
    }
  });
  obraSelInp?.addEventListener('blur', () => {
    const parsed = parseSelinhosInput(obraSelInp.value);
    if (parsed === null || Math.abs(parsed - curObraSelinhos) < 50) {
      obraSelInp.value = `~${fmtSelinhos(curObraSelinhos)}`;
      return;
    }
    const needed = solveObraExtraBudgetForTargetSelinhos(cards, parsed, account.dailyLimit, account.upgradesUsedToday);
    applyObraBudget(needed);
  });

  document.getElementById('btnSaveObraSim')?.addEventListener('click', async () => {
    const budget = Number(document.getElementById('obraSimInput')?.value ?? obraSimSlider);
    obraSimSlider = budget;
    const snap = interpolateObraDaysForExtraBudget(cards, budget, account.dailyLimit, account.upgradesUsedToday);
    await store.saveObraSimProjection(obra.id, {
      extraL1: budget,
      savedAt: Date.now(),
      days: snap.days,
      selinhos: snap.selinhos,
      remainingCards: prog.remainingCards,
      totalCards: prog.totalCards,
      mixLabel: snap.mixLabel
    });
    showToast(`Projeção da obra (+${budget} L1) congelada com o inventário atual!`);
  });

  document.getElementById('btnClearObraSim')?.addEventListener('click', async () => {
    await store.saveObraSimProjection(obra.id, null);
    showToast('Projeção salva removida.');
  });
}

export function renderObraEconomyTab(mainEl, obra, cards, account, ctx) {
  const {
    escapeHtml,
    fmtNum,
    fmtSelinhos,
    fmtTime,
    store,
    showToast,
    copyVivaldiUrl,
    exportBackup,
    importFileInput,
    updateInfo,
    formatUpdateStatusText,
    onCheckUpdatesNow,
    openUpdateDownload
  } = ctx;

  const focusCard = resolveFocusedCard(obra, cards);
  if (!focusCard) showFocusCardProgress = false;
  const showingCard = Boolean(focusCard && showFocusCardProgress);
  const scopeCardHtml = renderScopeSwitchCard(obra, focusCard, escapeHtml);
  const scopeCards = showingCard && focusCard ? [focusCard] : cards;

  const dailyIncome = (account.selinhosPerWindow || 0) * (account.windowsPerDay || 4);
  const evalCur = showingCard && focusCard
    ? evaluatePolicy(
        focusCard.inventory,
        focusCard.targetLevel,
        focusCard.strategyMode === 'ADAPTIVE' ? 'SSSS' : focusCard.strategyMode,
        account.dailyLimit,
        account.upgradesUsedToday
      )
    : evaluateObraPolicy(
        cards,
        obra.strategyMode === 'ADAPTIVE' ? 'SSSS' : obra.strategyMode,
        account.dailyLimit,
        account.upgradesUsedToday
      );
  const totalExpectedIncome = dailyIncome * Math.max(1, evalCur.expectedDays);
  const selinhosSafe = !account.trackSelinhos || account.selinhos + totalExpectedIncome >= evalCur.expectedSelinhos;

  // Agrega estatísticas e histórico do escopo ativo (carta em foco OU obra inteira)
  let totalSpins = 0;
  let totalMerges = 0;
  const byLevel = {
    1: { spins: 0, plus1: 0, plus2: 0, drop1: 0, destroyed: 0 },
    2: { spins: 0, plus1: 0, plus2: 0, drop1: 0, destroyed: 0 },
    3: { spins: 0, plus1: 0, plus2: 0, drop1: 0, destroyed: 0 },
    4: { spins: 0, plus1: 0, plus2: 0, drop1: 0, destroyed: 0 }
  };
  const combinedHistory = [];

  for (const c of scopeCards) {
    totalSpins += c.stats?.spins || 0;
    totalMerges += c.stats?.merges || 0;
    for (let lvl = 1; lvl <= 4; lvl++) {
      const s = c.stats?.byLevel?.[lvl];
      if (s) {
        byLevel[lvl].spins += s.spins || 0;
        byLevel[lvl].plus1 += s.plus1 || 0;
        byLevel[lvl].plus2 += s.plus2 || 0;
        byLevel[lvl].drop1 += s.drop1 || 0;
        byLevel[lvl].destroyed += s.destroyed || 0;
      }
    }
    for (const h of c.history || []) {
      combinedHistory.push({ ...h, cardName: c.name });
    }
  }
  combinedHistory.sort((a, b) => (b.ts || 0) - (a.ts || 0));

  const luckRows = [1, 2, 3, 4]
    .map((lvl) => {
      const st = byLevel[lvl];
      const o = ROULETTE_ODDS[lvl];
      const realS = st.spins > 0 ? ((st.plus1 + st.plus2) / st.spins) * 100 : null;
      const realB = st.spins > 0 ? ((st.drop1 + st.destroyed) / st.spins) * 100 : null;
      return `
        <tr>
          <td><span class="inv-lvl-tag lvl-${lvl}">Nv ${ROMAN_LEVELS[lvl]}</span></td>
          <td>${st.spins}</td>
          <td>${realS === null ? '—' : `${fmtNum(realS, 1)}%`} <span class="muted-text">(${fmtNum((o.plus1 + o.plus2) * 100, 0)}%)</span></td>
          <td>${realB === null ? '—' : `${fmtNum(realB, 1)}%`} <span class="muted-text">(${fmtNum((o.drop1 + o.destroy) * 100, 0)}%)</span></td>
        </tr>
      `;
    })
    .join('');

  const histHtml = combinedHistory.length
    ? combinedHistory
        .slice(0, 50)
        .map((h) => {
          let cls = 'hist-add';
          if (h.kind === 'MERGE' || h.kind === 'WILDCARD') cls = 'hist-merge';
          else if (h.outcome === 'plus1' || h.outcome === 'plus2') cls = 'hist-plus1';
          else if (h.outcome === 'drop1') cls = 'hist-drop1';
          else if (h.outcome === 'destroy') cls = 'hist-destroy';
          return `
            <div class="history-item ${cls}">
              <span>${showingCard ? escapeHtml(h.text) : `<strong>${escapeHtml(h.cardName)}:</strong> ${escapeHtml(h.text)}`}</span>
              <span class="history-time">${fmtTime(h.ts)}</span>
            </div>
          `;
        })
        .join('')
    : `<p class="muted-text">Nenhuma ação registrada ainda ${showingCard ? `em ${escapeHtml(focusCard.name)}` : 'nesta obra'}.</p>`;

  const scopeCostTarget = showingCard && focusCard ? escapeHtml(focusCard.name) : 'a obra toda';

  mainEl.innerHTML = `
    ${scopeCardHtml}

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
          ? `Fluxo confortável para ${scopeCostTarget} (custo estimado ~${fmtSelinhos(evalCur.expectedSelinhos)}).`
          : `Atenção: o custo estimado para ${scopeCostTarget} (~${fmtSelinhos(evalCur.expectedSelinhos)}) supera a renda prevista para o prazo.`}
      </div>
    </section>

    <section class="card">
      <div class="card-header">
        <h3 class="card-title">${showingCard ? `Sorte Real — ${escapeHtml(focusCard.name)}` : `Sorte Real na Obra (${escapeHtml(obra.name)})`}</h3>
        <span class="muted-text">${totalSpins} giros • ${totalMerges} fusões</span>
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
        <h3 class="card-title">${showingCard ? `Histórico Local — ${escapeHtml(focusCard.name)}` : `Histórico Combinado — ${escapeHtml(obra.name)}`}</h3>
      </div>
      <div class="history-list">${histHtml}</div>
    </section>

    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Painel Web do Vivaldi & Backup</h3>
      </div>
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

  document.getElementById('btnSwapObraScope')?.addEventListener('click', () => {
    showFocusCardProgress = !showFocusCardProgress;
    ctx.rerender();
  });
  document.getElementById('btnClaimWindow')?.addEventListener('click', async () => {
    await store.claimSelinhosWindow();
    showToast(`+${fmtNum(account.selinhosPerWindow)} selinhos adicionados!`);
  });
  document.getElementById('chkTrackSelinhos')?.addEventListener('change', (e) => {
    store.updateAccount({ trackSelinhos: e.target.checked });
  });
  document.getElementById('inpSelinhos')?.addEventListener('change', (e) => {
    store.updateAccount({ selinhos: Number(e.target.value) });
  });
  document.getElementById('inpDailyLimit')?.addEventListener('change', (e) => {
    store.updateAccount({ dailyLimit: Number(e.target.value) });
  });
  document.getElementById('inpSelinhosWindow')?.addEventListener('change', (e) => {
    store.updateAccount({ selinhosPerWindow: Number(e.target.value) });
  });
  document.getElementById('inpWindowsDay')?.addEventListener('change', (e) => {
    store.updateAccount({ windowsPerDay: Number(e.target.value) });
  });
  document.getElementById('btnCopyUrlEcon')?.addEventListener('click', copyVivaldiUrl);
  document.getElementById('btnExportJson')?.addEventListener('click', exportBackup);
  document.getElementById('btnImportJson')?.addEventListener('click', () => importFileInput.click());
  document.getElementById('btnCheckUpdatesNow')?.addEventListener('click', onCheckUpdatesNow);
  document.getElementById('btnEconDownloadUpdate')?.addEventListener('click', () => openUpdateDownload(true));
}
