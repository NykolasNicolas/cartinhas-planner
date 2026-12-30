// Constantes exatas do cartinha.net validadas no handoff (claire_aoki_lvl10_handoff.pdf)

export const MIN_LEVEL = 1;
export const MAX_LEVEL = 10;
export const ROULETTE_MAX_LEVEL = 4; // Só é possível roletar níveis 1, 2, 3 e 4 (Nv 5+ apenas fusão 2->1)
export const WILDCARD_MAX_LEVEL = 5; // Coringas existem nos níveis 1, 2, 3, 4 e 5

export const DEFAULT_DAILY_LIMIT = 6;
export const DEFAULT_SELINHOS_PER_WINDOW = 5100;
export const DEFAULT_WINDOWS_PER_DAY = 4; // 00h, 08h, 14h, 20h

// Probabilidades exatas extraídas das 4 prints oficiais
export const ROULETTE_ODDS = {
  1: {
    level: 1,
    nextLevel: 2,
    bonusLevel: 3,
    cost: 50,
    plus1: 0.40,
    plus2: 0.02,
    nothing: 0.52,
    drop1: 0.05, // No Nível 1, descer -1 destrói a carta
    destroy: 0.01,
    dropDestroys: true
  },
  2: {
    level: 2,
    nextLevel: 3,
    bonusLevel: 4,
    cost: 150,
    plus1: 0.30,
    plus2: 0.01,
    nothing: 0.60,
    drop1: 0.08, // -> Nv 1
    destroy: 0.01,
    dropDestroys: false
  },
  3: {
    level: 3,
    nextLevel: 4,
    bonusLevel: 5,
    cost: 250,
    plus1: 0.20,
    plus2: 0.01,
    nothing: 0.69,
    drop1: 0.09, // -> Nv 2
    destroy: 0.01,
    dropDestroys: false
  },
  4: {
    level: 4,
    nextLevel: 5,
    bonusLevel: null,
    cost: 500,
    plus1: 0.12,
    plus2: 0.00,
    nothing: 0.75,
    drop1: 0.11, // -> Nv 3
    destroy: 0.02,
    dropDestroys: false
  }
};

export const LEVEL_LABELS = {
  1: 'Nv 1',
  2: 'Nv 2',
  3: 'Nv 3',
  4: 'Nv 4',
  5: 'Nv 5',
  6: 'Nv 6',
  7: 'Nv 7',
  8: 'Nv 8',
  9: 'Nv 9',
  10: 'Nv 10'
};

export const ROMAN_LEVELS = {
  1: 'I',
  2: 'II',
  3: 'III',
  4: 'IV',
  5: 'V',
  6: 'VI',
  7: 'VII',
  8: 'VIII',
  9: 'IX',
  10: 'X'
};

export const POLICY_DEFINITIONS = [
  {
    code: 'SSSS',
    name: 'SSSS',
    badge: 'Mín. Cartas',
    shortDesc: 'Roleta tudo (1→5)',
    detail: 'Usa o mínimo absoluto de cópias extras. Ideal para cartas raras/hypadas ou estoque justo.'
  },
  {
    code: 'MSSS',
    name: 'MSSS',
    badge: 'Melhor Custo',
    shortDesc: 'Funde 1→2, Roleta 2→5',
    detail: 'Melhor eficiência de velocidade (~5,5 cópias L1 por dia economizado).'
  },
  {
    code: 'MMSS',
    name: 'MMSS',
    badge: 'Rápido',
    shortDesc: 'Funde 1→2→3, Roleta 3→5',
    detail: 'Acelera bastante quando há boa oferta de trocas (~10,6 cópias L1 por dia ganho).'
  },
  {
    code: 'MMSM',
    name: 'MMSM',
    badge: 'Ultra-Rápido',
    shortDesc: 'Funde 1→3 e 4→5, Roleta 3→4',
    detail: 'Mais eficiente que MMMS no Nv 4; evita a armadilha de queda do Nível 4.'
  },
  {
    code: 'MMMM',
    name: 'MMMM',
    badge: '0 Dias',
    shortDesc: 'Só fusão, zero roleta',
    detail: 'Não gasta selinhos nem limite diário; exige o máximo de cópias.'
  },
  {
    code: 'SSSM',
    name: 'SSSM',
    badge: 'Econ. Selinho',
    shortDesc: 'Roleta 1→4, Funde 4→5',
    detail: 'Só compensa se faltar selinho; leva mais dias que SSSS.'
  },
  {
    code: 'MSSM',
    name: 'MSSM',
    badge: 'Híbrida',
    shortDesc: 'Funde 1→2 e 4→5, Roleta 2→4',
    detail: 'Economiza selinhos, porém dominada em prazo por MSSS/MMSS.'
  }
];

export const STRATEGY_MODES = [
  {
    id: 'ADAPTIVE',
    label: 'Adaptativo (Menor Prazo)',
    description: 'Segue o roteiro ótimo: roleta de cima para baixo (4→3→2→1) e só libera fusões 1→2 / 2→3 quando há excedente seguro de cópias.'
  },
  {
    id: 'SSSS',
    label: 'Economia Máxima de Cartas (SSSS)',
    description: 'Nunca funde abaixo do Nível 5. Recomendado para cartas raras/hypadas onde conseguir cópias é o gargalo.'
  },
  {
    id: 'MSSS',
    label: 'Fixo: MSSS (Funde 1→2)',
    description: 'Sempre funde pares Nv 1→2 e roleta Nv 2→5.'
  },
  {
    id: 'MMSS',
    label: 'Fixo: MMSS (Funde 1→2→3)',
    description: 'Sempre funde pares Nv 1→2→3 e roleta Nv 3→5.'
  },
  {
    id: 'MMSM',
    label: 'Fixo: MMSM (Funde 1→3 e 4→5)',
    description: 'Funde Nv 1→3, roleta apenas Nv 3→4 e funde Nv 4→5.'
  },
  {
    id: 'MMMM',
    label: 'Fixo: MMMM (Só Fusão)',
    description: 'Apenas fusões 2→1 em todos os níveis (0 selinhos, 0 limite diário).'
  }
];

export function emptyInventory() {
  return { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0, 10: 0 };
}

export function cardPoints(level, isFoil = false) {
  // Progressão estrutural do cartinha.net: 3^(k-1); cartas Foil valem o dobro (2 * 3^(k-1))
  return Math.pow(3, level - 1) * (isFoil ? 2 : 1);
}

/**
 * Nível de Coringa exigido para evoluir 1 carta de `cardLevel` -> `cardLevel + 1`.
 * - Normal: exige Coringa do mesmo nível (`cardLevel`), máximo Nv 5 + Coringa 5 -> Nv 6.
 * - Foil: exige Coringa 1 nível acima (`cardLevel + 1`), máximo Nv 4 + Coringa 5 -> Nv 5
 *   (pois não existe Coringa Nível 6).
 * Retorna `null` quando o nível não pode ser upado com coringa.
 */
export function requiredWildcardLevel(cardLevel, isFoil = false) {
  const lvl = Number(cardLevel);
  if (!Number.isInteger(lvl) || lvl < 1 || lvl >= MAX_LEVEL) return null;
  const needed = isFoil ? lvl + 1 : lvl;
  return needed <= WILDCARD_MAX_LEVEL ? needed : null;
}

// Exemplo opcional pronto baseado no PDF da conversa anterior
export function createClaireAokiTemplate() {
  return {
    name: 'Claire Aoki',
    series: 'Gleipnir',
    targetLevel: 10,
    strategyMode: 'ADAPTIVE',
    isFoil: false,
    useWildcards: false,
    inventory: {
      1: 1,
      2: 18,
      3: 7,
      4: 0,
      5: 0,
      6: 0,
      7: 1,
      8: 0,
      9: 0,
      10: 0
    }
  };
}
