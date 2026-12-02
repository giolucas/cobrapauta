# CobraPauta

Landing page do CobraPauta: acompanhe as pautas que você defende e cobre quem pode agir por elas.

Site estático (HTML + CSS + JS puro, sem build). Para ver localmente, abra o `index.html` ou rode:

```bash
python3 -m http.server 8000
```

## Estrutura
- `index.html`: seções (hero, por que importa, proposta, como funciona, passos 1–3, ranking/linha do tempo, ação, fontes de dados, CTA)
- `styles.css`: design (roxo `#6D3FE8`, tinta `#2A1B5C`, fonte Open Sans)
- `app.js`: interações e **dados de exemplo** (`PAUTAS`, `PESSOAS`, `RANKING`, `ETAPAS`). Nomes, partidos e projetos são fictícios; troque pelos dados reais quando estiverem disponíveis.

## Área logada (Firebase, plano Spark)

- `firebase.js`: login (Google e e-mail/senha com verificação), pautas e pessoas seguidas no Firestore, avisos e push. Cole aqui o `firebaseConfig` e a chave VAPID.
- `firebase-messaging-sw.js`: service worker do push (fica em `/cobrapauta/`).
- `firestore.rules` e `firestore.indexes.json`: regras de segurança e índices de *collection group* (`pautas.pautaId`, `seguindo.pessoaId`).
- `manifest.json` e `icon-*.png`: permitem instalar o site na Tela de Início (necessário para push no iPhone).

### Rotina diária (`scripts/`, GitHub Actions)
- `.github/workflows/avisos.yml`: todo dia às 07:17 (Brasília), ou manualmente em Actions → "Avisos diários" → Run workflow.
  - `modo: diagnostico` só busca e mostra no log, sem gravar.
  - `semear_pautas` grava a coleção `pautas` a partir de `scripts/pautas.json` (os ids precisam bater com `PAUTAS` do `app.js`).
- `scripts/casas/*.mjs`: um módulo por casa (Câmara, Senado, Alesp, CMSP), todos no mesmo formato.
- `.github/workflows/batimento.yml`: commit mensal em `.github/batimento.txt` para o GitHub não desativar o agendamento (60 dias sem atividade em repositório público).
- Secrets: `FIREBASE_SERVICE_ACCOUNT` (JSON da conta de serviço) e `BREVO_API_KEY`. Variable: `EMAIL_REMETENTE`.
- Para testar a coleta sem Firebase: `cd scripts && npm install && DRY_RUN=1 node atualizar.mjs`.

## Painel (área logada, Fluent 2)
- `painel.html`, `painel.css`, `painel.js`: menu lateral com **Novidades**, **Minhas pautas**, **Pessoas**, **Avisos** e **Configurações**. Usa os Fluent UI Web Components v3 (Fluent 2) via jsDelivr, com a cor da marca do CobraPauta e tema claro/escuro automático.
- `nucleo.js`: configuração do Firebase, carregamento do Fluent e funções compartilhadas com a página inicial.
- Novidades consultam `proposicoes` por `autorIds` ordenadas por `ultimaTramitacao.data` (índice composto em `firestore.indexes.json`; sem o índice, o painel ordena no navegador e o console mostra o link para criá-lo).
- Cada proposição guarda `fonte`, `nivel`, `dataPublicacao`, `coletadoEm`, `url` e as últimas 5 tramitações em `eventos`.
