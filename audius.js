// ==========================================================
// Plinq - Descobrir (músicas em alta no Audius)
//
// - A lista "em alta" é buscada só quando a aba Descobrir é aberta e fica
//   guardada por 1h neste aparelho.
// - Cada música só começa a carregar quando a pessoa aperta play; o áudio
//   vem direto do Audius, num <audio> próprio (fora do Web Audio, então o
//   equalizador não se aplica aqui).
// - Sempre mostra o nome do artista com link para o perfil no Audius.
// - Nada é baixado nem guardado pelo Plinq.
// ==========================================================

(function () {
  'use strict';

  const API = 'https://api.audius.co/v1';
  const APP_NAME = 'Plinq';
  const LIMIT = 25;
  const CACHE_KEY = 'plinq_audius_trending_v1';
  const CACHE_TTL_MS = 60 * 60 * 1000;

  const list = document.getElementById('audius-list');
  const statusEl = document.getElementById('audius-status');
  const nowEl = document.getElementById('audius-now');
  const nowLabel = document.getElementById('audius-now-label');
  const audio = document.getElementById('audius-el');
  if (!list || !audio) return;

  let tracks = [];
  let loading = null;
  let currentIndex = -1;

  function setStatus(text) {
    if (statusEl) statusEl.textContent = text || '';
  }

  function readCache() {
    try {
      const data = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (!data || typeof data.at !== 'number' || Date.now() - data.at > CACHE_TTL_MS) return null;
      return Array.isArray(data.tracks) ? data.tracks : null;
    } catch (e) {
      return null;
    }
  }

  function writeCache(value) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), tracks: value }));
    } catch (e) { /* sem armazenamento: só não guarda */ }
  }

  function httpsOrEmpty(url) {
    return typeof url === 'string' && /^https:\/\//i.test(url) ? url : '';
  }

  // Guarda só o necessário (e só texto/URLs https) para a tela.
  function normalize(raw) {
    if (!raw || typeof raw.id !== 'string' || !raw.title || !raw.user) return null;
    if (raw.is_streamable === false) return null;
    const art = raw.artwork || {};
    return {
      id: raw.id,
      title: String(raw.title),
      artist: String(raw.user.name || raw.user.handle || 'Artista'),
      artistUrl: raw.user.handle ? 'https://audius.co/' + encodeURIComponent(raw.user.handle) : 'https://audius.co/',
      trackUrl: typeof raw.permalink === 'string' ? 'https://audius.co' + raw.permalink : 'https://audius.co/',
      artwork: httpsOrEmpty(art['150x150'] || art['480x480']),
      duration: typeof raw.duration === 'number' ? raw.duration : 0,
    };
  }

  function loadTrending() {
    if (loading) return loading;
    const cached = readCache();
    if (cached) {
      tracks = cached;
      render();
      loading = Promise.resolve();
      return loading;
    }
    setStatus('Carregando músicas em alta…');
    const url = API + '/tracks/trending?time=week&app_name=' + encodeURIComponent(APP_NAME);
    loading = fetch(url, { headers: { Accept: 'application/json' } })
      .then((response) => {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then((body) => {
        const items = Array.isArray(body && body.data) ? body.data : [];
        tracks = items.map(normalize).filter(Boolean).slice(0, LIMIT);
        if (!tracks.length) throw new Error('lista vazia');
        writeCache(tracks);
        setStatus('');
        render();
      })
      .catch(() => {
        loading = null; // tenta de novo ao reabrir a aba
        setStatus('Não foi possível carregar as músicas agora. Verifique a internet e tente de novo.');
        render();
      });
    return loading;
  }

  function formatTime(sec) {
    if (!sec) return '';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return m + ':' + String(s).padStart(2, '0');
  }

  function render() {
    list.textContent = '';
    tracks.forEach((t, i) => {
      const playing = i === currentIndex && !audio.paused;

      const li = document.createElement('li');
      li.className = 'audius-item' + (i === currentIndex ? ' playing' : '');

      const cover = document.createElement('span');
      cover.className = 'audius-cover';
      cover.setAttribute('aria-hidden', 'true');
      if (t.artwork) {
        const img = document.createElement('img');
        img.src = t.artwork;
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        cover.appendChild(img);
      } else {
        cover.textContent = String(i + 1);
      }

      const info = document.createElement('div');
      info.className = 'radio-info';
      const title = document.createElement('strong');
      title.textContent = t.title;
      const meta = document.createElement('span');
      const artist = document.createElement('a');
      artist.href = t.artistUrl;
      artist.target = '_blank';
      artist.rel = 'noopener noreferrer';
      artist.textContent = t.artist;
      meta.appendChild(artist);
      if (t.duration) meta.appendChild(document.createTextNode(' · ' + formatTime(t.duration)));
      info.append(title, meta);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'radio-play';
      btn.setAttribute('aria-label', (playing ? 'Pausar ' : 'Tocar ') + t.title + ' de ' + t.artist);
      btn.setAttribute('aria-pressed', String(playing));
      btn.innerHTML = playing
        ? '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6,4 20,12 6,20"/></svg>';
      btn.addEventListener('click', () => toggle(i));

      li.append(cover, info, btn);
      list.appendChild(li);
    });

    const current = tracks[currentIndex];
    if (nowEl) {
      nowEl.classList.toggle('hidden', !current);
      if (current && nowLabel) nowLabel.textContent = (audio.paused ? 'Pausado: ' : 'Tocando: ') + current.title + ' — ' + current.artist;
    }
  }

  function streamUrl(t) {
    return API + '/tracks/' + encodeURIComponent(t.id) + '/stream?app_name=' + encodeURIComponent(APP_NAME);
  }

  function setMediaSession(t) {
    if (!('mediaSession' in navigator)) return;
    try {
      const artwork = t.artwork ? [{ src: t.artwork, sizes: '150x150', type: 'image/jpeg' }] : [];
      navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: 'Descobrir · Audius', artwork });
      navigator.mediaSession.setActionHandler('play', () => resume());
      navigator.mediaSession.setActionHandler('pause', () => audio.pause());
      navigator.mediaSession.setActionHandler('previoustrack', () => playIndex(currentIndex - 1));
      navigator.mediaSession.setActionHandler('nexttrack', () => playIndex(currentIndex + 1));
      navigator.mediaSession.setActionHandler('seekto', (d) => { if (d.seekTime != null) audio.currentTime = d.seekTime; });
    } catch (e) { /* suporte parcial */ }
  }

  function pauseOthers() {
    const api = window.PlinqPlayer;
    if (api && typeof api.pause === 'function') api.pause();
    const radio = document.getElementById('radio-el');
    if (radio && !radio.paused) radio.pause();
  }

  function playIndex(i) {
    if (!tracks.length) return;
    const index = (i + tracks.length) % tracks.length;
    const t = tracks[index];
    pauseOthers();
    currentIndex = index;
    audio.src = streamUrl(t);
    setMediaSession(t);
    setStatus('');
    audio.play().catch(() => {
      setStatus('Não foi possível tocar "' + t.title + '" agora. Tente outra música.');
      render();
    });
    render();
  }

  function resume() {
    if (currentIndex < 0) return playIndex(0);
    pauseOthers();
    audio.play().catch(() => {});
  }

  function toggle(i) {
    if (i === currentIndex && !audio.paused) audio.pause();
    else if (i === currentIndex && audio.src) resume();
    else playIndex(i);
  }

  function stopAndRelease() {
    if (currentIndex < 0) return;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    currentIndex = -1;
    const api = window.PlinqPlayer;
    if (api && typeof api.restoreMediaSession === 'function') api.restoreMediaSession();
    render();
  }

  audio.addEventListener('playing', () => {
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
    render();
  });
  audio.addEventListener('pause', () => {
    if ('mediaSession' in navigator && currentIndex >= 0) navigator.mediaSession.playbackState = 'paused';
    render();
  });
  audio.addEventListener('ended', () => playIndex(currentIndex + 1));
  audio.addEventListener('error', () => {
    if (currentIndex < 0) return;
    setStatus('Essa música não carregou. Pulando para a próxima…');
    setTimeout(() => playIndex(currentIndex + 1), 1200);
  });

  // Música local ou rádio começou: o Descobrir para e libera a conexão.
  ['audio-el', 'audio-el-2', 'radio-el'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('play', stopAndRelease);
  });

  window.addEventListener('plinq:tab', (e) => {
    if (e.detail === 'descobrir') loadTrending();
  });

  render();
})();
