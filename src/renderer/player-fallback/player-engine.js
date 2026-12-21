/**
 * /player/player-engine.js — Innertainment Media Unified Remote Player Engine (v2.0.0)
 *
 * Dynamically loaded by BOTH:
 *  - Innertainment Media Mobile PWA (/mobile/)
 *  - Innertainment Media Desktop App (Electron — Windows/macOS/Linux)
 *
 * Whenever you upgrade this file on innertainment.media (new controls, speeds, sleep timers,
 * audio queue, HLS/MP4 support, chapters, captions, or visual polish), EVERY installed Desktop
 * and Mobile app automatically receives the upgraded Video, Podcast & Music player on next launch!
 */

export const PLAYER_ENGINE_VERSION = '2.0.5';
const REMOTE_PLAYER_ORIGIN = 'https://innertainment.media';
const META_MEM_CACHE = new Map();
const ENG_MEM_CACHE = new Map();

function fmtCompact(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num < 0) return '0';
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return Math.floor(num).toLocaleString();
}

let ytApiPromise = null;

function ensureYouTubeApi() {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      try { prev?.(); } catch {}
      resolve(window.YT);
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
    setTimeout(() => resolve(window.YT || null), 7000);
  });
  return ytApiPromise;
}

function updateMediaSession({ title, artist, artwork, onPlay, onPause, onPrev, onNext, onSeekBy }) {
  try {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: String(title || 'Innertainment Media'),
      artist: String(artist || 'Innertainment Media'),
      album: 'Innertainment Media',
      artwork: artwork ? [{ src: artwork, sizes: '512x512', type: 'image/jpeg' }] : [],
    });
    navigator.mediaSession.setActionHandler('play', onPlay || null);
    navigator.mediaSession.setActionHandler('pause', onPause || null);
    navigator.mediaSession.setActionHandler('previoustrack', onPrev || null);
    navigator.mediaSession.setActionHandler('nexttrack', onNext || null);
    navigator.mediaSession.setActionHandler('seekbackward', onSeekBy ? () => onSeekBy(-15) : null);
    navigator.mediaSession.setActionHandler('seekforward', onSeekBy ? () => onSeekBy(15) : null);
  } catch {}
}

function fmtSec(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

/**
 * Mounts an upgraded Video or Podcast player into `stageEl` + enhanced control bar into `controlsEl`.
 * Supports YouTube (IFrame API) AND direct HTML5 MP4/WebM streams, with:
 *  - Speed control (0.75x - 2x)
 *  - -15s / +15s (Video) or -15s / +30s (Podcast) quick skip
 *  - Podcast Video <-> Audio-Only Mini Mode
 *  - Sleep Timer (15m / 30m / 60m)
 *  - Picture-in-Picture & Fullscreen
 *  - Exact live progress callbacks & auto-next support
 */
export function mountUnifiedMediaStage({
  stageEl,
  controlsEl,
  item,
  startSeconds = 0,
  onProgress,
  onEnded,
  onNext,
  onAudioFallback,
  getAuthToken,
  isAuthenticated,
  onRequireAuth,
  apiOrigin,
}) {
  if (!stageEl || !item) return { destroy() {} };

  let ytPlayer = null;
  let bridgeIframe = null;
  let bridgeId = '';
  let bridgeMsgHandler = null;
  let bridgeLastPos = Number(startSeconds || 0);
  let bridgeLastDur = Number(item.durationSec || item.durationSeconds || 0);
  let videoEl = null;
  let pollTimer = null;
  let sleepTimer = null;
  let sleepEndsAt = 0;
  let sleepTickTimer = null;
  let viewTimer = null;
  let currentRate = 1;
  let audioOnlyMode = false;
  let destroyed = false;

  const apiBase = String(apiOrigin || REMOTE_PLAYER_ORIGIN).replace(/\/+$/, '');
  const isPodcast = item.mediaType === 'podcast' || item.section === 'podcasts';
  const skipForwardSec = isPodcast ? 30 : 15;
  const isDirectVideo = Boolean(
    item.videoUrl && /\.(mp4|webm|m3u8|mov)(\?|$)/i.test(String(item.videoUrl))
  );
  const ytId = item.youtubeId || item.yt || '';
  const needsHttpsBridge =
    typeof window !== 'undefined' &&
    (window.location.protocol === 'file:' || window.location.origin === 'null' || !/^https?:/i.test(window.location.protocol));

  stageEl.innerHTML = '';

  const sendBridgeCmd = (cmd, extra = {}) => {
    if (!bridgeIframe?.contentWindow) return;
    try {
      bridgeIframe.contentWindow.postMessage({ target: 'im-player-bridge', bridgeId, cmd, ...extra }, '*');
    } catch {}
  };

  const getPosAndDur = () => {
    if (videoEl) {
      return {
        pos: Number(videoEl.currentTime || 0),
        dur: Number(videoEl.duration || item.durationSec || item.durationSeconds || 0),
      };
    }
    if (bridgeIframe) {
      return {
        pos: bridgeLastPos,
        dur: bridgeLastDur || Number(item.durationSec || item.durationSeconds || 0),
      };
    }
    if (ytPlayer && typeof ytPlayer.getCurrentTime === 'function') {
      return {
        pos: Number(ytPlayer.getCurrentTime() || 0),
        dur: Number(ytPlayer.getDuration?.() || item.durationSec || item.durationSeconds || 0),
      };
    }
    return { pos: 0, dur: Number(item.durationSec || item.durationSeconds || 0) };
  };

  const seekBy = (deltaSec) => {
    if (bridgeIframe) {
      sendBridgeCmd('seekBy', { delta: deltaSec });
      return;
    }
    const { pos, dur } = getPosAndDur();
    const target = Math.max(0, Math.min(dur || pos + deltaSec, pos + deltaSec));
    if (videoEl) videoEl.currentTime = target;
    else if (ytPlayer?.seekTo) ytPlayer.seekTo(target, true);
    onProgress?.(target, dur);
  };

  const setSpeed = (rate) => {
    currentRate = Number(rate) || 1;
    if (bridgeIframe) sendBridgeCmd('setSpeed', { rate: currentRate });
    else if (videoEl) videoEl.playbackRate = currentRate;
    else if (ytPlayer?.setPlaybackRate) ytPlayer.setPlaybackRate(currentRate);
  };

  const pausePlayback = () => {
    if (bridgeIframe) sendBridgeCmd('pause');
    else if (videoEl) videoEl.pause();
    else if (ytPlayer?.pauseVideo) ytPlayer.pauseVideo();
  };

  const resumePlayback = () => {
    if (bridgeIframe) sendBridgeCmd('play');
    else if (videoEl) videoEl.play().catch(() => {});
    else if (ytPlayer?.playVideo) ytPlayer.playVideo();
  };

  const clearSleep = () => {
    if (sleepTimer) clearTimeout(sleepTimer);
    if (sleepTickTimer) clearInterval(sleepTickTimer);
    sleepTimer = null;
    sleepTickTimer = null;
    sleepEndsAt = 0;
  };

  // Render upgraded Player Control Bar
  if (controlsEl) {
    controlsEl.className = 'im-uplayer-bar';
    controlsEl.innerHTML = `
      <div class="im-uplayer-group">
        <button type="button" class="im-up-btn" data-up="back" title="Rewind 15 seconds">↺ -15s</button>
        <button type="button" class="im-up-btn" data-up="fwd" title="Skip forward ${skipForwardSec} seconds">+${skipForwardSec}s ↻</button>
        <select class="im-up-select" data-up="speed" aria-label="Playback speed" title="Playback Speed">
          <option value="0.75">0.75× Speed</option>
          <option value="1" selected>1.0× Normal</option>
          <option value="1.25">1.25× Speed</option>
          <option value="1.5">1.5× Speed</option>
          <option value="1.75">1.75× Speed</option>
          <option value="2">2.0× Speed</option>
        </select>
        ${
          isPodcast
            ? `<select class="im-up-select" data-up="sleep" aria-label="Sleep Timer" title="Podcast Sleep Timer">
                 <option value="0">⏱ Sleep: Off</option>
                 <option value="15">⏱ Sleep: 15m</option>
                 <option value="30">⏱ Sleep: 30m</option>
                 <option value="60">⏱ Sleep: 60m</option>
               </select>
               <button type="button" class="im-up-btn" data-up="audio-mode" title="Toggle Audio-Only Background Mode">🎧 Audio Mode</button>`
            : ''
        }
      </div>
      <div class="im-uplayer-group">
        <span class="im-up-meta" data-up="live-meta">Player v${PLAYER_ENGINE_VERSION}</span>
        <button type="button" class="im-up-btn" data-up="like" title="Like this video">👍 <span data-up="like-count">0</span></button>
        ${isDirectVideo ? '<button type="button" class="im-up-btn" data-up="pip" title="Picture-in-Picture">⧉ PiP</button>' : ''}
        <button type="button" class="im-up-btn" data-up="fs" title="Fullscreen">⛶ Fullscreen</button>
        ${onNext ? '<button type="button" class="im-up-btn im-up-accent" data-up="next" title="Play Next">Next ⏭</button>' : ''}
      </div>
    `;

    // Hydrate dynamic embed specifics (views, upload year, definition) & low-call site engagement
    const metaEl = controlsEl.querySelector('[data-up="live-meta"]');
    const likeBtn = controlsEl.querySelector('[data-up="like"]');
    const likeCountEl = controlsEl.querySelector('[data-up="like-count"]');
    const itemId = String(item.id || ytId || '').trim();

    const readLikes = () => {
      try { return new Set(JSON.parse(localStorage.getItem('foundation_video_likes_v1') || '[]')); } catch { return new Set(); }
    };
    const isLiked = () => readLikes().has(itemId);
    if (likeBtn && isLiked()) likeBtn.classList.add('im-up-accent');

    if (itemId) {
      const cachedMeta = ytId ? META_MEM_CACHE.get(ytId) : null;
      const cachedEng = ENG_MEM_CACHE.get(itemId);
      const applyLiveMeta = (m, st) => {
        if (destroyed) return;
        if (likeCountEl) likeCountEl.textContent = fmtCompact(st?.likes || 0);
        if (metaEl && !sleepEndsAt) {
          const bits = [];
          const views = m?.viewCount ?? ((Number(item.views || 0) + Number(st?.views || 0)) || 0);
          if (views > 0) bits.push(`👁 ${fmtCompact(views)}`);
          const yr = m?.uploadYear || (String(item.date || '').match(/(\d{4})/) || [])[1];
          if (yr) bits.push(`📅 ${yr}`);
          if (m?.definition) bits.push(m.definition);
          if (bits.length) metaEl.textContent = bits.join(' · ');
        }
      };

      if (cachedMeta !== undefined || cachedEng) {
        applyLiveMeta(cachedMeta || null, cachedEng || { views: 0, likes: 0, comments: 0 });
      }

      Promise.all([
        ytId && !META_MEM_CACHE.has(ytId)
          ? fetch(`${apiBase}/api/video-meta?ids=${encodeURIComponent(ytId)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
          : Promise.resolve(null),
        !cachedEng || Date.now() - (cachedEng._ts || 0) > 60_000
          ? fetch(`${apiBase}/api/video-engagement?ids=${encodeURIComponent(itemId)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
          : Promise.resolve(null),
      ]).then(([metaRes, engRes]) => {
        if (destroyed) return;
        const m = metaRes?.items?.[ytId] || metaRes?.items?.[`yt:${ytId}`] || cachedMeta || null;
        if (ytId && m) META_MEM_CACHE.set(ytId, m);
        const st = engRes?.stats?.[itemId]
          ? { ...engRes.stats[itemId], _ts: Date.now() }
          : (cachedEng || { views: 0, likes: 0, comments: 0 });
        if (engRes?.stats?.[itemId]) ENG_MEM_CACHE.set(itemId, st);
        applyLiveMeta(m, st);
      });

      // Count 1 qualified view per session after 5s of active playback (cancelled cleanly if closed early)
      viewTimer = setTimeout(() => {
        if (destroyed) return;
        try {
          const seen = new Set(JSON.parse(sessionStorage.getItem('foundation_video_viewed_session_v1') || '[]'));
          if (seen.has(itemId)) return;
          seen.add(itemId);
          sessionStorage.setItem('foundation_video_viewed_session_v1', JSON.stringify([...seen]));
        } catch {}
        fetch(`${apiBase}/api/video-engagement`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'view', videoId: itemId }),
          keepalive: true,
        }).catch(() => {});
      }, 5000);
    }

    likeBtn?.addEventListener('click', async () => {
      if (!itemId) return;
      const authed = typeof isAuthenticated === 'function' ? Boolean(isAuthenticated()) : Boolean(isAuthenticated);
      let token = '';
      if (typeof getAuthToken === 'function') {
        try { token = String((await getAuthToken()) || '').trim(); } catch {}
      }
      if (!authed && !token) {
        if (typeof onRequireAuth === 'function') {
          onRequireAuth('Sign in to like this content.');
        } else if (metaEl) {
          metaEl.textContent = '🔒 Sign in to like';
        }
        return;
      }
      const set = readLikes();
      const prevLiked = set.has(itemId);
      const nextLiked = !prevLiked;
      const prevCountText = likeCountEl ? likeCountEl.textContent : '0';
      if (nextLiked) set.add(itemId); else set.delete(itemId);
      try { localStorage.setItem('foundation_video_likes_v1', JSON.stringify([...set])); } catch {}
      likeBtn.classList.toggle('im-up-accent', nextLiked);
      if (likeCountEl) {
        const cur = Number(String(prevCountText || '0').replace(/[^0-9]/g, '')) || 0;
        likeCountEl.textContent = fmtCompact(Math.max(0, cur + (nextLiked ? 1 : -1)));
      }
      try {
        const headers = { 'Content-Type': 'application/json' };
        if (token) headers.Authorization = `Bearer ${token}`;
        const r = await fetch(`${apiBase}/api/video-engagement`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ action: nextLiked ? 'like' : 'unlike', videoId: itemId }),
        });
        if (r.status === 401) {
          // Revert optimistic state if server rejected auth
          if (prevLiked) set.add(itemId); else set.delete(itemId);
          try { localStorage.setItem('foundation_video_likes_v1', JSON.stringify([...set])); } catch {}
          likeBtn.classList.toggle('im-up-accent', prevLiked);
          if (likeCountEl) likeCountEl.textContent = prevCountText;
          if (typeof onRequireAuth === 'function') onRequireAuth('Please sign in to like this content.');
          return;
        }
        if (r.ok) {
          const d = await r.json().catch(() => ({}));
          if (d?.stats) {
            ENG_MEM_CACHE.set(itemId, { ...d.stats, _ts: Date.now() });
            if (likeCountEl) likeCountEl.textContent = fmtCompact(d.stats.likes || 0);
          }
        }
      } catch {}
    });

    controlsEl.querySelector('[data-up="back"]')?.addEventListener('click', () => seekBy(-15));
    controlsEl.querySelector('[data-up="fwd"]')?.addEventListener('click', () => seekBy(skipForwardSec));
    controlsEl.querySelector('[data-up="speed"]')?.addEventListener('change', (e) => setSpeed(e.target.value));
    controlsEl.querySelector('[data-up="next"]')?.addEventListener('click', () => onNext?.());
    controlsEl.querySelector('[data-up="pip"]')?.addEventListener('click', async () => {
      try {
        if (videoEl && document.pictureInPictureEnabled) {
          if (document.pictureInPictureElement) await document.exitPictureInPicture();
          else await videoEl.requestPictureInPicture();
        }
      } catch {}
    });
    controlsEl.querySelector('[data-up="fs"]')?.addEventListener('click', () => {
      try {
        const target = videoEl || stageEl;
        if (document.fullscreenElement) document.exitFullscreen();
        else target.requestFullscreen?.();
      } catch {}
    });
    controlsEl.querySelector('[data-up="sleep"]')?.addEventListener('change', (e) => {
      clearSleep();
      const mins = Number(e.target.value || 0);
      const meta = controlsEl.querySelector('[data-up="live-meta"]');
      if (mins <= 0) {
        if (meta) meta.textContent = `Player v${PLAYER_ENGINE_VERSION}`;
        return;
      }
      sleepEndsAt = Date.now() + mins * 60_000;
      sleepTimer = setTimeout(() => {
        pausePlayback();
        clearSleep();
        if (meta) meta.textContent = '⏱ Sleep timer paused';
      }, mins * 60_000);
      sleepTickTimer = setInterval(() => {
        const rem = Math.max(0, Math.round((sleepEndsAt - Date.now()) / 1000));
        if (meta) meta.textContent = `⏱ Sleep in ${fmtSec(rem)}`;
      }, 1000);
    });
    controlsEl.querySelector('[data-up="audio-mode"]')?.addEventListener('click', (e) => {
      if (item.audioUrl && typeof onAudioFallback === 'function') {
        pausePlayback();
        onAudioFallback(item);
        return;
      }
      audioOnlyMode = !audioOnlyMode;
      stageEl.classList.toggle('im-uplayer-audio-only', audioOnlyMode);
      e.currentTarget.textContent = audioOnlyMode ? '🎬 Show Video' : '🎧 Audio Mode';
    });
  }

  // Mount Direct Native HTML5 Video OR YouTube IFrame Player
  if (isDirectVideo) {
    videoEl = document.createElement('video');
    videoEl.src = item.videoUrl;
    videoEl.poster = item.thumbnail || '';
    videoEl.controls = true;
    videoEl.autoplay = true;
    videoEl.playsInline = true;
    videoEl.style.cssText = 'width:100%;height:100%;background:#000;display:block;';
    stageEl.appendChild(videoEl);
    videoEl.addEventListener('loadedmetadata', () => {
      if (startSeconds > 5 && startSeconds < (videoEl.duration || 0) - 5) {
        videoEl.currentTime = startSeconds;
      }
      const h = videoEl.videoHeight || 0;
      const resLabel = h >= 2160 ? '4K UHD' : h >= 1440 ? '1440p' : h >= 1080 ? '1080p HD' : h >= 720 ? '720p HD' : '';
      const metaElNow = controlsEl?.querySelector('[data-up="live-meta"]');
      if (resLabel && metaElNow && !sleepEndsAt && !metaElNow.textContent.includes(resLabel)) {
        metaElNow.textContent = metaElNow.textContent && !metaElNow.textContent.startsWith('Player v')
          ? `${metaElNow.textContent} · ${resLabel}`
          : resLabel;
      }
    });
    videoEl.addEventListener('ended', () => onEnded?.());
    pollTimer = setInterval(() => {
      if (destroyed || !videoEl || videoEl.paused) return;
      onProgress?.(videoEl.currentTime, videoEl.duration || item.durationSec || 0);
    }, 3000);
  } else if (ytId && needsHttpsBridge) {
    // Desktop file:// origin -> use HTTPS bridge on innertainment.media so YouTube always gets a valid HTTPS Referer & avoids Error 153!
    bridgeId = `im-br-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    bridgeIframe = document.createElement('iframe');
    const qs = new URLSearchParams({
      v: ytId,
      start: String(Math.max(0, Math.floor(startSeconds || 0))),
      autoplay: '1',
      rate: String(currentRate),
      bid: bridgeId,
    });
    bridgeIframe.src = `${REMOTE_PLAYER_ORIGIN}/player/embed?${qs.toString()}`;
    bridgeIframe.style.cssText = 'width:100%;height:100%;border:0;display:block;background:#000;';
    bridgeIframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen');
    bridgeIframe.setAttribute('allowfullscreen', '');
    bridgeIframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    stageEl.appendChild(bridgeIframe);

    bridgeMsgHandler = (ev) => {
      if (destroyed) return;
      const msg = ev.data;
      if (!msg || msg.source !== 'im-player-bridge' || msg.bridgeId !== bridgeId) return;
      if (msg.type === 'progress') {
        bridgeLastPos = Number(msg.pos || 0);
        if (msg.dur) bridgeLastDur = Number(msg.dur);
        if (bridgeLastPos > 0) onProgress?.(bridgeLastPos, bridgeLastDur);
      } else if (msg.type === 'ready' && msg.dur) {
        bridgeLastDur = Number(msg.dur);
      } else if (msg.type === 'ended') {
        onEnded?.();
      }
    };
    window.addEventListener('message', bridgeMsgHandler);
  } else if (ytId) {
    const mountDiv = document.createElement('div');
    mountDiv.id = `im-yt-stage-${Date.now()}`;
    mountDiv.style.cssText = 'width:100%;height:100%;';
    stageEl.appendChild(mountDiv);

    ensureYouTubeApi().then((YT) => {
      if (destroyed) return;
      if (YT && YT.Player) {
        ytPlayer = new YT.Player(mountDiv.id, {
          videoId: ytId,
          host: 'https://www.youtube-nocookie.com',
          playerVars: {
            autoplay: 1,
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            origin: window.location.origin,
            start: Math.max(0, Math.floor(startSeconds || 0)),
          },
          events: {
            onReady: () => {
              if (currentRate !== 1) setSpeed(currentRate);
            },
            onStateChange: (ev) => {
              if (ev.data === 0) onEnded?.();
              if (ev.data === 1 || ev.data === 2) {
                const { pos, dur } = getPosAndDur();
                if (pos > 0) onProgress?.(pos, dur);
              }
            },
          },
        });
        pollTimer = setInterval(() => {
          if (destroyed || !ytPlayer?.getPlayerState) return;
          if (ytPlayer.getPlayerState() === 1) {
            const { pos, dur } = getPosAndDur();
            if (pos > 0) onProgress?.(pos, dur);
          }
        }, 3000);
      } else {
        // Fallback plain nocookie iframe
        const startParam = startSeconds > 5 ? `&start=${Math.floor(startSeconds)}` : '';
        stageEl.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(ytId)}?autoplay=1&rel=0&modestbranding=1${startParam}" style="width:100%;height:100%;border:0;display:block;" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen></iframe>`;
      }
    });
  } else {
    stageEl.innerHTML = `<div style="display:grid;place-items:center;height:100%;color:#94A3B8;padding:20px;text-align:center;">No playable stream URL attached to this title yet.</div>`;
  }

  updateMediaSession({
    title: item.title,
    artist: item.subtitle || 'Innertainment Media',
    artwork: item.thumbnail,
    onPlay: resumePlayback,
    onPause: pausePlayback,
    onNext,
    onSeekBy: seekBy,
  });

  return {
    version: PLAYER_ENGINE_VERSION,
    seekBy,
    setSpeed,
    pause: pausePlayback,
    play: resumePlayback,
    destroy() {
      destroyed = true;
      clearSleep();
      if (viewTimer) clearTimeout(viewTimer);
      if (pollTimer) clearInterval(pollTimer);
      if (bridgeMsgHandler) window.removeEventListener('message', bridgeMsgHandler);
      bridgeIframe = null;
      try { ytPlayer?.destroy?.(); } catch {}
      try { if (videoEl) { videoEl.pause(); videoEl.src = ''; } } catch {}
      stageEl.innerHTML = '';
      if (controlsEl) controlsEl.innerHTML = '';
    },
  };
}

/**
 * Upgraded Persistent Music & Audio Player Engine (Queue, Shuffle, Repeat, Speed, Media Session API).
 */
export function createUnifiedAudioEngine({ onStateChange, onProgress } = {}) {
  const audio = new Audio();
  audio.preload = 'metadata';

  let queue = [];
  let index = -1;
  let shuffle = false;
  let repeat = 'off'; // 'off' | 'all' | 'one'
  let speed = 1;
  let lastSavedPos = 0;

  const currentTrack = () => (index >= 0 && index < queue.length ? queue[index] : null);

  const emit = () => {
    onStateChange?.({
      version: PLAYER_ENGINE_VERSION,
      track: currentTrack(),
      index,
      queueLength: queue.length,
      isPlaying: !audio.paused,
      currentTime: Number(audio.currentTime || 0),
      duration: Number(audio.duration || currentTrack()?.durationSec || 0),
      volume: Number(audio.volume ?? 1),
      muted: Boolean(audio.muted),
      shuffle,
      repeat,
      speed,
    });
  };

  const playIndex = (idx, startAt = 0) => {
    if (!queue.length) return;
    index = ((idx % queue.length) + queue.length) % queue.length;
    const t = currentTrack();
    if (!t?.audioUrl) return;
    audio.src = t.audioUrl;
    audio.playbackRate = speed;
    if (startAt > 3) {
      audio.addEventListener(
        'loadedmetadata',
        () => {
          if (startAt < (audio.duration || 99999) - 3) audio.currentTime = startAt;
        },
        { once: true }
      );
    }
    audio.play().catch(() => {});
    lastSavedPos = startAt;
    updateMediaSession({
      title: t.title,
      artist: t.subtitle || 'Kav Ticket · Innertainment Media',
      artwork: t.thumbnail,
      onPlay: () => audio.play().catch(() => {}),
      onPause: () => audio.pause(),
      onPrev: prev,
      onNext: next,
      onSeekBy: (d) => { audio.currentTime = Math.max(0, (audio.currentTime || 0) + d); },
    });
    emit();
  };

  const next = () => {
    if (!queue.length) return;
    if (repeat === 'one') return playIndex(index, 0);
    if (shuffle && queue.length > 1) {
      let r = index;
      while (r === index) r = Math.floor(Math.random() * queue.length);
      return playIndex(r, 0);
    }
    if (index + 1 < queue.length) return playIndex(index + 1, 0);
    if (repeat === 'all') return playIndex(0, 0);
  };

  const prev = () => {
    if (!queue.length) return;
    if ((audio.currentTime || 0) > 4) {
      audio.currentTime = 0;
      emit();
      return;
    }
    playIndex(index - 1, 0);
  };

  audio.addEventListener('play', emit);
  audio.addEventListener('pause', () => {
    const t = currentTrack();
    if (t) onProgress?.(t, audio.currentTime || 0, audio.duration || t.durationSec || 0);
    emit();
  });
  audio.addEventListener('loadedmetadata', emit);
  audio.addEventListener('timeupdate', () => {
    const t = currentTrack();
    if (t && Math.abs((audio.currentTime || 0) - lastSavedPos) >= 4) {
      lastSavedPos = audio.currentTime || 0;
      onProgress?.(t, audio.currentTime || 0, audio.duration || t.durationSec || 0);
    }
    emit();
  });
  audio.addEventListener('ended', () => {
    const t = currentTrack();
    if (t) onProgress?.(t, audio.duration || t.durationSec || 0, audio.duration || t.durationSec || 0);
    next();
  });

  return {
    version: PLAYER_ENGINE_VERSION,
    audio,
    setQueue(tracks = []) {
      queue = (tracks || []).filter((t) => Boolean(t?.audioUrl));
      emit();
    },
    playTrack(track, allTracks = null, startAt = 0) {
      if (Array.isArray(allTracks) && allTracks.length) {
        queue = allTracks.filter((t) => Boolean(t?.audioUrl));
      }
      let idx = queue.findIndex((t) => t.id === track.id);
      if (idx < 0 && track?.audioUrl) {
        queue.unshift(track);
        idx = 0;
      }
      if (idx >= 0) playIndex(idx, startAt);
    },
    togglePlay() {
      if (!currentTrack()) return;
      if (audio.paused) audio.play().catch(() => {});
      else audio.pause();
    },
    next,
    prev,
    seek(sec) {
      audio.currentTime = Math.max(0, Number(sec) || 0);
      emit();
    },
    setVolume(v) {
      audio.volume = Math.max(0, Math.min(1, Number(v)));
      audio.muted = false;
      emit();
    },
    setSpeed(r) {
      speed = Number(r) || 1;
      audio.playbackRate = speed;
      emit();
    },
    toggleShuffle() {
      shuffle = !shuffle;
      emit();
    },
    cycleRepeat() {
      repeat = repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off';
      emit();
    },
    pause() {
      audio.pause();
    },
  };
}
