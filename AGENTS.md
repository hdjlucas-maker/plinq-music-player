# Plinq — contexto do projeto para agentes de IA

Atualizado em 04/12/2026. Este arquivo registra a direção do produto, o estado conhecido e a ordem recomendada de trabalho. Atualize-o quando uma decisão ou prioridade mudar; não use este arquivo como diário de cada alteração.

## Produto e decisões que não devem ser presumidas

- Plinq é um player **local-first**: tocar músicas escolhidas pelo usuário é grátis, funciona sem conta e não envia os arquivos de áudio ao servidor.
- A busca do YouTube foi removida (decisão do titular, 12/2026): o app oficial do YouTube é melhor, não toca em segundo plano, a cota da API é baixa e os anúncios são obrigatórios. Não reintroduzir sem decisão explícita.
- Aba Rádios: 5 rádios do Rio escolhidas pelo titular, stream oficial `https` resolvido no Radio Browser (cache 24h), `<audio>` separado fora do Web Audio (EQ não se aplica). Nunca gravar ou retransmitir.
- Aba "Plinq Hits" (id interno `descobrir`): em alta no Audius (`api.audius.co`, sem chave, `app_name=Plinq`), cache 1h, `<audio>` próprio. Sempre mostrar o nome do artista; a fonte aparece só como "Fonte: Audius" discreto no rodapé da aba (decisão do titular). Se o Audius passar a exigir chave, usar uma Pages Function com Secret.
- O Plinq é gratuito e não exige conta; a experiência de pagamento/trial foi removida.
- Checkout e webhook de pagamento não existem mais; não apresentar preço, assinatura ou cadastro ao usuário.
- Nunca colocar chaves no Git, HTML ou respostas; use Secrets do Cloudflare Pages.
- O contador de curtidas (`/api/likes`, D1) soma todo clique em "Curtir"; a trava de 60/min por IP só protege a cota gratuita.
- O produto é **PWA-only** (HTML, CSS e JavaScript vanilla, Cloudflare Pages Functions, D1/KV); não reintroduzir Capacitor ou APK sem uma decisão explícita do titular.
- A reprodução em segundo plano e controles de mídia são limitados pelo navegador e pelas políticas do sistema operacional; nunca prometer paridade ou continuidade em todas as plataformas.
- Privacidade e segurança são requisitos de produto, não tarefas opcionais de acabamento.

## Organização e fonte dos arquivos

- Os arquivos web editáveis ficam na raiz: `index.html`, `style.css`, `script.js`, `persistence.js`, `radios.js` (abas e rádios) e `audius.js` (Plinq Hits).
- O PWA usa `manifest.webmanifest`, `service-worker.js` e `pwa.js`. O service worker não deve armazenar respostas de `/api/` nem conteúdo de áudio.
- `README.md` é a documentação para pessoas. `SECURITY.md` contém as medidas de contenção e rotação. Ambos são usados; não os remova como documentação obsoleta.

## Estado confirmado e ressalvas

- O player local possui playlist, reprodução, gapless, crossfade, EQ, timer, persistência local e integração de mídia no navegador.
- Testar instalação e reprodução minimizada nos navegadores/plataformas-alvo e documentar limitações observadas. O PWA não consegue impor execução em segundo plano quando o sistema suspende o navegador.
- O domínio principal e credenciais foram descritos como expostos em `SECURITY.md`. Essa situação requer confirmação externa e correção no painel de hospedagem; alterações locais não provam que o incidente foi contido. O Plinq não distribui APK; a antiga chave de assinatura exposta está aposentada e não deve ser reutilizada.
- A URL de repositório GitHub (`github.com/...`) não é o aplicativo. A interface PWA é publicada em `https://hdjlucas-maker.github.io/plinq-music-player/` e chama a API no Cloudflare Pages; essa origem precisa estar autorizada em CORS.
- A árvore de trabalho já continha alterações locais em autenticação, rate limit, persistência, testes e CSS antes desta tarefa. Preserve essas alterações; não faça reset, checkout ou limpeza ampla.
- Há testes de sintaxe, segurança (incluindo o contador de curtidas) e smoke test. Ainda falta CI.

## Próximos passos, em ordem

1. **Segurança e publicação:** confirmar a exposição documentada, mover a raiz pública para os assets finais, bloquear arquivos internos e rotacionar credenciais comprometidas. Ver checklist em `SECURITY.md`.
2. **PWA multiplataforma:** verificar instalação, shell offline, ausência de cache de API/áudio, aviso de atualização e comportamento em navegadores-alvo.
3. **Qualidade:** ampliar testes automatizados para playlist, áudio, persistência e falhas; executar `npm test` e `npm run smoke` quando Chrome estiver disponível.
4. **Pendência:** retorno dos usuários/prova social com notificação ao titular (ainda a combinar). O domínio `plinq.orderly.tec.br` aponta para o Cloudflare Pages e atualiza a cada merge no `main`.

## Regras de trabalho para a IA

- Antes de editar, examine `git status` e leia os arquivos existentes; preserve trabalho local e nunca substitua arquivos gerados sem necessidade.
- Prefira mudanças pequenas, consistentes com os padrões atuais e cobertas por teste.
- Não afirme que reprodução em segundo plano, PWA, domínio ou busca externa foram validados sem executar os testes correspondentes no ambiente/dispositivo adequado.
- Não inclua segredos, dados de conta, chaves ou keystores em código, documentação pública ou respostas.
- Ao concluir uma tarefa, atualize este contexto apenas se o estado/prioridades duráveis tiverem mudado; atualize o `README.md` quando uma instrução de uso ou comportamento visível mudar.

## Comandos úteis

```bash
npm test
npm run smoke
```

## Agent skills

### Issue tracker

As issues ficam no GitHub Issues deste repositório (via `gh` CLI). Ver `docs/agents/issue-tracker.md`.

### Triage labels

Usa os 5 rótulos padrão: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. Ver `docs/agents/triage-labels.md`.

### Domain docs

Single-context: um `CONTEXT.md` + `docs/adr/` na raiz. Ver `docs/agents/domain.md`.
