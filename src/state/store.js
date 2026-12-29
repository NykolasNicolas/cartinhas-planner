// Gerenciador de estado 100% local (chrome.storage.local com fallback para localStorage).
// Inclui sincronização em tempo real entre abas/painéis, histórico local e pilha de Desfazer (Undo).

import {
  DEFAULT_DAILY_LIMIT,
  DEFAULT_SELINHOS_PER_WINDOW,
  DEFAULT_WINDOWS_PER_DAY,
  ROULETTE_ODDS,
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

function generateId() {
  return 'card_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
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
    useWildcards: Boolean(input.useWildcards),
    inventory: inv,
    stats: normalizeStats(input.stats),
    history: Array.isArray(input.history) ? input.history.slice(0, MAX_HISTORY_ENTRIES) : [],
    createdAt: input.createdAt || now,
    completedAt: inv[targetLevel] >= 1 ? (input.completedAt || now) : null
  };
}

export function createDefaultState() {
  return {
    version: 1,
    account: {
      dailyLimit: DEFAULT_DAILY_LIMIT,
      upgradesUsedToday: 0,
      lastResetDate: todayKey(),
      selinhos: 0,
      selinhosPerWindow: DEFAULT_SELINHOS_PER_WINDOW,
      windowsPerDay: DEFAULT_WINDOWS_PER_DAY,
      trackSelinhos: true,
      theme: 'dark',
      wildcards: { 1: 0, 2: 0, 3: 0, 4: 0 }
    },
    cards: [],
    activeCardId: null
  };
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
    wildcards: {
      1: Math.max(0, Math.floor(Number(acc.wildcards?.[1]) || 0)),
      2: Math.max(0, Math.floor(Number(acc.wildcards?.[2]) || 0)),
      3: Math.max(0, Math.floor(Number(acc.wildcards?.[3]) || 0)),
      4: Math.max(0, Math.floor(Number(acc.wildcards?.[4]) || 0))
    }
  };

  const cards = Array.isArray(raw.cards) ? raw.cards.map(buildCardObject) : [];
  let activeCardId = raw.activeCardId || null;
  if (activeCardId && !cards.some((c) => c.id === activeCardId)) {
    activeCardId = cards[0]?.id || null;
  } else if (!activeCardId && cards.length > 0) {
    activeCardId = cards[0].id;
  }

  return { version: 1, account, cards, activeCardId };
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

  getActiveCard() {
    if (!this.state.activeCardId) return null;
    return this.state.cards.find((c) => c.id === this.state.activeCardId) || null;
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
    mutator(next);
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
      if (patch.useWildcards !== undefined) card.useWildcards = Boolean(patch.useWildcards);
      card.completedAt = card.inventory[card.targetLevel] >= 1 ? (card.completedAt || Date.now()) : null;
    }, 'Editar configurações da carta');
  }

  async deleteCard(cardId) {
    await this._commit((st) => {
      st.cards = st.cards.filter((c) => c.id !== cardId);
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

      card.history.unshift({
        ts: Date.now(),
        kind: 'MERGE',
        level: lvl,
        pairs: actualPairs,
        text: `Fusão gratuita: ${actualPairs * 2}× Nv ${lvl} → ${actualPairs}× Nv ${lvl + 1}`
      });
      card.history = card.history.slice(0, MAX_HISTORY_ENTRIES);
      card.completedAt = card.inventory[card.targetLevel] >= 1 ? (card.completedAt || Date.now()) : null;
    }, `Fusão ${count * 2}× Nv ${lvl} → Nv ${lvl + 1}`);

    return ok;
  }

  async useWildcardMerge(cardId, level) {
    const lvl = Number(level);
    if (lvl < 1 || lvl > 4) return false;

    let ok = false;
    await this._commit((st) => {
      const card = st.cards.find((c) => c.id === cardId);
      if (!card) return;
      if ((card.inventory[lvl] || 0) < 1) return;
      if ((st.account.wildcards[lvl] || 0) < 1) return;

      ok = true;
      card.inventory[lvl]--;
      st.account.wildcards[lvl]--;
      card.inventory[lvl + 1] = (card.inventory[lvl + 1] || 0) + 1;
      card.stats.wildcardsUsed++;
      card.history.unshift({
        ts: Date.now(),
        kind: 'WILDCARD',
        level: lvl,
        text: `Coringa Nv ${lvl}: 1× Nv ${lvl} + 1× Coringa → 1× Nv ${lvl + 1}`
      });
      card.history = card.history.slice(0, MAX_HISTORY_ENTRIES);
      card.completedAt = card.inventory[card.targetLevel] >= 1 ? (card.completedAt || Date.now()) : null;
    }, `Usar Coringa Nv ${lvl}`);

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
      if (patch.wildcards && typeof patch.wildcards === 'object') {
        for (let lvl = 1; lvl <= 4; lvl++) {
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
