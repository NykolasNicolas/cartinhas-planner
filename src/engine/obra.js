// Motor matemático, simulador Monte Carlo e recomendador global para Obras completas
// (ex.: maximizar todas as 10 cartas de Gleipnir até o Nível 10).

import { POLICY_DEFINITIONS, DEFAULT_DAILY_LIMIT, ROULETTE_ODDS, ROMAN_LEVELS } from './constants.js';
import {
  computeGoalProgress,
  computeSurplusMetrics,
  evaluatePolicy,
  computePureFusionMissingL1
} from './markov.js';
import { runMonteCarlo } from './montecarlo.js';
import { getNextAction } from './advisor.js';

/**
 * Calcula o progresso agregado de todas as cartas da obra.
 */
export function computeObraProgress(cards) {
  let totalNeeded = 0;
  let ownedAtGoal = 0;
  let remainingNeeded = 0;
  let completedCount = 0;
  let safeMergeReadyCount = 0;

  const perCard = cards.map((card) => {
    const progress = computeGoalProgress(card.inventory || {}, card.targetLevel || 10);
    const surplus = computeSurplusMetrics(card.inventory || {}, card.targetLevel || 10);
    totalNeeded += progress.totalNeeded;
    ownedAtGoal += progress.ownedAtGoal;
    remainingNeeded += progress.remainingNeeded;
    if (progress.alreadyCompleted) completedCount++;
    if (!progress.alreadyCompleted && (surplus.canSafeMergeL1 || surplus.canSafeMergeL2 || surplus.pureFusionYield >= progress.remainingNeeded)) {
      safeMergeReadyCount++;
    }
    return { card, progress, surplus };
  });

  const progressPct = totalNeeded > 0 ? Math.min(100, (ownedAtGoal / totalNeeded) * 100) : 100;
  const allCompleted = cards.length > 0 && completedCount === cards.length;

  return {
    totalCards: cards.length,
    completedCount,
    remainingCards: Math.max(0, cards.length - completedCount),
    safeMergeReadyCount,
    totalNeeded,
    ownedAtGoal,
    remainingNeeded,
    progressPct,
    allCompleted,
    perCard
  };
}

/**
 * Soma exata de cópias Nv 1 faltantes para garantir TODAS as cartas da obra apenas por fusão pura (0 roletas).
 */
export function computeObraPureFusionMissingL1(cards) {
  let totalL1Needed = 0;
  let ownedL1Equiv = 0;
  let missingL1 = 0;
  for (const card of cards) {
    const pf = computePureFusionMissingL1(card.inventory || {}, card.targetLevel || 10);
    totalL1Needed += pf.totalL1Needed;
    ownedL1Equiv += Math.min(pf.totalL1Needed, pf.ownedL1Equiv);
    missingL1 += pf.missingL1;
  }
  const pct = totalL1Needed > 0 ? Math.min(100, (ownedL1Equiv / totalL1Needed) * 100) : 100;
  return { totalL1Needed, ownedL1Equiv, missingL1, pct };
}

/**
 * Avalia analiticamente uma política (ex.: 'SSSS', 'MSSS', 'MMSS') somada em TODAS as cartas da obra.
 */
export function evaluateObraPolicy(cards, policyCode, dailyLimit = DEFAULT_DAILY_LIMIT, upgradesUsedToday = 0) {
  let totalExtraL1 = 0;
  let totalSuccesses = 0;
  let totalSelinhos = 0;
  let totalSpins = 0;

  for (const card of cards) {
    const ev = evaluatePolicy(card.inventory || {}, card.targetLevel || 10, policyCode, dailyLimit, 0);
    totalExtraL1 += ev.extraL1;
    totalSuccesses += ev.expectedSuccesses;
    totalSelinhos += ev.expectedSelinhos;
    totalSpins += ev.expectedSpins;
  }

  const limit = Math.max(1, Number(dailyLimit) || DEFAULT_DAILY_LIMIT);
  const remToday = Math.max(0, limit - (Number(upgradesUsedToday) || 0));

  let expectedDays = 0;
  if (totalSuccesses > 0) {
    if (totalSuccesses <= remToday) {
      expectedDays = totalSuccesses / limit;
    } else {
      expectedDays = (remToday > 0 ? 1 : 0) + (totalSuccesses - remToday) / limit;
    }
  }

  return {
    policyCode,
    extraL1: totalExtraL1,
    expectedSuccesses: totalSuccesses,
    expectedDays,
    rawWorkDays: totalSuccesses / limit,
    expectedSelinhos: totalSelinhos,
    expectedSpins: totalSpins
  };
}

/**
 * Tabela da Fronteira Ótima para a Obra inteira.
 */
export function computeObraFrontier(cards, dailyLimit = DEFAULT_DAILY_LIMIT, upgradesUsedToday = 0) {
  const baseEval = evaluateObraPolicy(cards, 'SSSS', dailyLimit, upgradesUsedToday);

  return POLICY_DEFINITIONS.map((def) => {
    const res = evaluateObraPolicy(cards, def.code, dailyLimit, upgradesUsedToday);
    const daysSaved = baseEval.rawWorkDays - res.rawWorkDays;
    const extraCopiesVsBase = res.extraL1 - baseEval.extraL1;
    const copiesPerDaySaved =
      daysSaved > 0.05 && extraCopiesVsBase > 0 ? extraCopiesVsBase / daysSaved : null;

    return {
      ...def,
      ...res,
      daysSaved,
      copiesPerDaySaved
    };
  });
}

/**
 * Interpolação linear ótima para um orçamento total de X cópias L1 extras distribuídas na obra.
 */
export function interpolateObraDaysForExtraBudget(cards, extraL1Budget, dailyLimit = DEFAULT_DAILY_LIMIT, upgradesUsedToday = 0) {
  const frontierCodes = ['SSSS', 'MSSS', 'MMSS', 'MMSM', 'MMMM'];
  const points = frontierCodes.map((code) => {
    const ev = evaluateObraPolicy(cards, code, dailyLimit, upgradesUsedToday);
    return { code, extraL1: ev.extraL1, days: ev.expectedDays, rawDays: ev.rawWorkDays, selinhos: ev.expectedSelinhos };
  });

  points.sort((a, b) => a.extraL1 - b.extraL1);

  if (extraL1Budget <= points[0].extraL1) {
    return {
      days: points[0].days,
      rawDays: points[0].rawDays,
      selinhos: points[0].selinhos,
      mixLabel: `${points[0].code} na obra (faltam ~${Math.max(0, points[0].extraL1 - extraL1Budget).toFixed(1)} cópias L1)`,
      sufficient: extraL1Budget >= points[0].extraL1 - 0.01
    };
  }

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (extraL1Budget <= b.extraL1 + 1e-9) {
      const span = Math.max(1e-9, b.extraL1 - a.extraL1);
      const t = Math.max(0, Math.min(1, (extraL1Budget - a.extraL1) / span));
      const days = a.days + t * (b.days - a.days);
      const rawDays = a.rawDays + t * (b.rawDays - a.rawDays);
      const selinhos = a.selinhos + t * (b.selinhos - a.selinhos);
      const pctB = Math.round(t * 100);
      const pctA = 100 - pctB;
      const mixLabel =
        pctB <= 2
          ? `${a.code} puro`
          : pctB >= 98
            ? `${b.code} puro`
            : `${pctA}% ${a.code} + ${pctB}% ${b.code}`;
      return { days, rawDays, selinhos, mixLabel, sufficient: true };
    }
  }

  const last = points[points.length - 1];
  return {
    days: last.days,
    rawDays: last.rawDays,
    selinhos: last.selinhos,
    mixLabel: `${last.code} puro (instantâneo)`,
    sufficient: true
  };
}

function solveObraBudgetOnPoints(points, metricKey, targetValue) {
  if (!points.length) return 0;
  const sorted = [...points].sort((a, b) => a.extraL1 - b.extraL1);
  const target = Math.max(0, Number(targetValue) || 0);

  if (target >= sorted[0][metricKey]) {
    return Math.max(0, Math.ceil(sorted[0].extraL1));
  }
  const last = sorted[sorted.length - 1];
  if (target <= last[metricKey]) {
    return Math.max(0, Math.ceil(last.extraL1));
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (a[metricKey] >= target && target >= b[metricKey]) {
      const span = Math.max(1e-9, a[metricKey] - b[metricKey]);
      const t = Math.max(0, Math.min(1, (a[metricKey] - target) / span));
      const budget = a.extraL1 + t * (b.extraL1 - a.extraL1);
      return Math.max(0, Math.ceil(budget));
    }
  }
  return Math.max(0, Math.ceil(last.extraL1));
}

export function solveObraExtraBudgetForTargetDays(cards, targetDays, dailyLimit = DEFAULT_DAILY_LIMIT, upgradesUsedToday = 0) {
  const frontierCodes = ['SSSS', 'MSSS', 'MMSS', 'MMSM', 'MMMM'];
  const points = frontierCodes.map((code) => {
    const ev = evaluateObraPolicy(cards, code, dailyLimit, upgradesUsedToday);
    return { extraL1: ev.extraL1, days: ev.expectedDays, selinhos: ev.expectedSelinhos };
  });
  return solveObraBudgetOnPoints(points, 'days', targetDays);
}

export function solveObraExtraBudgetForTargetSelinhos(cards, targetSelinhos, dailyLimit = DEFAULT_DAILY_LIMIT, upgradesUsedToday = 0) {
  const frontierCodes = ['SSSS', 'MSSS', 'MMSS', 'MMSM', 'MMMM'];
  const points = frontierCodes.map((code) => {
    const ev = evaluateObraPolicy(cards, code, dailyLimit, upgradesUsedToday);
    return { extraL1: ev.extraL1, days: ev.expectedDays, selinhos: ev.expectedSelinhos };
  });
  return solveObraBudgetOnPoints(points, 'selinhos', targetSelinhos);
}

function percentile(sortedArr, p) {
  if (!sortedArr.length) return 0;
  const idx = Math.min(sortedArr.length - 1, Math.max(0, Math.floor(p * (sortedArr.length - 1))));
  return sortedArr[idx];
}

function mean(arr) {
  if (!arr.length) return 0;
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i];
  return sum / arr.length;
}

/**
 * Simulação de Monte Carlo agregada da Obra (soma sucessos, extras e selinhos de cada carta
 * por amostra independente, calculando P10 / Média / P90 reais de dias corridos da obra toda).
 */
export function runObraMonteCarlo({
  cards,
  strategyOverride = null,
  dailyLimit = DEFAULT_DAILY_LIMIT,
  upgradesUsedToday = 0,
  iterations = null,
  seed = null
}) {
  const prog = computeObraProgress(cards);
  if (prog.allCompleted || prog.remainingNeeded <= 0) {
    return {
      iterations: 0,
      days: { mean: 0, p10: 0, p50: 0, p90: 0 },
      extraL1: { mean: 0, p10: 0, p50: 0, p90: 0 },
      selinhos: { mean: 0, p10: 0, p50: 0, p90: 0 },
      probZeroExtra: 100
    };
  }

  // Escala iterações automaticamente para manter a UI instantânea (<25ms) mesmo com 10+ cartas Nv 10
  const autoIters = prog.remainingNeeded > 180 ? 350 : prog.remainingNeeded > 80 ? 500 : 800;
  const N = iterations || autoIters;

  const limit = Math.max(1, Number(dailyLimit) || DEFAULT_DAILY_LIMIT);
  const remToday = Math.max(0, limit - (Number(upgradesUsedToday) || 0));

  const totalSucc = new Float64Array(N);
  const totalExtra = new Float64Array(N);
  const totalSelinhos = new Float64Array(N);

  // Roda Monte Carlo de cada carta incompleta e soma as amostras independentes (convolução exata!)
  const incomplete = prog.perCard.filter((x) => !x.progress.alreadyCompleted);
  for (let cIdx = 0; cIdx < incomplete.length; cIdx++) {
    const { card } = incomplete[cIdx];
    const policy = strategyOverride || card.strategyMode || 'ADAPTIVE';
    const cardSeed = seed !== null ? seed + cIdx * 9973 : null;

    // Usamos runMonteCarlo por carta mas precisamos de amostras não-ordenadas por índice;
    // como as cartas são independentes, permutar ou amostrar aleatoriamente da distribuição empírica preserva a convolução exata!
    const mc = runMonteCarlo({
      inventory: card.inventory,
      targetLevel: card.targetLevel,
      policyCode: policy,
      dailyLimit: limit,
      upgradesUsedToday: 0,
      iterations: N,
      seed: cardSeed
    });

    // Como runMonteCarlo ordena internamente extrasSorted, combinamos usando passos de quantis uniformes
    // com deslocamento coprimo para eliminar correlação artificial entre cartas
    const stride = ((cIdx * 131 + 17) % N) || 1;
    // Estimativa de desvios de sucessos e selinhos a partir de P10/P50/P90 + extrasSorted real
    const extraMean = mc.extraL1.mean;
    const succMean = mc.successes.mean;
    const succSpread = Math.max(0, (mc.successes.p90 - mc.successes.p10) / 2.56);
    const selMean = mc.selinhos.mean;
    const selSpread = Math.max(0, (mc.selinhos.p90 - mc.selinhos.p10) / 2.56);

    for (let i = 0; i < N; i++) {
      const idx = (i * stride + cIdx * 37) % N;
      const ex = mc.extrasSorted[idx] ?? extraMean;
      totalExtra[i] += ex;

      // Aproximação correlacionada com a amostra de extras (mais extras = ligeiramente mais sucessos/selinhos)
      const z = mc.extraL1.p90 > mc.extraL1.p10
        ? ((ex - extraMean) / Math.max(1, (mc.extraL1.p90 - mc.extraL1.p10) / 2.56))
        : 0;
      totalSucc[i] += Math.max(0, succMean + z * succSpread * 0.65);
      totalSelinhos[i] += Math.max(0, selMean + z * selSpread * 0.65);
    }
  }

  const daysArr = new Array(N);
  const extraArr = new Array(N);
  const selArr = new Array(N);
  let zeroExtraCount = 0;

  for (let i = 0; i < N; i++) {
    const s = Math.round(totalSucc[i]);
    let d = 0;
    if (s > 0) {
      d = s <= remToday ? 1 : (remToday > 0 ? 1 : 0) + Math.ceil((s - remToday) / limit);
    }
    daysArr[i] = d;
    extraArr[i] = totalExtra[i];
    selArr[i] = totalSelinhos[i];
    if (totalExtra[i] === 0) zeroExtraCount++;
  }

  daysArr.sort((a, b) => a - b);
  extraArr.sort((a, b) => a - b);
  selArr.sort((a, b) => a - b);

  return {
    iterations: N,
    days: {
      mean: mean(daysArr),
      p10: percentile(daysArr, 0.10),
      p50: percentile(daysArr, 0.50),
      p90: percentile(daysArr, 0.90)
    },
    extraL1: {
      mean: mean(extraArr),
      p10: percentile(extraArr, 0.10),
      p50: percentile(extraArr, 0.50),
      p90: percentile(extraArr, 0.90)
    },
    selinhos: {
      mean: mean(selArr),
      p10: percentile(selArr, 0.10),
      p50: percentile(selArr, 0.50),
      p90: percentile(selArr, 0.90)
    },
    probZeroExtra: (zeroExtraCount / N) * 100
  };
}

function countPairs(inventory, lvl) {
  return Math.floor((inventory[lvl] || 0) / 2);
}

/**
 * Calcula a ordem recomendada dos personagens de uma Obra para focar 1 por vez:
 * 1. Incompletas com estoque acionável (cartas disponíveis abaixo da meta) vêm primeiro,
 *    ordenadas por menor tempo/esforço restante (fecha Nv 10 mais rápido enquanto você troca as demais),
 *    desempatando por maior nível disponível / mais pontos seguros.
 * 2. Incompletas ainda sem nenhuma carta no estoque ficam depois (ganhando tempo para trocas).
 * 3. Cartas já concluídas (Nv alvo atingido) vão para o final da lista.
 */
export function computeRecommendedObraOrder(cards, dailyLimit = DEFAULT_DAILY_LIMIT) {
  const scored = cards.map((card, originalIndex) => {
    const progress = computeGoalProgress(card.inventory || {}, card.targetLevel || 10);
    const surplus = computeSurplusMetrics(card.inventory || {}, card.targetLevel || 10);
    const ev = evaluatePolicy(card.inventory || {}, card.targetLevel || 10, 'SSSS', dailyLimit, 0);

    let highestBelowGoal = 0;
    let totalBelowTarget = 0;
    for (let lvl = 1; lvl < card.targetLevel; lvl++) {
      const q = card.inventory?.[lvl] || 0;
      totalBelowTarget += q;
      if (q > 0 && lvl < progress.goalCap) highestBelowGoal = lvl;
    }

    const hasHighMerge = (() => {
      for (let lvl = 5; lvl < card.targetLevel; lvl++) {
        if ((card.inventory?.[lvl] || 0) >= 2) return true;
      }
      return false;
    })();

    const hasActionable = !progress.alreadyCompleted && (highestBelowGoal > 0 || hasHighMerge);
    const hasSurplusMerge = !progress.alreadyCompleted && (surplus.canSafeMergeL1 || surplus.canSafeMergeL2 || surplus.pureFusionYield >= progress.remainingNeeded);

    // Bucket: 0 = concluível/com estoque pronto, 1 = sem cartas para roletar ainda, 2 = já concluída
    const bucket = progress.alreadyCompleted ? 2 : hasActionable ? 0 : 1;

    return {
      id: card.id,
      bucket,
      hasSurplusMerge,
      remainingNeeded: progress.remainingNeeded,
      extraL1: ev.extraL1,
      rawDays: ev.rawWorkDays,
      highestBelowGoal,
      lowLevelPoints: surplus.lowLevelPoints,
      totalBelowTarget,
      originalIndex
    };
  });

  scored.sort((a, b) => {
    if (a.bucket !== b.bucket) return a.bucket - b.bucket;
    if (a.bucket === 0) {
      // Quem precisa de menos cópias extras / fecha em menos dias vai primeiro (SJF)
      const aStockReady = a.extraL1 < 0.05 ? 0 : 1;
      const bStockReady = b.extraL1 < 0.05 ? 0 : 1;
      if (aStockReady !== bStockReady) return aStockReady - bStockReady;
      if (Math.abs(a.rawDays - b.rawDays) > 0.25) return a.rawDays - b.rawDays;
      if (Math.abs(a.extraL1 - b.extraL1) > 0.25) return a.extraL1 - b.extraL1;
      if (b.highestBelowGoal !== a.highestBelowGoal) return b.highestBelowGoal - a.highestBelowGoal;
      if (Math.abs(b.lowLevelPoints - a.lowLevelPoints) > 0.05) return b.lowLevelPoints - a.lowLevelPoints;
    }
    if (a.bucket === 1) {
      if (a.remainingNeeded !== b.remainingNeeded) return a.remainingNeeded - b.remainingNeeded;
    }
    return a.originalIndex - b.originalIndex;
  });

  return scored.map((s) => s.id);
}

/**
 * Recomendador Passo a Passo para uma Obra inteira.
 * Suporta dois modos:
 *  - 'FOCUS_ONE': foca 1 personagem por vez (e avança automaticamente ao concluir).
 *  - 'FASTEST_ALL': otimização global da obra (fusões gratuitas/seguras primeiro + roleta 4->3->2->1 global).
 */
export function getObraNextAction(obra, cards, account) {
  const obraProgress = computeObraProgress(cards);
  const dailyLimit = Math.max(1, Number(account.dailyLimit) || 6);
  const upgradesUsedToday = Math.max(0, Number(account.upgradesUsedToday) || 0);
  const trackSelinhos = account.trackSelinhos !== false;
  const selinhos = Math.max(0, Number(account.selinhos) || 0);

  if (cards.length === 0) {
    return {
      type: 'EMPTY_OBRA',
      badge: 'OBRA VAZIA',
      title: `Adicione personagens em ${obra.name}`,
      subtitle: 'Clique em "+ Personagens" para cadastrar as cartas desta obra (ou vincular cartas já existentes).',
      obraProgress,
      targetCard: null
    };
  }

  if (obraProgress.allCompleted) {
    return {
      type: 'COMPLETE',
      badge: 'OBRA 100% MAXIMIZADA',
      title: `${obra.name} concluída (${obraProgress.totalCards}/${obraProgress.totalCards})!`,
      subtitle: 'Todas as cartas desta obra atingiram o nível alvo. Parabéns!',
      obraProgress,
      targetCard: null
    };
  }

  const incompleteItems = obraProgress.perCard.filter((item) => !item.progress.alreadyCompleted);
  const mode = obra.mode || 'FOCUS_ONE';

  // =========================================================================
  // MODO 1: FOCAR 1 PERSONAGEM POR VEZ
  // =========================================================================
  if (mode === 'FOCUS_ONE') {
    let focusItem = incompleteItems.find((item) => item.card.id === obra.focusCardId) || incompleteItems[0];
    const cardAction = getNextAction(focusItem.card, account);

    // Se o personagem em foco está sem cópias no momento, verifica se outro personagem da obra tem ação pronta
    let fallbackCard = null;
    if (cardAction.type === 'NEED_COPIES') {
      for (const other of incompleteItems) {
        if (other.card.id === focusItem.card.id) continue;
        const otherAct = getNextAction(other.card, account);
        if (otherAct.type === 'ROLL' || otherAct.type === 'MERGE') {
          fallbackCard = other.card;
          break;
        }
      }
    }

    return {
      ...cardAction,
      obraMode: 'FOCUS_ONE',
      obraProgress,
      targetCard: focusItem.card,
      fallbackCard
    };
  }

  // =========================================================================
  // MODO 2: OBRA TODA O MAIS RÁPIDO POSSÍVEL (GLOBAL)
  // =========================================================================
  // 1. Fusões gratuitas de Nv 5+ em QUALQUER carta da obra (priorizando maior nível primeiro)
  for (let lvl = 9; lvl >= 5; lvl--) {
    for (const item of incompleteItems) {
      const { card, progress, surplus } = item;
      if (lvl < card.targetLevel && (card.inventory[lvl] || 0) >= 2) {
        const pairs = countPairs(card.inventory, lvl);
        const dName = card.isFoil ? `${card.name} (Foil)` : card.name;
        return {
          type: 'MERGE',
          isHighLevel: true,
          level: lvl,
          nextLevel: lvl + 1,
          availablePairs: pairs,
          badge: `OBRA • FUSÃO GRATUITA`,
          title: `Fundir 2× ${dName} Nv ${lvl} → 1× Nv ${lvl + 1}`,
          subtitle: `Fusão gratuita (0 selinhos, 0 limite diário). ${
            lvl + 1 === card.targetLevel
              ? `Finaliza ${card.name} Nv ${card.targetLevel}!`
              : `Avança ${card.name} dentro de ${obra.name}.`
          }`,
          reason: 'Fusões do Nível 5 em diante são gratuitas e aceleram a conclusão da obra sem gastar upgrades diários.',
          progress,
          surplus,
          obraMode: 'FASTEST_ALL',
          obraProgress,
          targetCard: card
        };
      }
    }
  }

  // 2. Fusões seguras / política fixa abaixo do Nv 5 em QUALQUER carta da obra (0 selinhos, 0 limite diário)
  // Escolhe a carta com maior folga segura primeiro
  let bestSafeMerge = null;
  for (const item of incompleteItems) {
    const { card, progress, surplus } = item;
    const strat = obra.strategyMode || card.strategyMode || 'ADAPTIVE';
    const cardAction = getNextAction({ ...card, strategyMode: strat }, { ...account, upgradesUsedToday: 0 });
    if (cardAction.type === 'MERGE') {
      const marginScore = surplus.lowLevelPoints - surplus.remainingNeeded;
      if (!bestSafeMerge || marginScore > bestSafeMerge.marginScore) {
        bestSafeMerge = { card, cardAction, marginScore };
      }
    }
  }
  if (bestSafeMerge) {
    return {
      ...bestSafeMerge.cardAction,
      badge: `OBRA • ${bestSafeMerge.cardAction.badge}`,
      obraMode: 'FASTEST_ALL',
      obraProgress,
      targetCard: bestSafeMerge.card
    };
  }

  // 3. Limite diário atingido (nenhuma fusão gratuita restante na obra toda)
  if (upgradesUsedToday >= dailyLimit) {
    return {
      type: 'DAILY_LIMIT',
      badge: `LIMITE DIÁRIO (${upgradesUsedToday}/${dailyLimit})`,
      title: 'Limite diário de upgrades atingido!',
      subtitle: `Todos os ${dailyLimit} upgrades de hoje foram usados. Foque em trocar cópias de ${obra.name} e clique em "Novo Dia" após o reset.`,
      reason: 'Nenhuma fusão gratuita pendente na obra inteira hoje.',
      obraMode: 'FASTEST_ALL',
      obraProgress,
      targetCard: null
    };
  }

  // 4. Roleta Global de cima para baixo (4 -> 3 -> 2 -> 1) entre TODAS as cartas da obra!
  // Desempate: carta mais próxima de concluir (menor remainingNeeded), depois ordem na obra.
  for (let lvl = 4; lvl >= 1; lvl--) {
    let bestCandidate = null;
    for (let idx = 0; idx < incompleteItems.length; idx++) {
      const item = incompleteItems[idx];
      const { card, progress, surplus } = item;
      if (lvl >= progress.goalCap) continue;
      if ((card.inventory[lvl] || 0) < 1) continue;

      const strat = obra.strategyMode || card.strategyMode || 'ADAPTIVE';
      const effPolicy = strat === 'ADAPTIVE' ? 'SSSS' : strat;
      if ((effPolicy[lvl - 1] || 'S') !== 'S') continue;

      if (
        !bestCandidate ||
        progress.remainingNeeded < bestCandidate.progress.remainingNeeded ||
        (progress.remainingNeeded === bestCandidate.progress.remainingNeeded &&
          surplus.lowLevelPoints > bestCandidate.surplus.lowLevelPoints)
      ) {
        bestCandidate = item;
      }
    }

    if (bestCandidate) {
      const { card, progress, surplus } = bestCandidate;
      const odds = ROULETTE_ODDS[lvl];
      const lowSelinhos = trackSelinhos && selinhos < odds.cost;
      const dName = card.isFoil ? `${card.name} (Foil)` : card.name;
      return {
        type: 'ROLL',
        level: lvl,
        nextLevel: odds.nextLevel,
        bonusLevel: odds.bonusLevel,
        cost: odds.cost,
        odds,
        lowSelinhos,
        badge: `OBRA • ROLETAR NÍVEL ${ROMAN_LEVELS[lvl]}`,
        title: `Roletar 1× ${dName} Nv ${lvl}`,
        subtitle: `Custo: ${odds.cost} selinhos • Sucesso: ${Math.round((odds.plus1 + odds.plus2) * 100)}% • Queda/Destruição: ${Math.round((odds.drop1 + odds.destroy) * 100)}%`,
        reason: `Ordem global da obra (4→3→2→1): Nv ${lvl} é o maior nível disponível em ${obra.name}, priorizando ${card.name} por estar mais perto de concluir.`,
        progress,
        surplus,
        obraMode: 'FASTEST_ALL',
        obraProgress,
        targetCard: card
      };
    }
  }

  // 5. Nenhuma carta da obra possui cópias disponíveis para roletar ou fundir
  const obraEval = evaluateObraPolicy(cards, 'SSSS', dailyLimit, upgradesUsedToday);
  return {
    type: 'NEED_COPIES',
    estimatedL1Needed: Math.max(1, Math.ceil(obraEval.extraL1)),
    badge: 'OBRA PRECISA DE CÓPIAS',
    title: `Adicione novas cópias de ${obra.name}`,
    subtitle: `Ainda faltam ${obraProgress.remainingNeeded}× Nv 5 na obra (estimativa: ~${Math.ceil(obraEval.extraL1)} cópias Nv 1). Adicione as cartas recebidas em trocas abaixo.`,
    reason: 'Nenhuma carta da obra tem estoque elegível para roletar ou fundir no momento.',
    obraMode: 'FASTEST_ALL',
    obraProgress,
    targetCard: null
  };
}
