// Solver analítico exato de Cadeias de Markov para políticas de roleta e fusão.
// Resolve o sistema linear (I - Q) x = b via eliminação gaussiana com pivoteamento parcial.

import { ROULETTE_ODDS, POLICY_DEFINITIONS, DEFAULT_DAILY_LIMIT } from './constants.js';

/**
 * Resolve A * x = b para matriz pequena (n <= 4).
 */
function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(M[r][col]);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-12) {
      throw new Error('Sistema linear singular na Cadeia de Markov.');
    }
    if (pivotRow !== col) {
      [M[col], M[pivotRow]] = [M[pivotRow], M[col]];
    }

    const pivot = M[col][col];
    for (let j = col; j <= n; j++) {
      M[col][j] /= pivot;
    }

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j <= n; j++) {
        M[r][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Calcula quantas cartas equivalentes ao "goalCap" (Nv 5 se target >= 5, ou target se target < 5)
 * são necessárias no total e quantas já existem no inventário.
 */
export function computeGoalProgress(inventory, targetLevel) {
  const T = Math.max(2, Math.min(10, Number(targetLevel) || 10));
  const goalCap = Math.min(5, T);
  const alreadyCompleted = (inventory[T] || 0) >= 1;

  if (T <= 5) {
    const ownedAtGoal = alreadyCompleted ? 1 : (inventory[goalCap] || 0);
    const totalNeeded = 1;
    const remainingNeeded = alreadyCompleted ? 0 : Math.max(0, totalNeeded - ownedAtGoal);
    return {
      targetLevel: T,
      goalCap,
      totalNeeded,
      ownedAtGoal,
      remainingNeeded,
      alreadyCompleted,
      progressPct: alreadyCompleted ? 100 : Math.min(100, (ownedAtGoal / totalNeeded) * 100)
    };
  }

  // Para meta T >= 6: cada nível acima de 5 exige fusão 2->1 pura
  const totalNeeded = Math.pow(2, T - 5);
  let ownedAtGoal = 0;
  for (let lvl = 5; lvl < T; lvl++) {
    ownedAtGoal += (inventory[lvl] || 0) * Math.pow(2, lvl - 5);
  }
  if (alreadyCompleted) {
    ownedAtGoal = totalNeeded;
  }

  const remainingNeeded = Math.max(0, totalNeeded - ownedAtGoal);
  const progressPct = Math.min(100, (ownedAtGoal / totalNeeded) * 100);

  return {
    targetLevel: T,
    goalCap,
    totalNeeded,
    ownedAtGoal,
    remainingNeeded,
    alreadyCompleted,
    progressPct
  };
}

/**
 * Resolve as métricas exatas por nível inicial (1..goalCap-1) sob uma política (ex.: 'SSSS', 'MSSS').
 * Retorna vetores indexados por nível (1-based): surv, succ, cost, spins.
 */
export function solvePolicyMetrics(policyCode = 'SSSS', targetLevel = 10) {
  const T = Math.max(2, Math.min(10, Number(targetLevel) || 10));
  const goalCap = Math.min(5, T);
  const n = goalCap - 1; // número de estados transientes (1..n)

  // Matriz I - Q
  const IminusQ = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? 1.0 : 0.0))
  );

  const bSurv = new Array(n).fill(0);
  const bSucc = new Array(n).fill(0);
  const bCost = new Array(n).fill(0);
  const bSpins = new Array(n).fill(0);

  for (let i = 0; i < n; i++) {
    const lvl = i + 1;
    const action = policyCode[i] || 'S';

    if (action === 'M') {
      // Fusão 2->1: 1 carta neste nível equivale a 0,5 carta no nível seguinte, com custo 0 e 0 sucessos
      if (lvl + 1 >= goalCap) {
        bSurv[i] += 0.5;
      } else {
        IminusQ[i][i + 1] -= 0.5;
      }
    } else {
      // Roleta até sair do nível atual (condicionando em não-Nada)
      const o = ROULETTE_ODDS[lvl];
      const pLeave = 1.0 - o.nothing;

      bSpins[i] = 1.0 / pLeave;
      bCost[i] = o.cost / pLeave;
      bSucc[i] = (o.plus1 + o.plus2) / pLeave;

      const pUp1 = o.plus1 / pLeave;
      const pUp2 = o.plus2 / pLeave;
      const pDown1 = o.drop1 / pLeave;

      // +1 nível
      if (lvl + 1 >= goalCap) {
        bSurv[i] += pUp1;
      } else {
        IminusQ[i][i + 1] -= pUp1;
      }

      // +2 níveis (bônus)
      if (pUp2 > 0) {
        if (lvl + 2 >= goalCap) {
          bSurv[i] += pUp2;
        } else {
          IminusQ[i][i + 2] -= pUp2;
        }
      }

      // -1 nível (se não destruir a carta)
      if (!o.dropDestroys && i > 0) {
        IminusQ[i][i - 1] -= pDown1;
      }
    }
  }

  const survArr = solveLinearSystem(IminusQ, bSurv);
  const succArr = solveLinearSystem(IminusQ, bSucc);
  const costArr = solveLinearSystem(IminusQ, bCost);
  const spinsArr = solveLinearSystem(IminusQ, bSpins);

  const surv = {};
  const succ = {};
  const cost = {};
  const spins = {};
  for (let lvl = 1; lvl <= n; lvl++) {
    surv[lvl] = survArr[lvl - 1];
    succ[lvl] = succArr[lvl - 1];
    cost[lvl] = costArr[lvl - 1];
    spins[lvl] = spinsArr[lvl - 1];
  }

  return { policyCode, goalCap, n, surv, succ, cost, spins };
}

/**
 * Calcula quantos equivalentes do goalCap podem ser produzidos APENAS fundindo o estoque atual (0 giros).
 */
export function computePureFusionYield(inventory, targetLevel = 10) {
  const goalCap = Math.min(5, Math.max(2, Number(targetLevel) || 10));
  // Em fusão pura discreta 2->1 de baixo para cima:
  let carry = 0;
  for (let lvl = 1; lvl < goalCap; lvl++) {
    const totalAtLevel = (inventory[lvl] || 0) + carry;
    carry = Math.floor(totalAtLevel / 2);
  }
  return carry;
}

/**
 * Calcula exatamente quantas cópias Nv 1 faltam para garantir 1× carta no nível alvo
 * APENAS fundindo direto (2->1, 0 roletas, 0 selinhos, 0 limite diário).
 * Ex.: Nv 10 exige 2^9 = 512 equivalentes L1.
 */
export function computePureFusionMissingL1(inventory, targetLevel = 10) {
  const T = Math.max(2, Math.min(10, Number(targetLevel) || 10));
  const totalL1Needed = Math.pow(2, T - 1);
  if ((inventory[T] || 0) >= 1) {
    return { targetLevel: T, totalL1Needed, ownedL1Equiv: totalL1Needed, missingL1: 0, pct: 100 };
  }
  let ownedL1Equiv = 0;
  for (let lvl = 1; lvl < T; lvl++) {
    ownedL1Equiv += (inventory[lvl] || 0) * Math.pow(2, lvl - 1);
  }
  const missingL1 = Math.max(0, totalL1Needed - ownedL1Equiv);
  const pct = Math.min(100, (ownedL1Equiv / totalL1Needed) * 100);
  return { targetLevel: T, totalL1Needed, ownedL1Equiv, missingL1, pct };
}

/**
 * Calcula os "Pontos de Excedente Seguro" (base SSSS) usados no gatilho de fusão sem risco.
 */
export function computeSurplusMetrics(inventory, targetLevel = 10) {
  const progress = computeGoalProgress(inventory, targetLevel);
  const ssss = solvePolicyMetrics('SSSS', targetLevel);
  const goalCap = progress.goalCap;

  let lowLevelPoints = 0;
  for (let lvl = 1; lvl < goalCap; lvl++) {
    lowLevelPoints += (inventory[lvl] || 0) * (ssss.surv[lvl] || 0);
  }

  const totalPoints = progress.ownedAtGoal + lowLevelPoints;
  const remainingNeeded = progress.remainingNeeded;

  // Limiares dinâmicos generalizados da fórmula do PDF:
  // Para R = 28: marginL1 = 3.5 -> 31.5; marginL2 = 4.5 -> 32.5
  const marginL1 = remainingNeeded > 0 ? Math.max(1.5, 0.661 * Math.sqrt(remainingNeeded)) : 0;
  const marginL2 = remainingNeeded > 0 ? Math.max(2.0, 0.850 * Math.sqrt(remainingNeeded)) : 0;

  // Limiar expresso em pontos restantes (comparado a lowLevelPoints) E em pontos totais (comparado a totalPoints)
  const thresholdL1Remaining = remainingNeeded + marginL1;
  const thresholdL2Remaining = remainingNeeded + marginL2;

  // Na notação do PDF (relativa às 28 restantes quando 4 já estavam na L7):
  // Pontos = (L5 já feitas acima da base) + 0.82*L4 + 0.77*L3 + 0.73*L2 + 0.64*L1
  // Comparar lowLevelPoints vs remainingNeeded + margin é 100% equivalente a
  // comparar totalPoints vs totalNeeded + margin!
  const thresholdL1Total = progress.totalNeeded + marginL1;
  const thresholdL2Total = progress.totalNeeded + marginL2;

  const canSafeMergeL1 =
    remainingNeeded > 0 &&
    goalCap >= 2 &&
    (inventory[1] || 0) >= 2 &&
    lowLevelPoints >= thresholdL1Remaining;

  const canSafeMergeL2 =
    remainingNeeded > 0 &&
    goalCap >= 3 &&
    (inventory[2] || 0) >= 2 &&
    lowLevelPoints >= thresholdL2Remaining;

  // Custo em pontos de fundir 2× L1 -> 1× L2 e 2× L2 -> 1× L3
  const l1MergePointCost = goalCap >= 3 ? 2 * ssss.surv[1] - ssss.surv[2] : 2 * ssss.surv[1] - 1;
  const l2MergePointCost = goalCap >= 4 ? 2 * ssss.surv[2] - ssss.surv[3] : (goalCap === 3 ? 2 * ssss.surv[2] - 1 : 0);

  return {
    ssss,
    lowLevelPoints,
    totalPoints,
    remainingNeeded,
    totalNeeded: progress.totalNeeded,
    marginL1,
    marginL2,
    thresholdL1Remaining,
    thresholdL2Remaining,
    thresholdL1Total,
    thresholdL2Total,
    canSafeMergeL1,
    canSafeMergeL2,
    l1MergePointCost,
    l2MergePointCost,
    pureFusionYield: computePureFusionYield(inventory, targetLevel)
  };
}

/**
 * Avalia analiticamente uma política específica para o inventário atual do usuário.
 */
export function evaluatePolicy(inventory, targetLevel, policyCode, dailyLimit = DEFAULT_DAILY_LIMIT, upgradesUsedToday = 0) {
  const progress = computeGoalProgress(inventory, targetLevel);
  const metrics = solvePolicyMetrics(policyCode, targetLevel);
  const { goalCap, remainingNeeded } = progress;

  if (remainingNeeded <= 0) {
    return {
      policyCode,
      metrics,
      stockYield: 0,
      extraL1: 0,
      expectedSuccesses: 0,
      expectedDays: 0,
      expectedSelinhos: 0,
      expectedSpins: 0
    };
  }

  let stockYield = 0;
  for (let lvl = 1; lvl < goalCap; lvl++) {
    stockYield += (inventory[lvl] || 0) * metrics.surv[lvl];
  }

  let extraL1 = 0;
  let expectedSuccesses = 0;
  let expectedSelinhos = 0;
  let expectedSpins = 0;

  if (stockYield < remainingNeeded) {
    const deficit = remainingNeeded - stockYield;
    extraL1 = deficit / metrics.surv[1];
    for (let lvl = 1; lvl < goalCap; lvl++) {
      const cnt = inventory[lvl] || 0;
      expectedSuccesses += cnt * metrics.succ[lvl];
      expectedSelinhos += cnt * metrics.cost[lvl];
      expectedSpins += cnt * metrics.spins[lvl];
    }
    expectedSuccesses += extraL1 * metrics.succ[1];
    expectedSelinhos += extraL1 * metrics.cost[1];
    expectedSpins += extraL1 * metrics.spins[1];
  } else {
    // Temos estoque suficiente ou sobrando: consome de cima para baixo (4 -> 3 -> 2 -> 1)
    let rem = remainingNeeded;
    for (let lvl = goalCap - 1; lvl >= 1 && rem > 1e-9; lvl--) {
      const cnt = inventory[lvl] || 0;
      const availYield = cnt * metrics.surv[lvl];
      if (availYield <= 0) continue;
      const used = availYield >= rem ? rem / metrics.surv[lvl] : cnt;
      expectedSuccesses += used * metrics.succ[lvl];
      expectedSelinhos += used * metrics.cost[lvl];
      expectedSpins += used * metrics.spins[lvl];
      rem -= used * metrics.surv[lvl];
    }
  }

  const limit = Math.max(1, Number(dailyLimit) || DEFAULT_DAILY_LIMIT);
  const remToday = Math.max(0, limit - (Number(upgradesUsedToday) || 0));

  let expectedDays = 0;
  if (expectedSuccesses > 0) {
    // Dias corridos esperados (alinhado ao modelo de dias do PDF)
    if (expectedSuccesses <= remToday) {
      expectedDays = expectedSuccesses / limit;
    } else {
      const afterToday = expectedSuccesses - remToday;
      expectedDays = (remToday > 0 ? 1 : 0) + afterToday / limit;
    }
  }

  return {
    policyCode,
    metrics,
    stockYield,
    extraL1,
    expectedSuccesses,
    expectedDays,
    rawWorkDays: expectedSuccesses / limit,
    expectedSelinhos,
    expectedSpins
  };
}

/**
 * Calcula toda a tabela da Fronteira Ótima para o inventário atual.
 */
export function computeFrontier(inventory, targetLevel, dailyLimit = DEFAULT_DAILY_LIMIT, upgradesUsedToday = 0) {
  const baseEval = evaluatePolicy(inventory, targetLevel, 'SSSS', dailyLimit, upgradesUsedToday);

  return POLICY_DEFINITIONS.map((def) => {
    const res = evaluatePolicy(inventory, targetLevel, def.code, dailyLimit, upgradesUsedToday);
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
 * Interpolação linear ótima de prazo mínimo para um orçamento de X cópias L1 extras adicionais
 * (sobre o estoque atual), usando a envoltória convexa da fronteira SSSS -> MSSS -> MMSS -> MMSM -> MMMM.
 */
export function interpolateDaysForExtraBudget(inventory, targetLevel, extraL1Budget, dailyLimit = DEFAULT_DAILY_LIMIT, upgradesUsedToday = 0) {
  const frontierCodes = ['SSSS', 'MSSS', 'MMSS', 'MMSM', 'MMMM'];
  const points = frontierCodes.map((code) => {
    const ev = evaluatePolicy(inventory, targetLevel, code, dailyLimit, upgradesUsedToday);
    return { code, extraL1: ev.extraL1, days: ev.expectedDays, rawDays: ev.rawWorkDays, selinhos: ev.expectedSelinhos };
  });

  // Garante ordenação por extraL1 crescente
  points.sort((a, b) => a.extraL1 - b.extraL1);

  if (extraL1Budget <= points[0].extraL1) {
    return {
      days: points[0].days,
      rawDays: points[0].rawDays,
      selinhos: points[0].selinhos,
      mixLabel: `${points[0].code} puro (faltam ~${Math.max(0, points[0].extraL1 - extraL1Budget).toFixed(1)} cópias L1)`,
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

function solveBudgetOnFrontierPoints(points, metricKey, targetValue) {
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

/**
 * Inverso do simulador: dado um prazo desejado (em dias), calcula quantas cópias L1 extras são necessárias.
 */
export function solveExtraBudgetForTargetDays(inventory, targetLevel, targetDays, dailyLimit = DEFAULT_DAILY_LIMIT, upgradesUsedToday = 0) {
  const frontierCodes = ['SSSS', 'MSSS', 'MMSS', 'MMSM', 'MMMM'];
  const points = frontierCodes.map((code) => {
    const ev = evaluatePolicy(inventory, targetLevel, code, dailyLimit, upgradesUsedToday);
    return { extraL1: ev.extraL1, days: ev.expectedDays, selinhos: ev.expectedSelinhos };
  });
  return solveBudgetOnFrontierPoints(points, 'days', targetDays);
}

/**
 * Inverso do simulador: dado um orçamento máximo de selinhos médios, calcula quantas cópias L1 extras são necessárias.
 */
export function solveExtraBudgetForTargetSelinhos(inventory, targetLevel, targetSelinhos, dailyLimit = DEFAULT_DAILY_LIMIT, upgradesUsedToday = 0) {
  const frontierCodes = ['SSSS', 'MSSS', 'MMSS', 'MMSM', 'MMMM'];
  const points = frontierCodes.map((code) => {
    const ev = evaluatePolicy(inventory, targetLevel, code, dailyLimit, upgradesUsedToday);
    return { extraL1: ev.extraL1, days: ev.expectedDays, selinhos: ev.expectedSelinhos };
  });
  return solveBudgetOnFrontierPoints(points, 'selinhos', targetSelinhos);
}
