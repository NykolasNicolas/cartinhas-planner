// Service worker minimalista e 100% isolado (zero interação com páginas web).
// Projetado para funcionar perfeitamente no Vivaldi (janela companheira / Painel Web / aba)
// e em outros navegadores Chromium (Chrome, Edge, Brave).

const PANEL_PATH = 'panel.html';
let companionWindowId = null;

chrome.runtime.onInstalled.addListener(() => {
  // Não força abertura automática intrusiva; mantém sidePanel disponível se o navegador usar.
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  }
});

async function openOrFocusCompanionWindow() {
  const panelUrl = chrome.runtime.getURL(PANEL_PATH);

  // Reaproveita a janela companheira já aberta se existir
  if (companionWindowId !== null) {
    try {
      const existing = await chrome.windows.get(companionWindowId);
      if (existing) {
        await chrome.windows.update(companionWindowId, { focused: true });
        return;
      }
    } catch {
      companionWindowId = null;
    }
  }

  // Abre uma janela compacta estilo painel lateral para ficar ao lado do jogo no Vivaldi
  const created = await chrome.windows.create({
    url: panelUrl,
    type: 'popup',
    width: 460,
    height: 860,
    focused: true
  });
  companionWindowId = created?.id ?? null;
}

chrome.windows.onRemoved.addListener((windowId) => {
  if (windowId === companionWindowId) {
    companionWindowId = null;
  }
});

chrome.action.onClicked.addListener(() => {
  openOrFocusCompanionWindow().catch(() => {
    // Fallback extremo: abre em aba normal
    chrome.tabs.create({ url: chrome.runtime.getURL(PANEL_PATH) }).catch(() => {});
  });
});
