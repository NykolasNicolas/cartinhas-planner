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
import { evaluatePolicy, computeGoalProgress, computeSurplusMetrics } from '../engine/markov.js';
import { runMonteCarlo } from '../engine/montecarlo.js';
import {
  computeObraProgress,
  computeObraFrontier,
  evaluateObraPolicy,
  interpolateObraDaysForExtraBudget,
  runObraMonteCarlo,
  getObraNextAction,
  computeRecommendedObraOrder
} from '../engine/obra.js';
import { getCurrentVersion } from '../updater/updater.js';

let obraMcCacheKey = null;
let obraMcCacheResult = null;
let focusCardMcKey = null;
let focusCardMcResult = null;
let obraSimSlider = 50;
let rosterOpenSession = null; // null = segue account.rosterPinned; true/false = estado manual na sessão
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
      <div class="inv-item ${isTarget ? 'is-target' : ''} ${isActive ? 'is-active-level' : ''}">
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
  const { escapeHtml, fmtNum, fmtSelinhos, store, showToast, handleUndo, openBatchModal, openAddObraCardsModal, openCardModal } = ctx;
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
    const batchBtn = targetCard
      ? `<button id="btnObraBatchHero" class="btn-ghost">+ Recebi ${escapeHtml(targetCard.name)}</button>`
      : '';
    heroControlsHtml = `<div class="merge-actions">${switchBtn}${batchBtn}</div>`;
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

      const focusTag = isFocused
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
                <button class="btn-primary btn-sm" data-obra-batch="${card.id}">+ Recebi Cartas</button>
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
            : `Faltam ${fmtNum(Math.max(0, surplusGap), 1)} pts p/ fundir 1→2`;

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
          <span class="progress-series">• em foco (${escapeHtml(obra.name)})</span>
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
              <button id="btnObraNewDayKpi" class="kpi-mini-btn">Novo Dia</button>
            </div>
          </div>
          ${kpiCardsHtml}
        </section>
      </div>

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
    showToast(`${targetCard.name}: Fusão 2× Nv ${action.level} → 1× Nv ${action.nextLevel}!`);
  });

  document.getElementById('btnObraMergeAllSafe')?.addEventListener('click', async () => {
    if (!targetCard) return;
    await store.recordMerge(targetCard.id, action.level, action.availablePairs);
    showToast(`${targetCard.name}: ${action.availablePairs} fusões concluídas!`);
  });

  document.getElementById('btnQuickClaimHero')?.addEventListener('click', async () => {
    await store.claimSelinhosWindow();
    showToast(`+${fmtNum(account.selinhosPerWindow)} selinhos adicionados!`);
  });

  document.getElementById('btnObraNewDayHero')?.addEventListener('click', async () => {
    await store.startNewDay();
    showToast('Novo dia iniciado! Upgrades resetados para 0.');
  });
  document.getElementById('btnObraNewDayKpi')?.addEventListener('click', async () => {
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
  document.getElementById('btnObraBatchHero')?.addEventListener('click', () => {
    if (targetCard) openBatchModal(targetCard);
  });
  document.getElementById('btnObraAddFromHero')?.addEventListener('click', () => openAddObraCardsModal(obra));
  document.getElementById('btnOpenAddObraCards')?.addEventListener('click', () => openAddObraCardsModal(obra));
  document.getElementById('btnObraUndoHero')?.addEventListener('click', handleUndo);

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

  mainEl.querySelectorAll('[data-obra-batch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const c = cards.find((x) => x.id === btn.dataset.obraBatch);
      if (c) openBatchModal(c);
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
      if (ok) showToast(`${c?.name || ''}: Coringa Nv ${reqWc} usado → Nv ${lvl + 1}!`);
    });
  });
}

export function renderObraStrategyTab(mainEl, obra, cards, account, ctx) {
  const { escapeHtml, fmtNum, fmtSelinhos, store, showToast } = ctx;
  const frontier = computeObraFrontier(cards, account.dailyLimit, account.upgradesUsedToday);
  const mmmmRow = frontier.find((r) => r.code === 'MMMM');
  const maxSlider = Math.max(100, Math.min(4000, Math.ceil((mmmmRow?.extraL1 || 600) / 50) * 50));
  if (obraSimSlider > maxSlider) obraSimSlider = Math.round(maxSlider / 2);

  const interp = interpolateObraDaysForExtraBudget(cards, obraSimSlider, account.dailyLimit, account.upgradesUsedToday);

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
  const prog = computeObraProgress(cards);
  const radarRows = prog.perCard
    .map(({ card, progress, surplus }) => {
      const ev = evaluatePolicy(card.inventory, card.targetLevel, 'SSSS', account.dailyLimit, 0);
      return { card, progress, surplus, ev };
    })
    .sort((a, b) => b.ev.extraL1 - a.ev.extraL1)
    .map(({ card, progress, surplus, ev }) => {
      const st = progress.alreadyCompleted
        ? 'Concluída ✓'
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
          <td>${progress.alreadyCompleted ? '0 d' : `${fmtNum(ev.rawWorkDays, 1)} d`}</td>
          <td>${st}</td>
        </tr>
      `;
    })
    .join('');

  mainEl.innerHTML = `
    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Estratégia Global — ${escapeHtml(obra.name)}</h3>
      </div>
      <div class="form-row" style="margin-bottom:6px;">
        <select id="obraStrategySelect">${modeOptions}</select>
      </div>
      <p class="muted-text">${escapeHtml(curMode.description)}</p>
    </section>

    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Simulador da Obra: "+X cópias L1 em trocas"</h3>
      </div>
      <div class="sim-box">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span class="muted-text">Cópias Nv 1 extras somadas na obra:</span>
          <strong id="obraSimBudgetVal" style="font-size:15px;color:var(--accent-text);">+${obraSimSlider} L1</strong>
        </div>
        <input id="obraSimInput" class="sim-slider" type="range" min="0" max="${maxSlider}" step="5" value="${obraSimSlider}" />
        <div class="sim-stats">
          <div class="sim-stat">
            <span class="sim-stat-lbl">Prazo da Obra</span>
            <span id="obraSimDaysOut" class="sim-stat-val">~${fmtNum(interp.days, 1)} d</span>
          </div>
          <div class="sim-stat">
            <span class="sim-stat-lbl">Selinhos Totais</span>
            <span id="obraSimSelinhosOut" class="sim-stat-val">~${fmtSelinhos(interp.selinhos)}</span>
          </div>
          <div class="sim-stat">
            <span class="sim-stat-lbl">Cartas Restantes</span>
            <span class="sim-stat-val">${prog.remainingCards}/${prog.totalCards}</span>
          </div>
        </div>
        <p id="obraSimMixOut" class="muted-text" style="margin-top:8px;text-align:center;">Mistura ótima: <strong>${escapeHtml(interp.mixLabel)}</strong></p>
      </div>
    </section>

    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Fronteira Ótima da Obra Inteira</h3>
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
              <th>Dias</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>${radarRows || '<tr><td colspan="5">Sem personagens na obra.</td></tr>'}</tbody>
        </table>
      </div>
    </section>
  `;

  document.getElementById('obraStrategySelect')?.addEventListener('change', async (e) => {
    await store.updateObra(obra.id, { strategyMode: e.target.value, applyStrategyToCards: true });
    showToast(`Estratégia da obra atualizada para ${e.target.value}.`);
  });

  document.getElementById('obraSimInput')?.addEventListener('input', (e) => {
    obraSimSlider = Number(e.target.value);
    const next = interpolateObraDaysForExtraBudget(cards, obraSimSlider, account.dailyLimit, account.upgradesUsedToday);
    document.getElementById('obraSimBudgetVal').textContent = `+${obraSimSlider} L1`;
    document.getElementById('obraSimDaysOut').textContent = `~${fmtNum(next.days, 1)} d`;
    document.getElementById('obraSimSelinhosOut').textContent = `~${fmtSelinhos(next.selinhos)}`;
    document.getElementById('obraSimMixOut').innerHTML = `Mistura ótima: <strong>${escapeHtml(next.mixLabel)}</strong>`;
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

  const dailyIncome = (account.selinhosPerWindow || 0) * (account.windowsPerDay || 4);
  const evalCur = evaluateObraPolicy(
    cards,
    obra.strategyMode === 'ADAPTIVE' ? 'SSSS' : obra.strategyMode,
    account.dailyLimit,
    account.upgradesUsedToday
  );
  const totalExpectedIncome = dailyIncome * Math.max(1, evalCur.expectedDays);
  const selinhosSafe = !account.trackSelinhos || account.selinhos + totalExpectedIncome >= evalCur.expectedSelinhos;

  // Agrega estatísticas e histórico de todas as cartas da obra
  let totalSpins = 0;
  let totalMerges = 0;
  const byLevel = {
    1: { spins: 0, plus1: 0, plus2: 0, drop1: 0, destroyed: 0 },
    2: { spins: 0, plus1: 0, plus2: 0, drop1: 0, destroyed: 0 },
    3: { spins: 0, plus1: 0, plus2: 0, drop1: 0, destroyed: 0 },
    4: { spins: 0, plus1: 0, plus2: 0, drop1: 0, destroyed: 0 }
  };
  const combinedHistory = [];

  for (const c of cards) {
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
          <td><strong>Nv ${ROMAN_LEVELS[lvl]}</strong></td>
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
              <span><strong>${escapeHtml(h.cardName)}:</strong> ${escapeHtml(h.text)}</span>
              <span class="history-time">${fmtTime(h.ts)}</span>
            </div>
          `;
        })
        .join('')
    : '<p class="muted-text">Nenhuma ação registrada ainda nesta obra.</p>';

  mainEl.innerHTML = `
    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Selinhos & Limite Diário (Conta)</h3>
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
          ? `Fluxo confortável para a obra toda (custo estimado ~${fmtSelinhos(evalCur.expectedSelinhos)}).`
          : `Atenção: o custo estimado da obra (~${fmtSelinhos(evalCur.expectedSelinhos)}) supera a renda prevista para o prazo.`}
      </div>
    </section>

    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Coringas da Conta (Nv 1 a 5)</h3>
      </div>
      <div class="mini-inv-grid" style="grid-template-columns:repeat(5,1fr);margin-top:4px;">
        ${Array.from({ length: WILDCARD_MAX_LEVEL }, (_, i) => i + 1)
          .map(
            (lvl) => `
            <div class="mini-inv-cell">
              <span>Cor. Nv ${lvl}</span>
              <input type="number" min="0" value="${account.wildcards[lvl] || 0}" data-obra-wc-input="${lvl}" />
            </div>`
          )
          .join('')}
      </div>
      <p class="muted-text" style="font-size:11px;margin-top:4px;">
        Normal: Nv k + Coringa k → Nv k+1 (até Nv 5→6). <strong>Foil:</strong> exige Coringa +1 nível (até Nv 4 + Cor. 5 → Nv 5; não existe Coringa 6).
      </p>
    </section>

    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Sorte Real na Obra (${escapeHtml(obra.name)})</h3>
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
        <h3 class="card-title">Histórico Combinado — ${escapeHtml(obra.name)}</h3>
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
  mainEl.querySelectorAll('[data-obra-wc-input]').forEach((inp) => {
    inp.addEventListener('change', () => {
      const lvl = Number(inp.dataset.obraWcInput);
      store.updateAccount({ wildcards: { [lvl]: Number(inp.value) } });
    });
  });
  document.getElementById('btnCopyUrlEcon')?.addEventListener('click', copyVivaldiUrl);
  document.getElementById('btnExportJson')?.addEventListener('click', exportBackup);
  document.getElementById('btnImportJson')?.addEventListener('click', () => importFileInput.click());
  document.getElementById('btnCheckUpdatesNow')?.addEventListener('click', onCheckUpdatesNow);
  document.getElementById('btnEconDownloadUpdate')?.addEventListener('click', () => openUpdateDownload(true));
}
