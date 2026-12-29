// Simulador de Monte Carlo rápido para previsões P10 / Média / P90
// e probabilidade real de concluir com um determinado orçamento de cópias extras.

import { ROULETTE_ODDS, DEFAULT_DAILY_LIMIT } from './constants.js';
import { computeGoalProgress, solvePolicyMetrics } from './markov.js';

/**
 * PRNG leve e rápido (Mulberry32) para permitir simulações determinísticas em testes
 * e instantâneas na UI (~1.500 rodadas em <10ms).
 */
function createRng(seed) {
  if (seed === undefined || seed === null) {
    return Math.random;
  }
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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
 * Roda uma simulação discreta completa a partir do inventário atual até fechar `remainingNeeded`
 * cartas no nível `goalCap` (Nv 5 para metas 5..10).
 */
function simulateOnce(startCounts, goalCap, remainingNeeded, policyCode, dailyLimit, upgradesUsedToday, ssssSurv, rng) {
  const c = [0, startCounts[1] || 0, startCounts[2] || 0, startCounts[3] || 0, startCounts[4] || 0];
  let produced = 0;
  let extraL1 = 0;
  let successes = 0;
  let selinhos = 0;
  let spins = 0;
  const isAdaptive = policyCode === 'ADAPTIVE';

  const applyPolicyMerges = () => {
    if (isAdaptive) {
      // Verifica excedente seguro dinamicamente
      let guard = 0;
      while (guard++ < 500) {
        const rem = remainingNeeded - produced;
        if (rem <= 0) break;

        let pts = 0;
        for (let lvl = 1; lvl < goalCap; lvl++) {
          pts += c[lvl] * ssssSurv[lvl];
        }
        const m1 = Math.max(1.5, 0.661 * Math.sqrt(rem));
        const m2 = Math.max(2.0, 0.850 * Math.sqrt(rem));

        if (c[1] >= 2 && pts >= rem + m1) {
          c[1] -= 2;
          if (goalCap === 2) produced++;
          else c[2]++;
          continue;
        }
        if (goalCap >= 3 && c[2] >= 2 && pts >= rem + m2) {
          c[2] -= 2;
          if (goalCap === 3) produced++;
          else c[3]++;
          continue;
        }
        break;
      }
      return;
    }

    // Política fixa: funde pares em todos os níveis marcados como 'M'
    let changed = true;
    let guard = 0;
    while (changed && guard++ < 500) {
      changed = false;
      for (let lvl = 1; lvl < goalCap; lvl++) {
        if (policyCode[lvl - 1] === 'M' && c[lvl] >= 2) {
          const pairs = Math.floor(c[lvl] / 2);
          c[lvl] -= pairs * 2;
          if (lvl + 1 >= goalCap) {
            produced += pairs;
          } else {
            c[lvl + 1] += pairs;
          }
          changed = true;
        }
      }
    }
  };

  let safetyLoop = 0;
  while (produced < remainingNeeded && safetyLoop++ < 250000) {
    applyPolicyMerges();
    if (produced >= remainingNeeded) break;

    // Escolhe o maior nível roletável disponível (top-down: 4 -> 3 -> 2 -> 1)
    let rollLvl = 0;
    for (let lvl = goalCap - 1; lvl >= 1; lvl--) {
      const action = isAdaptive ? 'S' : (policyCode[lvl - 1] || 'S');
      if (action === 'S' && c[lvl] > 0) {
        rollLvl = lvl;
        break;
      }
    }

    if (rollLvl === 0) {
      // Sem carta pronta para roletar/fundir: adquire +1 cópia L1 extra
      c[1]++;
      extraL1++;
      continue;
    }

    // Executa 1 giro na roleta do nível rollLvl
    const o = ROULETTE_ODDS[rollLvl];
    spins++;
    selinhos += o.cost;

    const r = rng();
    if (r < o.plus1) {
      // +1 nível (sucesso consome 1 upgrade diário)
      c[rollLvl]--;
      successes++;
      if (rollLvl + 1 >= goalCap) produced++;
      else c[rollLvl + 1]++;
    } else if (r < o.plus1 + o.plus2) {
      // +2 níveis bônus (consome apenas 1 upgrade diário)
      c[rollLvl]--;
      successes++;
      if (rollLvl + 2 >= goalCap) produced++;
      else c[rollLvl + 2]++;
    } else if (r < o.plus1 + o.plus2 + o.nothing) {
      // Nada acontece
    } else if (r < o.plus1 + o.plus2 + o.nothing + o.drop1) {
      // Desce -1 (ou destrói no Nv 1)
      c[rollLvl]--;
      if (!o.dropDestroys && rollLvl > 1) {
        c[rollLvl - 1]++;
      }
    } else {
      // Destruída
      c[rollLvl]--;
    }
  }

  const limit = Math.max(1, Number(dailyLimit) || DEFAULT_DAILY_LIMIT);
  const remToday = Math.max(0, limit - (Number(upgradesUsedToday) || 0));

  let calendarDays = 0;
  if (successes > 0) {
    if (successes <= remToday) {
      calendarDays = 1; // conclui ainda hoje (dia 1)
    } else {
      calendarDays = (remToday > 0 ? 1 : 0) + Math.ceil((successes - remToday) / limit);
    }
  }

  return {
    extraL1,
    successes,
    selinhos,
    spins,
    days: calendarDays
  };
}

/**
 * Executa a simulação de Monte Carlo e retorna estatísticas agregadas + distribuição de extras.
 */
export function runMonteCarlo({
  inventory,
  targetLevel = 10,
  policyCode = 'ADAPTIVE',
  dailyLimit = DEFAULT_DAILY_LIMIT,
  upgradesUsedToday = 0,
  iterations = 1500,
  seed = null
}) {
  const progress = computeGoalProgress(inventory, targetLevel);
  if (progress.remainingNeeded <= 0) {
    return {
      iterations: 0,
      days: { mean: 0, p10: 0, p50: 0, p90: 0 },
      extraL1: { mean: 0, p10: 0, p50: 0, p90: 0 },
      selinhos: { mean: 0, p10: 0, p50: 0, p90: 0 },
      successes: { mean: 0, p10: 0, p50: 0, p90: 0 },
      probZeroExtra: 100,
      extrasSorted: []
    };
  }

  const ssss = solvePolicyMetrics('SSSS', targetLevel);
  const rng = createRng(seed);

  const daysArr = new Array(iterations);
  const extraArr = new Array(iterations);
  const selinhosArr = new Array(iterations);
  const succArr = new Array(iterations);
  let zeroExtraCount = 0;

  for (let i = 0; i < iterations; i++) {
    const res = simulateOnce(
      inventory,
      progress.goalCap,
      progress.remainingNeeded,
      policyCode,
      dailyLimit,
      upgradesUsedToday,
      ssss.surv,
      rng
    );
    daysArr[i] = res.days;
    extraArr[i] = res.extraL1;
    selinhosArr[i] = res.selinhos;
    succArr[i] = res.successes;
    if (res.extraL1 === 0) zeroExtraCount++;
  }

  daysArr.sort((a, b) => a - b);
  extraArr.sort((a, b) => a - b);
  selinhosArr.sort((a, b) => a - b);
  succArr.sort((a, b) => a - b);

  return {
    iterations,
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
      mean: mean(selinhosArr),
      p10: percentile(selinhosArr, 0.10),
      p50: percentile(selinhosArr, 0.50),
      p90: percentile(selinhosArr, 0.90)
    },
    successes: {
      mean: mean(succArr),
      p10: percentile(succArr, 0.10),
      p50: percentile(succArr, 0.50),
      p90: percentile(succArr, 0.90)
    },
    probZeroExtra: (zeroExtraCount / iterations) * 100,
    extrasSorted: extraArr
  };
}

/**
 * Retorna a probabilidade (%) de concluir usando no máximo `budget` cópias L1 extras,
 * a partir do array ordenado `extrasSorted` retornado por `runMonteCarlo`.
 */
export function probabilityWithinBudget(extrasSorted, budget) {
  if (!extrasSorted || extrasSorted.length === 0) return 100;
  let lo = 0;
  let hi = extrasSorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (extrasSorted[mid] <= budget) lo = mid + 1;
    else hi = mid;
  }
  return (lo / extrasSorted.length) * 100;
}
