// ==========================================================
// Plinq - abas e Rádios do Rio
//
// - Lista fixa das rádios escolhidas pelo titular (poucos bytes).
// - O endereço atual de cada transmissão vem do catálogo aberto Radio
//   Browser, consultado só quando a aba "Rádios" é aberta, e fica guardado
//   por 24h neste aparelho. Só endereços https são usados.
// - O áudio sai direto do servidor oficial da rádio, num <audio> próprio,
//   fora do Web Audio (streams de outra origem sem CORS ficariam mudos lá),
//   por isso o equalizador não se aplica às rádios.
// - Nada é gravado, baixado ou retransmitido pelo Plinq.
// ==========================================================

(function () {
  'use strict';

  const STATIONS = [
    { id: 'jbfm', name: 'JB FM', freq: '99,9', site: 'https://jb.fm/', search: 'JB FM', match: /\bjb\s*fm\b/i, color: '#e8b04b' },
    // Endereços oficiais fixos (stream): o catálogo só tem a versão http da
    // Mix Rio e um servidor de outra praça da FM O Dia. Conferidos no Chrome
    // em 04/12/2026 no player oficial de cada rádio (FM O Dia com região Rio).
    { id: 'mixrio', name: 'Mix Rio FM', freq: '102,1', site: 'https://mixriofm.com.br/', color: '#ff4f9a', stream: 'https://playerservices.streamtheworld.com/api/livestream-redirect/MIXRIOAAC.aac' },
    { id: 'fmodia', name: 'FM O Dia', freq: '100,5', site: 'https://www.fmodia.com.br/', color: '#ff8a3d', stream: 'https://streaming.livespanel.com:8016/fmodia' },
    { id: 'positividade', name: 'Positividade FM', freq: '104,5', site: 'https://positividade.fm/', search: 'Positividade', match: /positividade/i, color: '#5ad17a' },
    { id: 'tupi', name: 'Super Rádio Tupi', freq: '96,5', site: 'https://tupi.fm/', search: 'Tupi', match: /\btupi\b/i, color: '#4fa3ff' },
  ];

  const API_MIRRORS = [
    'https://de1.api.radio-browser.info',
    'https://nl1.api.radio-browser.info',
    'https://at1.api.radio-browser.info',
  ];
  const CACHE_KEY = 'plinq_radio_streams_v3';
  const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

  // ---- Abas -------------------------------------------------------------
  const tabButtons = Array.from(document.querySelectorAll('.main-tab'));
  const panels = {};
  tabButtons.forEach((btn) => { panels[btn.dataset.tab] = document.getElementById('tab-' + btn.dataset.tab); });

  function showTab(name) {
    tabButtons.forEach((btn) => {
      const active = btn.dataset.tab === name;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    Object.keys(panels).forEach((key) => {
      if (panels[key]) panels[key].classList.toggle('active', key === name);
    });
    if (name === 'radios') loadStreams();
    window.dispatchEvent(new CustomEvent('plinq:tab', { detail: name }));
  }

  tabButtons.forEach((btn) => btn.addEventListener('click', () => showTab(btn.dataset.tab)));

  // ---- Rádios -----------------------------------------------------------
  const list = document.getElementById('radio-list');
  const statusEl = document.getElementById('radios-status');
  const nowEl = document.getElementById('radio-now');
  const nowLabel = document.getElementById('radio-now-label');
  const audio = document.getElementById('radio-el');
  if (!list || !audio) return;

  let streams = {}; // id -> url https
  let loading = null;
  let currentId = null;

  function setStatus(text) {
    if (statusEl) statusEl.textContent = text || '';
  }

  function readCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || typeof data.at !== 'number' || Date.now() - data.at > CACHE_TTL_MS) return null;
      return data.streams && typeof data.streams === 'object' ? data.streams : null;
    } catch (e) {
      return null;
    }
  }

  function writeCache(value) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), streams: value }));
    } catch (e) { /* armazenamento indisponível: só não guarda */ }
  }

  function isHttps(url) {
    return typeof url === 'string' && /^https:\/\//i.test(url);
  }

  async function fetchJson(path) {
    for (const base of API_MIRRORS) {
      try {
        const response = await fetch(base + path, { headers: { Accept: 'application/json' } });
        if (response.ok) return await response.json();
      } catch (e) { /* tenta o próximo espelho */ }
    }
    throw new Error('catálogo indisponível');
  }

  function pickBest(station, results) {
    if (!Array.isArray(results)) return null;
    const candidates = results.filter((r) => r
      && station.match.test(String(r.name || ''))
      && isHttps(r.url_resolved || r.url)
      && r.lastcheckok !== 0);
    const inRio = (r) => /rio de janeiro/i.test(String(r.state || '')) ? 1 : 0;
    candidates.sort((a, b) => (inRio(b) - inRio(a)) || ((b.votes || 0) - (a.votes || 0)));
    const best = candidates[0];
    return best ? (isHttps(best.url_resolved) ? best.url_resolved : best.url) : null;
  }

  // Rádios com endereço oficial fixo (stream) sempre usam esse endereço.
  function withFallbacks(found) {
    const merged = Object.assign({}, found);
    STATIONS.forEach((st) => {
      if (isHttps(st.stream)) merged[st.id] = st.stream;
    });
    return merged;
  }

  async function resolveStation(station) {
    const query = new URLSearchParams({
      name: station.search,
      countrycode: 'BR',
      hidebroken: 'true',
      order: 'votes',
      reverse: 'true',
      limit: '25',
    });
    const results = await fetchJson('/json/stations/search?' + query.toString());
    return pickBest(station, results);
  }

  function loadStreams() {
    if (loading) return loading;
    const cached = readCache();
    if (cached) {
      streams = withFallbacks(cached);
      render();
      loading = Promise.resolve();
      return loading;
    }
    setStatus('Carregando rádios…');
    const toResolve = STATIONS.filter((st) => !isHttps(st.stream));
    loading = Promise.all(toResolve.map((st) => resolveStation(st).then(
      (url) => [st.id, url],
      () => [st.id, null]
    ))).then((pairs) => {
      const fromCatalog = {};
      pairs.forEach(([id, url]) => { if (url) fromCatalog[id] = url; });
      const found = withFallbacks(fromCatalog);
      streams = found;
      if (Object.keys(fromCatalog).length) writeCache(fromCatalog);
      else loading = null; // permite tentar de novo ao reabrir a aba
      setStatus(Object.keys(found).length ? '' : 'Não foi possível carregar as rádios agora. Verifique a internet e tente de novo.');
      render();
    });
    return loading;
  }

  function initials(name) {
    return name.replace(/\b(FM|Rádio|Super)\b/gi, '').trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || 'FM';
  }

  function render() {
    list.textContent = '';
    STATIONS.forEach((st) => {
      const available = Boolean(streams[st.id]);
      const playing = currentId === st.id && !audio.paused;

      const li = document.createElement('li');
      li.className = 'radio-item' + (playing ? ' playing' : '') + (available ? '' : ' unavailable');

      const logo = document.createElement('span');
      logo.className = 'radio-logo';
      logo.style.setProperty('--radio-color', st.color);
      logo.textContent = initials(st.name);
      logo.setAttribute('aria-hidden', 'true');

      const info = document.createElement('div');
      info.className = 'radio-info';
      const title = document.createElement('strong');
      title.textContent = st.name;
      const meta = document.createElement('span');
      meta.textContent = st.freq + ' FM · ';
      const link = document.createElement('a');
      link.href = st.site;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'site oficial';
      meta.appendChild(link);
      if (!available && loading) {
        const off = document.createElement('em');
        off.textContent = ' · indisponível agora';
        meta.appendChild(off);
      }
      info.append(title, meta);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'radio-play';
      btn.disabled = !available;
      btn.setAttribute('aria-label', (playing ? 'Pausar ' : 'Ouvir ') + st.name);
      btn.setAttribute('aria-pressed', String(playing));
      btn.innerHTML = playing
        ? '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6,4 20,12 6,20"/></svg>';
      btn.addEventListener('click', () => toggle(st));

      li.append(logo, info, btn);
      list.appendChild(li);
    });

    const current = STATIONS.find((s) => s.id === currentId);
    if (nowEl) {
      nowEl.classList.toggle('hidden', !current);
      if (current && nowLabel) nowLabel.textContent = (audio.paused ? 'Pausado: ' : 'Tocando: ') + current.name;
    }
  }

  function setMediaSession(st) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: st.name, artist: st.freq + ' FM · ao vivo', album: 'Rádios do Rio · Plinq' });
      navigator.mediaSession.setActionHandler('play', () => { if (currentId) play(STATIONS.find((s) => s.id === currentId)); });
      navigator.mediaSession.setActionHandler('pause', () => stop(false));
      navigator.mediaSession.setActionHandler('previoustrack', null);
      navigator.mediaSession.setActionHandler('nexttrack', null);
      navigator.mediaSession.setActionHandler('seekto', null);
    } catch (e) { /* navegador sem suporte completo */ }
  }

  function releaseMediaSession() {
    const api = window.PlinqPlayer;
    if (api && typeof api.restoreMediaSession === 'function') api.restoreMediaSession();
  }

  function play(st) {
    const url = st && streams[st.id];
    if (!url) return;
    const api = window.PlinqPlayer;
    if (api && typeof api.pause === 'function') api.pause(); // nunca dois áudios ao mesmo tempo
    if (currentId !== st.id || audio.src !== url) {
      audio.src = url;
      currentId = st.id;
    }
    setStatus('Conectando a ' + st.name + '…');
    setMediaSession(st);
    audio.play().then(() => setStatus('')).catch(() => {
      setStatus('Não foi possível tocar ' + st.name + ' agora. Tente outra rádio.');
      render();
    });
    render();
  }

  // full = true libera a conexão (troca para música local, por exemplo).
  function stop(full) {
    audio.pause();
    if (full) {
      audio.removeAttribute('src');
      audio.load();
      currentId = null;
      releaseMediaSession();
    }
    render();
  }

  function toggle(st) {
    if (currentId === st.id && !audio.paused) stop(false);
    else play(st);
  }

  audio.addEventListener('playing', () => {
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
    setStatus('');
    render();
  });
  audio.addEventListener('pause', () => {
    if ('mediaSession' in navigator && currentId) navigator.mediaSession.playbackState = 'paused';
    render();
  });
  audio.addEventListener('error', () => {
    if (!currentId) return;
    const st = STATIONS.find((s) => s.id === currentId);
    setStatus('A transmissão de ' + (st ? st.name : 'rádio') + ' caiu. Tente de novo em instantes.');
    render();
  });

  // Música local ou do Descobrir começou: a rádio para e libera a conexão.
  ['audio-el', 'audio-el-2', 'audius-el'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('play', () => { if (currentId) stop(true); });
  });

  render();
})();
