# Dedobol — melhorias e próximos passos

## Entregue

- [x] Dois gols espelhados, com a mesma geometria e bola validada somente após cruzar toda a linha.
- [x] Reposição no meio para a equipe que sofreu o gol, inclusive em gol contra; a bola precisa tocar um pino antes de marcar.
- [x] Times amarelo e vermelho, placar, turno, animação de gol e cara ou coroa com os dois resultados.
- [x] Formações e ajuste pré-jogo dos pinos com restrições de área e alcance.
- [x] Física com colisões, efeito e absorção de energia pelos pinos; giro visual da bola acompanha deslocamento e efeito.
- [x] Bot no modo Solo com busca de 11 direções e 4 forças, simulando colisões e priorizando aproximação ao gol.
- [x] Cronômetro visível e ativo no modo por tempo; oculto no modo “3 gols primeiro”.
- [x] Áudio real de torcida para gol, normalizado e limitado a 1,9 s; incluído no cache PWA.
- [x] Efeito sonoro em cada peteleco e evento de colisão da bola, sem duplicar impactos simultâneos.
- [x] Link de sala multiplayer copiável com IP local, porta e código.
- [x] Cache PWA versionado; `node_modules` ignorado pelo Git.
- [x] Correção: botão "Entrar" no multiplayer só inicia partida quando a sala responde com sucesso.
- [x] Multiplayer: limpeza de sessão WebRTC/socket ao voltar ao menu (fecha canal/PC e remove listeners).
- [x] Multiplayer: aviso de "Conexão perdida" quando o adversário desconecta durante setup/partida.
- [x] Multiplayer: link local prefere IP Tailscale quando disponível; cliente usa fallback para `location.origin`.
- [x] Multiplayer: RTCPeerConnection com STUN público (melhora descoberta de conectividade em algumas redes).
- [x] Mobile: aviso de "melhor no modo paisagem" em portrait e ajuste de escala/margens para caber melhor na tela.
- [x] Mobile: tentativa best-effort de travar orientação em landscape ao iniciar partida (depende do navegador/PWA).

- [x] Menu principal com crédito "Desenvolvido por Pedro Kopp".
- [x] Projeto Android/Capacitor gerado e APK de debug compilado (`dedobol-debug.apk`).
- [x] APK com campo de servidor multiplayer configurável e travamento em landscape.
- [x] Cliente Socket.IO.vendorizado para funcionar dentro do APK (sem depender de `/socket.io/socket.io.js` do servidor).
- [x] Multiplayer sem servidor: convite manual por WhatsApp/QR via WebRTC DataChannel (funciona pela internet, sujeito a NAT/TURN).
- [x] Multiplayer sem servidor no APK: plugin nativo Google Nearby Connections para jogar por Bluetooth/Wi‑Fi direto.
- [x] Fila de mensagens de setup enquanto o canal não abre, cobrindo manual/Nearby e servidor sem duplicar `config`.
- [x] APK release 1.2 (versionCode 3) assinado com a mesma keystore e instalado via `adb`.

## Backlog (prioridade)

### P0 — bloquear bugs / multiplayer (fazer primeiro)

- [ ] Testar o modo manual em dois celulares (offer/answer/ICE copiados pelo WhatsApp) em Wi‑Fi e 4G/5G; medir quando cai sem TURN.
- [ ] Testar o modo Nearby em dois APKs reais (Bluetooth e Wi‑Fi Direct), inclusive troca de rede e permissões negadas.
- [ ] **Tailscale (bug reportado):** reproduzir e diagnosticar falha de conexão (casos: host em `localhost` gerando link, host em IP Tailscale, celular entrando por URL Tailscale, HTTP vs HTTPS/mixed content, porta 3000 inacessível no tailnet/firewall).
- [ ] Mostrar status de conexão detalhado no multiplayer: "criando sala", "aguardando adversário", "conectando P2P", "conectado P2P", "usando fallback pelo servidor", "desconectado".
- [ ] Tratar falha de sinalização/WebRTC com timeout e retry (oferta/resposta/ICE), e cair claramente para fallback por Socket.IO quando P2P não abrir.
- [ ] No multiplayer, evitar dupla aplicação de lance no slave (hoje aplica localmente e também recebe estado autoritativo do master) — escolher modelo: somente autoritativo ou predição com reconciliação.
- [ ] Ao receber `room-state`/erros no join, cobrir também sala cheia/inexistente com UX clara e sem efeitos colaterais.
- [ ] Validar payloads de rede no cliente/servidor (tipos, limites, schema de `positions`, `config`, `shot`, `state`) para evitar estado inválido.

### P1 — gameplay e confiabilidade

- [ ] Criar testes de regressão para o ciclo completo do bot: começar primeiro, esperar o chute humano parar, jogar, parar a bola e devolver o turno.
- [ ] Repetir os testes do bot nas dificuldades fácil/normal/difícil, com 1 e 3 petelecos por turno e após gols.
- [ ] Testar o planejador em cenários com pinos bloqueando o caminho, chutes pelas laterais, rebotes e saída do meio; registrar latência e qualidade da jogada escolhida.
- [ ] Ajustar a avaliação de jogadas com testes reproduzíveis, incluindo quando nenhuma trajetória simulada consegue chegar perto do gol.
- [ ] Reduzir custo do bot em celular (menos candidatos/simulações por dificuldade, early-exit, reutilização de estruturas).
- [ ] Adicionar botão/fluxo de "copiar link" também no estado de espera e feedback quando clipboard não estiver disponível.

### P2 — UX mobile / câmera / controles

- [ ] Melhorar layout landscape no celular (HUD mais compacto, áreas de toque maiores, evitar sobreposição com notch/safe-area).
- [ ] Permitir "forçar landscape" com instrução visual e, quando suportado, entrar em fullscreen antes de lock de orientação.
- [ ] Validar arraste dos pinos e petelecos em telas pequenas, toque e diferentes perspectivas.
- [ ] Recuperar o movimento de câmera no eixo Y sem deixar os gols com tamanhos aparentes diferentes.
- [ ] Revisar acessibilidade: foco por teclado, labels/ARIA, contraste, mensagens de estado anunciadas, alternativa textual para o canvas.

### P3 — PWA / distribuição / qualidade

- [ ] Testar em dois dispositivos a sincronização de posições, prontidão, sorteio, turnos, gols, reposição e cronômetro.
- [ ] Verificar desconexões e reconexões durante setup e partida.
- [ ] Testar instalação e funcionamento offline em Android, incluindo o áudio de gol em cache.
- [ ] Melhorar update do service worker (aviso de nova versão, estratégia de cache/versionamento por build).
- [ ] Adicionar suíte automatizada para regras, física e fluxos principais (smoke + simulações determinísticas).
- [ ] Adicionar scripts de qualidade (`lint`, `test`, `check`) e documentar troubleshooting (Tailscale/LAN/firewall/porta).
- [ ] Avaliar empacotamento Android com Capacitor e gerar APK quando a configuração de publicação estiver definida.

## Distribuição / Git

- [x] `origin` configurado: `https://github.com/pedroamkopp/dedobol.git`; branch `main` com tracking.
- [x] Repositório tornado público.
- [x] Convite para `lfkopp` enviado (aguardando aceitação no GitHub).
- [ ] Fazer commit/push das mudanças do modo híbrido e do APK 1.2.
