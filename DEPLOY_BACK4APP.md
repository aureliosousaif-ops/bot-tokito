# Preparação do Tokito Bot V10 para Back4App Containers

Documento de alterações — gerado em 02/12/2026, antes do commit de publicação.
Todas as mudanças estão marcadas no código com comentários `[DEPLOY-1]` a `[DEPLOY-5]`.

---

## 1. TOKEN — leitura por `process.env`

**Problema:** o deploy falhava porque `config-all.json` (publicado no GitHub) contém apenas o
placeholder `TOKEN_API_TOKITO`, e o bot só lia o token desse arquivo. `solicitarToken()`
abria um `readline`; em container, sem stdin, o processo encerrava com código 0.

**Arquivos novos/alterados:**

| Arquivo | Alteração |
|---|---|
| `DADOS_TOKITO/sistemas/config-ambiente.js` (novo) | Overlay em memória de `API_KEY_TOKITO`, `API_URL`, `TOKEN_SALA`, `TOKEN_LIKE_FF` e `MP_TOKEN`. Whitelist explícita; não grava disco; não imprime valores. |
| `DADOS_TOKITO/sub/runtime.js` | `config()` passa a devolver `aplicarAmbiente(globalConfig())`. É a fonte única usada por bot, Sub Bots, masking de logs e licença. |
| `DADOS_TOKITO/sistemas/dados.js` | `config()` (licença) usa o mesmo overlay. Mensagem de `TOKEN_REQUIRED` cita a variável de ambiente. |
| `DADOS_TOKITO/sistemas/controle.js` | `currentConfig()` (controle remoto) usa o mesmo overlay. |
| `DADOS_TOKITO/connect.js` | Desestruturação inicial via `runtime.config()`; `tokenValido` importado da fonte única; `rl` só é criado em modo interativo. |
| `tokito.js` | `API_KEY_TOKITO` e demais campos passam a vir de `runtimeSub.config()` (antes vinham de `require()` direto), para que o masking de logs conheça o token efetivo. |

**Comportamento:**
- Com `API_KEY_TOKITO` no ambiente → o valor do ambiente prevalece sobre o placeholder.
- Sem a variável → o valor do arquivo local continua funcionando (Windows inalterado).
- O token **nunca** é escrito em `config-all.json`, `estado.json` ou logs.
- Em produção (`NODE_ENV=production`, `TOKITO_PRODUCAO=1` ou stdin sem TTY) não há
  `readline`: com token ausente/inválido, mensagem clara + `process.exit(24)`.
  O supervisor converte 24 em saída 1 do container.
- O menu interativo de escolha do WhatsApp também é pulado em produção; o tipo vem do
  arquivo salvo (`tipo-whatsapp.js`, padrão `business`) e o QR é emitido pelo socket.

## 2. SERVIDOR HTTP — health check

**Arquivos:** `DADOS_TOKITO/sistemas/health-server.js` (novo),
`DADOS_TOKITO/database/lib/supervisor.js`, `DADOS_TOKITO/connect.js`.

- `http.createServer` independente; **não** substitui nem interfere na conexão WhatsApp.
- Porta: `process.env.PORT`, com fallback `8080` (padrão do painel).
- Rotas: `GET /health` e `GET /` (o painel está configurado com `/`) → `200` somente
  quando `marcarPronto()` foi chamado; `503` antes disso; `404` para outros caminhos/métodos.
- O servidor fica no **supervisor**, então abre a porta imediatamente e sobrevive a
  reinícios do filho. O `connect.js` envia o estado por IPC (`tokito:saude`); quando é
  executado diretamente em produção, ele próprio abre o servidor.
- `503` também é sinalizado em `uncaughtException`, `unhandledRejection`, acesso negado,
  licença recusada e queda do filho — o bot não se declara saudável se a inicialização
  essencial falhou.

**Configuração no painel (já conferida):** porta `auto` → 8080; health check path `/`.
Não é necessário alterar o painel para o health check.

## 3. DEPENDÊNCIAS e Node

Investigação dos 4 scripts bloqueados (`install-scripts` do build):

| Pacote | Uso real | Script bloqueado | Decisão |
|---|---|---|---|
| `@stone-wpp/ofc` | Cliente WhatsApp (`socket`, `proto`, mídia, botões) em ~23 arquivos | `preinstall` só checa Node ≥ 20 | **Manter**. Sem ele o bot não inicia. |
| `zapo-js` | Transitiva do `ofc`, apenas VoIP (`@zapo-js/voip`) | `preinstall` checa engine; `prepare` compila TS (tarball já traz `dist`) | **Manter**. Remover quebraria `import('@zapo-js/voip')`. |
| `ffmpeg-static` | Transitiva **opcional** do `ofc`; o bot chama `ffmpeg` do PATH diretamente | `install` **baixa o binário** (único realmente necessário) | **Manter**. Ver aviso abaixo. |
| `protobufjs` | Transitiva: `ofc/Protocol` e `libsignal` decodificam o protocolo | `postinstall` só emite aviso, não gera arquivo | **Manter**. Pular é seguro. |

- Nenhuma dependência foi removida ou rebaixada.
- O pin do GitHub `#d7e43456...` foi **preservado** (contém o gateway que a lib 1.0.7 do
  registry não tem). O lockfile foi regenerado com `--allow-git=root` e agora registra
  `10.3.38`, `engines.node = 22.12.0` e a resolução git exata — o Back4App não precisa
  mais reescrever o lock em cada build.
- `engines.node` passou de `^20.19.0 || >=22.12.0` para **`22.12.0`** (LTS). Isso evita
  que o buildpack resolva a versão mais nova (26.13.1 no deploy anterior).
  **Ação recomendada no painel:** em *Build & deploy → Runtime Version*, informar `22.12.0`.

**Aviso ffmpeg:** no build, o script do `ffmpeg-static` foi bloqueado e o binário não vem
no tarball. No Windows há ffmpeg no PATH, então tudo funciona. No container, se não houver
ffmpeg do sistema, recursos de figurinha/GIF/áudio e PlayCall perdem a conversão. Opções:
aprovar o script `ffmpeg-static` no Back4App (`allowScripts`) ou garantir ffmpeg no PATH.
Não removi a dependência nem alterei o código de mídia.

## 4. COMPATIBILIDADE

- Groq continua em `DADOS_TOKITO/ia/groq.js`; nenhuma API de IA foi trocada.
- Comandos, plugins, sistema de licença, sessões WhatsApp, Sub Bots e mídia intactos.
- Nenhuma funcionalidade foi removida para "passar" no deploy.
- Execução local no Windows mantém o menu interativo (stdin é TTY) e lê o token do arquivo.
- `.gitignore` continha `.env`, `.env.*`, `creds.json`, chaves de sessão e backups — mantido.

## 5. TESTES

Comandos executados e resultados:

| Comando | Resultado |
|---|---|
| `npm test` | **OK** — checagens de sintaxe + 11/11 testes de deploy |
| `node tests/deploy-back4app.test.js` | **11/11** (overlay, whitelist, masking, health 503/200/404, falha → 503, sem token → exit 24 sem prompt) |
| `node tests/correcao-440.test.js` | **21/27** — as 6 falhas são **preexistentes**: o teste espera funções (`iniciarTokito`, `startConnect`, `sessaoRegistrada`, lock dentro do `connect.js`) que já não existem no `HEAD` antes das minhas alterações. Conferido via `git show HEAD:DADOS_TOKITO/connect.js`. Não foram causadas por esta correção. |
| Inicialização com token de ambiente (fake) | Chegou à validação de licença (`Verificando acesso...`), sem prompt interativo; token inválido → erro claro + código 24 |
| Inicialização sem token | Erro claro, código 24, nenhum `readline` |
| `/health` no supervisor | Respondeu **503** durante a inicialização, antes de qualquer bot pronto |
| `node --check` em todos os JS alterados | OK |

**Memória (limite 256 MB):** `node_modules` ocupa ~94,6 MB em disco. RSS medido localmente:
baseline 55 MB → +`@stone-wpp/ofc` 91 MB → +`exports.js` 113 MB → +licença/health 114 MB.
Restam ~140 MB para plugins, sessão e buffers; suficiente para o bot em repouso, mas
**apertado** durante conversões de mídia (o ffmpeg roda como processo filho e conta para o
container). Se houver OOM, subir para o plano de 512 MB (US$ 5/mês) é a correção indicada.

## 6. GIT

**Situação na revisão final:** alterações revisadas e autorizadas para publicação em 02/12/2026.

Modificados (rastreados):
```
DADOS_TOKITO/connect.js
DADOS_TOKITO/database/lib/supervisor.js
DADOS_TOKITO/sistemas/controle.js
DADOS_TOKITO/sistemas/dados.js
DADOS_TOKITO/sub/runtime.js
package.json
package-lock.json
tokito.js
```

Novos (não rastreados):
```
DADOS_TOKITO/sistemas/config-ambiente.js
DADOS_TOKITO/sistemas/health-server.js
tests/deploy-back4app.test.js
DEPLOY_BACK4APP.md
```

**Preservado e não incluído:** `DADOS_TOKITO/database/grupos/ATIVAÇÕES-TOKITO/120363408565034928@g.us.json`
estava alterado antes deste trabalho (contém JIDs reais); continua intacto no disco e fora
do commit, conforme a decisão anterior. Nenhum `.env`, token, credencial ou sessão foi
modificado ou adicionado.

Publicação autorizada em 02/12/2026: `git add` explícito (sem `git add -A`), commit e push para `main`.
