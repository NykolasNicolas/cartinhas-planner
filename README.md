# Cartinhas Planner

Planejador 100% manual e isolado para otimizar upgrades e fusões de cartas do cartinhas.net.

## Instalação (Vivaldi / Chrome / Edge / Brave)

1. Baixe o arquivo `.zip` mais recente em **Releases** e extraia em um local fixo (ex.: `Documentos` — será criada a pasta `cartinhas-planner`).
2. Abra **Gerenciar extensões** no seu navegador.
3. Ative o **Modo do desenvolvedor**.
4. Clique em **Carregar sem compactação** e selecione a pasta `cartinhas-planner`.

## Como Atualizar Quando Aparecer o Aviso

1. Clique em **Baixar (.zip)** no aviso dentro da extensão.
2. Extraia o `.zip` no mesmo local onde fica a pasta `cartinhas-planner` e confirme **Substituir os arquivos**.
3. Abra **Gerenciar extensões** e clique no ícone **↻ (Atualizar)** no cartão da extensão.
   *(Seus dados, cartas e histórico salvos continuam intactos!)*

## Como Publicar Novas Versões (Mantenedor)

1. Configure `UPDATE_CONFIG.repo` em `src/updater/updater.js` com `"seu-usuario/seu-repositorio"`.
2. Sempre que fizer alterações, aumente o número em `"version"` no `manifest.json` (ex.: `"1.0.0"` → `"1.0.1"`) e envie para a branch `main`.
3. O GitHub Actions (`.github/workflows/release.yml`) gera automaticamente o `.zip` e publica o novo **GitHub Release**, ativando o aviso de atualização para quem já tem a extensão.
