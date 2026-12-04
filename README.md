# Plinq

**Plinq** é um player gratuito para as músicas do seu dispositivo e as rádios do Rio. Criado por **devlucas**.

## Modelo de acesso

- **Player local gratuito e sem conta.** Arquivos escolhidos no dispositivo tocam no navegador; o Plinq não os envia ao servidor.
- Não há cobrança ou plano pago disponível no produto neste momento.

## Funcionalidades

- Play, pause, próxima, anterior, aleatório, repetição
- Adição de músicas individuais ou pastas inteiras (com `webkitdirectory`)
- Formatos: MP3, FLAC, WAV, M4A, AAC, OGG, OPUS, WMA, AIFF, ALAC
- Os formatos efetivamente reproduzidos dependem do navegador/dispositivo e do codec do arquivo.
- Playlist com nome e duração, seleção múltipla e remoção em lote
- **Gapless real** com dois elementos `<audio>` e pré-carregamento da próxima faixa
- **Crossfade** (Desligado / 3s / 6s / 10s) com Web Audio API
- **Sleep timer** (15/30/45/60 min ou “ao fim da música”)
- **Equalizador** de 5 bandas (60, 230, 910, 3.6k, 14k Hz), −12 a +12 dB
- Visualizador de áudio
- Controle de volume e barra de progresso acessível por teclado
- **Persistência local**: File System Access API + IndexedDB — guarda a pasta, posição de reprodução, volume, shuffle e repeat
- **Media Session API** — controles na notificação e tela de bloqueio
- **PWA instalável** — shell offline, cache sem arquivos de áudio, botão de instalação e aviso para aplicar atualizações
- **Rádios do Rio** (JB FM, Mix Rio FM, FM O Dia, Positividade FM, Super Rádio Tupi): transmissão oficial ao vivo; endereços `https` obtidos no catálogo aberto Radio Browser ao abrir a aba e guardados por 24h
- **Plinq Hits**: músicas em alta no Audius (faixas completas, grátis, sem anúncios), com o nome do artista e crédito discreto à fonte; lista buscada só ao abrir a aba (cache de 1h)
- Layout responsivo (celular / tablet / desktop com 2 colunas)
- Curtir com contador global (`/api/likes` + D1); se o usuário curtiu fica salvo só no aparelho

## Como usar

1. Abra o site publicado e clique em **“Adicionar músicas”** ou **“Adicionar pasta”**. No celular, selecione várias faixas em “Adicionar músicas”; escolher pastas depende do navegador.
2. Toque nas faixas da playlist. Pronto — funciona sem conta.
3. Para ouvir rádio, abra a aba **“Rádios”** e toque no play da rádio. A música local para sozinha; tocar uma música local também para a rádio.
4. Para descobrir música nova, abra **“Plinq Hits”** e toque no play. Quando uma música termina, a próxima começa sozinha.
5. Para instalar, use **“Instalar app”** no topo. No iPhone/iPad, abra no Safari e use **Compartilhar → Adicionar à Tela de Início**.

> A URL do repositório no GitHub mostra o código-fonte, não é o aplicativo. Abra o site publicado em [plinq-music-player.pages.dev](https://plinq-music-player.pages.dev/). O PWA exige uma origem HTTPS.

Se o navegador suportar a File System Access API (Chrome/Edge), o banner **“Continuar de onde parei”** restaura a pasta e a posição ao reabrir. Sem esse suporte (Firefox, Safari), o botão de pasta mantém o comportamento padrão do `<input>`.

## Estrutura do projeto

```
plinq/
├── index.html            interface e layout
├── style.css             toda a visualização
├── script.js             motor do player (playlist, crossfade, EQ, sleep, Media Session)
├── persistence.js        FSA + IndexedDB (estado entre sessões)
├── radios.js             abas e Rádios do Rio (stream oficial, sem gravar)
├── audius.js             aba Plinq Hits (em alta no Audius, crédito ao artista)
├── pwa.js                registro do service worker e aplicação segura de atualizações
├── service-worker.js     shell offline (não armazena API nem arquivos de áudio)
├── manifest.webmanifest  metadados de instalação PWA
├── pwa-icon.svg          ícone vetorial de instalação do PWA
├── privacy.html          aviso de privacidade
├── AGENTS.md             contexto atual, regras e próximos passos para agentes de IA
├── favicon.svg           ícone
├── _headers              headers de segurança (Cloudflare Pages)
├── .assetsignore         lista do que NUNCA publicar como asset
├── functions/            backend Cloudflare Pages Functions
│   ├── _middleware.js     CORS + headers das APIs
│   ├── api/               likes (contador global) e endpoints legados de conta
│   └── _lib/              auth (PBKDF2/JWT), access, cpf, getSession
├── db/schema.sql          schema D1 (usuários)
├── scripts/
│   ├── check-syntax.js      verificação de sintaxe (npm test)
│   └── smoke-test.js        teste do player e do PWA no Chrome
└── wrangler.jsonc        configuração do Pages, D1 e KV
```

O Plinq é distribuído como site/PWA, sem APK ou projeto Capacitor. Em navegador compatível, use “Instalar app”; atualizações ficam disponíveis pelo botão **Atualizar** do próprio Plinq para não interromper uma música em andamento. Reprodução minimizada e controles de mídia dependem do suporte e das políticas de cada navegador/sistema; não são garantidos igualmente em todos os dispositivos.

## Comandos

```bash
npm install          # dependências
npm test             # checagem de sintaxe (web + functions)
npm run smoke        # teste do player e PWA no Chrome
```

## API online e deploy

- O site publicado está no **GitHub Pages** em `https://hdjlucas-maker.github.io/plinq-music-player/`; a URL do repositório GitHub (`github.com/...`) é apenas código e não instala o app. A API online (contador de curtidas) é servida separadamente pelo Cloudflare Pages em `plinq-music-player.pages.dev`. O checkout e as telas de pagamento foram removidos; não há cobrança no Plinq.
- `/api/likes` (Cloudflare Pages Function + D1 `plinq-db`) soma e devolve o total de curtidas. A tabela `likes` é criada na primeira chamada. O KV `SUBSCRIPTIONS` aplica uma trava de 60 cliques/min por IP para proteger a cota gratuita do D1.
- O deploy só atualiza o domínio publicado se o repositório estiver conectado ao Cloudflare Pages e o deploy terminar com sucesso.

O contexto e os próximos passos de desenvolvimento estão em **[AGENTS.md](AGENTS.md)**. O passo a passo de segurança, a lista de segredos e o checklist de contenção de incidente estão em **[SECURITY.md](SECURITY.md)**.

## Pendências conhecidas

Estas ressalvas não impedem o uso do player local:

- **Exposição no servidor da Locaweb**: uma verificação anterior reportou `.git`, credenciais e arquivos internos acessíveis com HTTP 200. A situação atual precisa ser confirmada e contida no painel da hospedagem — ver [SECURITY.md](SECURITY.md). O projeto já não distribui APK; a antiga chave de assinatura exposta não deve ser reutilizada.
- A reprodução em segundo plano depende do suporte do navegador e das políticas do sistema operacional.
- Os testes cobrem sintaxe, primitivos de segurança e smoke test do player/PWA; ainda faltam CI e testes completos de persistência.

## Stack

HTML5 · CSS3 · JavaScript vanilla (sem frameworks) · PWA · Web Audio API · Radio Browser · Audius API · Cloudflare Pages Functions + D1 + KV.

## Licença

Todos os direitos reservados. Uso, cópia, modificação ou redistribuição não são permitidos sem autorização do autor.
