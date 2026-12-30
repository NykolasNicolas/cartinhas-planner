// Motor de Recomendação Passo a Passo ("O que fazer agora?")
// Decide a melhor ação imediata com base no inventário atual, limite diário,
// fórmula de excedente seguro e estratégia escolhida para a carta ativa.

import { ROULETTE_ODDS, ROMAN_LEVELS } from './constants.js';
import { computeGoalProgress, computeSurplusMetrics, evaluatePolicy } from './markov.js';

/**
 * Calcula quantas fusões gratuitas do nível `lvl -> lvl+1` podem ser feitas agora.
 */
function countPairs(inventory, lvl) {
  return Math.floor((inventory[lvl] || 0) / 2);
}

/**
 * Retorna a recomendação exata para a próxima ação do usuário.
 */
export function getNextAction(card, account) {
  const inventory = card.inventory || {};
  const targetLevel = Math.max(2, Math.min(10, Number(card.targetLevel) || 10));
  const strategyMode = card.strategyMode || 'ADAPTIVE';
  const dailyLimit = Math.max(1, Number(account.dailyLimit) || 6);
  const upgradesUsedToday = Math.max(0, Number(account.upgradesUsedToday) || 0);
  const trackSelinhos = account.trackSelinhos !== false;
  const selinhos = Math.max(0, Number(account.selinhos) || 0);

  const progress = computeGoalProgress(inventory, targetLevel);
  const surplus = computeSurplusMetrics(inventory, targetLevel);
  const displayName = card.isFoil ? `${card.name} (Foil)` : card.name;

  // 0. Meta já alcançada!
  if (progress.alreadyCompleted) {
    return {
      type: 'COMPLETE',
      badge: 'META CONCLUÍDA',
      title: `${displayName} Nível ${targetLevel} concluída!`,
      subtitle: 'Você atingiu o nível alvo. Pode criar ou selecionar a próxima carta para planejar.',
      progress,
      surplus
    };
  }

  // 1. Fusões gratuitas de Nível 5 até (targetLevel - 1) — sempre prioridade máxima (grátis e 0 limite diário)
  if (targetLevel >= 6) {
    for (let lvl = targetLevel - 1; lvl >= 5; lvl--) {
      if ((inventory[lvl] || 0) >= 2) {
        const pairs = countPairs(inventory, lvl);
        return {
          type: 'MERGE',
          isHighLevel: true,
          level: lvl,
          nextLevel: lvl + 1,
          availablePairs: pairs,
          badge: 'FUSÃO GRATUITA',
          title: `Fundir 2× ${displayName} Nv ${lvl} → 1× Nv ${lvl + 1}`,
          subtitle: `Fusão gratuita (0 selinhos, não gasta limite diário). ${
            lvl + 1 === targetLevel
              ? 'Esta fusão finaliza sua meta!'
              : `Aproxima você do próximo marco (Nv ${lvl + 1}).`
          }`,
          reason: 'Do Nível 5 em diante a fusão 2→1 é o único caminho e não consome upgrades diários.',
          progress,
          surplus
        };
      }
    }
  }

  // 2. Checa se já é possível fechar 100% por fusão pura sem gastar nenhum upgrade diário (modo Adaptativo ou MMMM)
  if ((strategyMode === 'ADAPTIVE' || strategyMode === 'MMMM') && surplus.pureFusionYield >= progress.remainingNeeded) {
    for (let lvl = 1; lvl < progress.goalCap; lvl++) {
      if ((inventory[lvl] || 0) >= 2) {
        return {
          type: 'MERGE',
          isHighLevel: false,
          level: lvl,
          nextLevel: lvl + 1,
          availablePairs: countPairs(inventory, lvl),
          badge: 'FUSÃO FINAL (0 DIAS)',
          title: `Fundir 2× ${displayName} Nv ${lvl} → 1× Nv ${lvl + 1}`,
          subtitle: 'Você já tem cartas suficientes para fechar a meta 100% por fusão gratuita, sem gastar limite diário nem selinhos!',
          reason: 'Estoque suficiente para concluir imediatamente via fusão pura (0 giros).',
          progress,
          surplus
        };
      }
    }
  }

  // 3. Fusões estratégicas abaixo do Nível 5 (dependem do modo escolhido)
  if (strategyMode === 'ADAPTIVE') {
    // Gatilho de Excedente Seguro do PDF:
    // Primeiro 1+1 -> 2 (melhor custo: ~5,5 L1/dia ganho), depois 2+2 -> 3 (~10,6 L1/dia ganho)
    if (surplus.canSafeMergeL1) {
      const safePairs = Math.max(
        1,
        Math.min(
          countPairs(inventory, 1),
          Math.floor((surplus.lowLevelPoints - surplus.thresholdL1Remaining) / Math.max(0.01, surplus.l1MergePointCost)) + 1
        )
      );
      return {
        type: 'MERGE',
        isHighLevel: false,
        level: 1,
        nextLevel: 2,
        availablePairs: safePairs,
        badge: 'FUSÃO SEGURA (ECONOMIZA DIA)',
        title: `Fundir 2× ${displayName} Nv 1 → 1× Nv 2`,
        subtitle: `Excedente seguro ativo (${surplus.lowLevelPoints.toFixed(1)} pts ≥ ${surplus.thresholdL1Remaining.toFixed(1)} pts). Economiza ~1 upgrade diário sem risco de faltar cartas.`,
        reason: `Cada par Nv 1→2 reduz ~${surplus.l1MergePointCost.toFixed(2)} pts de excedente e corta ~1 upgrade do limite diário.`,
        progress,
        surplus
      };
    }

    if (surplus.canSafeMergeL2) {
      const safePairs = Math.max(
        1,
        Math.min(
          countPairs(inventory, 2),
          Math.floor((surplus.lowLevelPoints - surplus.thresholdL2Remaining) / Math.max(0.01, surplus.l2MergePointCost)) + 1
        )
      );
      return {
        type: 'MERGE',
        isHighLevel: false,
        level: 2,
        nextLevel: 3,
        availablePairs: safePairs,
        badge: 'FUSÃO SEGURA (ACELERA PRAZO)',
        title: `Fundir 2× ${displayName} Nv 2 → 1× Nv 3`,
        subtitle: `Folga alta de cartas (${surplus.lowLevelPoints.toFixed(1)} pts ≥ ${surplus.thresholdL2Remaining.toFixed(1)} pts). Economiza ~1,2 upgrade diário.`,
        reason: `Cada par Nv 2→3 reduz ~${surplus.l2MergePointCost.toFixed(2)} pts e adianta o prazo final.`,
        progress,
        surplus
      };
    }
  } else if (strategyMode !== 'SSSS') {
    // Política fixa (MSSS, MMSS, MMSM, MMMM)
    for (let lvl = 1; lvl < progress.goalCap; lvl++) {
      if (strategyMode[lvl - 1] === 'M' && (inventory[lvl] || 0) >= 2) {
        return {
          type: 'MERGE',
          isHighLevel: false,
          level: lvl,
          nextLevel: lvl + 1,
          availablePairs: countPairs(inventory, lvl),
          badge: `POLÍTICA ${strategyMode}`,
          title: `Fundir 2× ${displayName} Nv ${lvl} → 1× Nv ${lvl + 1}`,
          subtitle: `Fusão definida pela política fixa ${strategyMode} (grátis e 0 limite diário).`,
          reason: `Nível ${lvl} configurado como fusão (M) na política ${strategyMode}.`,
          progress,
          surplus
        };
      }
    }
  }

  // 4. Checa limite diário de upgrades bem-sucedidos (6/6)
  if (upgradesUsedToday >= dailyLimit) {
    return {
      type: 'DAILY_LIMIT',
      badge: `LIMITE DIÁRIO (${upgradesUsedToday}/${dailyLimit})`,
      title: 'Limite diário de upgrades atingido!',
      subtitle: 'Você já completou os upgrades bem-sucedidos de hoje. Aproveite para trocar mais cópias e clique em "Novo Dia" após o reset.',
      reason: 'Fusões gratuitas continuam liberadas a qualquer momento, mas roletas bem-sucedidas só voltam no próximo dia.',
      progress,
      surplus
    };
  }

  // 5. Escolher qual carta roletar agora — ordem ótima de cima para baixo (4 -> 3 -> 2 -> 1)
  const effectivePolicy = strategyMode === 'ADAPTIVE' ? 'SSSS' : strategyMode;
  let rollLevel = null;

  for (let lvl = progress.goalCap - 1; lvl >= 1; lvl--) {
    const action = effectivePolicy[lvl - 1] || 'S';
    if (action === 'S' && (inventory[lvl] || 0) >= 1) {
      rollLevel = lvl;
      break;
    }
  }

  if (rollLevel !== null) {
    const odds = ROULETTE_ODDS[rollLevel];
    const lowSelinhos = trackSelinhos && selinhos < odds.cost;
    const isTopDownNote =
      rollLevel >= 3
        ? `Prioridade de cima para baixo (4→3→2→1): finalizar Nv ${rollLevel} gera Nv 5 mais cedo e evita comprometer Nv 1/2 antes das trocas.`
        : `Prioridade de cima para baixo (4→3→2→1): Nv ${rollLevel} é o maior nível disponível para roletar agora.`;

    return {
      type: 'ROLL',
      level: rollLevel,
      nextLevel: odds.nextLevel,
      bonusLevel: odds.bonusLevel,
      cost: odds.cost,
      odds,
      lowSelinhos,
      badge: `ROLETAR • NÍVEL ${ROMAN_LEVELS[rollLevel]}`,
      title: `Roletar 1× ${displayName} Nv ${rollLevel}`,
      subtitle: `Custo: ${odds.cost} selinhos • Sucesso: ${Math.round((odds.plus1 + odds.plus2) * 100)}% • Queda/Destruição: ${Math.round((odds.drop1 + odds.destroy) * 100)}%`,
      reason: isTopDownNote,
      progress,
      surplus
    };
  }

  // 6. Sem cartas disponíveis para roletar ou fundir na política atual
  const evalBase = evaluatePolicy(inventory, targetLevel, effectivePolicy, dailyLimit, upgradesUsedToday);
  const needCount = Math.max(1, Math.ceil(evalBase.extraL1));
  const hasSingleMergeCards = (() => {
    for (let lvl = 1; lvl < progress.goalCap; lvl++) {
      if ((inventory[lvl] || 0) === 1) return lvl;
    }
    return null;
  })();

  return {
    type: 'NEED_COPIES',
    estimatedL1Needed: needCount,
    hasSingleMergeCards,
    badge: 'PRECISA DE CÓPIAS',
    title: hasSingleMergeCards
      ? `Consiga +1 cópia Nv ${hasSingleMergeCards} (ou mude para Adaptativo/SSSS)`
      : `Adicione novas cópias de ${displayName}`,
    subtitle: hasSingleMergeCards
      ? `Na política ${strategyMode}, você tem 1 carta Nv ${hasSingleMergeCards} aguardando par para fusão. Adicione mais cópias ou troque a estratégia para roletar.`
      : `Você ainda precisa de ${progress.remainingNeeded}× Nv ${progress.goalCap} (estimativa: ~${needCount} cópias Nv 1). Use "+ Recebi Cartas" assim que fizer trocas!`,
    reason: 'Nenhuma carta elegível para roleta ou fusão no estoque atual.',
    progress,
    surplus
  };
}
