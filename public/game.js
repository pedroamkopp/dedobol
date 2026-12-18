/* Dedobol — p5.js (render 2.5D) + Matter.js (física) + Socket.IO (sinalização) + WebRTC (jogo) */
(() => {
  'use strict';

  if (typeof Matter === 'undefined' || typeof io === 'undefined') {
    const el = document.createElement('div');
    el.id = 'fatal';
    el.textContent = 'Não foi possível carregar as bibliotecas do jogo. Verifique sua conexão e recarregue a página.';
    document.body.appendChild(el);
    return;
  }

  const { Engine, World, Bodies, Body, Composite, Events, Vector } = Matter;

  // ---------------------------------------------------------------- constants
  const W = 900, H = 540;              // mesa lógica
  const WALL = 26;
  const COIN_R = 17;
  const PIN_R = 12;
  const MAX_PIN_MOVE = PIN_R * 3;
  const MIN_COIN_RESTITUTION = 0.28;
  const MAX_COIN_RESTITUTION = 0.7;
  const PIN_RESTITUTION = 0.2;
  const FRICTION_AIR = 0.02;
  const MAX_FLICK = 26;
  const GOAL_DEPTH = 54;
  const GOAL_WIDTH = H * 0.2;
  const STEP = 1000 / 60;
  const DEFAULT_FORMATION = '2-3-4';
  const SERVER_URL_KEY = 'dedobol.serverUrl';
  const FORMATIONS = {
    '2-3-4': [2, 3, 4],
    '2-4-3': [2, 4, 3],
    '3-3-3': [3, 3, 3],
    '3-4-2': [3, 4, 2],
    '4-3-2': [4, 3, 2],
    '4-4-2': [4, 4, 2],
    '3-2-4': [3, 2, 4]
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const uid = () => Math.random().toString(36).slice(2, 9);
  const tossCoin = () => {
    const result = new Uint8Array(1);
    if (window.crypto?.getRandomValues) {
      window.crypto.getRandomValues(result);
      return result[0] < 128 ? 'left' : 'right';
    }
    return Math.random() < 0.5 ? 'left' : 'right';
  };

  const config = {
    goalMode: 'goals',   // 'goals' | 'time'
    flicksPerTurn: 1,
    duration: 60,
    botLevel: 'normal',
    formation: DEFAULT_FORMATION
  };

  const state = {
    mode: 'menu',        // menu | solo | practice | online
    role: 'master',      // master | slave
    room: null,
    peer: null,
    channel: null,
    socket: null,
    socketUrl: null,
    transport: 'socket',       // socket | nearby | manual
    nearbyReady: false,
    nearbyWired: false,
    nearbyListeners: [],
    pendingOut: [],
    manualReady: false,
    connected: false,
    running: false,
    over: false,
    score: { left: 0, right: 0 },
    turn: 'left',
    firstTurn: null,
    tossing: false,
    tossShown: false,
    tossId: null,
    remoteFormation: DEFAULT_FORMATION,
    setupPhase: false,
    localReady: false,
    remoteReady: false,
    draggedPin: null,
    dragStartPosition: null,
    rollAngle: 0,
    lastVisualPosition: null,
    placementError: '',
    flickCount: 0,
    waitingForStop: false,
    stoppedFrames: 0,
    shotElapsed: 0,
    pinImpact: false,
    kickoffPending: true,
    timeLeft: 60,
    aiming: false,
    aimStart: null,
    aimNow: null,
    lastShotId: null,
    scoredLock: false,
    particles: [],
    shake: 0,
    message: '',
    soundEnabled: true,
    botThinking: false,
    botAim: null,
    botId: null
  };

  let engine, world, coin, pins = [];
  let lastTick = 0, acc = 0;
  let audioContext = null, audioOutput = null;

  // ---------------------------------------------------------------- physics
  function addFieldColliders(targetWorld) {
    const wallOpts = { isStatic: true, restitution: 0.3, friction: 0.025, label: 'wall' };
    Composite.add(targetWorld, [
      Bodies.rectangle(W / 2, -WALL / 2 + 4, W + WALL * 2, WALL, wallOpts),
      Bodies.rectangle(W / 2, H + WALL / 2 - 4, W + WALL * 2, WALL, wallOpts)
    ]);

    const goalTop = (H - GOAL_WIDTH) / 2;
    const goalBottom = H - goalTop;
    const wallX = -WALL / 2 + 4;
    for (const x of [wallX, W - wallX]) {
      Composite.add(targetWorld, [
        Bodies.rectangle(x, goalTop / 2, WALL, goalTop, wallOpts),
        Bodies.rectangle(x, goalBottom + goalTop / 2, WALL, goalTop, wallOpts)
      ]);
    }

    for (const side of ['left', 'right']) {
      const goalCenterX = side === 'left' ? -GOAL_DEPTH / 2 : W + GOAL_DEPTH / 2;
      const netX = side === 'left' ? -GOAL_DEPTH : W + GOAL_DEPTH;
      const netOpts = { isStatic: true, restitution: 0.2, friction: 0.08, label: `goal-rail-${side}` };
      Composite.add(targetWorld, [
        Bodies.rectangle(goalCenterX, goalTop, GOAL_DEPTH, 8, netOpts),
        Bodies.rectangle(goalCenterX, goalBottom, GOAL_DEPTH, 8, netOpts),
        Bodies.rectangle(netX, H / 2, 8, GOAL_WIDTH, {
          isStatic: true, restitution: 0.14, friction: 0.1, label: `goal-back-${side}`
        })
      ]);
    }
  }

  function buildTable() {
    engine = Engine.create({ positionIterations: 10, velocityIterations: 10 });
    engine.gravity.y = 0; // mesa vista de cima
    world = engine.world;
    pins = [];

    addFieldColliders(world);

    addTeamFormation('left', formationForSide('left'));
    addTeamFormation('right', formationForSide('right'));

    coin = Bodies.circle(W / 2, H / 2, COIN_R, {
      restitution: 0.32,
      friction: 0.012,
      frictionAir: FRICTION_AIR,
      density: 0.004,
      label: 'coin'
    });
    Composite.add(world, coin);

    Events.on(engine, 'collisionStart', onCollision);
  }

  function formationForSide(side) {
    if (state.mode === 'online') {
      const localSide = state.role === 'master' ? 'left' : 'right';
      return side === localSide ? config.formation : state.remoteFormation;
    }
    return config.formation;
  }

  function addTeamFormation(side, formationName) {
    const counts = FORMATIONS[formationName] || FORMATIONS[DEFAULT_FORMATION];
    const team = side === 'left' ? 'yellow' : 'red';
    const direction = side === 'left' ? 1 : -1;
    const lineStartX = side === 'left' ? 85 : W - 85;
    const lineSpacing = 145;

    counts.forEach((count, row) => {
      const x = lineStartX + direction * row * lineSpacing;
      const yPositions = count === 2 ? [0.3, 0.7] :
        count === 3 ? [0.2, 0.5, 0.8] : [0.12, 0.38, 0.62, 0.88];
      for (let i = 0; i < count; i++) {
        const y = H * yPositions[i];
        const stagger = row === 1 ? direction * (i % 2 === 0 ? -20 : 20) : 0;
        const player = Bodies.circle(x + stagger, y, PIN_R, {
          isStatic: true, restitution: PIN_RESTITUTION, friction: 0.04, label: `player-${team}`
        });
        player.homePosition = { x: player.position.x, y: player.position.y };
        pins.push(player);
        Composite.add(world, player);
      }
    });
  }

  function sideBodies(side) {
    const team = side === 'left' ? 'yellow' : 'red';
    return pins.filter((body) => body.label === `player-${team}`);
  }

  function getTeamPositions(side) {
    return sideBodies(side).map((body) => ({ x: body.position.x, y: body.position.y }));
  }

  function areaRect(side, small) {
    const boxWidth = small ? 48 : 132;
    return {
      x: side === 'left' ? 0 : W - boxWidth,
      y: H * (small ? 0.39 : 0.28),
      width: boxWidth,
      height: H * (small ? 0.22 : 0.44)
    };
  }

  function circleIntersectsRect(point, rect) {
    const x = clamp(point.x, rect.x, rect.x + rect.width);
    const y = clamp(point.y, rect.y, rect.y + rect.height);
    return Math.hypot(point.x - x, point.y - y) < PIN_R;
  }

  function teamPlacementError(side, positions) {
    const bodies = sideBodies(side);
    if (positions.length !== bodies.length) return 'Formação inválida.';

    const others = pins.filter((body) => !bodies.includes(body));
    let largeAreaCount = 0;
    for (let i = 0; i < positions.length; i++) {
      const point = positions[i];
      const home = bodies[i].homePosition;
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
        point.x < PIN_R || point.x > W - PIN_R ||
        point.y < PIN_R || point.y > H - PIN_R ||
        Math.hypot(point.x - home.x, point.y - home.y) > MAX_PIN_MOVE + 0.01) {
        return 'Cada pino pode se mover até 3 raios da posição inicial.';
      }
      if (circleIntersectsRect(point, areaRect(side, true))) {
        return 'A pequena área deve ficar livre.';
      }
      if (circleIntersectsRect(point, areaRect(side, false))) largeAreaCount++;
      if (others.some((body) =>
        Math.hypot(point.x - body.position.x, point.y - body.position.y) < PIN_R * 2 + 2
      )) return 'Mantenha espaço entre os pinos.';
      for (let j = 0; j < i; j++) {
        if (Math.hypot(point.x - positions[j].x, point.y - positions[j].y) < PIN_R * 2 + 2) {
          return 'Mantenha espaço entre os pinos.';
        }
      }
    }
    if (largeAreaCount > 2) return 'No máximo dois pinos na grande área.';
    return '';
  }

  function setTeamPositions(side, positions) {
    if (teamPlacementError(side, positions)) return false;
    sideBodies(side).forEach((body, index) => {
      Body.setPosition(body, positions[index]);
    });
    return true;
  }

  function sendTeamPositions(side) {
    send({ type: 'setup-position', side, positions: getTeamPositions(side) });
  }

  function applyRemoteTeamPositions(side, positions) {
    if (!Array.isArray(positions) || teamPlacementError(side, positions)) return false;
    return setTeamPositions(side, positions);
  }

  function replaceTeamFormation(side, formationName) {
    if (!FORMATIONS[formationName]) return;
    const team = side === 'left' ? 'yellow' : 'red';
    for (const player of pins.filter((body) => body.label === `player-${team}`)) {
      Composite.remove(world, player);
    }
    pins = pins.filter((body) => body.label !== `player-${team}`);
    addTeamFormation(side, formationName);
    state.remoteFormation = formationName;
  }

  function resetCoin() {
    Body.setPosition(coin, { x: W / 2, y: H / 2 });
    Body.setVelocity(coin, { x: 0, y: 0 });
    Body.setAngularVelocity(coin, 0);
    Body.setAngle(coin, 0);
    state.rollAngle = 0;
    state.lastVisualPosition = { x: W / 2, y: H / 2 };
    coin.restitution = MIN_COIN_RESTITUTION;
    state.scoredLock = false;
    state.aiming = false;
    state.waitingForStop = false;
    state.stoppedFrames = 0;
    state.shotElapsed = 0;
    state.pinImpact = false;
    state.kickoffPending = true;
  }

  function isGoalFullyEntered(side, position) {
    const goalTop = (H - GOAL_WIDTH) / 2;
    const goalBottom = goalTop + GOAL_WIDTH;
    const insideMouth = position.y - COIN_R >= goalTop &&
      position.y + COIN_R <= goalBottom;
    const beyondGoalLine = side === 'left'
      ? position.x + COIN_R <= 0
      : position.x - COIN_R >= W;
    return insideMouth && beyondGoalLine;
  }

  function enteredGoal(position) {
    if (isGoalFullyEntered('left', position)) return 'left';
    if (isGoalFullyEntered('right', position)) return 'right';
    return null;
  }

  function onCollision(ev) {
    let impact = false;
    for (const pair of ev.pairs) {
      const labels = [pair.bodyA.label, pair.bodyB.label];
      const goal = labels.find((label) => label.startsWith('goal-back-'));
      if (!labels.includes('coin')) continue;

      const hitPlayer = labels.some((label) => label.startsWith('player-'));
      if (hitPlayer) {
        state.kickoffPending = false;
        state.pinImpact = true;
        impact = true;
      }

      if (goal) {
        if (state.scoredLock) continue;
        if (state.kickoffPending) {
          setHint('Toque um pino antes de marcar!');
          impact = true;
        } else if (!isGoalFullyEntered(goal.slice('goal-back-'.length), coin.position)) {
          impact = true;
        }
      } else {
        impact = true;
      }
    }
    if (impact) playSound('hit', Vector.magnitude(coin.velocity));
  }

  function stepPhysics(dtMs) {
    Engine.update(engine, Math.min(dtMs, 40));
    const goalSide = !state.scoredLock && !state.kickoffPending
      ? enteredGoal(coin.position)
      : null;
    if (goalSide) {
      state.scoredLock = true;
      playSound('goal');
      registerGoal(goalSide);
    }

    let v = coin.velocity;
    if (state.pinImpact) {
      v = { x: v.x * 0.86, y: v.y * 0.86 };
      Body.setVelocity(coin, v);
      coin.restitution = Math.max(MIN_COIN_RESTITUTION, coin.restitution * 0.82);
      state.pinImpact = false;
    }
    const speed = Vector.magnitude(v);
    if (speed > 0.3 && Math.abs(coin.angularVelocity) > 0.001) {
      const curve = coin.angularVelocity * 0.003;
      Body.applyForce(coin, coin.position, { x: -v.y * curve, y: v.x * curve });
    }
    Body.setVelocity(coin, { x: v.x * 0.99, y: v.y * 0.99 });
    Body.setAngularVelocity(coin, coin.angularVelocity * 0.992);
  }

  function playSound(kind, intensity = 0) {
    if (!state.soundEnabled) return;
    if (kind === 'goal') {
      const goalAudio = $('#goalAudio');
      if (!goalAudio) {
        console.error('Áudio de gol não encontrado.');
        return;
      }
      goalAudio.pause();
      goalAudio.currentTime = 0;
      goalAudio.play().catch((error) => {
        console.warn('Não foi possível reproduzir o áudio de gol:', error);
      });
      return;
    }

    const AudioContextType = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextType) return;
    if (!audioContext) {
      audioContext = new AudioContextType();
      audioOutput = audioContext.createDynamicsCompressor();
      audioOutput.threshold.setValueAtTime(-12, audioContext.currentTime);
      audioOutput.ratio.setValueAtTime(5, audioContext.currentTime);
      audioOutput.attack.setValueAtTime(0.004, audioContext.currentTime);
      audioOutput.release.setValueAtTime(0.24, audioContext.currentTime);
      audioOutput.connect(audioContext.destination);
    }
    if (audioContext.state === 'suspended') {
      audioContext.resume().catch((error) => console.warn('Não foi possível ativar o áudio:', error));
    }
    const now = audioContext.currentTime;
    const profiles = {
      kick: [{ from: 150, to: 62, duration: 0.16, volume: 0.12, type: 'triangle' }],
      hit: [{
        from: 230, to: 75, duration: 0.09,
        volume: 0.04 + clamp(intensity / MAX_FLICK, 0, 1) * 0.05,
        type: 'triangle'
      }, {
        from: 105, to: 48, duration: 0.12,
        volume: 0.025 + clamp(intensity / MAX_FLICK, 0, 1) * 0.035,
        type: 'sine',
        delay: 0.005
      }],
      start: [
        { from: 440, to: 660, duration: 0.16, volume: 0.035, type: 'triangle' },
        { from: 660, to: 880, duration: 0.18, volume: 0.04, type: 'triangle', delay: 0.12 }
      ]
    };
    const tones = profiles[kind] || profiles.hit;
    for (const tone of tones) {
      const start = now + (tone.delay || 0);
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = tone.type;
      oscillator.frequency.setValueAtTime(tone.from, start);
      oscillator.frequency.exponentialRampToValueAtTime(tone.to, start + tone.duration);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(tone.volume, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + tone.duration);
      oscillator.connect(gain);
      gain.connect(audioOutput);
      oscillator.start(start);
      oscillator.stop(start + tone.duration);
    }
  }

  function updateSoundButtons() {
    const enabled = state.soundEnabled;
    $('#soundHudBtn').textContent = enabled ? '🔊' : '🔇';
    $('#soundHudBtn').setAttribute('aria-label', enabled ? 'Desativar som' : 'Ativar som');
    $('#soundMenuBtn').textContent = enabled ? '🔊 Som ligado' : '🔇 Som desligado';
    $('#soundMenuBtn').setAttribute('aria-label', enabled ? 'Desativar som' : 'Ativar som');
    $('#soundHudBtn').setAttribute('aria-pressed', String(enabled));
    $('#soundMenuBtn').setAttribute('aria-pressed', String(enabled));
  }

  // ---------------------------------------------------------------- game flow
  async function tryLockLandscape() {
    try {
      if (screen.orientation?.lock) await screen.orientation.lock('landscape');
    } catch (error) {
      // Best-effort only: browsers often require fullscreen/installed PWA.
    }
  }

  function randomizeTeamPositions(side, maxAttempts = 250) {
    const bodies = sideBodies(side);
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const positions = bodies.map((body) => {
        const home = body.homePosition;
        for (let t = 0; t < 40; t++) {
          const ang = rnd(0, Math.PI * 2);
          const dist = rnd(0, MAX_PIN_MOVE);
          const p = {
            x: clamp(home.x + Math.cos(ang) * dist, PIN_R, W - PIN_R),
            y: clamp(home.y + Math.sin(ang) * dist, PIN_R, H - PIN_R)
          };
          if (Math.hypot(p.x - home.x, p.y - home.y) <= MAX_PIN_MOVE) return p;
        }
        return { x: home.x, y: home.y };
      });
      if (!teamPlacementError(side, positions)) {
        setTeamPositions(side, positions);
        return true;
      }
    }
    return false;
  }

  function startMatch(mode, role = 'master', room = null) {
    config.goalMode = $('#goalMode').value;
    config.flicksPerTurn = Number($('#flicksPerTurn').value);
    config.duration = Number($('#duration').value);
    config.botLevel = $('#botLevel').value;
    config.formation = FORMATIONS[$('#formation').value] ? $('#formation').value : DEFAULT_FORMATION;

    state.mode = mode;
    state.role = role;
    state.room = room;
    state.setupPhase = true;
    state.localReady = false;
    state.remoteReady = mode !== 'online';
    state.draggedPin = null;
    state.placementError = '';
    state.score = { left: 0, right: 0 };
    state.firstTurn = null;
    state.turn = 'left';
    state.tossing = false;
    state.tossShown = false;
    state.tossId = uid();
    state.flickCount = 0;
    state.waitingForStop = false;
    state.stoppedFrames = 0;
    state.shotElapsed = 0;
    state.timeLeft = config.duration;
    state.over = false;
    state.running = true;
    state.message = '';
    state.particles = [];
    state.botThinking = false;
    state.botAim = null;
    state.botId = null;

    tryLockLandscape();
    buildTable();
    resetCoin();
    randomizeTeamPositions(mySide());
    if (state.mode !== 'online') {
      const other = mySide() === 'left' ? 'right' : 'left';
      randomizeTeamPositions(other);
    }
    $('#menu').classList.add('hidden');
    $('#over').classList.add('hidden');
    $('#goalFlash').classList.add('hidden');
    $('#hud').classList.remove('hidden');
    $('#hint').classList.remove('hidden');
    $('#setupPanel').classList.add('hidden');
    $('#shareHudBtn').classList.toggle('hidden',
      mode !== 'online' || role !== 'master' || !$('#linkInput').value);
    $('#coinToss').classList.add('hidden');
    setHint(mode === 'online' ? 'Posições sorteadas. Aguardando adversário…' : 'Posições sorteadas. Bom jogo!');
    updateHUD();
    if (mode === 'online' && role === 'master') send({ type: 'config', config });
    if (mode === 'online' && role === 'slave') send({ type: 'formation', formation: config.formation });
    if (mode === 'online') sendTeamPositions(mySide());
    // Auto-ready (positions are randomized automatically).
    state.localReady = true;
    if (mode === 'online') {
      send({ type: 'setup-ready', side: mySide() });
      setHint(state.remoteReady ? 'Preparando partida…' : 'Posições sorteadas. Aguardando adversário…');
    }
    beginMatch();
    lastTick = performance.now();
  }

  function setSetupStatus(message) {
    $('#setupStatus').textContent = message;
  }

  function beginMatch() {
    if (!state.setupPhase || !state.localReady ||
      (state.mode === 'online' && !state.remoteReady)) return;
    state.setupPhase = false;
    state.tossing = false;
    state.firstTurn = state.mode === 'practice' ? 'left' :
      state.mode === 'online' && state.role === 'slave' ? null :
        tossCoin();
    state.turn = state.firstTurn || 'left';
    state.tossShown = state.mode === 'practice';
    state.tossId = uid();
    state.flickCount = 0;
    state.waitingForStop = false;
    state.stoppedFrames = 0;
    state.shotElapsed = 0;
    state.timeLeft = config.duration;
    $('#setupPanel').classList.add('hidden');
    $('#hint').classList.remove('hidden');
    setHint('Clique/toque em qualquer lugar e arraste para definir direção e força do peteleco.');
    playSound('start');
    if (state.firstTurn && state.mode !== 'practice') showCoinToss(state.firstTurn);
    updateHUD();
    lastTick = performance.now();
  }

  function registerGoal(goalSide) {
    const scorer = goalSide === 'left' ? 'right' : 'left';
    state.score[scorer] += 1;
    state.shake = 16;
    burst(goalSide === 'left' ? 18 : W - 18, H / 2, '#f4c950', 34);
    state.message = scorer === mySide() ? 'GOL! ✔' : 'GOL DO ADVERSÁRIO';
    setHint(state.message);
    showGoalAnimation(state.message);
    updateHUD();

    if (state.mode === 'online' && state.role === 'master') {
      send({ type: 'goal', scorer, goalSide, turn: goalSide, score: state.score });
    }

    const target = config.goalMode === 'goals' ? 3 : Infinity;
    if (state.score[scorer] >= target) {
      finish();
      return;
    }
    if (state.mode !== 'practice') state.turn = goalSide;
    updateHUD();
    setTimeout(() => {
      if (state.over) return;
      resetCoin();
      nextTurn(goalSide);
    }, 850);
  }

  function nextTurn(restartSide = null) {
    state.flickCount = 0;
    const prevTurn = state.turn;
    if (state.mode !== 'practice') {
      state.turn = restartSide || (state.turn === 'left' ? 'right' : 'left');
    }
    updateHUD();
    if (state.turn !== prevTurn && state.turn === mySide() && !state.over) showTurnNotice();
    maybeBot();
  }

  function finish() {
    state.over = true;
    state.running = false;
    const ownScore = state.score[mySide()];
    const opponentScore = state.score[mySide() === 'left' ? 'right' : 'left'];
    const won = ownScore > opponentScore;
    const tie = ownScore === opponentScore;
    $('#overTitle').textContent = tie ? 'Empate!' : won ? 'Você ganhou! 🏆' : 'Você perdeu';
    $('#overScore').textContent = `${ownScore} × ${opponentScore}`;
    $('#over').classList.remove('hidden');
    if (state.mode === 'online' && state.role === 'master') {
      send({ type: 'end', score: state.score });
    }
  }

  function updateHUD() {
    $('#modeTag').textContent = state.mode === 'online'
      ? (state.role === 'master' ? 'MASTER' : 'SLAVE')
      : state.mode === 'solo' ? 'SOLO' : 'PRÁTICA';
    $('#codeTag').textContent = state.room ? `SALA ${state.room}` : '';
    const ownScore = state.score[mySide()];
    const opponentScore = state.score[mySide() === 'left' ? 'right' : 'left'];
    $('#dotsLeft').innerHTML = dots(ownScore);
    $('#dotsRight').innerHTML = dots(opponentScore);
    $('#scoreValueLeft').textContent = ownScore;
    $('#scoreValueRight').textContent = opponentScore;
    const ownTeam = mySide() === 'left' ? 'yellow' : 'red';
    const opponentTeam = ownTeam === 'yellow' ? 'red' : 'yellow';
    $('#scoreNameLeft').textContent = ownTeam === 'yellow' ? 'AMARELO · VOCÊ' : 'VERMELHO · VOCÊ';
    $('#scoreNameRight').textContent = opponentTeam === 'yellow' ? 'AMARELO · ADV.' : 'VERMELHO · ADV.';
    $('#scoreLeft').classList.toggle('team-yellow', ownTeam === 'yellow');
    $('#scoreLeft').classList.toggle('team-red', ownTeam === 'red');
    $('#scoreRight').classList.toggle('team-yellow', opponentTeam === 'yellow');
    $('#scoreRight').classList.toggle('team-red', opponentTeam === 'red');

    const myTurn = state.turn === mySide();
    const activeTeam = state.turn === 'left' ? 'yellow' : 'red';
    const tag = $('#turnTag');
    const teamLabel = activeTeam === 'yellow' ? 'AMARELO' : 'VERMELHO';
    tag.textContent = state.setupPhase ? 'PREPARANDO…' : state.over ? 'FIM' :
      state.botThinking ? `PENSANDO · ${teamLabel}` :
      `${myTurn ? 'SUA VEZ' : state.mode === 'solo' ? 'BOT' : 'ADV.'} · ${teamLabel}`;
    tag.classList.toggle('wait', !myTurn);
    tag.classList.toggle('team-yellow', activeTeam === 'yellow');
    tag.classList.toggle('team-red', activeTeam === 'red');

    const secs = Math.max(0, Math.ceil(state.timeLeft));
    $('#timer').classList.toggle('hidden', config.goalMode !== 'time');
    $('#timer').textContent = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
    $('#timer').classList.toggle('urgent', secs <= 10 && config.goalMode === 'time');
  }

  function dots(n) {
    const total = config.goalMode === 'goals' ? 3 : Math.max(n, 1);
    let out = '';
    for (let i = 0; i < total; i++) out += `<span class="dot ${i < n ? 'on' : ''}"></span>`;
    return out;
  }

  function setHint(txt) { $('#hint').textContent = txt; }

  function showGoalAnimation(message) {
    const flash = $('#goalFlash');
    $('#goalFlashMessage').textContent = message;
    flash.classList.remove('hidden', 'show');
    void flash.offsetWidth;
    flash.classList.add('show');
    setTimeout(() => flash.classList.add('hidden'), 1350);
  }

  function showCoinToss(firstTurn) {
    state.tossing = true;
    state.tossShown = true;
    state.tossId = uid();
    const toss = $('#coinToss');
    toss.querySelector('.coin-toss-coin').dataset.result =
      firstTurn === 'left' ? 'cara' : 'coroa';
    $('#coinTossResult').textContent = `${firstTurn === 'left' ? 'AMARELO' : 'VERMELHO'} começa`;
    toss.classList.remove('hidden', 'flip');
    void toss.offsetWidth;
    toss.classList.add('flip');
    const tossId = state.tossId;
    setTimeout(() => {
      if (state.tossId !== tossId) return;
      toss.classList.add('hidden');
      state.tossing = false;
      updateHUD();
      maybeBot();
    }, 1600);
  }

  function burst(x, y, color, count = 18) {
    for (let i = 0; i < count; i++) {
      state.particles.push({
        x, y, vx: rnd(-6, 6), vy: rnd(-6, 6), life: 1, color, r: rnd(2, 5)
      });
    }
  }

  // ---------------------------------------------------------------- input
  function pointerPos(e) {
    const p = e.touches ? e.touches[0] : e;
    const canvas = $('canvas');
    const style = getComputedStyle(canvas);
    const [originX, originY] = style.transformOrigin
      .split(' ')
      .map((value) => Number.parseFloat(value));
    const pivotX = canvas.offsetLeft + originX;
    const pivotY = canvas.offsetTop + originY;
    const matrix = style.transform === 'none' ? new DOMMatrix() : new DOMMatrix(style.transform);
    const transformed = new DOMPoint(p.clientX - pivotX, p.clientY - pivotY)
      .matrixTransform(matrix.inverse());
    let canvasX = transformed.x / transformed.w + originX;
    let canvasY = transformed.y / transformed.w + originY;

    const view = tableTransform();
    if (view.portrait) {
      // Invert draw() portrait rotation: translate(width/2,height/2) rotate(90deg) translate(-availW/2,-availH/2)
      const dx = canvasX - width / 2;
      const dy = canvasY - height / 2;
      // inverse of rotate(90deg): (x,y) -> (y, -x)
      const rx = dy;
      const ry = -dx;
      canvasX = rx + view.availW / 2;
      canvasY = ry + view.availH / 2;
    }

    const fieldX = (canvasX - view.ox) / view.s;
    const fieldY = (canvasY - view.oy) / view.s;
    return {
      x: state.mode === 'online' && state.role === 'slave' ? W - fieldX : fieldX,
      y: fieldY
    };
  }

  function mySide() {
    return state.mode === 'online' ? (state.role === 'master' ? 'left' : 'right') : 'left';
  }

  function canFlick() {
    if (!state.running || state.setupPhase || state.over || state.tossing) return false;
    if (state.waitingForStop || state.scoredLock) return false;
    if (state.turn !== mySide()) return false;
    if (config.flicksPerTurn === 1 && state.flickCount >= 1) return false;
    if (config.flicksPerTurn === 3 && state.flickCount >= 3) return false;
    return true;
  }

  function pointerDown(e) {
    if (!state.running || state.over) return;
    const p = pointerPos(e);
    const insideField = p.x >= -GOAL_DEPTH && p.x <= W + GOAL_DEPTH && p.y >= -20 && p.y <= H + 20;
    if (state.setupPhase) {
      // setup is automatic/random now; ignore drags.
      e.preventDefault();
      return;
    }
    if (!insideField) return;
    if (!canFlick()) return;
    state.aiming = true;
    state.aimStart = p;
    state.aimNow = p;
    e.preventDefault();
  }

  function pointerMove(e) {
    if (state.draggedPin) {
      const pointer = pointerPos(e);
      const home = state.draggedPin.homePosition;
      const dx = pointer.x - home.x;
      const dy = pointer.y - home.y;
      const distance = Math.hypot(dx, dy);
      const scale = distance > MAX_PIN_MOVE ? MAX_PIN_MOVE / distance : 1;
      const position = { x: home.x + dx * scale, y: home.y + dy * scale };
      const positions = getTeamPositions(mySide());
      positions[sideBodies(mySide()).indexOf(state.draggedPin)] = position;
      state.placementError = teamPlacementError(mySide(), positions);
      if (!state.placementError) Body.setPosition(state.draggedPin, position);
      setSetupStatus(state.placementError || 'Solte o pino para confirmar a posição.');
      e.preventDefault();
      return;
    }
    if (!state.aiming) return;
    state.aimNow = pointerPos(e);
    e.preventDefault();
  }

  function pointerUp(e) {
    if (state.draggedPin) {
      const moved = Math.hypot(
        state.draggedPin.position.x - state.dragStartPosition.x,
        state.draggedPin.position.y - state.dragStartPosition.y
      ) > 0.5;
      state.draggedPin = null;
      state.dragStartPosition = null;
      if (moved) sendTeamPositions(mySide());
      setSetupStatus(state.placementError || 'Arraste outros pinos ou confirme para começar.');
      state.placementError = '';
      e.preventDefault();
      return;
    }
    if (!state.aiming) return;
    state.aiming = false;
    const start = state.aimStart, end = state.aimNow || state.aimStart;
    const pull = Vector.sub(start, end);       // arrastou para trás -> empurra para frente
    const dist = Vector.magnitude(pull);
    if (dist < 8) { setHint('Peteleco muito fraco.'); return; }

    const power = Math.min(dist / 90, 1) * MAX_FLICK;
    const vel = Vector.mult(Vector.normalise(pull), power);
    const offset = Vector.sub(start, coin.position);
    const spin = clamp((offset.x * vel.y - offset.y * vel.x) / (COIN_R * MAX_FLICK), -1, 1) * 0.22;
    shoot(vel, mySide(), spin);
    e.preventDefault();
  }

  function applyShot(vel, by = 'left', spin = 0) {
    Body.setVelocity(coin, { x: vel.x, y: vel.y });
    const strength = clamp(Vector.magnitude(vel) / MAX_FLICK, 0, 1);
    coin.restitution = MIN_COIN_RESTITUTION + strength * (MAX_COIN_RESTITUTION - MIN_COIN_RESTITUTION);
    Body.setAngularVelocity(coin, spin);
    state.flickCount += 1;
    state.waitingForStop = true;
    state.stoppedFrames = 0;
    state.shotElapsed = 0;
    state.shake = 5;
    playSound('kick');
    burst(coin.position.x, coin.position.y, '#ffffff', 8);
    setHint('');
    updateHUD();
  }

  function shoot(vel, by = mySide(), spin = 0) {
    applyShot(vel, by, spin);
    if (state.mode === 'online') {
      // o slave envia o lance ao master, que é a autoridade da física
      send({
        type: 'shot',
        shot: { id: uid(), vx: +vel.x.toFixed(4), vy: +vel.y.toFixed(4), spin: +spin.toFixed(4), by }
      });
    }
  }

  // ---------------------------------------------------------------- bot
  function maybeBot() {
    if (!state.running || state.mode !== 'solo' || state.turn !== 'right' || state.botThinking || state.over) return;
    state.botThinking = true;
    state.botAim = botShot();
    state.botId = uid();
    updateHUD();
    const delay = config.botLevel === 'easy' ? 2000 : config.botLevel === 'normal' ? 1800 : 1500;
    const botId = state.botId;
    setTimeout(() => {
      if (state.botId !== botId) return;
      state.botId = null;
      if (!state.running || state.over || state.turn !== 'right') {
        state.botThinking = false;
        state.botAim = null;
        updateHUD();
        return;
      }
      const vel = state.botAim;
      state.botThinking = false;
      state.botAim = null;
      shoot(vel, 'right');
      updateHUD();
    }, delay);
  }

  function botShot() {
    const goal = { x: -GOAL_DEPTH, y: H / 2 };
    const baseAngle = Math.atan2(goal.y - coin.position.y, goal.x - coin.position.x);
    const spread = config.botLevel === 'easy' ? 0.62 : config.botLevel === 'hard' ? 0.3 : 0.45;
    const maxPower = config.botLevel === 'easy' ? 18 : config.botLevel === 'hard' ? 24 : 21;
    const powerLevels = [0.55, 0.7, 0.85, 1];
    const angleOffsets = [0];
    for (let step = 1; step <= 5; step++) {
      const offset = spread * step / 5;
      angleOffsets.push(-offset, offset);
    }

    let bestShot = { x: Math.cos(baseAngle) * maxPower, y: Math.sin(baseAngle) * maxPower };
    let bestScore = Infinity;
    for (const offset of angleOffsets) {
      const angle = baseAngle + offset;
      for (const level of powerLevels) {
        const power = maxPower * level;
        const shot = { x: Math.cos(angle) * power, y: Math.sin(angle) * power };
        const result = simulateBotShot(shot);
        if (result.goal) return shot;
        const kickoffPenalty = state.kickoffPending && !result.touchedPlayer ? W + H : 0;
        const score = result.distance + kickoffPenalty;
        if (score < bestScore) {
          bestScore = score;
          bestShot = shot;
        }
      }
    }
    return bestShot;
  }

  function simulateBotShot(shot) {
    const simulation = Engine.create({ positionIterations: 8, velocityIterations: 8 });
    simulation.gravity.y = 0;
    const simulationWorld = simulation.world;
    addFieldColliders(simulationWorld);
    for (const pin of pins) {
      Composite.add(simulationWorld, Bodies.circle(pin.position.x, pin.position.y, PIN_R, {
        isStatic: true, restitution: PIN_RESTITUTION, friction: 0.04, label: pin.label
      }));
    }

    const strength = clamp(Vector.magnitude(shot) / MAX_FLICK, 0, 1);
    const simulationCoin = Bodies.circle(coin.position.x, coin.position.y, COIN_R, {
      restitution: MIN_COIN_RESTITUTION + strength * (MAX_COIN_RESTITUTION - MIN_COIN_RESTITUTION),
      friction: 0.012,
      frictionAir: FRICTION_AIR,
      density: 0.004,
      label: 'coin'
    });
    Body.setVelocity(simulationCoin, shot);
    Composite.add(simulationWorld, simulationCoin);

    let touchedPlayer = false;
    let pinImpact = false;
    let goalScored = false;
    Events.on(simulation, 'collisionStart', ({ pairs }) => {
      if (pairs.some((pair) =>
        (pair.bodyA.label === 'coin' && pair.bodyB.label.startsWith('player-')) ||
        (pair.bodyB.label === 'coin' && pair.bodyA.label.startsWith('player-'))
      )) {
        touchedPlayer = true;
        pinImpact = true;
      }
    });

    let stoppedFrames = 0;
    for (let frame = 0; frame < 270 && !goalScored; frame++) {
      Engine.update(simulation, STEP);
      if (touchedPlayer && isGoalFullyEntered('left', simulationCoin.position)) {
        goalScored = true;
        break;
      }
      let velocity = simulationCoin.velocity;
      if (pinImpact) {
        velocity = { x: velocity.x * 0.86, y: velocity.y * 0.86 };
        Body.setVelocity(simulationCoin, velocity);
        simulationCoin.restitution = Math.max(MIN_COIN_RESTITUTION, simulationCoin.restitution * 0.82);
        pinImpact = false;
      }
      Body.setVelocity(simulationCoin, { x: velocity.x * 0.99, y: velocity.y * 0.99 });
      stoppedFrames = Vector.magnitude(velocity) < 0.65 ? stoppedFrames + 1 : 0;
      if (stoppedFrames >= 15) break;
    }

    const goalTop = (H - GOAL_WIDTH) / 2 + COIN_R;
    const goalBottom = H - goalTop;
    const closestGoalY = clamp(simulationCoin.position.y, goalTop, goalBottom);
    return {
      goal: goalScored,
      touchedPlayer,
      distance: Math.hypot(
        simulationCoin.position.x + GOAL_DEPTH,
        simulationCoin.position.y - closestGoalY
      )
    };
  }

  // ---------------------------------------------------------------- render p5
  let cnv;
  function setup() {
    cnv = createCanvas(windowWidth, windowHeight);
    cnv.parent('app');
    cnv.elt.id = 'game';
    cnv.elt.style.position = 'absolute';
    cnv.elt.style.inset = '0';
    cnv.elt.style.zIndex = '0';
    pixelDensity(Math.min(window.devicePixelRatio || 1, 2));
    noStroke();
    buildTable();
    bindPointer();
  }

  function bindPointer() {
    const el = cnv.elt;
    el.addEventListener('pointerdown', (event) => {
      el.setPointerCapture(event.pointerId);
      pointerDown(event);
    });
    window.addEventListener('pointermove', pointerMove);
    window.addEventListener('pointerup', pointerUp);
  }

  function windowResized() { resizeCanvas(windowWidth, windowHeight); }

  function draw() {
    background('#07120f');
    const now = performance.now();
    const elapsed = Math.max(0, now - lastTick);
    const dt = Math.min(elapsed, 60);
    lastTick = now;

    if (state.running && !state.over && !state.setupPhase) {
      const authoritative = state.mode !== 'online' || state.role === 'master';
      if (authoritative) {
        acc += dt;
        while (acc >= STEP) { stepPhysics(STEP); acc -= STEP; }
        if (state.mode === 'online' && frameCount % 2 === 0) sendState();
        if (state.waitingForStop && !state.scoredLock) {
          state.shotElapsed += dt;
          const speed = Vector.magnitude(coin.velocity);
          state.stoppedFrames = speed < 0.65 ? state.stoppedFrames + 1 : 0;
          if (state.stoppedFrames >= 15 || state.shotElapsed >= 4500) {
            Body.setVelocity(coin, { x: 0, y: 0 });
            Body.setAngularVelocity(coin, 0);
            state.waitingForStop = false;
            state.stoppedFrames = 0;
            state.shotElapsed = 0;
            if (config.flicksPerTurn === 1 || state.flickCount >= 3) nextTurn();
            else {
              setHint(state.turn === mySide() ? 'A bola parou. Você ainda tem lance.' : 'A bola parou.');
              maybeBot();
            }
          }
        }
      } else {
        // slave interpola o estado recebido via WebRTC
        interpolateSlave();
      }

      if (config.goalMode === 'time' &&
        (state.mode !== 'online' || state.role === 'master')) {
        state.timeLeft -= elapsed / 1000;
        if (state.timeLeft <= 0) { state.timeLeft = 0; finish(); }
        updateHUD();
      }
    }

    const view = tableTransform();
    push();
    if (view.portrait) {
      // Rotate the field to landscape on portrait phones without relying on device orientation lock.
      translate(width / 2, height / 2);
      rotate(HALF_PI);
      translate(-view.availW / 2, -view.availH / 2);
    }
    translate(view.ox, view.oy);
    scale(view.s);
    if (state.mode === 'online' && state.role === 'slave') {
      translate(W, 0);
      scale(-1, 1);
    }
    if (state.shake > 0) {
      translate(rnd(-state.shake, state.shake) / view.s, rnd(-state.shake, state.shake) / view.s);
      state.shake *= 0.86;
      if (state.shake < 0.3) state.shake = 0;
    }

    drawTable(view);
    drawPlacementGuides();
    drawPins();
    drawGoal('left');
    drawGoal('right');
    drawBall();
    drawAim();
    drawParticles();
    pop();
  }

  function tableTransform() {
    const portrait = width < height;
    const availW = portrait ? height : width;
    const availH = portrait ? width : height;
    const marginX = portrait ? 10 : 28;
    const marginY = portrait ? 8 : 20;
    const hudReserve = portrait ? 40 : 72;
    const s = Math.min((availW - marginX * 2) / (W + GOAL_DEPTH * 2), (availH - marginY * 2 - hudReserve) / H);
    return {
      s,
      ox: (availW - W * s) / 2,
      oy: (availH - H * s) / 2 + (portrait ? 8 : 24),
      portrait,
      availW,
      availH
    };
  }

  function showTurnNotice() {
    if (state.tossing || state.over || !state.running) return;
    const el = $('#turnNotice');
    if (!el) return;
    el.classList.remove('hidden', 'show');
    void el.offsetWidth;
    el.classList.add('show');
    setTimeout(() => { el.classList.add('hidden'); el.classList.remove('show'); }, 1150);
  }

  function drawTable(view) {
    // 2.5D: moldura com "altura" e sombra projetada
    noStroke();
    fill(0, 0, 0, 150);
    rect(-12, 18, W + 24, H + 24, 34);          // sombra da mesa
    fill('#07291f');
    rect(-10, -10, W + 20, H + 20, 30);          // lateral
    fill('#0d3b2e');
    rect(0, 0, W, H, 22);                        // feltro

    // textura de feltro + linhas (sem depender de imagens)
    drawingContext.save();
    drawingContext.beginPath();
    drawingContext.roundRect(0, 0, W, H, 22);
    drawingContext.clip();
    for (let x = 8; x < W; x += 18) {
      for (let y = 8; y < H; y += 18) {
        const grain = Math.abs(Math.sin(x * 12.9898 + y * 78.233));
        const offset = Math.abs(Math.sin(x * 39.346 + y * 11.135));
        fill(255, 255, 255, 2 + grain * 5);
        circle(x + grain * 6, y + offset * 6, 0.6 + offset * 1.2);
      }
    }
    stroke(255, 255, 255, 16);
    strokeWeight(1.5);
    line(W / 2, 0, W / 2, H);
    circle(W / 2, H / 2, 120);
    rect(0, H * 0.28, 132, H * 0.44);
    rect(W - 132, H * 0.28, 132, H * 0.44);
    rect(0, H * 0.39, 48, H * 0.22);
    rect(W - 48, H * 0.39, 48, H * 0.22);
    noStroke();
    drawingContext.restore();

    // borda interna
    noFill();
    stroke(255, 255, 255, 28);
    strokeWeight(3);
    rect(4, 4, W - 8, H - 8, 18);
    noStroke();
  }

  function drawPlacementGuides() {
    if (!state.setupPhase) return;
    for (const side of ['left', 'right']) {
      const small = areaRect(side, true);
      fill(239, 91, 91, 28);
      rect(small.x, small.y, small.width, small.height);
      const large = areaRect(side, false);
      noFill();
      stroke(244, 201, 80, 85);
      strokeWeight(2);
      rect(large.x, large.y, large.width, large.height);
    }

    noFill();
    stroke(244, 201, 80, 135);
    strokeWeight(2);
    for (const pin of sideBodies(mySide())) {
      circle(pin.homePosition.x, pin.homePosition.y, MAX_PIN_MOVE * 2);
    }
    noStroke();
  }

  function drawPins() {
    for (const pin of pins) {
      const { x, y } = pin.position;
      const radius = PIN_R;
      const yellow = pin.label.endsWith('yellow');
      const teamColors = yellow
        ? ['#fff0a0', '#f0bd32', '#996414']
        : ['#ffc0b7', '#d94545', '#84252a'];
      if (pin === state.draggedPin) {
        fill(244, 201, 80, 80);
        circle(x, y, radius * 3.8);
      }
      fill(0, 0, 0, 110);
      circle(x + 3, y + 7, radius * 2 + 8);         // sombra
      fill(yellow ? '#805718' : '#7b2629');
      circle(x, y + 4, radius * 2 + 6);             // base
      const discGradient = drawingContext.createRadialGradient(
        x - radius * 0.38, y - radius * 0.42, radius * 0.05, x, y, radius
      );
      discGradient.addColorStop(0, teamColors[0]);
      discGradient.addColorStop(0.66, teamColors[1]);
      discGradient.addColorStop(1, teamColors[2]);
      drawingContext.save();
      drawingContext.fillStyle = discGradient;
      drawingContext.beginPath();
      drawingContext.arc(x, y, radius, 0, Math.PI * 2);
      drawingContext.fill();
      drawingContext.restore();
      fill(yellow ? '#fff0a0' : '#ffb2a8');
      circle(x - 3, y - 4, radius * 0.8);            // brilho
      fill(yellow ? '#b8862a' : '#a83237');
      arc(x, y, radius * 2, radius * 2, 0.15, PI - 0.15);
    }
  }

  function drawGoal(side) {
    const left = side === 'left';
    const mouthX = left ? 0 : W;
    const backX = left ? -GOAL_DEPTH : W + GOAL_DEPTH;
    const goalLeft = Math.min(mouthX, backX);
    const goalTop = (H - GOAL_WIDTH) / 2;
    noStroke();
    fill(0, 0, 0, 150);
    rect(goalLeft - 4, goalTop - 3, GOAL_DEPTH + 8, GOAL_WIDTH + 6, 11);
    fill('#062219');
    rect(goalLeft, goalTop, GOAL_DEPTH, GOAL_WIDTH, 8);
    fill('#0d4935');
    rect(goalLeft + 5, goalTop + 5, GOAL_DEPTH - 10, GOAL_WIDTH - 10, 5);
    stroke(211, 235, 220, 100);
    strokeWeight(1.5);
    for (let offset = 10; offset < GOAL_DEPTH; offset += 12) {
      const x = left ? backX + offset : backX - offset;
      line(x, goalTop + 5, x, goalTop + GOAL_WIDTH - 5);
    }
    for (let y = goalTop + 14; y < goalTop + GOAL_WIDTH; y += 14) {
      line(goalLeft + 4, y, goalLeft + GOAL_DEPTH - 4, y);
    }
    stroke(255, 237, 193, 230);
    strokeWeight(5);
    line(mouthX, goalTop, mouthX, goalTop + GOAL_WIDTH);
    line(backX, goalTop, mouthX, goalTop);
    line(backX, goalTop + GOAL_WIDTH, mouthX, goalTop + GOAL_WIDTH);
    line(backX, goalTop, backX, goalTop + GOAL_WIDTH);
    noStroke();
    fill('#fff2c9');
    circle(mouthX, goalTop, 8);
    circle(mouthX, goalTop + GOAL_WIDTH, 8);
    circle(backX, goalTop, 6);
    circle(backX, goalTop + GOAL_WIDTH, 6);
    noStroke();
    fill(244, 201, 80, 200);
    textAlign(CENTER, CENTER);
    textSize(11);
    const attackingGoal = mySide() === 'left' ? 'right' : 'left';
    const label = side === attackingGoal ? 'GOL ADVERSÁRIO' : 'SEU GOL';
    push();
    translate(left ? 82 : W - 82, goalTop - 12);
    if (state.mode === 'online' && state.role === 'slave') scale(-1, 1);
    text(label, 0, 0);
    pop();
  }

  function drawAim() {
    if (state.aiming && state.aimStart && state.aimNow) {
      const pull = Vector.sub(state.aimStart, state.aimNow);
      const len = Vector.magnitude(pull);
      if (len < 2) return;
      drawFlickIndicator(pull, Math.min(len / 90, 1), false);
    } else if (state.botThinking && state.botAim) {
      drawFlickIndicator(state.botAim, Vector.magnitude(state.botAim) / MAX_FLICK, true);
    }
  }

  function drawFlickIndicator(vector, power, bot) {
    const dir = Vector.normalise(vector);
    const length = COIN_R + 34 + clamp(power, 0, 1) * 112;
    const x = coin.position.x, y = coin.position.y;
    const tipX = x + dir.x * length, tipY = y + dir.y * length;
    const tone = bot ? color(255, 139, 77, 230) : color(244, 201, 80, 240);

    stroke(tone);
    strokeWeight(5);
    line(x - dir.x * 5, y - dir.y * 5, tipX, tipY);
    const angle = Math.atan2(dir.y, dir.x);
    line(tipX, tipY, tipX - Math.cos(angle - 0.55) * 13, tipY - Math.sin(angle - 0.55) * 13);
    line(tipX, tipY, tipX - Math.cos(angle + 0.55) * 13, tipY - Math.sin(angle + 0.55) * 13);
    noStroke();

  }

  function drawBall() {
    const { x, y } = coin.position;
    if (state.lastVisualPosition) {
      const dx = x - state.lastVisualPosition.x;
      const dy = y - state.lastVisualPosition.y;
      state.rollAngle += (dx - dy) / (COIN_R * Math.SQRT2);
    }
    state.lastVisualPosition = { x, y };

    push();
    translate(x, y);
    noStroke();
    fill(0, 0, 0, 130);
    ellipse(5, 12, COIN_R * 2.5, COIN_R * 1.5);
    rotate(coin.angle + state.rollAngle);
    fill('#26332e');
    circle(0, 2, COIN_R * 2 + 3);
    const ballGradient = drawingContext.createRadialGradient(
      -COIN_R * 0.38, -COIN_R * 0.42, COIN_R * 0.04, 0, 0, COIN_R
    );
    ballGradient.addColorStop(0, '#ffffff');
    ballGradient.addColorStop(0.66, '#f3f2e9');
    ballGradient.addColorStop(1, '#738080');
    drawingContext.save();
    drawingContext.fillStyle = ballGradient;
    drawingContext.beginPath();
    drawingContext.arc(0, 0, COIN_R, 0, Math.PI * 2);
    drawingContext.fill();
    drawingContext.restore();
    fill('#1d2925');
    drawPentagon(0, 0, COIN_R * 0.32, -Math.PI / 2);
    for (let i = 0; i < 5; i++) {
      const angle = -Math.PI / 2 + i * Math.PI * 2 / 5;
      drawPentagon(Math.cos(angle) * COIN_R * 0.69, Math.sin(angle) * COIN_R * 0.69, COIN_R * 0.2, angle);
    }
    fill(255, 255, 255, 150);
    circle(-COIN_R * 0.34, -COIN_R * 0.36, COIN_R * 0.35);
    pop();
  }

  function drawPentagon(x, y, radius, rotation) {
    beginShape();
    for (let i = 0; i < 5; i++) {
      const angle = rotation + i * Math.PI * 2 / 5;
      vertex(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius);
    }
    endShape(CLOSE);
  }

  function drawParticles() {
    for (const p of state.particles) {
      p.x += p.vx; p.y += p.vy; p.vy += 0.12; p.life -= 0.025;
      const c = color(p.color);
      c.setAlpha(clamp(p.life, 0, 1) * 255);
      fill(c);
      circle(p.x, p.y, p.r * p.life);
    }
    state.particles = state.particles.filter((p) => p.life > 0);
  }

  // ---------------------------------------------------------------- networking
  let activeSignal = null;

  const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  function makeRoomCode() {
    let code = '';
    for (let i = 0; i < 5; i++) code += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
    return code;
  }

  function selectedConnectionMode() {
    return $('input[name="connectionMode"]:checked')?.value || 'server';
  }

  function updateConnectionModeUI() {
    const mode = selectedConnectionMode();
    $('#serverRow')?.classList.toggle('hidden', mode !== 'server');
    $('#manualBox')?.classList.toggle('hidden', mode !== 'manual');
    $$('.nearby-only').forEach((el) => el.classList.toggle('hidden', !isCapacitor()));
    if ($('#linkLabel')) {
      $('#linkLabel').textContent = mode === 'server'
        ? 'Link para compartilhar (IP, porta e código):'
        : mode === 'manual' ? 'Sala manual (use os textos abaixo):' : 'Sala por proximidade:';
    }
    if ($('#btnJoin')) $('#btnJoin').textContent = mode === 'manual' ? 'Preparar entrada' : 'Entrar';
  }

  function showManualRole(role) {
    $('#manualMasterBox')?.classList.toggle('hidden', role !== 'master');
    $('#manualSlaveBox')?.classList.toggle('hidden', role !== 'slave');
  }

  function encodeHandshake(obj) {
    const bytes = new TextEncoder().encode(JSON.stringify(obj));
    let binary = '';
    bytes.forEach((b) => { binary += String.fromCharCode(b); });
    return `DEDOBOL1.${btoa(binary)}`;
  }

  function decodeHandshake(text) {
    const raw = String(text || '').trim();
    if (!raw.startsWith('DEDOBOL1.')) throw new Error('Convite inválido. Copie o texto completo.');
    const binary = atob(raw.slice('DEDOBOL1.'.length));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const obj = JSON.parse(new TextDecoder().decode(bytes));
    if (!obj?.sdp?.sdp) throw new Error('Convite incompleto. Peça um novo convite.');
    return obj;
  }

  function waitForIceGatheringComplete(pc, timeoutMs = 8000) {
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve) => {
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        pc.removeEventListener('icegatheringstatechange', onChange);
        clearTimeout(timer);
        resolve();
      };
      const onChange = () => { if (pc.iceGatheringState === 'complete') finish(); };
      const timer = setTimeout(finish, timeoutMs);
      pc.addEventListener('icegatheringstatechange', onChange);
      onChange();
    });
  }

  function nearbyPlugin() {
    return window.Capacitor?.Plugins?.Nearby || null;
  }

  function nearbySend(packet) {
    const plugin = nearbyPlugin();
    if (!plugin || !state.nearbyReady) return;
    plugin.send({ message: JSON.stringify(packet) }).catch((error) => {
      console.warn('Nearby send:', error);
    });
  }

  function wireNearbyEvents(plugin) {
    if (state.nearbyWired) return;
    state.nearbyWired = true;
    const listen = (event, handler) => {
      Promise.resolve(plugin.addListener(event, handler))
        .then((handle) => state.nearbyListeners.push(handle))
        .catch((error) => console.warn(`Nearby ${event}:`, error));
    };
    listen('peerConnected', () => {
      state.nearbyReady = true;
      setHint('Adversário encontrado. Conectando…');
      if (state.role === 'master') createAndSendOffer();
      flushPending();
    });
    listen('message', ({ message }) => {
      let packet;
      try { packet = JSON.parse(message); } catch { return; }
      if (packet.channel === 'signal') activeSignal?.receive(packet.data, 'nearby');
      else if (packet.channel === 'game' && packet.msg) onMessage(JSON.stringify(packet.msg));
    });
    listen('error', ({ message }) => {
      setHint(message || 'Erro na conexão por proximidade.');
      $('#status').textContent = message || 'Erro na conexão por proximidade.';
    });
  }

  async function nearbyStart(host) {
    const plugin = nearbyPlugin();
    if (!plugin) throw new Error('Conexão por proximidade disponível apenas no APK.');
    wireNearbyEvents(plugin);
    state.nearbyReady = false;
    await plugin.start({ host, name: `Dedobol-${uid()}` });
  }

  async function nearbyStop() {
    const plugin = nearbyPlugin();
    const handles = state.nearbyListeners.splice(0);
    state.nearbyWired = false;
    state.nearbyReady = false;
    if (!plugin) return;
    try { await plugin.stop(); } catch (error) { console.warn('Nearby stop:', error); }
    for (const handle of handles) {
      try { await handle?.remove?.(); } catch {}
    }
  }

  function makeSignalBridge(mode, pc, role, to) {
    const listeners = [];
    const bridge = {
      mode, pc, role, to,
      send(data, dest = to) {
        if (mode === 'socket' && state.socket) {
          state.socket.emit('signal', { to: dest, data });
        } else if (mode === 'nearby') {
          nearbySend({ channel: 'signal', data });
        }
        // No modo manual o offer/answer é copiado pela interface.
      },
      on(handler) { listeners.push(handler); },
      receive(data, from) { listeners.slice().forEach((handler) => handler({ from, data })); }
    };
    return bridge;
  }

  async function applySignal(data, from) {
    const bridge = activeSignal;
    if (!bridge) return;
    const { pc, role } = bridge;
    try {
      if (data.kind === 'offer' && role === 'slave') {
        await pc.setRemoteDescription(data.sdp);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        bridge.send({ kind: 'answer', role, sdp: pc.localDescription || answer }, from);
      } else if (data.kind === 'answer' && role === 'master') {
        await pc.setRemoteDescription(data.sdp);
      } else if (data.kind === 'candidate') {
        await pc.addIceCandidate(data.candidate).catch(() => {});
      }
    } catch (error) { console.warn('WebRTC signaling:', error); }
  }

  async function createAndSendOffer(bridge = activeSignal) {
    if (!bridge || bridge.role !== 'master' || state.offerSent || bridge.pc.signalingState !== 'stable') return;
    state.offerSent = true;
    try {
      const offer = await bridge.pc.createOffer();
      await bridge.pc.setLocalDescription(offer);
      if (bridge.mode === 'manual') {
        await waitForIceGatheringComplete(bridge.pc);
        const handshake = encodeHandshake({
          kind: 'offer', role: 'master', room: state.room, sdp: bridge.pc.localDescription
        });
        state.manualReady = true;
        const out = $('#inviteOut');
        if (out) out.value = handshake;
        $('#status').textContent = 'Convite pronto. Envie o texto ao adversário e cole a resposta dele.';
        setHint('Convite pronto no menu. Envie ao adversário pelo WhatsApp.');
      } else {
        bridge.send({ kind: 'offer', role: 'master', sdp: bridge.pc.localDescription || offer });
      }
    } catch (error) {
      console.warn('WebRTC offer:', error);
      state.offerSent = false;
      $('#status').textContent = 'Não foi possível criar a oferta de conexão.';
    }
  }

  function send(msg) {
    if (state.channel && state.channel.readyState === 'open') {
      state.channel.send(JSON.stringify(msg));
      return;
    }
    if (state.mode !== 'online') return;
    if (state.transport === 'socket' && state.socket?.connected) {
      // fallback via servidor enquanto o datachannel não abre (NAT restritivo)
      state.socket.emit('relay', { code: state.room, type: msg.type, payload: msg });
      return;
    }
    if (state.transport === 'nearby' && state.nearbyReady) {
      nearbySend({ channel: 'game', msg });
      return;
    }
    // Manual (e Nearby antes do parear): guarda até o canal abrir.
    state.pendingOut.push(msg);
  }

  function flushPending() {
    if (!state.pendingOut.length) return;
    const pending = state.pendingOut.splice(0);
    for (const msg of pending) send(msg);
  }

  function sendState() {
    const snap = {
      type: 'state',
      x: +coin.position.x.toFixed(2), y: +coin.position.y.toFixed(2),
      vx: +coin.velocity.x.toFixed(3), vy: +coin.velocity.y.toFixed(3),
      a: +coin.angle.toFixed(3),
      score: state.score, turn: state.turn, flickCount: state.flickCount,
      waitingForStop: state.waitingForStop, firstTurn: state.firstTurn,
      time: +state.timeLeft.toFixed(1),
      over: state.over, t: performance.now()
    };
    send(snap);
  }

  const slaveTarget = { x: 150, y: H / 2, vx: 0, vy: 0, a: 0, active: false };
  function onMessage(raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.type === 'config') {
      const localFormation = config.formation;
      Object.assign(config, msg.config);
      config.formation = localFormation;
      if (state.role === 'slave') {
        const hostFormation = FORMATIONS[msg.config?.formation] ? msg.config.formation : DEFAULT_FORMATION;
        if (state.remoteFormation !== hostFormation) replaceTeamFormation('left', hostFormation);
        send({ type: 'formation', formation: localFormation });
      }
      updateHUD();
    } else if (msg.type === 'setup-position') {
      if (state.role === 'master' && msg.side === 'right' &&
        applyRemoteTeamPositions('right', msg.positions)) {
        send({ type: 'setup-position', side: 'right', positions: getTeamPositions('right') });
      } else if (state.role === 'slave' && msg.side === 'left') {
        applyRemoteTeamPositions('left', msg.positions);
      }
    } else if (msg.type === 'setup-ready') {
      const expectedSide = state.role === 'master' ? 'right' : 'left';
      if (msg.side === expectedSide) {
        state.remoteReady = true;
        setSetupStatus(state.localReady ? 'Preparando partida…' : 'Adversário pronto. Ajuste e confirme.');
        beginMatch();
      }
    } else if (msg.type === 'formation') {
      if (state.role === 'master' && FORMATIONS[msg.formation]) {
        replaceTeamFormation('right', msg.formation);
      }
    } else if (msg.type === 'state') {
      const prevTurn = state.turn;
      const wasWaiting = state.waitingForStop;
      slaveTarget.x = msg.x; slaveTarget.y = msg.y;
      slaveTarget.vx = msg.vx; slaveTarget.vy = msg.vy;
      slaveTarget.a = msg.a; slaveTarget.active = true;
      state.score = msg.score; state.turn = msg.turn;
      if (state.mode === 'online' && state.role === 'slave' && msg.firstTurn && !state.tossShown) {
        state.firstTurn = msg.firstTurn;
        showCoinToss(msg.firstTurn);
      }
      state.flickCount = msg.flickCount;
      state.waitingForStop = msg.waitingForStop;
      state.timeLeft = msg.time;
      if (msg.over && !state.over) {
        state.over = true; state.running = false;
        const ownScore = msg.score[mySide()];
        const opponentScore = msg.score[mySide() === 'left' ? 'right' : 'left'];
        $('#overTitle').textContent = ownScore > opponentScore ? 'Você ganhou! 🏆' :
          ownScore < opponentScore ? 'Você perdeu' : 'Empate!';
        $('#overScore').textContent = `${ownScore} × ${opponentScore}`;
        $('#over').classList.remove('hidden');
      }
      updateHUD();
      if (!msg.over && !state.setupPhase && state.turn === mySide() && (prevTurn !== state.turn || (wasWaiting && !msg.waitingForStop))) {
        showTurnNotice();
      }
    } else if (msg.type === 'shot') {
      state.lastShotId = msg.shot.id;
      if (state.mode === 'online' && state.role === 'master' && msg.shot.by === 'right') {
        // autoridade: aplica o peteleco recebido do slave
        applyShot({ x: msg.shot.vx, y: msg.shot.vy }, 'right', msg.shot.spin || 0);
      } else {
        setHint('');
      }
    } else if (msg.type === 'goal' || msg.type === 'end') {
      if (msg.score) state.score = msg.score;
      if (msg.type === 'goal') {
        if (msg.turn) state.turn = msg.turn;
        const message = msg.scorer === mySide() ? 'GOL! ✔' : 'GOL DO ADVERSÁRIO';
        setHint(message);
        playSound('goal');
        showGoalAnimation(message);
      }
      updateHUD();
      maybeBot();
    }
  }

  function interpolateSlave() {
    if (!slaveTarget.active) return;
    Body.setPosition(coin, {
      x: lerp(coin.position.x, slaveTarget.x, 0.35),
      y: lerp(coin.position.y, slaveTarget.y, 0.35)
    });
    Body.setVelocity(coin, { x: slaveTarget.vx, y: slaveTarget.vy });
    Body.setAngle(coin, lerp(coin.angle, slaveTarget.a, 0.25));
  }

  function isCapacitor() {
    return !!(window.Capacitor || navigator.capacitor);
  }

  function getSavedServerUrl() {
    try { return localStorage.getItem(SERVER_URL_KEY) || ''; } catch { return ''; }
  }

  function configuredServerUrl() {
    if (!isCapacitor()) return location.origin;
    const typed = $('#serverInput')?.value.trim();
    return typed || getSavedServerUrl() || '';
  }

  function currentServerUrl() {
    return configuredServerUrl() || location.origin;
  }

  function ensureSocket() {
    const url = currentServerUrl();
    if (state.socket && state.socketUrl === url) return state.socket;
    if (state.socket) {
      try { state.socket.removeAllListeners(); state.socket.disconnect(); } catch {}
    }
    state.socket = io(url, { transports: ['websocket', 'polling'] });
    state.socketUrl = url;
    if (isCapacitor()) {
      try { localStorage.setItem(SERVER_URL_KEY, url); } catch {}
    }
    return state.socket;
  }

  // Sinalização via Socket.IO + canal de dados WebRTC direto entre os dispositivos.
  async function getMultiplayerOrigin() {
    if (isCapacitor()) return currentServerUrl().replace(/\/$/, '');
    const hostname = location.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const isLoopback = hostname === 'localhost' || hostname === '::1' || hostname.startsWith('127.');
    if (!isLoopback) return location.origin;

    try {
      const response = await fetch('/api/network-address');
      if (!response.ok) throw new Error('bad status');
      const { ip, port } = await response.json();
      if (typeof ip === 'string' && ip && Number.isInteger(port)) {
        return `${location.protocol}//${ip}:${port}`;
      }
    } catch (error) {
      console.warn('Não foi possível obter IP local, usando origem atual:', error);
    }
    return location.origin;
  }

  async function createMasterLink() {
    const mode = selectedConnectionMode();
    state.transport = mode === 'server' ? 'socket' : mode;
    state.mode = 'online';
    state.role = 'master';
    state.remoteFormation = DEFAULT_FORMATION;
    state.manualReady = false;

    if (mode === 'manual') {
      const code = makeRoomCode();
      state.room = code;
      $('#linkInput').value = `Sala manual ${code}`;
      $('#linkBox').classList.remove('hidden');
      showManualRole('master');
      $('#status').textContent = `Sala ${code} criada. Gerando convite…`;
      await initDirectConnection('master', code, 'manual');
      await createAndSendOffer();
      return code;
    }

    if (mode === 'nearby') {
      if (!isCapacitor()) throw new Error('Conexão por proximidade disponível apenas no APK.');
      const code = makeRoomCode();
      state.room = code;
      $('#linkInput').value = `Sala por proximidade ${code}`;
      $('#linkBox').classList.remove('hidden');
      $('#status').textContent = `Sala ${code}. Procurando adversário por Bluetooth/Wi-Fi…`;
      await initDirectConnection('master', code, 'nearby');
      await nearbyStart(true);
      return code;
    }

    if (isCapacitor() && !configuredServerUrl()) {
      throw new Error('Informe o endereço do servidor multiplayer no menu.');
    }
    ensureSocket();
    const shareOrigin = await getMultiplayerOrigin();
    const code = await new Promise((resolve, reject) => {
      state.socket.emit('create-room', { config }, (r) => {
        if (!r?.ok) {
          reject(new Error(r?.error || 'Não foi possível criar a sala.'));
          return;
        }
        state.room = r.state.code;
        resolve(r.state.code);
      });
    });
    const link = new URL(location.pathname, shareOrigin);
    link.searchParams.set('room', code);
    $('#linkInput').value = link.href;
    $('#linkBox').classList.remove('hidden');
    $('#status').textContent = `Sala ${code} criada. Compartilhe o link.`;
    await initDirectConnection('master', code, 'socket');
    return code;
  }

  function manualCopyTarget() {
    if (state.transport === 'manual') {
      return state.role === 'master' ? $('#inviteOut') : ($('#answerOut')?.value ? $('#answerOut') : $('#inviteIn'));
    }
    return $('#linkInput');
  }

  async function copyRoomLink() {
    const target = manualCopyTarget();
    const text = target?.value?.trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      $('#status').textContent = state.transport === 'manual'
        ? 'Texto de conexão copiado! Envie ao adversário.'
        : 'Link multiplayer copiado!';
      if (state.mode === 'online') setHint('Código de conexão copiado!');
    } catch (error) {
      console.warn('Não foi possível copiar automaticamente:', error);
      target.select?.();
      $('#status').textContent = 'Texto selecionado. Copie-o manualmente.';
      if (state.mode === 'online') setHint('Não foi possível copiar. O texto está disponível no menu.');
    }
  }

  async function acceptManualInvite() {
    try {
      const handshake = decodeHandshake($('#inviteIn')?.value);
      if (!activeSignal || activeSignal.role !== 'slave') throw new Error('Entre como slave antes de aceitar o convite.');
      if (handshake.room) {
        state.room = handshake.room;
        updateHUD();
      }
      await activeSignal.pc.setRemoteDescription(handshake.sdp);
      const answer = await activeSignal.pc.createAnswer();
      await activeSignal.pc.setLocalDescription(answer);
      await waitForIceGatheringComplete(activeSignal.pc);
      const reply = encodeHandshake({
        kind: 'answer', role: 'slave', room: state.room, sdp: activeSignal.pc.localDescription
      });
      state.manualReady = true;
      if ($('#answerOut')) $('#answerOut').value = reply;
      $('#status').textContent = 'Resposta pronta. Envie de volta ao master e aguarde a conexão.';
      setHint('Resposta pronta. Envie ao adversário.');
    } catch (error) {
      console.warn('Convite manual:', error);
      $('#status').textContent = error instanceof Error ? error.message : 'Não foi possível aceitar o convite.';
    }
  }

  async function applyManualAnswer() {
    try {
      const handshake = decodeHandshake($('#answerIn')?.value);
      if (!activeSignal || activeSignal.role !== 'master') throw new Error('Crie a sala como master antes de aplicar a resposta.');
      await activeSignal.pc.setRemoteDescription(handshake.sdp);
      $('#status').textContent = 'Resposta aplicada. Conectando…';
      setHint('Conectando ao adversário…');
    } catch (error) {
      console.warn('Resposta manual:', error);
      $('#status').textContent = error instanceof Error ? error.message : 'Não foi possível aplicar a resposta.';
    }
  }

  async function joinByCode(code) {
    const mode = selectedConnectionMode();
    state.transport = mode === 'server' ? 'socket' : mode;
    state.mode = 'online';
    state.role = 'slave';
    state.remoteFormation = DEFAULT_FORMATION;
    state.manualReady = false;

    if (mode === 'manual') {
      const normalized = String(code || '').trim().toUpperCase() || makeRoomCode();
      state.room = normalized;
      $('#linkInput').value = `Sala manual ${normalized}`;
      $('#linkBox').classList.remove('hidden');
      showManualRole('slave');
      $('#status').textContent = 'Cole o convite recebido e toque em Aceitar convite.';
      await initDirectConnection('slave', normalized, 'manual');
      return true;
    }

    if (mode === 'nearby') {
      if (!isCapacitor()) throw new Error('Conexão por proximidade disponível apenas no APK.');
      const normalized = String(code || '').trim().toUpperCase() || makeRoomCode();
      state.room = normalized;
      $('#linkInput').value = `Sala por proximidade ${normalized}`;
      $('#linkBox').classList.remove('hidden');
      $('#status').textContent = `Sala ${normalized}. Procurando o master por Bluetooth/Wi-Fi…`;
      await initDirectConnection('slave', normalized, 'nearby');
      await nearbyStart(false);
      return true;
    }

    if (isCapacitor() && !configuredServerUrl()) {
      setHint('Informe o servidor multiplayer no menu.');
      $('#status').textContent = 'Informe o endereço do servidor multiplayer.';
      return false;
    }
    ensureSocket();
    const normalized = String(code || '').trim().toUpperCase();
    const result = await new Promise((res) => {
      state.socket.emit('join-room', { code: normalized }, (r) => {
        if (!r?.ok) { setHint(r?.error || 'Não foi possível entrar.'); $('#status').textContent = r?.error || 'Não foi possível entrar.'; }
        res(r || { ok: false });
      });
    });
    if (!result.ok) return false;
    state.room = normalized;
    await initDirectConnection('slave', state.room, 'socket');
    return true;
  }

  async function initDirectConnection(role, code, mode = 'socket') {
    state.transport = mode;
    state.offerSent = false;
    state.webrtcReady = false;
    const pc = new RTCPeerConnection({
      iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }]
    });
    state.pc = pc;
    const bridge = makeSignalBridge(mode, pc, role, code);
    activeSignal = bridge;
    let dc;

    const openChannel = (channel) => {
      state.channel = channel;
      state.webrtcReady = true;
      channel.onmessage = (e) => onMessage(e.data);
      setHint(role === 'master' ? 'Adversário conectado! Vamos jogar.' : 'Conectado ao master!');
      flushPending();
    };

    if (role === 'master') {
      dc = pc.createDataChannel('dedobol', { ordered: true });
      dc.onopen = () => openChannel(dc);
    } else {
      pc.ondatachannel = (e) => {
        dc = e.channel;
        dc.onopen = () => openChannel(dc);
      };
    }

    pc.onicecandidate = (e) => {
      if (e.candidate && mode !== 'manual') {
        bridge.send({ kind: 'candidate', role, candidate: e.candidate });
      }
    };

    bridge.on(({ from, data }) => applySignal(data, from));

    if (mode === 'socket') {
      state.socket.off('signal');
      state.socket.off('relay');
      state.socket.off('room-state');
      state.socket.on('signal', ({ from, data }) => bridge.receive(data, from));
      state.socket.on('room-state', (roomState) => {
        if (roomState.count === 2 && role === 'master' && !state.offerSent && pc.signalingState === 'stable') {
          createAndSendOffer(bridge);
        }
        if (state.mode === 'online' && roomState?.code === state.room && roomState.count < 2 && (state.running || state.setupPhase)) {
          setHint('O outro jogador desconectou.');
          $('#status').textContent = 'Adversário desconectou. Volte ao menu para criar outra sala.';
          state.running = false;
          state.over = true;
          $('#overTitle').textContent = 'Conexão perdida';
          $('#overScore').textContent = `${state.score[mySide()]} × ${state.score[mySide() === 'left' ? 'right' : 'left']}`;
          $('#over').classList.remove('hidden');
        }
      });
      state.socket.on('relay', ({ type, payload }) => {
        if (type === 'hello' && role === 'master') {
          state.socket.emit('room-state-request', { code });
        } else if (type === 'config' || type === 'formation' || type === 'setup-position' ||
          type === 'setup-ready' || type === 'state' ||
          type === 'shot' || type === 'goal' || type === 'end') {
          onMessage(JSON.stringify(payload));
        }
      });
      if (role === 'slave') {
        state.socket.emit('relay', { code, type: 'hello', payload: { role } });
      }
    } else if (mode === 'nearby') {
      const plugin = nearbyPlugin();
      if (plugin) wireNearbyEvents(plugin);
    }
  }

  function wireUI() {
    $$('.tab').forEach((tab) => tab.addEventListener('click', () => {
      $$('.tab').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      $$('.tab-content').forEach((c) => c.classList.add('hidden'));
      $(`#tab-${tab.dataset.tab}`).classList.remove('hidden');
    }));

    $('#btnSolo').addEventListener('click', () => startMatch('solo'));
    $('#btnPractice').addEventListener('click', () => startMatch('practice'));
    $('#formation').addEventListener('change', () => {
      config.formation = FORMATIONS[$('#formation').value] ? $('#formation').value : DEFAULT_FORMATION;
    });
    const toggleSound = () => {
      state.soundEnabled = !state.soundEnabled;
      updateSoundButtons();
      if (state.soundEnabled) playSound('goal');
    };
    $('#soundHudBtn').addEventListener('click', toggleSound);
    $('#soundMenuBtn').addEventListener('click', toggleSound);
    $('#shareHudBtn').addEventListener('click', copyRoomLink);

    $$('input[name="connectionMode"]').forEach((radio) => {
      radio.addEventListener('change', updateConnectionModeUI);
    });
    $('#acceptInviteBtn')?.addEventListener('click', acceptManualInvite);
    $('#applyAnswerBtn')?.addEventListener('click', applyManualAnswer);
    $('#copyInviteBtn')?.addEventListener('click', copyRoomLink);
    $('#copyAnswerBtn')?.addEventListener('click', copyRoomLink);

    $('#btnCreate').addEventListener('click', async () => {
      $('#status').textContent = 'Criando sala…';
      try {
        const code = await createMasterLink();
        startMatch('online', 'master', code);
        $('#menu').classList.add('hidden');
      } catch (error) {
        console.error('Falha ao criar link multiplayer:', error);
        $('#status').textContent = error instanceof Error ? error.message : 'Falha ao criar a sala.';
      }
    });
    $('#btnJoin').addEventListener('click', async () => {
      const mode = selectedConnectionMode();
      const code = $('#codeInput').value.trim().toUpperCase();
      if (mode === 'server' && code.length !== 5) {
        $('#status').textContent = 'Informe um código de 5 caracteres.';
        return;
      }
      $('#status').textContent = mode === 'manual'
        ? 'Preparando entrada. Cole o convite recebido.'
        : 'Entrando…';
      const ok = await joinByCode(code);
      if (ok) startMatch('online', 'slave', code || state.room);
    });
    $('#copyBtn').addEventListener('click', copyRoomLink);
    $('#menuBtn').addEventListener('click', goMenu);
    $('#btnAgain').addEventListener('click', () => startMatch(state.mode, state.role, state.room));
    $('#btnMenu').addEventListener('click', goMenu);
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') goMenu(); });

    const params = new URLSearchParams(location.search);
    const room = params.get('room');
    if (room) {
      $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === 'online'));
      $$('.tab-content').forEach((c) => c.classList.add('hidden'));
      $('#tab-online').classList.remove('hidden');
      $('#codeInput').value = room.toUpperCase();
      $('#status').textContent = `Link da sala ${room.toUpperCase()}. Clique em Entrar.`;
    }
    if (isCapacitor()) {
      document.body.classList.add('capacitor');
      const serverInput = $('#serverInput');
      if (serverInput) serverInput.value = getSavedServerUrl();
    }
    updateConnectionModeUI();
    updateSoundButtons();
    registerPWA();
  }

  function registerPWA() {
    if (isCapacitor()) return; // assets are bundled in the APK
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch((error) => {
        console.error('Falha ao registrar o service worker:', error);
        $('#status').textContent = 'Modo offline e instalação não disponíveis neste navegador.';
      });
    }

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      deferredInstallPrompt = event;
      $('#installBtn').classList.remove('hidden');
    });
    $('#installBtn').addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      const prompt = deferredInstallPrompt;
      deferredInstallPrompt = null;
      $('#installBtn').classList.add('hidden');
      await prompt.prompt();
      const result = await prompt.userChoice;
      $('#status').textContent = result.outcome === 'accepted' ? 'Dedobol instalado.' : 'Instalação cancelada.';
    });
    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      $('#installBtn').classList.add('hidden');
      $('#status').textContent = 'Dedobol instalado.';
    });
    window.addEventListener('offline', () => {
      $('#status').textContent = 'Offline: partidas solo e prática continuam disponíveis.';
    });
  }

  function cleanupOnlineSession() {
    const wasNearby = state.transport === 'nearby';
    try { state.channel?.close?.(); } catch {}
    try { state.pc?.close?.(); } catch {}
    state.channel = null;
    state.pc = null;
    state.offerSent = false;
    state.webrtcReady = false;
    state.connected = false;
    state.pendingOut = [];
    state.manualReady = false;
    activeSignal = null;
    state.remoteFormation = DEFAULT_FORMATION;
    slaveTarget.active = false;
    slaveTarget.x = W / 2; slaveTarget.y = H / 2; slaveTarget.vx = 0; slaveTarget.vy = 0; slaveTarget.a = 0;
    if (state.socket) {
      state.socket.off('signal');
      state.socket.off('relay');
      state.socket.off('room-state');
    }
    state.transport = 'socket';
    if (wasNearby) nearbyStop();
  }

  function goMenu() {
    cleanupOnlineSession();
    state.mode = 'menu';
    state.role = 'master';
    state.room = null;
    state.running = false;
    state.over = false;
    state.setupPhase = false;
    state.localReady = false;
    state.remoteReady = false;
    state.tossId = uid();
    state.botId = null;
    state.botThinking = false;
    state.botAim = null;
    state.aiming = false;
    state.draggedPin = null;
    state.waitingForStop = false;
    $('#over').classList.add('hidden');
    $('#hud').classList.add('hidden');
    $('#hint').classList.add('hidden');
    $('#menu').classList.remove('hidden');
    $('#goalFlash').classList.add('hidden');
    $('#coinToss').classList.add('hidden');
    $('#setupPanel').classList.add('hidden');
    $('#linkBox').classList.add('hidden');
    showManualRole(null);
    state.tossing = false;
    $('#status').textContent = 'Pronto.';
  }

  // ---------------------------------------------------------------- boot
  window.setup = setup;
  window.draw = draw;
  window.windowResized = windowResized;
  let deferredInstallPrompt = null;
  wireUI();
})();
