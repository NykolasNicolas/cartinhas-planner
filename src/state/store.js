// Gerenciador de estado 100% local (chrome.storage.local com fallback para localStorage).
// Inclui sincronização em tempo real entre abas/painéis, histórico local e pilha de Desfazer (Undo).

import {
  DEFAULT_DAILY_LIMIT,
  DEFAULT_SELINHOS_PER_WINDOW,
  DEFAULT_WINDOWS_PER_DAY,
  ROULETTE_ODDS,
  WILDCARD_MAX_LEVEL,
  cardPoints,
  requiredWildcardLevel,
  emptyInventory,
  createClaireAokiTemplate
} from '../engine/constants.js';

const STORAGE_KEY = 'cartinhas_planner_state_v1';
const MAX_UNDO_STEPS = 40;
const MAX_HISTORY_ENTRIES = 250;

function todayKey() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function generateId(prefix = 'card') {
  return `${prefix}_` + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
}

function emptyStats() {
  return {
    spins: 0,
    plus1: 0,
    plus2: 0,
    nothing: 0,
    drop1: 0,
    destroyed: 0,
    merges: 0,
    wildcardsUsed: 0,
    selinhosSpent: 0,
    byLevel: {
      1: { spins: 0, plus1: 0, plus2: 0, nothing: 0, drop1: 0, destroyed: 0 },
      2: { spins: 0, plus1: 0, plus2: 0, nothing: 0, drop1: 0, destroyed: 0 },
      3: { spins: 0, plus1: 0, plus2: 0, nothing: 0, drop1: 0, destroyed: 0 },
      4: { spins: 0, plus1: 0, plus2: 0, nothing: 0, drop1: 0, destroyed: 0 }
    }
  };
}

function normalizeInventory(inv) {
  const out = emptyInventory();
  if (!inv || typeof inv !== 'object') return out;
  for (let lvl = 1; lvl <= 10; lvl++) {
    const val = Number(inv[lvl]);
    out[lvl] = Number.isFinite(val) && val > 0 ? Math.floor(val) : 0;
  }
  return out;
}

function normalizeStats(st) {
  const base = emptyStats();
  if (!st || typeof st !== 'object') return base;
  for (const key of ['spins', 'plus1', 'plus2', 'nothing', 'drop1', 'destroyed', 'merges', 'wildcardsUsed', 'selinhosSpent']) {
    base[key] = Number.isFinite(Number(st[key])) ? Number(st[key]) : 0;
  }
  for (let lvl = 1; lvl <= 4; lvl++) {
    const src = st.byLevel?.[lvl];
    if (src) {
      for (const k of ['spins', 'plus1', 'plus2', 'nothing', 'drop1', 'destroyed']) {
        base.byLevel[lvl][k] = Number.isFinite(Number(src[k])) ? Number(src[k]) : 0;
      }
    }
  }
  return base;
}

function normalizeSimProjection(proj) {
  if (!proj || typeof proj !== 'object') return null;
  return {
    extraL1: Math.max(0, Math.floor(Number(proj.extraL1) || 0)),
    savedAt: Number(proj.savedAt) || Date.now(),
    days: Number.isFinite(Number(proj.days)) ? Number(proj.days) : 0,
    chanceSsss:
      proj.chanceSsss != null && Number.isFinite(Number(proj.chanceSsss)) ? Number(proj.chanceSsss) : null,
    selinhos: Number.isFinite(Number(proj.selinhos)) ? Number(proj.selinhos) : 0,
    mixLabel: String(proj.mixLabel || ''),
    remainingCards:
      proj.remainingCards != null && Number.isFinite(Number(proj.remainingCards)) ? Number(proj.remainingCards) : null,
    totalCards:
      proj.totalCards != null && Number.isFinite(Number(proj.totalCards)) ? Number(proj.totalCards) : null
  };
}

function buildCardObject(input = {}) {
  const now = Date.now();
  const inv = normalizeInventory(input.inventory);
  const targetLevel = Math.max(2, Math.min(10, Math.floor(Number(input.targetLevel) || 10)));
  return {
    id: input.id || generateId(),
    name: String(input.name || 'Nova Carta').trim() || 'Nova Carta',
    series: String(input.series || '').trim(),
    targetLevel,
    strategyMode: input.strategyMode || 'ADAPTIVE',
    isFoil: Boolean(input.isFoil),
    useWildcards: Boolean(input.useWildcards),
    inventory: inv,
    stats: normalizeStats(input.stats),
    history: Array.isArray(input.history) ? input.history.slice(0, MAX_HISTORY_ENTRIES) : [],
    simProjection: normalizeSimProjection(input.simProjection),
    createdAt: input.createdAt || now,
    completedAt: inv[targetLevel] >= 1 ? (input.completedAt || now) : null
  };
}

function buildObraObject(input = {}, validCardIds = null) {
  const now = Date.now();
  const targetLevel = Math.max(2, Math.min(10, Math.floor(Number(input.targetLevel) || 10)));
  let cardIds = Array.isArray(input.cardIds) ? [...new Set(input.cardIds.filter(Boolean))] : [];
  if (validCardIds) {
    cardIds = cardIds.filter((id) => validCardIds.has(id));
  }
  const mode = input.mode === 'FASTEST_ALL' ? 'FASTEST_ALL' : 'FOCUS_ONE';
  let focusCardId = input.focusCardId || null;
  if (focusCardId && !cardIds.includes(focusCardId)) {
    focusCardId = cardIds[0] || null;
  } else if (!focusCardId && cardIds.length > 0) {
    focusCardId = cardIds[0];
  }
  return {
    id: input.id || generateId('obra'),
    name: String(input.name || 'Nova Obra').trim() || 'Nova Obra',
    targetLevel,
    mode,
    strategyMode: input.strategyMode || 'ADAPTIVE',
    isFoil: Boolean(input.isFoil),
    cardIds,
    focusCardId,
    simProjection: normalizeSimProjection(input.simProjection),
    createdAt: input.createdAt || now
  };
}

export function createDefaultState() {
  return {
    version: 2,
    viewMode: 'card',
    account: {
      dailyLimit: DEFAULT_DAILY_LIMIT,
      upgradesUsedToday: 0,
      lastResetDate: todayKey(),
      selinhos: 0,
      selinhosPerWindow: DEFAULT_SELINHOS_PER_WINDOW,
      windowsPerDay: DEFAULT_WINDOWS_PER_DAY,
      trackSelinhos: true,
      theme: 'dark',
      rosterPinned: false,
      wildcards: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
    },
    cards: [],
    activeCardId: null,
    obras: [],
    activeObraId: null
  };
}

function reconcileObraCompletedOrder(st, prevCompletedIds = null) {
  const byId = new Map((st.cards || []).map((c) => [c.id, c]));
  const isDone = (cid) => {
    const c = byId.get(cid);
    return Boolean(c && (c.inventory?.[c.targetLevel] || 0) >= 1);
  };
  for (const obra of st.obras || []) {
    if (!obra.cardIds?.length) continue;
    const incomplete = [];
    const alreadyDone = [];
    const newlyDone = [];
    for (const cid of obra.cardIds) {
      if (!isDone(cid)) {
        incomplete.push(cid);
      } else if (prevCompletedIds && !prevCompletedIds.has(cid)) {
        newlyDone.push(cid);
      } else {
        alreadyDone.push(cid);
      }
    }
    obra.cardIds = [...incomplete, ...alreadyDone, ...newlyDone];
    if (obra.focusCardId && isDone(obra.focusCardId) && incomplete.length > 0) {
      obra.focusCardId = incomplete[0];
    }
  }
}

function normalizeState(raw) {
  const def = createDefaultState();
  if (!raw || typeof raw !== 'object') return def;

  const acc = raw.account || {};
  const account = {
    dailyLimit: Math.max(1, Math.min(50, Math.floor(Number(acc.dailyLimit) || DEFAULT_DAILY_LIMIT))),
    upgradesUsedToday: Math.max(0, Math.floor(Number(acc.upgradesUsedToday) || 0)),
    lastResetDate: typeof acc.lastResetDate === 'string' ? acc.lastResetDate : todayKey(),
    selinhos: Math.max(0, Math.floor(Number(acc.selinhos) || 0)),
    selinhosPerWindow: Math.max(0, Math.floor(Number(acc.selinhosPerWindow ?? DEFAULT_SELINHOS_PER_WINDOW))),
    windowsPerDay: Math.max(1, Math.min(24, Math.floor(Number(acc.windowsPerDay) || DEFAULT_WINDOWS_PER_DAY))),
    trackSelinhos: acc.trackSelinhos !== false,
    theme: acc.theme === 'light' ? 'light' : 'dark',
    rosterPinned: Boolean(acc.rosterPinned),
    wildcards: {
      1: Math.max(0, Math.floor(Number(acc.wildcards?.[1]) || 0)),
      2: Math.max(0, Math.floor(Number(acc.wildcards?.[2]) || 0)),
      3: Math.max(0, Math.floor(Number(acc.wildcards?.[3]) || 0)),
      4: Math.max(0, Math.floor(Number(acc.wildcards?.[4]) || 0)),
      5: Math.max(0, Math.floor(Number(acc.wildcards?.[5]) || 0))
    }
  };

  const cards = Array.isArray(raw.cards) ? raw.cards.map(buildCardObject) : [];
  const validIds = new Set(cards.map((c) => c.id));

  const obras = Array.isArray(raw.obras) ? raw.obras.map((o) => buildObraObject(o, validIds)) : [];
  let activeObraId = raw.activeObraId || null;
  if (activeObraId && !obras.some((o) => o.id === activeObraId)) {
    activeObraId = obras[0]?.id || null;
  } else if (!activeObraId && obras.length > 0) {
    activeObraId = obras[0].id;
  }

  // Separação limpa: no modo Carta, activeCardId aponta apenas para cartas solo (fora de obras)
  const inAnyObra = new Set();
  for (const o of obras) {
    for (const cid of o.cardIds) inAnyObra.add(cid);
  }
  const soloCards = cards.filter((c) => !inAnyObra.has(c.id));
  let activeCardId = raw.activeCardId || null;
  if (activeCardId && (!validIds.has(activeCardId) || inAnyObra.has(activeCardId))) {
    activeCardId = soloCards[0]?.id || null;
  } else if (!activeCardId && soloCards.length > 0) {
    activeCardId = soloCards[0].id;
  }

  const viewMode = raw.viewMode === 'obra' ? 'obra' : 'card';

  const normalized = { version: 2, viewMode, account, cards, activeCardId, obras, activeObraId };
  reconcileObraCompletedOrder(normalized);
  return normalized;
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function hasChromeStorage() {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
}

async function readStorage() {
  if (hasChromeStorage()) {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    return result[STORAGE_KEY] || null;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function writeStorage(state) {
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [STORAGE_KEY]: state });
    return;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignora quota errors em ambientes de teste restritos
  }
}

export class PlannerStore {
  constructor() {
    this.state = createDefaultState();
    this.undoStack = [];
    this.listeners = new Set();
    this._syncBound = false;
  }

  async init() {
    const saved = await readStorage();
    this.state = normalizeState(saved);

    if (!this._syncBound && hasChromeStorage() && chrome.storage.onChanged) {
      this._syncBound = true;
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === 'local' && changes[STORAGE_KEY]?.newValue) {
          this.state = normalizeState(changes[STORAGE_KEY].newValue);
          this._emit();
        }
      });
    }

    this._emit();
    return this.state;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit() {
    for (const fn of this.listeners) {
      try {
        fn(this.state, this.canUndo());
      } catch (err) {
        console.error('Erro em listener do PlannerStore:', err);
      }
    }
  }

  canUndo() {
    return this.undoStack.length > 0;
  }

  getStandaloneCards() {
    const inAnyObra = new Set();
    for (const o of this.state.obras || []) {
      for (const cid of o.cardIds || []) inAnyObra.add(cid);
    }
    return this.state.cards.filter((c) => !inAnyObra.has(c.id));
  }

  getActiveCard() {
    const solos = this.getStandaloneCards();
    if (!solos.length) return null;
    if (this.state.activeCardId) {
      const found = solos.find((c) => c.id === this.state.activeCardId);
      if (found) return found;
    }
    return solos[0];
  }

  getActiveObra() {
    if (!this.state.activeObraId) return null;
    return this.state.obras.find((o) => o.id === this.state.activeObraId) || null;
  }

  getObraCards(obraId) {
    const obra = this.state.obras.find((o) => o.id === obraId);
    if (!obra) return [];
    const byId = new Map(this.state.cards.map((c) => [c.id, c]));
    return obra.cardIds.map((id) => byId.get(id)).filter(Boolean);
  }

  async setViewMode(mode) {
    await this._commit((st) => {
      st.viewMode = mode === 'obra' ? 'obra' : 'card';
    });
  }

  async setActiveObra(obraId) {
    await this._commit((st) => {
      if (st.obras.some((o) => o.id === obraId)) {
        st.activeObraId = obraId;
      }
    });
  }

  async createObra({ name, targetLevel = 10, mode = 'FOCUS_ONE', strategyMode = 'ADAPTIVE', isFoil = false, newCardNames = [], existingCardIds = [] }) {
    let createdId = null;
    await this._commit((st) => {
      const cleanName = String(name || 'Nova Obra').trim() || 'Nova Obra';
      const tgt = Math.max(2, Math.min(10, Math.floor(Number(targetLevel) || 10)));
      const foilFlag = Boolean(isFoil);
      const cardIds = [];

      // Vincula cartas já cadastradas selecionadas
      for (const cid of existingCardIds || []) {
        const existing = st.cards.find((c) => c.id === cid);
        if (existing) {
          if (!existing.series) existing.series = cleanName;
          if (!cardIds.includes(existing.id)) cardIds.push(existing.id);
        }
      }

      // Cria novas cartas em lote (1 por nome)
      for (const rawName of newCardNames || []) {
        const cname = String(rawName || '').trim();
        if (!cname) continue;
        const card = buildCardObject({
          name: cname,
          series: cleanName,
          targetLevel: tgt,
          strategyMode: strategyMode || 'ADAPTIVE',
          isFoil: foilFlag
        });
        st.cards.push(card);
        cardIds.push(card.id);
      }

      const obra = buildObraObject({
        name: cleanName,
        targetLevel: tgt,
        mode,
        strategyMode,
        isFoil: foilFlag,
        cardIds,
        focusCardId: cardIds[0] || null
      });
      createdId = obra.id;
      st.obras.unshift(obra);
      st.activeObraId = obra.id;
      st.viewMode = 'obra';
      if (!st.activeCardId && cardIds[0]) {
        st.activeCardId = cardIds[0];
      }
    }, `Criar obra ${name || ''}`);
    return createdId;
  }

  async updateObra(obraId, patch) {
    await this._commit((st) => {
      const obra = st.obras.find((o) => o.id === obraId);
      if (!obra) return;
      if (patch.name !== undefined) obra.name = String(patch.name).trim() || obra.name;
      if (patch.targetLevel !== undefined) {
        const tgt = Math.max(2, Math.min(10, Math.floor(Number(patch.targetLevel) || 10)));
        obra.targetLevel = tgt;
        if (patch.applyTargetToCards) {
          for (const cid of obra.cardIds) {
            const c = st.cards.find((x) => x.id === cid);
            if (c) {
              c.targetLevel = tgt;
              c.completedAt = c.inventory[tgt] >= 1 ? (c.completedAt || Date.now()) : null;
            }
          }
        }
      }
      if (patch.mode !== undefined) {
        obra.mode = patch.mode === 'FASTEST_ALL' ? 'FASTEST_ALL' : 'FOCUS_ONE';
      }
      if (patch.strategyMode !== undefined) {
        obra.strategyMode = patch.strategyMode;
        if (patch.applyStrategyToCards) {
          for (const cid of obra.cardIds) {
            const c = st.cards.find((x) => x.id === cid);
            if (c) c.strategyMode = patch.strategyMode;
          }
        }
      }
      if (patch.isFoil !== undefined) {
        obra.isFoil = Boolean(patch.isFoil);
        if (patch.applyFoilToCards) {
          for (const cid of obra.cardIds) {
            const c = st.cards.find((x) => x.id === cid);
            if (c) c.isFoil = obra.isFoil;
          }
        }
      }
      if (patch.focusCardId !== undefined) {
        obra.focusCardId = obra.cardIds.includes(patch.focusCardId) ? patch.focusCardId : (obra.cardIds[0] || null);
      }
    }, 'Atualizar obra');
  }

  async addCardsToObra(obraId, { newCardNames = [], existingCardIds = [] }) {
    await this._commit((st) => {
      const obra = st.obras.find((o) => o.id === obraId);
      if (!obra) return;
      for (const cid of existingCardIds || []) {
        const existing = st.cards.find((c) => c.id === cid);
        if (existing && !obra.cardIds.includes(existing.id)) {
          if (!existing.series) existing.series = obra.name;
          obra.cardIds.push(existing.id);
        }
      }
      for (const rawName of newCardNames || []) {
        const cname = String(rawName || '').trim();
        if (!cname) continue;
        const card = buildCardObject({
          name: cname,
          series: obra.name,
          targetLevel: obra.targetLevel,
          strategyMode: obra.strategyMode,
          isFoil: Boolean(obra.isFoil)
        });
        st.cards.push(card);
        obra.cardIds.push(card.id);
      }
      if (!obra.focusCardId && obra.cardIds.length > 0) {
        obra.focusCardId = obra.cardIds[0];
      }
    }, 'Adicionar personagens na obra');
  }

  async removeCardFromObra(obraId, cardId, deleteCardToo = false) {
    await this._commit((st) => {
      const obra = st.obras.find((o) => o.id === obraId);
      if (obra) {
        obra.cardIds = obra.cardIds.filter((id) => id !== cardId);
        if (obra.focusCardId === cardId) {
          obra.focusCardId = obra.cardIds[0] || null;
        }
      }
      if (deleteCardToo) {
        st.cards = st.cards.filter((c) => c.id !== cardId);
        for (const o of st.obras) {
          o.cardIds = o.cardIds.filter((id) => id !== cardId);
          if (o.focusCardId === cardId) o.focusCardId = o.cardIds[0] || null;
        }
        if (st.activeCardId === cardId) {
          st.activeCardId = st.cards[0]?.id || null;
        }
      }
    }, 'Remover personagem da obra');
  }

  async reorderObraCard(obraId, cardId, direction) {
    await this._commit((st) => {
      const obra = st.obras.find((o) => o.id === obraId);
      if (!obra) return;
      const idx = obra.cardIds.indexOf(cardId);
      if (idx === -1) return;
      const targetIdx = idx + (direction < 0 ? -1 : 1);
      if (targetIdx < 0 || targetIdx >= obra.cardIds.length) return;
      [obra.cardIds[idx], obra.cardIds[targetIdx]] = [obra.cardIds[targetIdx], obra.cardIds[idx]];
    });
  }

  async moveObraCardToIndex(obraId, cardId, targetIndex) {
    await this._commit((st) => {
      const obra = st.obras.find((o) => o.id === obraId);
      if (!obra) return;
      const fromIdx = obra.cardIds.indexOf(cardId);
      if (fromIdx === -1) return;
      const clamped = Math.max(0, Math.min(obra.cardIds.length - 1, Math.floor(targetIndex)));
      if (fromIdx === clamped) return;
      const [moved] = obra.cardIds.splice(fromIdx, 1);
      obra.cardIds.splice(clamped, 0, moved);
    }, 'Reordenar personagens da obra');
  }

  async applyRecommendedObraOrder(obraId, orderedCardIds) {
    await this._commit((st) => {
      const obra = st.obras.find((o) => o.id === obraId);
      if (!obra || !Array.isArray(orderedCardIds)) return;
      const validSet = new Set(obra.cardIds);
      const nextOrder = orderedCardIds.filter((id) => validSet.has(id));
      for (const id of obra.cardIds) {
        if (!nextOrder.includes(id)) nextOrder.push(id);
      }
      obra.cardIds = nextOrder;
      // Atualiza foco para o primeiro personagem incompleto da ordem recomendada
      const firstIncomplete = nextOrder.find((cid) => {
        const c = st.cards.find((x) => x.id === cid);
        return c && (c.inventory[c.targetLevel] || 0) < 1;
      });
      if (firstIncomplete) {
        obra.focusCardId = firstIncomplete;
      }
    }, 'Aplicar ordem recomendada da obra');
  }

  async deleteObra(obraId, deleteCardsToo = false) {
    await this._commit((st) => {
      const obra = st.obras.find((o) => o.id === obraId);
      const linkedIds = obra ? new Set(obra.cardIds) : new Set();
      st.obras = st.obras.filter((o) => o.id !== obraId);
      if (deleteCardsToo && linkedIds.size > 0) {
        st.cards = st.cards.filter((c) => !linkedIds.has(c.id));
        if (st.activeCardId && linkedIds.has(st.activeCardId)) {
          st.activeCardId = st.cards[0]?.id || null;
        }
      }
      if (st.activeObraId === obraId) {
        st.activeObraId = st.obras[0]?.id || null;
      }
      if (st.obras.length === 0) {
        st.viewMode = 'card';
      }
    }, 'Remover obra');
  }

  _pushUndo(label) {
    this.undoStack.push({
      label,
      snapshot: deepClone(this.state)
    });
    if (this.undoStack.length > MAX_UNDO_STEPS) {
      this.undoStack.shift();
    }
  }

  async _commit(mutator, undoLabel = null) {
    if (undoLabel) {
      this._pushUndo(undoLabel);
    }
    const next = deepClone(this.state);
    const prevCompletedIds = new Set(
      (next.cards || [])
        .filter((c) => (c.inventory?.[c.targetLevel] || 0) >= 1)
        .map((c) => c.id)
    );
    mutator(next);
    reconcileObraCompletedOrder(next, prevCompletedIds);
    this.state = normalizeState(next);
    await writeStorage(this.state);
    this._emit();
    return this.state;
  }

  async undo() {
    if (!this.undoStack.length) return null;
    const item = this.undoStack.pop();
    this.state = normalizeState(item.snapshot);
    await writeStorage(this.state);
    this._emit();
    return item.label;
  }

  async createCard(input) {
    let createdId = null;
    await this._commit((st) => {
      const card = buildCardObject(input);
      createdId = card.id;
      st.cards.unshift(card);
      st.activeCardId = card.id;
    }, `Criar carta ${input?.name || ''}`);
    return createdId;
  }

  async importClaireTemplate() {
    const tpl = createClaireAokiTemplate();
    return this.createCard(tpl);
  }

  async setActiveCard(cardId) {
    await this._commit((st) => {
      if (st.cards.some((c) => c.id === cardId)) {
        st.activeCardId = cardId;
      }
    });
  }

  async updateCardMeta(cardId, patch) {
    await this._commit((st) => {
      const card = st.cards.find((c) => c.id === cardId);
      if (!card) return;
      if (patch.name !== undefined) card.name = String(patch.name).trim() || card.name;
      if (patch.series !== undefined) card.series = String(patch.series).trim();
      if (patch.targetLevel !== undefined) {
        card.targetLevel = Math.max(2, Math.min(10, Math.floor(Number(patch.targetLevel) || 10)));
      }
      if (patch.strategyMode !== undefined) card.strategyMode = patch.strategyMode;
      if (patch.isFoil !== undefined) card.isFoil = Boolean(patch.isFoil);
      if (patch.useWildcards !== undefined) card.useWildcards = Boolean(patch.useWildcards);
      card.completedAt = card.inventory[card.targetLevel] >= 1 ? (card.completedAt || Date.now()) : null;
    }, 'Editar configurações da carta');
  }

  async deleteCard(cardId) {
    await this._commit((st) => {
      st.cards = st.cards.filter((c) => c.id !== cardId);
      for (const obra of st.obras || []) {
        obra.cardIds = obra.cardIds.filter((id) => id !== cardId);
        if (obra.focusCardId === cardId) {
          obra.focusCardId = obra.cardIds[0] || null;
        }
      }
      if (st.activeCardId === cardId) {
        st.activeCardId = st.cards[0]?.id || null;
      }
    }, 'Remover carta');
  }

  async adjustInventory(cardId, level, delta, logText = null) {
    const lvl = Math.max(1, Math.min(10, Number(level)));
    const d = Math.trunc(Number(delta) || 0);
    if (d === 0) return;

    await this._commit((st) => {
      const card = st.cards.find((c) => c.id === cardId);
      if (!card) return;
      const prev = card.inventory[lvl] || 0;
      const nextVal = Math.max(0, prev + d);
      if (nextVal === prev) return;
      card.inventory[lvl] = nextVal;
      if (logText) {
        card.history.unshift({
          ts: Date.now(),
          kind: 'INVENTORY',
          level: lvl,
          delta: nextVal - prev,
          text: logText
        });
        card.history = card.history.slice(0, MAX_HISTORY_ENTRIES);
      }
      card.completedAt = card.inventory[card.targetLevel] >= 1 ? (card.completedAt || Date.now()) : null;
    }, `Ajustar Nv ${lvl} (${d > 0 ? '+' : ''}${d})`);
  }

  async setInventoryLevel(cardId, level, value) {
    const lvl = Math.max(1, Math.min(10, Number(level)));
    const val = Math.max(0, Math.floor(Number(value) || 0));

    await this._commit((st) => {
      const card = st.cards.find((c) => c.id === cardId);
      if (!card) return;
      card.inventory[lvl] = val;
      card.completedAt = card.inventory[card.targetLevel] >= 1 ? (card.completedAt || Date.now()) : null;
    }, `Definir Nv ${lvl} = ${val}`);
  }

  async addBatchCopies(cardId, additionsMap, note = 'Troca / Drop') {
    const entries = Object.entries(additionsMap)
      .map(([k, v]) => [Number(k), Math.max(0, Math.floor(Number(v) || 0))])
      .filter(([lvl, qty]) => lvl >= 1 && lvl <= 10 && qty > 0);
    if (!entries.length) return;

    await this._commit((st) => {
      const card = st.cards.find((c) => c.id === cardId);
      if (!card) return;
      const parts = [];
      for (const [lvl, qty] of entries) {
        card.inventory[lvl] = (card.inventory[lvl] || 0) + qty;
        parts.push(`+${qty} Nv ${lvl}`);
      }
      card.history.unshift({
        ts: Date.now(),
        kind: 'ADD_COPIES',
        text: `${note}: ${parts.join(', ')}`
      });
      card.history = card.history.slice(0, MAX_HISTORY_ENTRIES);
      card.completedAt = card.inventory[card.targetLevel] >= 1 ? (card.completedAt || Date.now()) : null;
    }, `Adicionar cópias (${entries.map(([l, q]) => `+${q} Nv${l}`).join(', ')})`);
  }

  async recordRollOutcome(cardId, level, outcome) {
    const lvl = Number(level);
    const odds = ROULETTE_ODDS[lvl];
    if (!odds) return false;
    if (outcome === 'plus2' && !odds.bonusLevel) return false;

    let ok = false;
    await this._commit((st) => {
      const card = st.cards.find((c) => c.id === cardId);
      if (!card) return;
      if ((card.inventory[lvl] || 0) < 1) return;

      ok = true;
      const cost = odds.cost;
      if (st.account.trackSelinhos) {
        st.account.selinhos = Math.max(0, (st.account.selinhos || 0) - cost);
      }

      card.stats.spins++;
      card.stats.selinhosSpent += cost;
      card.stats.byLevel[lvl].spins++;

      let text = '';
      if (outcome === 'plus1') {
        card.inventory[lvl]--;
        card.inventory[lvl + 1] = (card.inventory[lvl + 1] || 0) + 1;
        st.account.upgradesUsedToday++;
        card.stats.plus1++;
        card.stats.byLevel[lvl].plus1++;
        text = `Roleta Nv ${lvl}: Subiu +1 (→ Nv ${lvl + 1})`;
      } else if (outcome === 'plus2') {
        card.inventory[lvl]--;
        card.inventory[lvl + 2] = (card.inventory[lvl + 2] || 0) + 1;
        st.account.upgradesUsedToday++;
        card.stats.plus2++;
        card.stats.byLevel[lvl].plus2++;
        text = `Roleta Nv ${lvl}: BÔNUS +2 (→ Nv ${lvl + 2})`;
      } else if (outcome === 'nothing') {
        card.stats.nothing++;
        card.stats.byLevel[lvl].nothing++;
        text = `Roleta Nv ${lvl}: Nada (-${cost} selinhos)`;
      } else if (outcome === 'drop1') {
        card.inventory[lvl]--;
        if (!odds.dropDestroys && lvl > 1) {
          card.inventory[lvl - 1] = (card.inventory[lvl - 1] || 0) + 1;
          text = `Roleta Nv ${lvl}: Desceu -1 (→ Nv ${lvl - 1})`;
        } else {
          text = `Roleta Nv ${lvl}: Desceu -1 (Destruída)`;
        }
        card.stats.drop1++;
        card.stats.byLevel[lvl].drop1++;
      } else if (outcome === 'destroy') {
        card.inventory[lvl]--;
        card.stats.destroyed++;
        card.stats.byLevel[lvl].destroyed++;
        text = `Roleta Nv ${lvl}: Destruída`;
      }

      card.history.unshift({
        ts: Date.now(),
        kind: 'ROLL',
        level: lvl,
        outcome,
        cost,
        text
      });
      card.history = card.history.slice(0, MAX_HISTORY_ENTRIES);
      card.completedAt = card.inventory[card.targetLevel] >= 1 ? (card.completedAt || Date.now()) : null;
    }, `Roleta Nv ${lvl} (${outcome})`);

    return ok;
  }

  async recordMerge(cardId, level, pairs = 1) {
    const lvl = Number(level);
    const count = Math.max(1, Math.floor(Number(pairs) || 1));
    if (lvl < 1 || lvl >= 10) return false;

    let ok = false;
    await this._commit((st) => {
      const card = st.cards.find((c) => c.id === cardId);
      if (!card) return;
      const availablePairs = Math.floor((card.inventory[lvl] || 0) / 2);
      const actualPairs = Math.min(count, availablePairs);
      if (actualPairs < 1) return;

      ok = true;
      card.inventory[lvl] -= actualPairs * 2;
      card.inventory[lvl + 1] = (card.inventory[lvl + 1] || 0) + actualPairs;
      card.stats.merges += actualPairs;

      const selinhosGained = actualPairs * cardPoints(lvl + 1, Boolean(card.isFoil));
      if (st.account.trackSelinhos) {
        st.account.selinhos = (st.account.selinhos || 0) + selinhosGained;
      }
      const rewardSuffix = st.account.trackSelinhos
        ? ` (+${selinhosGained.toLocaleString('pt-BR')} selinhos)`
        : '';

      card.history.unshift({
        ts: Date.now(),
        kind: 'MERGE',
        level: lvl,
        pairs: actualPairs,
        selinhosGained: st.account.trackSelinhos ? selinhosGained : 0,
        text: `Fusão gratuita: ${actualPairs * 2}× Nv ${lvl} → ${actualPairs}× Nv ${lvl + 1}${rewardSuffix}`
      });
      card.history = card.history.slice(0, MAX_HISTORY_ENTRIES);
      card.completedAt = card.inventory[card.targetLevel] >= 1 ? (card.completedAt || Date.now()) : null;
    }, `Fusão ${count * 2}× Nv ${lvl} → Nv ${lvl + 1}`);

    return ok;
  }

  async useWildcardMerge(cardId, cardLevel) {
    const lvl = Number(cardLevel);
    if (lvl < 1 || lvl >= 10) return false;

    let ok = false;
    await this._commit((st) => {
      const card = st.cards.find((c) => c.id === cardId);
      if (!card) return;
      const wcLvl = requiredWildcardLevel(lvl, Boolean(card.isFoil));
      if (wcLvl === null) return;
      if ((card.inventory[lvl] || 0) < 1) return;
      if ((st.account.wildcards[wcLvl] || 0) < 1) return;

      ok = true;
      card.inventory[lvl]--;
      st.account.wildcards[wcLvl]--;
      card.inventory[lvl + 1] = (card.inventory[lvl + 1] || 0) + 1;
      card.stats.wildcardsUsed++;

      const selinhosGained = cardPoints(lvl + 1, Boolean(card.isFoil));
      if (st.account.trackSelinhos) {
        st.account.selinhos = (st.account.selinhos || 0) + selinhosGained;
      }
      const rewardSuffix = st.account.trackSelinhos
        ? ` (+${selinhosGained.toLocaleString('pt-BR')} selinhos)`
        : '';
      const foilTag = card.isFoil ? ' Foil' : '';
      card.history.unshift({
        ts: Date.now(),
        kind: 'WILDCARD',
        level: lvl,
        wildcardLevel: wcLvl,
        selinhosGained: st.account.trackSelinhos ? selinhosGained : 0,
        text: `Coringa Nv ${wcLvl}: 1×${foilTag} Nv ${lvl} + 1× Coringa Nv ${wcLvl} → 1×${foilTag} Nv ${lvl + 1}${rewardSuffix}`
      });
      card.history = card.history.slice(0, MAX_HISTORY_ENTRIES);
      card.completedAt = card.inventory[card.targetLevel] >= 1 ? (card.completedAt || Date.now()) : null;
    }, `Usar Coringa na carta Nv ${lvl}`);

    return ok;
  }

  async updateAccount(patch, undoLabel = null) {
    await this._commit((st) => {
      if (patch.dailyLimit !== undefined) st.account.dailyLimit = Math.max(1, Math.floor(Number(patch.dailyLimit) || 6));
      if (patch.upgradesUsedToday !== undefined) st.account.upgradesUsedToday = Math.max(0, Math.floor(Number(patch.upgradesUsedToday) || 0));
      if (patch.selinhos !== undefined) st.account.selinhos = Math.max(0, Math.floor(Number(patch.selinhos) || 0));
      if (patch.selinhosPerWindow !== undefined) st.account.selinhosPerWindow = Math.max(0, Math.floor(Number(patch.selinhosPerWindow) || 0));
      if (patch.windowsPerDay !== undefined) st.account.windowsPerDay = Math.max(1, Math.floor(Number(patch.windowsPerDay) || 4));
      if (patch.trackSelinhos !== undefined) st.account.trackSelinhos = Boolean(patch.trackSelinhos);
      if (patch.theme !== undefined) st.account.theme = patch.theme === 'light' ? 'light' : 'dark';
      if (patch.rosterPinned !== undefined) st.account.rosterPinned = Boolean(patch.rosterPinned);
      if (patch.wildcards && typeof patch.wildcards === 'object') {
        for (let lvl = 1; lvl <= WILDCARD_MAX_LEVEL; lvl++) {
          if (patch.wildcards[lvl] !== undefined) {
            st.account.wildcards[lvl] = Math.max(0, Math.floor(Number(patch.wildcards[lvl]) || 0));
          }
        }
      }
    }, undoLabel);
  }

  async claimSelinhosWindow() {
    const amount = this.state.account.selinhosPerWindow || 0;
    if (amount <= 0) return;
    await this._commit((st) => {
      st.account.selinhos = (st.account.selinhos || 0) + st.account.selinhosPerWindow;
    }, `Resgatar janela (+${amount} selinhos)`);
  }

  async saveCardSimProjection(cardId, projection) {
    await this._commit((st) => {
      const card = st.cards.find((c) => c.id === cardId);
      if (!card) return;
      card.simProjection = normalizeSimProjection(projection);
    });
  }

  async saveObraSimProjection(obraId, projection) {
    await this._commit((st) => {
      const obra = st.obras.find((o) => o.id === obraId);
      if (!obra) return;
      obra.simProjection = normalizeSimProjection(projection);
    });
  }

  async startNewDay() {
    await this._commit((st) => {
      st.account.upgradesUsedToday = 0;
      st.account.lastResetDate = todayKey();
    }, 'Iniciar novo dia (0/6 upgrades)');
  }

  exportJson() {
    return JSON.stringify(this.state, null, 2);
  }

  async importJson(jsonString) {
    const parsed = JSON.parse(jsonString);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.cards)) {
      throw new Error('Arquivo JSON inválido para o Cartinhas Planner.');
    }
    this._pushUndo('Importar backup JSON');
    this.state = normalizeState(parsed);
    await writeStorage(this.state);
    this._emit();
  }
}
