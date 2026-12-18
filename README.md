# Dedobol

Jogo de futebol de mesa por peteleco em perspectiva 3D: dois gols opostos, times de pinos e partidas solo ou multiplayer por link (dois dispositivos na mesma Wi-Fi).

## Como rodar

```bash
npm install
npm start
```

Abra `http://localhost:3000` no computador que hospeda o servidor.

Para jogar no celular/tablet na mesma rede, descubra o IP da máquina:

```bash
hostname -I
```

E acesse `http://SEU_IP:3000` nos outros dispositivos.

## Modos

- **Solo**: você contra um bot (fácil / normal / difícil).
- **Prática**: só você, sem adversário.
- **Multiplayer**:
  1. Um dispositivo escolhe **Criar sala (master)** e usa **Copiar link** para compartilhar o endereço com IP, porta e código.
  2. O outro abre o link e clica **Entrar** (slave).
  3. A conexão de jogo é **WebRTC direta** (P2P); o servidor só faz a sinalização. Se a rede bloquear WebRTC, há fallback pelo servidor.

## Regras (aba Regras)

- Cada lado defende um gol e ataca o gol oposto. Na tela de cada jogador, o gol que ele ataca fica à direita; o gol só conta quando a bola passa completamente pela linha dentro da abertura.
- Após a saída do meio, a bola precisa tocar em um pino ou zagueiro antes que um gol seja validado.
- Após um gol, a equipe que sofreu o gol reinicia com a bola no meio-campo, inclusive quando o gol foi contra.
- As bocas dos gols ocupam 20% da largura do campo; a partida alterna os lances quando a bola para.
- O multiplayer espelha o campo para os dois jogadores, e a disposição dos pinos é simétrica.
- Os times são amarelo e vermelho; cada jogador e o indicador de turno mostram a cor do time.
- As formações podem ser escolhidas separadamente por jogador: 2-3-4, 2-4-3, 3-3-3, 3-4-2, 4-3-2, 4-4-2 ou 3-2-4. Antes da moeda, cada jogador pode reposicionar seus pinos arrastando-os até 3 raios da posição inicial. A pequena área fica livre e cada grande área aceita no máximo dois pinos; no multiplayer, a partida começa quando ambos confirmam.
- Objetivo: **3 gols primeiro** ou **pontos em 60/90/120 s**.
- O cronômetro aparece e corre apenas no modo por tempo.
- Petelecos por turno: **1 (alternado)** ou **3 seguidos**.
- Dificuldade do bot.

## Como jogar

Clique na bola, arraste **para trás** e solte para dar o peteleco. O comprimento da seta mostra a força; ela some quando o chute é lançado. A bola gira de acordo com o deslocamento e o efeito do chute. Clique em outra parte do campo para alternar ângulos inclinados nos três eixos. Uma moeda decide quem começa. A restituição aumenta com a força do peteleco; chutar fora do centro aplica efeito lateral e os pinos absorvem parte da energia. O bot testa 11 direções e 4 forças, simulando colisões com os pinos; escolhe a melhor aproximação ao gol e para a busca se encontra uma jogada válida para marcar. Cada peteleco e impacto da bola tem som; gol toca uma reação de torcida de futebol. O áudio “19 Football Crowd - Reaction To Goal” de D.jones é CC0 1.0 (Freesound 528799); o jogo usa um trecho normalizado de até 2 segundos: https://freesound.org/people/D.jones/sounds/528799/. Os lances alternam depois que a bola para; no modo de 3 petelecos, o mesmo lado pode jogar novamente enquanto ainda tiver lances.

## Instalação como PWA

O jogo pode ser instalado como app pelo navegador Android (menu **Instalar app** ou **Adicionar à tela inicial**). O shell e as bibliotecas são armazenados para abrir o modo solo/prática offline depois da primeira visita; multiplayer ainda precisa de conexão com o servidor.

Em desenvolvimento, `http://localhost:3000` é considerado seguro pelo navegador. Para instalar em outros dispositivos, publique por HTTPS. Esta base PWA pode ser empacotada futuramente com Capacitor para gerar um APK; este repositório ainda não inclui projeto Android nem APK.

## Tecnologias

- **p5.js** — campo em perspectiva, peças elevadas, gols, sombras e brilhos
- **Matter.js** — física rígida 2D (colisões bola/pinos/paredes/gol)
- **Socket.IO** — sinalização WebRTC e fallback de mensagens curtas
- **WebRTC DataChannel** — sincronização master/slave em tempo real

O master é a autoridade da física e envia o estado da moeda ao slave a cada 2 frames; o slave interpola e envia seus petelecos de volta.
