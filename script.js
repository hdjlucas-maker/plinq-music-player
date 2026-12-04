// ==========================================================
// Plinq - player de música  (sem anúncios,)
// ==========================================================

(function () {
  const audioA = document.getElementById('audio-el');
  const audioB = document.getElementById('audio-el-2');
  // Necessário pra faixas remotas (aba "Descobrir") tocarem com som:
  // sem isso, uma vez que o elemento é conectado ao Web Audio API (pro
  // visualizador/crossfade), fontes de outra origem sem CORS ficam mudas.
  audioA.crossOrigin = 'anonymous';
  audioB.crossOrigin = 'anonymous';
  const els = [audioA, audioB];
  const playBtn = document.getElementById('play-btn');
  const playIcon = document.getElementById('play-icon');
  const prevBtn = document.getElementById('prev-btn');
  const nextBtn = document.getElementById('next-btn');
  const shuffleBtn = document.getElementById('shuffle-btn');
  const repeatBtn = document.getElementById('repeat-btn');
  const volumeSlider = document.getElementById('volume-slider');
  const fileInput = document.getElementById('file-input');
  const folderInput = document.getElementById('folder-input');
  const playlistEl = document.getElementById('playlist');
  const emptyState = document.getElementById('empty-state');
  const trackNameEl = document.getElementById('track-name');
  const currentTimeEl = document.getElementById('current-time');
  const durationTimeEl = document.getElementById('duration-time');
  const trackCounterEl = document.getElementById('track-counter');
  const progressWrap = document.getElementById('progress-wrap');
  const progressFill = document.getElementById('progress-fill');
  const visualizer = document.getElementById('visualizer');

  const crossfadeBtn = document.getElementById('crossfade-btn');
  const crossfadeMenu = document.getElementById('crossfade-menu');
  const crossfadeLabelEl = document.getElementById('crossfade-label');
  const sleepBtn = document.getElementById('sleep-btn');
  const sleepMenu = document.getElementById('sleep-menu');
  const sleepLabelEl = document.getElementById('sleep-label');

  const ICON_PLAY = '<polygon points="6,4 20,12 6,20"/>';
  const ICON_PAUSE = '<rect x="5" y="4" width="4" height="16"/><rect x="15" y="4" width="4" height="16"/>';

  let tracks = []; // { file, url, name, duration }
  let currentIndex = -1;
  let isPlaying = false;
  let shuffleOn = false;
  let repeatOn = false;
  let shuffleHistory = [];

  // Seleção múltipla / apagar em lote
  let selectionMode = false;
  let selectedIndices = new Set();

  const selectModeBtn = document.getElementById('select-mode-btn');
  const selectionToolbar = document.getElementById('selection-toolbar');
  const selectAllCheckbox = document.getElementById('select-all-checkbox');
  const selectionCountLabel = document.getElementById('selection-count-label');
  const deleteSelectedBtn = document.getElementById('delete-selected-btn');
  const deleteAllBtn = document.getElementById('delete-all-btn');
  const cancelSelectBtn = document.getElementById('cancel-select-btn');

  // Dual-element playback engine (gapless preload + crossfade)
  let activeIdx = 0;
  let gains = null; // [gainA, gainB], set up once Web Audio graph exists
  let masterGain = null;
  let transitioning = false;   // true while a crossfade fade is in progress
  let gaplessPreloaded = false; // true once the inactive element has the next track buffered (crossfade off)
  let pendingNextIndex = null;  // index chosen ahead of time for the upcoming auto-transition

  let crossfadeDuration = parseInt(localStorage.getItem('plinq_crossfade') || '0', 10);
  if (![0, 3, 6, 10].includes(crossfadeDuration)) crossfadeDuration = 0;

  // Equalizador: 5 bandas peaking, -12dB a +12dB, aplicadas no sinal já
  // somado (masterGain) — vale tanto pro áudio A quanto B, inclusive
  // durante crossfade.
  const EQ_BANDS = [60, 230, 910, 3600, 14000];
  let eqValues = loadEqValues();
  let eqFilters = null; // criados só quando o audioCtx existe

  function loadEqValues() {
    try {
      const saved = JSON.parse(localStorage.getItem('plinq_eq') || 'null');
      if (Array.isArray(saved) && saved.length === EQ_BANDS.length) return saved;
    } catch (e) {}
    return EQ_BANDS.map(() => 0);
  }

  function saveEqValues() {
    localStorage.setItem('plinq_eq', JSON.stringify(eqValues));
  }

  // Sleep timer state
  let sleepTimeoutId = null;
  let sleepLabelInterval = null;
  let sleepEndAt = null;
  let sleepAtTrackEnd = false;

  function getActive() { return els[activeIdx]; }
  function getInactive() { return els[1 - activeIdx]; }
  function getActiveGain() { return gains ? gains[activeIdx] : null; }
  function getInactiveGain() { return gains ? gains[1 - activeIdx] : null; }

  // Build visualizer bars
  const BAR_COUNT = 28;
  for (let i = 0; i < BAR_COUNT; i++) {
    const bar = document.createElement('div');
    bar.className = 'bar';
    visualizer.appendChild(bar);
  }
  const bars = visualizer.querySelectorAll('.bar');
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let audioCtx, analyser, sourceNode, dataArray, rafId;

  function setupAudioContext() {
    if (audioCtx) return;
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      // Keep full stereo through the analyser so the visualizer
      // doesn't downmix playback to mono on some devices/browsers
      analyser.channelCount = 2;
      analyser.channelCountMode = 'explicit';
      analyser.channelInterpretation = 'discrete';

      masterGain = audioCtx.createGain();
      masterGain.gain.value = 1;

      // Cadeia de EQ em série: masterGain -> filtro1 -> ... -> filtro5 -> analyser
      eqFilters = EQ_BANDS.map((freq, i) => {
        const f = audioCtx.createBiquadFilter();
        f.type = 'peaking';
        f.frequency.value = freq;
        f.Q.value = 1;
        f.gain.value = eqValues[i] || 0;
        return f;
      });
      let node = masterGain;
      eqFilters.forEach(f => { node.connect(f); node = f; });
      node.connect(analyser);
      analyser.connect(audioCtx.destination);

      // Create each media source only after the rest of the effect graph is
      // ready. A MediaElementAudioSourceNode replaces the element's direct
      // output, so connect it to the destination immediately as a safe path.
      const sources = els.map(el => audioCtx.createMediaElementSource(el));

      // Each <audio> element gets its own source -> gain node, both summed
      // into masterGain. This is what makes crossfade (independent volume
      // ramps per element) and gapless preload (silent buffering on the
      // inactive element) possible.
      gains = els.map((el, i) => {
        const src = sources[i];
        // Keep a direct route until the complete effects route is connected.
        // If setup fails partway, audio still reaches the speakers.
        src.connect(audioCtx.destination);
        src.channelCount = 2;
        src.channelCountMode = 'explicit';
        src.channelInterpretation = 'discrete';
        const gain = audioCtx.createGain();
        gain.gain.value = 1;
        src.connect(gain);
        gain.connect(masterGain);
        src.disconnect(audioCtx.destination);
        return gain;
      });

      dataArray = new Uint8Array(analyser.frequencyBinCount);

      // Notificações e chamadas pegam o foco de áudio e o navegador suspende
      // o AudioContext ("suspended"/"interrupted"). Sem religar, o <audio>
      // continua "tocando" mudo, parecendo travado (issue #4).
      audioCtx.addEventListener('statechange', onAudioContextStateChange);
    } catch (e) {
      // Visualizer/Web Audio unsupported, fail silently — playback still
      // works through the plain <audio> element, just without crossfade.
    }
  }

  let resumeTimer = null;

  function resumeAudioContextIfNeeded() {
    if (!audioCtx || audioCtx.state === 'running' || audioCtx.state === 'closed') return;
    audioCtx.resume().catch(() => {});
  }

  function onAudioContextStateChange() {
    if (!isPlaying || !audioCtx || audioCtx.state === 'running') return;
    // Pequena espera para a notificação terminar de tocar antes de religar.
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(resumeAudioContextIfNeeded, 400);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !isPlaying) return;
    resumeAudioContextIfNeeded();
    // O sistema pode ter pausado o <audio> sem o app perceber: sincroniza.
    if (getActive().paused) setPlayingState(false);
  });

  function animateVisualizer() {
    if (!analyser) return;
    analyser.getByteFrequencyData(dataArray);
    const step = Math.floor(dataArray.length / BAR_COUNT);
    bars.forEach((bar, i) => {
      const value = dataArray[i * step] || 0;
      const pct = Math.max(8, (value / 255) * 100);
      bar.style.height = pct + '%';
      bar.classList.toggle('active', isPlaying && pct > 18);
    });
    if (prefersReducedMotion) {
      rafId = null;
      return;
    }
    rafId = requestAnimationFrame(animateVisualizer);
  }

  function stopVisualizer() {
    if (rafId) cancelAnimationFrame(rafId);
    bars.forEach(bar => {
      bar.style.height = '10%';
      bar.classList.remove('active');
    });
  }

  function formatTime(seconds) {
    if (!isFinite(seconds) || seconds < 0) return '00:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function updateProgressUI(el) {
    const duration = Number.isFinite(el?.duration) ? el.duration : 0;
    const current = Number.isFinite(el?.currentTime) ? el.currentTime : 0;
    const pct = duration > 0 ? Math.min(100, Math.max(0, (current / duration) * 100)) : 0;
    progressFill.style.width = pct + '%';
    currentTimeEl.textContent = formatTime(current);
    durationTimeEl.textContent = formatTime(duration);
    progressWrap.setAttribute('aria-valuenow', String(Math.round(pct)));
    progressWrap.setAttribute('aria-valuetext', `${formatTime(current)} de ${formatTime(duration)}`);
    progressWrap.setAttribute('aria-disabled', duration > 0 ? 'false' : 'true');
  }

  function seekBy(seconds) {
    const el = getActive();
    if (!el.duration || !isFinite(el.duration)) return;
    el.currentTime = Math.min(el.duration, Math.max(0, el.currentTime + seconds));
    updateProgressUI(el);
  }

  function cleanName(filename) {
    return filename.replace(/\.[^/.]+$/, '');
  }

  // ---- Sonda de duração em segundo plano -------------------------------
  // As faixas entram na playlist com duration = null e só ganhariam duração
  // quando tocadas, ficando como "--:--" até lá. Um único elemento <audio>
  // compartilhado percorre uma fila lendo apenas os metadados de cada arquivo.
  // Um elemento só evita abrir centenas de streams ao mesmo tempo quando o
  // usuário solta uma pasta grande. Nunca disputa com os elementos de
  // reprodução (els), que são separados.
  const probeEl = new Audio();
  probeEl.preload = 'metadata';
  let probeQueue = [];      // faixas ainda sem duração conhecida
  let probingTrack = null;   // faixa sendo lida agora
  let probeRenderPending = false;

  function flushProbeRender() {
    if (probeRenderPending) return;
    probeRenderPending = true;
    setTimeout(() => {
      probeRenderPending = false;
      renderPlaylist();
    }, 60);
  }

  function scheduleDurationProbe() {
    tracks.forEach((track) => {
      if (track && !track.duration && track.url && !probeQueue.includes(track)) {
        probeQueue.push(track);
      }
    });
    if (!probingTrack) nextProbe();
  }

  function nextProbe() {
    probingTrack = null;
    let track = probeQueue.shift();
    // Pula faixas já resolvidas ou removidas da playlist no meio da fila.
    while (track && (track.duration || !tracks.includes(track))) {
      track = probeQueue.shift();
    }
    if (!track) {
      probeEl.removeAttribute('src');
      return;
    }
    probingTrack = track;
    try {
      probeEl.src = track.url;
      probeEl.load();
    } catch (e) {
      nextProbe();
    }
  }

  function finishProbe() {
    if (probingTrack && tracks.includes(probingTrack)) flushProbeRender();
    nextProbe();
  }

  probeEl.addEventListener('durationchange', () => {
    if (!probingTrack) return;
    if (!isFinite(probeEl.duration) || probeEl.duration <= 0) return;
    if (!probingTrack.duration) {
      probingTrack.duration = probeEl.duration;
      flushProbeRender();
    }
  });
  probeEl.addEventListener('loadedmetadata', finishProbe);
  probeEl.addEventListener('error', finishProbe);

  const AUDIO_EXT_RE = /\.(mp3|flac|wav|m4a|aac|ogg|opus|wma|aiff|alac)$/i;

  function addFilesToPlaylist(fileList) {
    const files = Array.from(fileList).filter(file => {
      // Some browsers report directory items without a proper MIME type,
      // so fall back to checking the file extension.
      return file.type.startsWith('audio/') || AUDIO_EXT_RE.test(file.name);
    });

    if (!files.length) return;

    // Sort so folder selections come in a sensible order (alphabetical,
    // respecting any subfolder path included in webkitRelativePath)
    files.sort((a, b) => {
      const pathA = a.webkitRelativePath || a.name;
      const pathB = b.webkitRelativePath || b.name;
      return pathA.localeCompare(pathB, 'pt-BR', { numeric: true });
    });

    files.forEach(file => {
      const url = URL.createObjectURL(file);
      tracks.push({ file, url, name: cleanName(file.name), duration: null });
    });

    renderPlaylist();
    scheduleDurationProbe();

    if (currentIndex === -1 && tracks.length > 0) {
      loadTrack(0);
    }
  }

  fileInput.addEventListener('change', (e) => {
    addFilesToPlaylist(e.target.files);
    fileInput.value = '';
  });

  folderInput.addEventListener('change', (e) => {
    addFilesToPlaylist(e.target.files);
    folderInput.value = '';
  });

  // Labels são acionadas por clique, mas também precisam funcionar com teclado.
  [
    [document.getElementById('add-files-btn'), fileInput],
    [document.getElementById('add-folder-btn'), folderInput],
  ].forEach(([label, input]) => {
    label.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        input.click();
      }
    });
  });

  function activateTrack(index) {
    if (selectionMode) {
      toggleTrackSelection(index);
    } else {
      loadTrack(index, true);
    }
  }

  function renderPlaylist() {
    playlistEl.innerHTML = '';

    if (tracks.length === 0) {
      emptyState.style.display = 'block';
      playlistEl.style.display = 'none';
    } else {
      emptyState.style.display = 'none';
      playlistEl.style.display = 'block';
    }

    tracks.forEach((track, i) => {
      const li = document.createElement('li');
      li.tabIndex = 0;
      li.setAttribute('aria-current', i === currentIndex ? 'true' : 'false');
      const classes = [];
      if (i === currentIndex) classes.push('active');
      if (selectionMode && selectedIndices.has(i)) classes.push('selected');
      li.className = classes.join(' ');

      if (selectionMode) {
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'track-checkbox';
        checkbox.checked = selectedIndices.has(i);
        checkbox.addEventListener('click', (ev) => ev.stopPropagation());
        checkbox.addEventListener('change', () => toggleTrackSelection(i));
        li.appendChild(checkbox);
      } else {
        const indexEl = document.createElement('span');
        indexEl.className = 'track-index';
        indexEl.textContent = String(i + 1).padStart(2, '0');
        li.appendChild(indexEl);
      }

      const infoEl = document.createElement('div');
      infoEl.className = 'track-info';
      const nameEl = document.createElement('div');
      nameEl.className = 't-name';
      nameEl.textContent = track.name;
      infoEl.appendChild(nameEl);

      const durEl = document.createElement('span');
      durEl.className = 't-dur';
      durEl.textContent = track.duration ? formatTime(track.duration) : '--:--';

      li.appendChild(infoEl);
      li.appendChild(durEl);

      if (!selectionMode) {
        const removeBtn = document.createElement('button');
        removeBtn.className = 'remove-btn';
        removeBtn.setAttribute('aria-label', 'Remover da playlist');
        removeBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12"/></svg>';
        removeBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          removeTrack(i);
        });
        li.appendChild(removeBtn);
      }

      li.addEventListener('click', () => activateTrack(i));
      li.addEventListener('keydown', (e) => {
        if (e.target !== li) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activateTrack(i);
        }
      });

      playlistEl.appendChild(li);
    });

    trackCounterEl.textContent = tracks.length === 0
      ? '0 / 0'
      : `${currentIndex + 1} / ${tracks.length}`;

    updateSelectionUI();
  }

  // ---- Seleção múltipla / apagar em lote ----

  function setSelectionMode(on) {
    selectionMode = on;
    if (!on) selectedIndices.clear();
    selectModeBtn.textContent = on ? 'Cancelar' : 'Selecionar';
    selectModeBtn.classList.toggle('on', on);
    selectModeBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    selectionToolbar.classList.toggle('hidden', !on);
    renderPlaylist();
  }

  function toggleTrackSelection(i) {
    if (selectedIndices.has(i)) selectedIndices.delete(i);
    else selectedIndices.add(i);
    renderPlaylist();
  }

  function updateSelectionUI() {
    const n = selectedIndices.size;
    selectionCountLabel.textContent = n + ' selecionada(s)';
    deleteSelectedBtn.disabled = n === 0;
    selectAllCheckbox.checked = tracks.length > 0 && n === tracks.length;
  }

  selectModeBtn.addEventListener('click', () => setSelectionMode(!selectionMode));
  cancelSelectBtn.addEventListener('click', () => setSelectionMode(false));

  selectAllCheckbox.addEventListener('change', () => {
    selectedIndices = selectAllCheckbox.checked
      ? new Set(tracks.map((_, i) => i))
      : new Set();
    renderPlaylist();
  });

  deleteSelectedBtn.addEventListener('click', () => {
    if (selectedIndices.size === 0) return;
    const n = selectedIndices.size;
    if (!confirm(`Apagar ${n} música(s) selecionada(s) da playlist?`)) return;
    removeTracksBulk(Array.from(selectedIndices));
    setSelectionMode(false);
  });

  deleteAllBtn.addEventListener('click', () => {
    if (tracks.length === 0) return;
    if (!confirm('Apagar TODAS as músicas da playlist? Essa ação não pode ser desfeita.')) return;
    deleteAllTracks();
  });

  function resetPlayerToEmpty() {
    currentIndex = -1;
    getActive().pause();
    getActive().removeAttribute('src');
    trackNameEl.textContent = 'Nenhuma música carregada';
    trackNameEl.classList.add('empty');
    setPlayingState(false);
    progressFill.style.width = '0%';
    currentTimeEl.textContent = '00:00';
    durationTimeEl.textContent = '00:00';
    progressWrap.setAttribute('aria-valuenow', '0');
    progressWrap.setAttribute('aria-valuetext', '00:00 de 00:00');
    progressWrap.setAttribute('aria-disabled', 'true');
  }

  // Remove um ou vários índices de uma vez. Localiza a faixa que estava
  // tocando pela referência do objeto (não pelo índice antigo), porque
  // remover várias faixas de uma vez desloca os índices restantes.
  function removeTracksBulk(indices) {
    const toRemove = new Set(indices);
    const currentTrackObj = currentIndex !== -1 ? tracks[currentIndex] : null;

    tracks.filter((t, i) => toRemove.has(i)).forEach(t => URL.revokeObjectURL(t.url));
    tracks = tracks.filter((t, i) => !toRemove.has(i));

    resetInactive();

    if (tracks.length === 0) {
      resetPlayerToEmpty();
    } else if (currentTrackObj) {
      const newIndex = tracks.indexOf(currentTrackObj);
      if (newIndex === -1) {
        // a faixa que estava tocando foi apagada
        resetPlayerToEmpty();
      } else {
        // mesma faixa, só o índice mudou — sem precisar recarregar o áudio
        currentIndex = newIndex;
      }
    }

    renderPlaylist();
  }

  function deleteAllTracks() {
    tracks.forEach(t => URL.revokeObjectURL(t.url));
    tracks = [];
    resetInactive();
    resetPlayerToEmpty();
    renderPlaylist();
  }

  function removeTrack(index) {
    removeTracksBulk([index]);
  }

  // Stops/clears the inactive element and cancels any pending gapless
  // preload or crossfade bookkeeping. Called whenever the "next track"
  // that was silently prepared no longer applies (manual skip, playlist
  // edit, new track loaded directly, etc).
  function resetInactive() {
    const inactive = getInactive();
    inactive.pause();
    inactive.removeAttribute('src');
    try { inactive.load(); } catch (e) {}
    const ig = getInactiveGain();
    if (ig && audioCtx) {
      ig.gain.cancelScheduledValues(audioCtx.currentTime);
      ig.gain.value = 1;
    }
    pendingNextIndex = null;
    gaplessPreloaded = false;
    transitioning = false;
  }

  function loadTrack(index, autoPlay) {
    if (index < 0 || index >= tracks.length) return;
    resetInactive();
    currentIndex = index;
    const track = tracks[index];
    const el = getActive();

    const ag = getActiveGain();
    if (ag && audioCtx) {
      ag.gain.cancelScheduledValues(audioCtx.currentTime);
      ag.gain.value = 1;
    }

    el.src = track.url;
    el.dataset.trackIndex = String(index);
    el.currentTime = 0;
    trackNameEl.textContent = track.name;
    trackNameEl.classList.remove('empty');
    progressFill.style.width = '0%';
    currentTimeEl.textContent = '00:00';
    durationTimeEl.textContent = track.duration ? formatTime(track.duration) : '00:00';
    progressWrap.setAttribute('aria-valuenow', '0');
    progressWrap.setAttribute('aria-valuetext', `00:00 de ${formatTime(track.duration || 0)}`);
    progressWrap.setAttribute('aria-disabled', track.duration ? 'false' : 'true');

    renderPlaylist();
    scrollActiveIntoView();
    updateMediaSessionMetadata(track);

    if (autoPlay) {
      playAudio();
    }
  }

  function scrollActiveIntoView() {
    const active = playlistEl.querySelector('li.active');
    if (active) active.scrollIntoView({ block: 'nearest' });
  }

  function setPlayingState(playing) {
    isPlaying = playing;
    playIcon.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
    playBtn.setAttribute('aria-label', playing ? 'Pausar' : 'Reproduzir');
    playBtn.setAttribute('title', playing ? 'Pausar' : 'Reproduzir');
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
    }
    if (playing) {
      if (!rafId) animateVisualizer();
    } else {
      stopVisualizer();
    }
  }

  function playAudio() {
    if (currentIndex === -1) {
      if (tracks.length === 0) return;
      loadTrack(0, true);
      return;
    }
    // Resume Web Audio synchronously from the user's play gesture. Mobile
    // browsers may otherwise keep the connected media element muted.
    setupAudioContext();
    const resumePromise = audioCtx && audioCtx.state === 'suspended'
      ? audioCtx.resume().catch(() => {})
      : Promise.resolve();
    // Call play in the same user gesture; some mobile browsers reject it if
    // we wait for AudioContext.resume() to finish first.
    const playPromise = getActive().play();
    Promise.all([resumePromise, playPromise])
      .then(() => setPlayingState(true))
      .catch(() => {});
  }

  function pauseAudio() {
    getActive().pause();
    if (transitioning) getInactive().pause();
    setPlayingState(false);
  }

  playBtn.addEventListener('click', () => {
    if (isPlaying) pauseAudio();
    else playAudio();
  });

  function getNextIndex() {
    if (tracks.length === 0) return -1;
    if (shuffleOn) {
      if (tracks.length === 1) return 0;
      let next;
      do {
        next = Math.floor(Math.random() * tracks.length);
      } while (next === currentIndex);
      return next;
    }
    return (currentIndex + 1) % tracks.length;
  }

  function getPrevIndex() {
    if (tracks.length === 0) return -1;
    if (shuffleOn && shuffleHistory.length > 0) {
      return shuffleHistory.pop();
    }
    return (currentIndex - 1 + tracks.length) % tracks.length;
  }

  // Manual skips are always instant (no crossfade) — crossfade only
  // applies to the automatic transition when a track naturally finishes.
  nextBtn.addEventListener('click', () => {
    if (tracks.length === 0) return;
    if (shuffleOn) shuffleHistory.push(currentIndex);
    const next = getNextIndex();
    if (next !== -1) loadTrack(next, true);
  });

  prevBtn.addEventListener('click', () => {
    if (tracks.length === 0) return;
    if (getActive().currentTime > 3) {
      getActive().currentTime = 0;
      return;
    }
    const prev = getPrevIndex();
    if (prev !== -1) loadTrack(prev, true);
  });

  shuffleBtn.addEventListener('click', () => {
    shuffleOn = !shuffleOn;
    shuffleBtn.classList.toggle('on', shuffleOn);
    shuffleBtn.setAttribute('aria-pressed', shuffleOn ? 'true' : 'false');
    shuffleHistory = [];
  });

  repeatBtn.addEventListener('click', () => {
    repeatOn = !repeatOn;
    repeatBtn.classList.toggle('on', repeatOn);
    repeatBtn.setAttribute('aria-pressed', repeatOn ? 'true' : 'false');
  });

  // ---- Sleep timer ---------------------------------------------------

  function fadeOutAndPause(duration) {
    const ag = getActiveGain();
    if (audioCtx && ag) {
      const now = audioCtx.currentTime;
      ag.gain.cancelScheduledValues(now);
      ag.gain.setValueAtTime(ag.gain.value, now);
      ag.gain.linearRampToValueAtTime(0, now + duration);
      setTimeout(() => {
        pauseAudio();
        if (audioCtx) {
          ag.gain.cancelScheduledValues(audioCtx.currentTime);
          ag.gain.value = 1;
        }
      }, duration * 1000 + 50);
    } else {
      pauseAudio();
    }
  }

  function clearSleepTimer() {
    if (sleepTimeoutId) clearTimeout(sleepTimeoutId);
    if (sleepLabelInterval) clearInterval(sleepLabelInterval);
    sleepTimeoutId = null;
    sleepLabelInterval = null;
    sleepEndAt = null;
    sleepAtTrackEnd = false;
  }

  function clearSleepUI() {
    clearSleepTimer();
    sleepLabelEl.textContent = 'Sleep Timer';
    sleepBtn.classList.remove('on');
  }

  function updateSleepLabel() {
    if (!sleepEndAt) return;
    const remaining = Math.max(0, sleepEndAt - Date.now());
    const m = Math.floor(remaining / 60000);
    const s = Math.floor((remaining % 60000) / 1000);
    sleepLabelEl.textContent = m + ':' + String(s).padStart(2, '0');
  }

  function setSleepMinutes(mins) {
    clearSleepTimer();
    sleepEndAt = Date.now() + mins * 60000;
    sleepBtn.classList.add('on');
    updateSleepLabel();
    sleepLabelInterval = setInterval(updateSleepLabel, 1000);
    sleepTimeoutId = setTimeout(() => {
      fadeOutAndPause(5);
      clearSleepUI();
    }, mins * 60000);
  }

  function setSleepAtTrackEnd() {
    clearSleepTimer();
    sleepAtTrackEnd = true;
    sleepBtn.classList.add('on');
    sleepLabelEl.textContent = 'Para no fim da música';
  }

  // Checked right before an automatic track transition would happen.
  // Returns true (and stops playback) if the user asked to stop here.
  function checkSleepAtEnd() {
    if (!sleepAtTrackEnd) return false;
    clearSleepUI();
    fadeOutAndPause(3);
    return true;
  }

  function closeAllPopovers() {
    document.querySelectorAll('.extra-menu.open').forEach(m => m.classList.remove('open'));
    document.querySelectorAll('.extra-btn').forEach(b => b.setAttribute('aria-expanded', 'false'));
  }

  function togglePopover(btn, menu) {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !menu.classList.contains('open');
      closeAllPopovers();
      if (willOpen) {
        menu.classList.add('open');
        btn.setAttribute('aria-expanded', 'true');
      }
    });
  }

  togglePopover(crossfadeBtn, crossfadeMenu);
  togglePopover(sleepBtn, sleepMenu);
  document.addEventListener('click', closeAllPopovers);
  menuStopPropagation(crossfadeMenu);
  menuStopPropagation(sleepMenu);
  function menuStopPropagation(menu) {
    menu.addEventListener('click', (e) => e.stopPropagation());
  }

  crossfadeMenu.querySelectorAll('button').forEach(b => {
    b.addEventListener('click', () => {
      crossfadeDuration = parseInt(b.dataset.value, 10);
      localStorage.setItem('plinq_crossfade', String(crossfadeDuration));
      crossfadeLabelEl.textContent = 'Crossfade: ' + (crossfadeDuration === 0 ? 'Desligado' : crossfadeDuration + 's');
      crossfadeBtn.classList.toggle('on', crossfadeDuration > 0);
      resetInactive();
      closeAllPopovers();
    });
  });

  sleepMenu.querySelectorAll('button').forEach(b => {
    b.addEventListener('click', () => {
      const v = b.dataset.min;
      if (v === 'off') clearSleepUI();
      else if (v === 'end') setSleepAtTrackEnd();
      else setSleepMinutes(parseInt(v, 10));
      closeAllPopovers();
    });
  });

  // Initialize crossfade label/button to match the persisted setting
  crossfadeLabelEl.textContent = 'Crossfade: ' + (crossfadeDuration === 0 ? 'Desligado' : crossfadeDuration + 's');
  crossfadeBtn.classList.toggle('on', crossfadeDuration > 0);

  // ---- Equalizador ----

  const eqBtn = document.getElementById('eq-btn');
  const eqMenu = document.getElementById('eq-menu');
  const eqLabelEl = document.getElementById('eq-label');
  const eqResetBtn = document.getElementById('eq-reset-btn');
  const eqSliders = eqMenu ? Array.from(eqMenu.querySelectorAll('input[type="range"]')) : [];

  function eqIsFlat() { return eqValues.every(v => v === 0); }

  function updateEqLabel() {
    eqLabelEl.textContent = 'Equalizador' + (eqIsFlat() ? '' : ' (ativo)');
    eqBtn.classList.toggle('on', !eqIsFlat());
  }

  function setEqBand(i, db) {
    eqValues[i] = db;
    if (eqFilters && eqFilters[i]) eqFilters[i].gain.value = db;
    saveEqValues();
    updateEqLabel();
  }

  eqSliders.forEach((slider, i) => {
    slider.value = String(eqValues[i] || 0);
    slider.addEventListener('input', () => setEqBand(i, parseFloat(slider.value)));
  });

  if (eqResetBtn) {
    eqResetBtn.addEventListener('click', () => {
      eqValues = EQ_BANDS.map(() => 0);
      eqSliders.forEach(s => { s.value = '0'; });
      if (eqFilters) eqFilters.forEach(f => { f.gain.value = 0; });
      saveEqValues();
      updateEqLabel();
    });
  }

  if (eqBtn && eqMenu) {
    togglePopover(eqBtn, eqMenu);
    menuStopPropagation(eqMenu);
  }
  updateEqLabel();

  // ---- Automatic transition engine (gapless preload / crossfade) ----

  // Instantly swaps which element is "active" — used both by the gapless
  // path (inactive element was already fully buffered ahead of time) and
  // at the end of a crossfade fade.
  function switchActiveTo(newIdx, trackIndex) {
    activeIdx = newIdx;
    currentIndex = trackIndex;
    const track = tracks[trackIndex];
    const el = getActive();
    if (track && el.duration && isFinite(el.duration)) {
      track.duration = el.duration;
    }
    trackNameEl.textContent = track ? track.name : 'Nenhuma música carregada';
    trackNameEl.classList.remove('empty');
    gaplessPreloaded = false;
    pendingNextIndex = null;
    updateProgressUI(el);
    renderPlaylist();
    scrollActiveIntoView();
    updateMediaSessionMetadata(track);
    setPlayingState(!el.paused);
  }

  function preloadGapless() {
    if (gaplessPreloaded || repeatOn) return;
    const next = getNextIndex();
    if (next === -1) return;
    pendingNextIndex = next;
    const el = getInactive();
    el.src = tracks[next].url;
    el.dataset.trackIndex = String(next);
    el.preload = 'auto';
    try { el.load(); } catch (e) {}
    gaplessPreloaded = true;
  }

  function startCrossfade() {
    if (transitioning || !audioCtx || !gains) return;
    if (checkSleepAtEnd()) return;
    if (repeatOn) return; // let the plain 'ended' handler loop the same track

    const nextIdx = pendingNextIndex !== null ? pendingNextIndex : getNextIndex();
    if (nextIdx === -1) return;

    transitioning = true;
    if (shuffleOn) shuffleHistory.push(currentIndex);

    const fromGain = getActiveGain();
    const toIdx = 1 - activeIdx;
    const toEl = els[toIdx];
    const toGain = gains[toIdx];
    const track = tracks[nextIdx];

    toEl.src = track.url;
    toEl.dataset.trackIndex = String(nextIdx);
    toEl.currentTime = 0;
    toGain.gain.cancelScheduledValues(audioCtx.currentTime);
    toGain.gain.setValueAtTime(0, audioCtx.currentTime);

    toEl.play().then(() => {
      const now = audioCtx.currentTime;
      const dur = crossfadeDuration;
      fromGain.gain.cancelScheduledValues(now);
      fromGain.gain.setValueAtTime(fromGain.gain.value, now);
      fromGain.gain.linearRampToValueAtTime(0, now + dur);
      toGain.gain.cancelScheduledValues(now);
      toGain.gain.setValueAtTime(0, now);
      toGain.gain.linearRampToValueAtTime(1, now + dur);

      setTimeout(() => {
        const oldIdx = activeIdx;
        const oldEl = els[oldIdx];
        const oldGain = gains[oldIdx];
        // Troca o elemento ativo ANTES de pausar o antigo: o evento pause do
        // elemento antigo passa a ser ignorado por onPause, evitando que o
        // botão volte para "Reproduzir" no meio da transição.
        switchActiveTo(toIdx, nextIdx);
        // Auto-healing: se o elemento de destino chegou pausado (corrida de
        // buffering / autoplay), a transição anterior deixava o player parado
        // em silêncio sem nem avisar. Retoma e sincroniza o botão.
        if (toEl.paused) {
          toEl.play().then(() => setPlayingState(true)).catch(() => setPlayingState(false));
        } else {
          setPlayingState(true);
        }
        oldEl.pause();
        oldEl.currentTime = 0;
        if (oldGain && audioCtx) {
          oldGain.gain.cancelScheduledValues(audioCtx.currentTime);
          oldGain.gain.value = 1;
        }
        transitioning = false;
      }, dur * 1000 + 50);
    }).catch(() => {
      transitioning = false;
    });
  }

  function maybePrepareNext(el) {
    if (transitioning || !el.duration || !isFinite(el.duration)) return;
    const remaining = el.duration - el.currentTime;
    if (crossfadeDuration > 0) {
      if (remaining <= crossfadeDuration) startCrossfade();
    } else {
      if (remaining <= 1.2) preloadGapless();
    }
  }

  function onEnded(e) {
    const el = e.currentTarget;
    if (el !== getActive() || transitioning) return;

    if (checkSleepAtEnd()) return;

    if (repeatOn) {
      el.currentTime = 0;
      el.play().then(() => setPlayingState(true)).catch(() => {});
      return;
    }

    if (crossfadeDuration === 0 && gaplessPreloaded && pendingNextIndex !== null) {
      // Next track is already buffered on the inactive element — swap
      // with essentially no gap instead of loading it from scratch.
      const nextIdx = pendingNextIndex;
      const toIdx = 1 - activeIdx;
      const toEl = els[toIdx];
      switchActiveTo(toIdx, nextIdx);
      toEl.currentTime = 0;
      toEl.play().then(() => setPlayingState(true)).catch(() => {});
      return;
    }

    if (shuffleOn) shuffleHistory.push(currentIndex);
    const next = getNextIndex();
    if (next !== -1) {
      loadTrack(next, true);
    } else {
      setPlayingState(false);
    }
  }

  function onLoadedMetadata(e) {
    const el = e.currentTarget;
    if (!el.duration || !isFinite(el.duration)) return;
    const trackIndex = Number(el.dataset.trackIndex);
    if (Number.isInteger(trackIndex) && tracks[trackIndex]) {
      tracks[trackIndex].duration = el.duration;
      renderPlaylist();
    }
    if (el === getActive()) {
      updateProgressUI(el);
    }
  }

  function onTimeUpdate(e) {
    const el = e.currentTarget;
    if (el !== getActive()) return;
    updateProgressUI(el);
    updateMediaSessionPosition(el);
    maybePrepareNext(el);
  }

  function onPlay(e) {
    if (e.currentTarget !== getActive()) return;
    resumeAudioContextIfNeeded();
    setPlayingState(true);
  }
  function onPause(e) {
    if (e.currentTarget === getActive()) setPlayingState(false);
  }

  els.forEach(el => {
    el.addEventListener('ended', onEnded);
    el.addEventListener('loadedmetadata', onLoadedMetadata);
    el.addEventListener('timeupdate', onTimeUpdate);
    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);
  });

  function seekFromPointer(e) {
    const el = getActive();
    if (!el.duration) return;
    const rect = progressWrap.getBoundingClientRect();
    const pct = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    el.currentTime = pct * el.duration;
    updateProgressUI(el);
  }

  progressWrap.addEventListener('click', seekFromPointer);
  progressWrap.addEventListener('keydown', (e) => {
    const el = getActive();
    if (!el.duration) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      seekBy(e.shiftKey ? 30 : 5);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      seekBy(e.shiftKey ? -30 : -5);
    } else if (e.key === 'Home') {
      e.preventDefault();
      el.currentTime = 0;
      updateProgressUI(el);
    } else if (e.key === 'End') {
      e.preventDefault();
      el.currentTime = Math.max(0, el.duration - 0.25);
      updateProgressUI(el);
    }
  });

  volumeSlider.addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    els.forEach(el => { el.volume = v; });
    volumeSlider.setAttribute('aria-valuetext', Math.round(v * 100) + '%');
  });
  els.forEach(el => { el.volume = parseFloat(volumeSlider.value); });
  volumeSlider.setAttribute('aria-valuetext', Math.round(parseFloat(volumeSlider.value) * 100) + '%');

  // Keyboard shortcuts (ignored while typing or interacting with controls)
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented) return;
    const target = e.target instanceof Element ? e.target : null;
    if (target && target.closest('input, textarea, select, button, a, [role="slider"], [contenteditable="true"]')) return;
    if (e.code === 'Space') {
      e.preventDefault();
      playBtn.click();
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      nextBtn.click();
    } else if (e.code === 'ArrowLeft') {
      e.preventDefault();
      prevBtn.click();
    } else if (e.code === 'Escape') {
      closeAllPopovers();
    }
  });

  // ---- Media Session API (controles no SO / lock screen / notificação) ----

  function setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    // play sempre toca e pause sempre pausa: alternar (click) podia inverter
    // o estado quando o sistema já tinha pausado/retomado o áudio sozinho.
    navigator.mediaSession.setActionHandler('play', () => {
      if (isPlaying) resumeAudioContextIfNeeded();
      else playAudio();
    });
    navigator.mediaSession.setActionHandler('pause', () => {
      if (isPlaying) pauseAudio();
    });
    navigator.mediaSession.setActionHandler('previoustrack', () => prevBtn.click());
    navigator.mediaSession.setActionHandler('nexttrack', () => nextBtn.click());
    navigator.mediaSession.setActionHandler('seekto', (details) => {
      if (details.seekTime != null) getActive().currentTime = details.seekTime;
    });
  }

  function updateMediaSessionMetadata(track) {
    if (!track) return;
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.name,
      artist: 'Plinq',
    });
  }

  function updateMediaSessionPosition(el) {
    if (!('mediaSession' in navigator) || !('setPositionState' in navigator.mediaSession)) return;
    if (!el.duration || !isFinite(el.duration)) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: el.duration,
        playbackRate: el.playbackRate,
        position: el.currentTime,
      });
    } catch (e) {}
  }

  setupMediaSession();
  renderPlaylist();
  progressWrap.setAttribute('aria-disabled', 'true');

  // Ponte usada por outras partes do app (persistence.js e futuras abas).
  window.PlinqPlayer = {
    pause() {
      if (isPlaying) pauseAudio();
    },

    // Devolve os controles da tela de bloqueio ao player local (usado pela
    // aba Rádios quando a rádio para).
    restoreMediaSession() {
      setupMediaSession();
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
        if (currentIndex >= 0 && tracks[currentIndex]) updateMediaSessionMetadata(tracks[currentIndex]);
      }
    },

    // Usado pelo persistence.js para adicionar arquivos vindos de
    // File System Access API (mesma validação/ordenação de sempre).
    addFiles(fileList) {
      addFilesToPlaylist(fileList);
    },

    // Usado pelo persistence.js para salvar o estado a cada poucos
    // segundos e ao fechar a aba.
    getState() {
      if (currentIndex === -1 || !tracks[currentIndex]) return null;
      return {
        trackName: tracks[currentIndex].name,
        position: getActive().currentTime || 0,
        isPlaying,
        volume: parseFloat(volumeSlider.value),
        shuffle: shuffleOn,
        repeat: repeatOn,
      };
    },

    // Usado pelo persistence.js para retomar a sessão anterior.
    restoreState(state) {
      if (!state) return;
      if (typeof state.volume === 'number') {
        volumeSlider.value = String(state.volume);
        els.forEach(el => { el.volume = state.volume; });
        volumeSlider.setAttribute('aria-valuetext', Math.round(state.volume * 100) + '%');
      }
      if (state.shuffle) {
        shuffleOn = true;
        shuffleBtn.classList.add('on');
        shuffleBtn.setAttribute('aria-pressed', 'true');
      }
      if (state.repeat) {
        repeatOn = true;
        repeatBtn.classList.add('on');
        repeatBtn.setAttribute('aria-pressed', 'true');
      }
      if (state.trackName) {
        const idx = tracks.findIndex(t => t.name === state.trackName);
        if (idx !== -1) {
          loadTrack(idx, false);
          const el = getActive();
          const seek = () => {
            el.currentTime = state.position || 0;
            el.removeEventListener('loadedmetadata', seek);
          };
          el.addEventListener('loadedmetadata', seek);
        }
      }
    },

    // Usado pelo playlists.js para salvar a playlist ativa antes de trocar.
    // Retorna { file } (não a url — url de blob local é revogada na troca).
    getTracksSnapshot() {
      return tracks.map(t => ({ file: t.file, url: t.url, name: t.name, duration: t.duration }));
    },

    // Usado pelo playlists.js para carregar outra playlist no player.
    // Recria as blob URLs dos arquivos locais (as antigas já foram revogadas).
    replaceTracks(newTracks) {
      tracks.forEach(t => { if (t.file) URL.revokeObjectURL(t.url); });
      resetInactive();
      tracks = (newTracks || []).map(t => {
        if (t.file) return { file: t.file, url: URL.createObjectURL(t.file), name: t.name, duration: t.duration };
        return { file: null, url: t.url, name: t.name, duration: t.duration };
      });
      resetPlayerToEmpty();
      renderPlaylist();
    },

    // Usado pelo playlists.js pra sair do modo de seleção ao trocar de playlist.
    exitSelectionMode() {
      setSelectionMode(false);
    },
  };
})();


// ==========================================================
// Curtida local (sem API externa)
//
// O estado fica somente neste navegador. Não existe contador
// global falso nem dependência de serviço de terceiros.
// ==========================================================

(function () {
  const likeBtn = document.getElementById('like-btn');
  const likeLabel = document.getElementById('like-label');
  const likeTotal = document.getElementById('like-total');
  if (!likeBtn || !likeLabel) return;

  let liked = false;

  // Contador global (Cloudflare Pages Function + D1). Se a API falhar, o
  // botão continua funcionando e o número só não aparece.
  const isLocalDevelopment = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  const likesApi = (isLocalDevelopment ? '' : 'https://plinq-music-player.pages.dev') + '/api/likes';

  function showTotal(total) {
    if (!likeTotal || typeof total !== 'number') return;
    likeTotal.textContent = total.toLocaleString('pt-BR') + (total === 1 ? ' curtida' : ' curtidas');
  }

  async function callLikes(method) {
    try {
      const response = await fetch(likesApi, { method, headers: { Accept: 'application/json' } });
      if (!response.ok) return;
      const data = await response.json();
      showTotal(data.total);
    } catch (e) {
      /* sem conexão: mantém o número que já estava na tela */
    }
  }

  function render(animate) {
    likeBtn.classList.toggle('liked', liked);
    likeBtn.setAttribute('aria-pressed', String(liked));
    likeBtn.setAttribute('aria-label', liked ? 'Descurtir o Plinq neste aparelho' : 'Curtir o Plinq neste aparelho');
    likeLabel.textContent = liked ? 'Curtido' : 'Curtir';
    if (animate && liked) {
      likeBtn.classList.remove('pop');
      void likeBtn.offsetWidth; // reinicia a animação
      likeBtn.classList.add('pop');
    }
  }

  // persistence.js carrega com defer: só existe depois do parse do HTML.
  function storage() {
    const api = window.PlinqPlayer;
    return api && typeof api.getLiked === 'function' ? api : null;
  }

  async function init() {
    const api = storage();
    if (!api) return;
    try {
      liked = await api.getLiked();
    } catch (e) {
      liked = false;
    }
    render(false);
  }

  likeBtn.addEventListener('click', async () => {
    liked = !liked;
    render(true);
    // Toda curtida soma no total online; descurtir não diminui.
    if (liked) callLikes('POST');
    const api = storage();
    if (api) {
      try { await api.setLiked(liked); } catch (e) { /* estado fica só na tela */ }
    }
  });

  likeBtn.addEventListener('animationend', () => likeBtn.classList.remove('pop'));

  render(false);
  callLikes('GET');
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
// Sleep Timer code
