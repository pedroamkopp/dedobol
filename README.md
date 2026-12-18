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

## APK Android (Capacitor)

O projeto inclui um projeto Android gerado com Capacitor. Estão disponíveis `dedobol-debug.apk` e `dedobol-release.apk` (ambos ignorados pelo Git; o release é assinado com a keystore em `/home/pedro/dedobol-release.jks`).

Para gerar novamente:

```bash
npm install
npx cap sync android
cd android
# JAVA_HOME deve apontar para um JDK 21
./gradlew assembleDebug
# ou, para release assinado:
./gradlew assembleRelease
```

Os APKs ficam em `android/app/build/outputs/apk/debug/app-debug.apk` e `android/app/build/outputs/apk/release/app-release.apk`.

Na aba **MULTIPLAYER** há três formas de conexão:

- **Servidor:** use um IP/domínio e porta do servidor Dedobol (por exemplo `http://100.x.x.x:3000`). O endereço fica salvo no aparelho. Para LAN com HTTP, o APK já permite tráfego cleartext; para publicação, use HTTPS.
- **Perto (BT/Wi‑Fi):** disponível no APK. Usa o Google Nearby Connections (Bluetooth/Wi‑Fi Direct) e não precisa de servidor. Um aparelho cria a sala e o outro entra; o plugin solicita as permissões de Bluetooth/Wi‑Fi no primeiro uso.
- **Manual (net):** disponível no APK e no navegador. O master gera um texto de convite, envia pelo WhatsApp; o slave cola o convite, gera a resposta e devolve; o master cola a resposta. Depois o jogo usa WebRTC DataChannel direto, sem servidor. Em NAT restritivo pode ser necessário um servidor TURN.

O app é travado em landscape e os assets são embarcados, então solo/prática funcionam sem servidor.

## Tecnologias

- **p5.js** — campo em perspectiva, peças elevadas, gols, sombras e brilhos
- **Matter.js** — física rígida 2D (colisões bola/pinos/paredes/gol)
- **Socket.IO** — sinalização WebRTC e fallback de mensagens curtas no modo servidor
- **WebRTC DataChannel** — jogo direto entre aparelhos nos modos manual e servidor
- **Google Nearby Connections** — transporte local por Bluetooth/Wi‑Fi no APK
- **WebRTC DataChannel** — sincronização master/slave em tempo real

O master é a autoridade da física e envia o estado da moeda ao slave a cada 2 frames; o slave interpola e envia seus petelecos de volta.
