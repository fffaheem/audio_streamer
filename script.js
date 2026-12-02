(() => {
  // DOM Elements
  const mediaEl = document.getElementById("mediaEl");
  const mediaStage = document.getElementById("mediaStage");
  const ytWrapper = document.getElementById("ytWrapper");
  const videoActions = document.getElementById("videoActions");
  const toggleVideoBtn = document.getElementById("toggleVideoBtn");
  const fullscreenBtn = document.getElementById("fullscreenBtn");

  const urlInput = document.getElementById("urlInput");
  const loadUrlBtn = document.getElementById("loadUrlBtn");
  const fileInput = document.getElementById("fileInput");
  const dropOverlay = document.getElementById("dropOverlay");

  const trackTitle = document.getElementById("trackTitle");
  const statusBadge = document.getElementById("statusBadge");

  const timelineContainer = document.getElementById("timelineContainer");
  const canvas = document.getElementById("timelineCanvas");
  const ctx = canvas.getContext("2d");
  const hoverTooltip = document.getElementById("hoverTooltip");

  const currentTimeDisplay = document.getElementById("currentTimeDisplay");
  const durationDisplay = document.getElementById("durationDisplay");
  const jumpInput = document.getElementById("jumpInput");
  const jumpBtn = document.getElementById("jumpBtn");

  const zoomOutBtn = document.getElementById("zoomOutBtn");
  const zoomSlider = document.getElementById("zoomSlider");
  const zoomInBtn = document.getElementById("zoomInBtn");
  const zoomValue = document.getElementById("zoomValue");

  const playPauseBtn = document.getElementById("playPauseBtn");
  const btnBack30 = document.getElementById("btnBack30");
  const btnBack5 = document.getElementById("btnBack5");
  const btnBack1 = document.getElementById("btnBack1");
  const btnFwd1 = document.getElementById("btnFwd1");
  const btnFwd5 = document.getElementById("btnFwd5");
  const btnFwd30 = document.getElementById("btnFwd30");

  const speedSelect = document.getElementById("speedSelect");
  const muteBtn = document.getElementById("muteBtn");
  const volumeSlider = document.getElementById("volumeSlider");

  const setABtn = document.getElementById("setABtn");
  const setBBtn = document.getElementById("setBBtn");
  const clearLoopBtn = document.getElementById("clearLoopBtn");
  const loopStatus = document.getElementById("loopStatus");

  // State
  let mode = "none";            // 'none' | 'html5' | 'youtube'
  let ytPlayer = null;
  let ytReady = false;
  let ytApiPromise = null;

  let audioCtx = null;
  let peaks = null;
  let currentObjectUrl = null;
  let fetchAbortController = null;

  let zoom = 1;
  let viewStart = 0;
  let hoverX = null;
  let isDragging = false;
  let dragPreviewTime = null;
  let lastYtSeekTs = 0;
  let videoHidden = false;

  // Multi-touch pinch zoom tracking
  const activePointers = new Map();
  let pinchStartDist = 0;
  let pinchStartZoom = 1;

  let loopA = null;
  let loopB = null;

  const MAX_WAVEFORM_BYTES = 200 * 1024 * 1024;

  // Unified Player Adapter
  const player = {
    getDuration() {
      if (mode === "html5") return Number.isFinite(mediaEl.duration) ? mediaEl.duration : 0;
      if (mode === "youtube" && ytReady) {
        const d = ytPlayer.getDuration();
        return Number.isFinite(d) ? d : 0;
      }
      return 0;
    },
    getCurrentTime() {
      if (isDragging && dragPreviewTime !== null) return dragPreviewTime;
      if (mode === "html5") return mediaEl.currentTime || 0;
      if (mode === "youtube" && ytReady) return ytPlayer.getCurrentTime() || 0;
      return 0;
    },
    isPaused() {
      if (mode === "html5") return mediaEl.paused;
      if (mode === "youtube" && ytReady) {
        return ytPlayer.getPlayerState() !== window.YT?.PlayerState.PLAYING;
      }
      return true;
    },
    play() {
      if (mode === "html5") {
        mediaEl.play().catch(() => setStatus("Tap Play again to start playback", "warn"));
      } else if (mode === "youtube" && ytReady) {
        ytPlayer.playVideo();
      }
    },
    pause() {
      if (mode === "html5") mediaEl.pause();
      else if (mode === "youtube" && ytReady) ytPlayer.pauseVideo();
    },
    seek(seconds) {
      const dur = this.getDuration();
      if (!dur) return;
      const clamped = Math.max(0, Math.min(dur, seconds));
      if (mode === "html5") {
        mediaEl.currentTime = clamped;
      } else if (mode === "youtube" && ytReady) {
        ytPlayer.seekTo(clamped, true);
      }
    },
    setSpeed(rate) {
      if (mode === "html5") mediaEl.playbackRate = rate;
      else if (mode === "youtube" && ytReady) ytPlayer.setPlaybackRate(rate);
    },
    setVolume(vol01) {
      const clamped = Math.max(0, Math.min(1, vol01));
      if (mode === "html5") {
        mediaEl.volume = clamped;
        mediaEl.muted = clamped === 0;
      } else if (mode === "youtube" && ytReady) {
        ytPlayer.setVolume(Math.round(clamped * 100));
        if (clamped === 0) ytPlayer.mute();
        else ytPlayer.unMute();
      }
    },
    getVolume() {
      if (mode === "html5") return mediaEl.volume;
      if (mode === "youtube" && ytReady) return (ytPlayer.getVolume() || 0) / 100;
      return parseFloat(volumeSlider.value);
    },
    toggleMute() {
      if (mode === "html5") {
        mediaEl.muted = !mediaEl.muted;
        return mediaEl.muted;
      }
      if (mode === "youtube" && ytReady) {
        if (ytPlayer.isMuted()) {
          ytPlayer.unMute();
          return false;
        }
        ytPlayer.mute();
        return true;
      }
      return false;
    },
    getBufferedEnd() {
      const dur = this.getDuration();
      if (!dur) return 0;
      if (mode === "html5") {
        const cur = mediaEl.currentTime;
        for (let i = 0; i < mediaEl.buffered.length; i++) {
          if (mediaEl.buffered.start(i) <= cur + 1 && mediaEl.buffered.end(i) >= cur) {
            return mediaEl.buffered.end(i);
          }
        }
        return mediaEl.buffered.length ? mediaEl.buffered.end(mediaEl.buffered.length - 1) : 0;
      }
      if (mode === "youtube" && ytReady) {
        return (ytPlayer.getVideoLoadedFraction() || 0) * dur;
      }
      return 0;
    },
  };

  // Helpers
  function setStatus(text, type = "") {
    statusBadge.textContent = text;
    statusBadge.className = "status-badge" + (type ? ` ${type}` : "");
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "00:00";
    const total = Math.floor(sec);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  function parseTimeInput(str) {
    const clean = str.trim();
    if (!clean) return NaN;
    if (/^\d+(\.\d+)?$/.test(clean)) return parseFloat(clean);
    const parts = clean.split(":").map(Number);
    if (parts.some(Number.isNaN)) return NaN;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return NaN;
  }

  function extractYouTubeId(rawUrl) {
    try {
      const u = new URL(rawUrl);
      const host = u.hostname.replace(/^www\./, "").toLowerCase();
      if (host === "youtu.be") {
        return u.pathname.slice(1).split("/")[0] || null;
      }
      if (host.endsWith("youtube.com")) {
        if (u.searchParams.get("v")) return u.searchParams.get("v");
        const match = u.pathname.match(/^\/(embed|shorts|live|v)\/([^/?]+)/);
        if (match) return match[2];
      }
    } catch {
      return null;
    }
    return null;
  }

  function isLikelyAudioFile(name, mime = "") {
    if (mime.startsWith("audio/")) return true;
    return /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|weba)(\?.*)?$/i.test(name);
  }

  function getVisibleDuration() {
    const dur = player.getDuration();
    return dur > 0 ? dur / zoom : 0;
  }

  function clampViewStart() {
    const dur = player.getDuration();
    const maxStart = Math.max(0, dur - getVisibleDuration());
    viewStart = Math.max(0, Math.min(viewStart, maxStart));
  }

  function xToTime(x) {
    const width = canvas.clientWidth;
    const visDur = getVisibleDuration();
    if (!width || !visDur) return 0;
    const t = viewStart + (x / width) * visDur;
    return Math.max(0, Math.min(player.getDuration(), t));
  }

  function timeToX(time) {
    const width = canvas.clientWidth;
    const visDur = getVisibleDuration();
    if (!width || !visDur) return 0;
    return ((time - viewStart) / visDur) * width;
  }

  function seekTo(seconds) {
    const dur = player.getDuration();
    if (!dur) return;
    const clamped = Math.max(0, Math.min(dur, seconds));
    player.seek(clamped);
    ensurePlayheadVisible(clamped);
    updateTimeDisplays();
  }

  function seekBy(delta) {
    seekTo(player.getCurrentTime() + delta);
  }

  function ensurePlayheadVisible(targetTime = player.getCurrentTime()) {
    if (zoom <= 1 || !player.getDuration()) return;
    const visDur = getVisibleDuration();
    if (targetTime < viewStart || targetTime > viewStart + visDur) {
      viewStart = targetTime - visDur * 0.2;
      clampViewStart();
    }
  }

  function setZoom(newZoom, anchorRatio = 0.5) {
    const clamped = Math.max(1, Math.min(30, Math.round(newZoom * 2) / 2));
    const dur = player.getDuration();
    if (dur > 0) {
      const oldVis = dur / zoom;
      const anchorTime = viewStart + oldVis * anchorRatio;
      zoom = clamped;
      const newVis = dur / zoom;
      viewStart = anchorTime - newVis * anchorRatio;
      clampViewStart();
    } else {
      zoom = clamped;
    }
    zoomSlider.value = zoom;
    zoomValue.textContent = `${zoom.toFixed(1)}×`;
  }

  function clearLoop() {
    loopA = null;
    loopB = null;
    loopStatus.textContent = "";
  }

  function updateLoopDisplay() {
    if (loopA !== null && loopB !== null) {
      loopStatus.textContent = `${formatTime(loopA)} → ${formatTime(loopB)}`;
    } else if (loopA !== null) {
      loopStatus.textContent = `A: ${formatTime(loopA)}`;
    } else {
      loopStatus.textContent = "";
    }
  }

  function updatePlayButton() {
    playPauseBtn.textContent = player.isPaused() ? "▶ Play" : "⏸ Pause";
  }

  function setTimelineExpanded(hasWave) {
    timelineContainer.classList.toggle("compact", !hasWave);
  }

  // Load YouTube IFrame API on demand
  function ensureYouTubeApi() {
    if (window.YT && window.YT.Player) return Promise.resolve();
    if (ytApiPromise) return ytApiPromise;

    ytApiPromise = new Promise((resolve, reject) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        if (prev) prev();
        resolve();
      };
      const tag = document.createElement("script");
      tag.src = "https://www.youtube.com/iframe_api";
      tag.onerror = () => reject(new Error("Could not load YouTube API"));
      document.head.appendChild(tag);
    });
    return ytApiPromise;
  }

  // Reset between tracks
  function resetState(title) {
    if (fetchAbortController) {
      fetchAbortController.abort();
      fetchAbortController = null;
    }
    if (currentObjectUrl) {
      URL.revokeObjectURL(currentObjectUrl);
      currentObjectUrl = null;
    }

    mediaEl.pause();
    if (ytPlayer && ytReady) {
      try { ytPlayer.pauseVideo(); } catch {}
    }

    peaks = null;
    setTimelineExpanded(false);
    zoom = 1;
    viewStart = 0;
    zoomSlider.value = 1;
    zoomValue.textContent = "1.0×";
    videoHidden = false;
    mediaStage.classList.remove("yt-compact");
    clearLoop();

    trackTitle.textContent = title;
    playPauseBtn.textContent = "▶ Play";
  }

  // Waveform decoding (local files & CORS-enabled audio URLs)
  async function decodeWaveformFromBuffer(arrayBuffer) {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AC();
    }
    if (audioCtx.state === "suspended") {
      try { await audioCtx.resume(); } catch {}
    }
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
    const channelData = audioBuffer.getChannelData(0);
    const totalSamples = channelData.length;

    const targetPeaks = Math.min(Math.max(Math.floor(audioBuffer.duration * 15), 1200), 12000);
    const blockSize = Math.max(1, Math.floor(totalSamples / targetPeaks));
    const computed = new Float32Array(targetPeaks);

    let maxVal = 0;
    for (let i = 0; i < targetPeaks; i++) {
      const start = i * blockSize;
      const end = Math.min(start + blockSize, totalSamples);
      let peak = 0;
      const stride = Math.max(1, Math.floor((end - start) / 64));
      for (let j = start; j < end; j += stride) {
        const abs = Math.abs(channelData[j]);
        if (abs > peak) peak = abs;
      }
      computed[i] = peak;
      if (peak > maxVal) maxVal = peak;
    }

    if (maxVal > 0) {
      for (let i = 0; i < computed.length; i++) computed[i] /= maxVal;
    }

    peaks = computed;
    setTimelineExpanded(true);
    setStatus("Waveform ready", "ok");
  }

  // Loaders
  async function loadYouTube(videoId) {
    resetState(`YouTube Video (${videoId})`);
    mode = "youtube";

    mediaEl.classList.add("hidden");
    ytWrapper.classList.remove("hidden");
    mediaStage.classList.remove("hidden");
    videoActions.classList.remove("hidden");
    toggleVideoBtn.textContent = "Compact Video";
    fullscreenBtn.classList.add("hidden");

    if (window.location.protocol === "file:") {
      setStatus("YouTube blocks file:// (Error 153) — open via GitHub Pages or localhost", "warn");
    } else {
      setStatus("Loading YouTube player...");
    }

    try {
      await ensureYouTubeApi();
    } catch {
      setStatus("Failed to load YouTube IFrame API (check internet)", "error");
      return;
    }

    if (ytPlayer && ytReady) {
      ytPlayer.loadVideoById(videoId);
      ytPlayer.setPlaybackRate(parseFloat(speedSelect.value));
      ytPlayer.setVolume(Math.round(parseFloat(volumeSlider.value) * 100));
      setStatus("YouTube ready", "ok");
      return;
    }

    const params = new URLSearchParams({
      enablejsapi: "1",
      playsinline: "1",
      rel: "0",
    });
    if (window.location.protocol.startsWith("http")) {
      params.set("origin", window.location.origin);
    }

    ytWrapper.innerHTML = "";
    const iframe = document.createElement("iframe");
    iframe.id = "ytPlayerFrame";
    iframe.src = `https://www.youtube.com/embed/${videoId}?${params.toString()}`;
    iframe.allow =
      "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    ytWrapper.appendChild(iframe);

    ytPlayer = new window.YT.Player("ytPlayerFrame", {
      events: {
        onReady: (e) => {
          ytReady = true;
          e.target.setPlaybackRate(parseFloat(speedSelect.value));
          e.target.setVolume(Math.round(parseFloat(volumeSlider.value) * 100));
          const data = e.target.getVideoData?.();
          if (data?.title) trackTitle.textContent = data.title;
          setStatus("YouTube ready", "ok");
        },
        onStateChange: (e) => {
          updatePlayButton();
          const data = e.target.getVideoData?.();
          if (data?.title) trackTitle.textContent = data.title;
        },
        onError: (e) => {
          const msgMap = {
            2: "Invalid YouTube video ID",
            100: "Video not found or private",
            101: "Video owner disabled embedding",
            150: "Video owner disabled embedding",
            153: "Error 153: Open via GitHub Pages or localhost (not file://)",
          };
          setStatus(msgMap[e.data] || `YouTube error (${e.data})`, "error");
        },
      },
    });
  }

  async function loadFromUrl(rawUrl) {
    const url = rawUrl.trim();
    if (!url) return;

    const ytId = extractYouTubeId(url);
    if (ytId) {
      loadYouTube(ytId);
      return;
    }

    let displayName = url;
    try {
      const parsed = new URL(url);
      displayName = decodeURIComponent(parsed.pathname.split("/").pop() || url);
    } catch {
      setStatus("Invalid URL format", "error");
      return;
    }

    resetState(displayName);
    mode = "html5";
    setStatus("Loading media...");

    ytWrapper.classList.add("hidden");
    mediaEl.classList.remove("hidden");
    mediaStage.classList.add("hidden");
    videoActions.classList.add("hidden");
    fullscreenBtn.classList.remove("hidden");

    mediaEl.src = url;
    mediaEl.playbackRate = parseFloat(speedSelect.value);
    mediaEl.volume = parseFloat(volumeSlider.value);
    mediaEl.load();

    if (isLikelyAudioFile(displayName)) {
      fetchAbortController = new AbortController();
      try {
        const res = await fetch(url, { signal: fetchAbortController.signal });
        if (!res.ok) return;
        const len = parseInt(res.headers.get("Content-Length") || "0", 10);
        if (len > MAX_WAVEFORM_BYTES) return;
        const buffer = await res.arrayBuffer();
        if (mode === "html5") await decodeWaveformFromBuffer(buffer);
      } catch {
        // Silently stay in sleek progress bar mode
      }
    }
  }

  async function loadFromFile(file) {
    if (!file) return;
    resetState(file.name);
    mode = "html5";
    setStatus("Loading local file...");

    ytWrapper.classList.add("hidden");
    mediaEl.classList.remove("hidden");
    mediaStage.classList.add("hidden");
    videoActions.classList.add("hidden");
    fullscreenBtn.classList.remove("hidden");

    currentObjectUrl = URL.createObjectURL(file);
    mediaEl.src = currentObjectUrl;
    mediaEl.playbackRate = parseFloat(speedSelect.value);
    mediaEl.volume = parseFloat(volumeSlider.value);
    mediaEl.load();

    if (isLikelyAudioFile(file.name, file.type) && file.size <= MAX_WAVEFORM_BYTES) {
      setStatus("Decoding local waveform...");
      try {
        const buffer = await file.arrayBuffer();
        await decodeWaveformFromBuffer(buffer);
      } catch {
        setStatus("Ready", "ok");
      }
    }
  }

  // HTML5 Media Events
  mediaEl.addEventListener("loadedmetadata", () => {
    if (mode !== "html5") return;
    const hasVideo = mediaEl.videoWidth > 0 && mediaEl.videoHeight > 0;
    if (hasVideo) {
      mediaStage.classList.remove("hidden");
      videoActions.classList.remove("hidden");
      toggleVideoBtn.textContent = "Hide Video";
      setStatus("Video ready", "ok");
    } else if (!peaks) {
      setStatus("Audio ready", "ok");
    }
    updateTimeDisplays();
  });

  mediaEl.addEventListener("play", updatePlayButton);
  mediaEl.addEventListener("pause", updatePlayButton);
  mediaEl.addEventListener("error", () => {
    if (mode !== "html5") return;
    setStatus("Could not play this file/URL (unsupported codec or blocked link)", "error");
  });

  // Canvas Drawing
  function resizeCanvas() {
    const rect = timelineContainer.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
  }

  function pickTickInterval(visibleDuration, canvasWidth) {
    const niceIntervals = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800];
    const targetTicks = Math.max(4, Math.floor(canvasWidth / 100));
    const raw = visibleDuration / targetTicks;
    return niceIntervals.find((n) => n >= raw) || 3600;
  }

  function drawRoundedRect(x, y, w, h, r) {
    if (w <= 0) return;
    const rad = Math.min(r, h / 2, w / 2);
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(x, y, w, h, rad);
    } else {
      ctx.rect(x, y, w, h);
    }
    ctx.fill();
  }

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.width / dpr;
    const h = canvas.height / dpr;
    const rulerHeight = 22;
    const trackAreaH = h - rulerHeight;
    const midY = trackAreaH / 2;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const dur = player.getDuration();
    const hasDur = dur > 0;
    const cur = player.getCurrentTime();
    const visDur = getVisibleDuration();

    // Auto-follow playhead while zoomed in
    if (hasDur && !player.isPaused() && zoom > 1 && !isDragging) {
      if (cur > viewStart + visDur * 0.92 || cur < viewStart) {
        viewStart = cur - visDur * 0.15;
        clampViewStart();
      }
    }

    // Enforce A-B Loop
    if (loopA !== null && loopB !== null && !player.isPaused() && cur >= loopB) {
      player.seek(loopA);
    }

    // A-B Loop highlight
    if (hasDur && loopA !== null && loopB !== null) {
      const xA = timeToX(loopA);
      const xB = timeToX(loopB);
      ctx.fillStyle = "rgba(251, 191, 36, 0.16)";
      ctx.fillRect(xA, 0, xB - xA, trackAreaH);

      ctx.strokeStyle = "#fbbf24";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(xA, 0);
      ctx.lineTo(xA, trackAreaH);
      ctx.moveTo(xB, 0);
      ctx.lineTo(xB, trackAreaH);
      ctx.stroke();
    }

    if (hasDur && peaks) {
      // Waveform Mode
      ctx.strokeStyle = "rgba(148, 160, 184, 0.12)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(w, midY);
      ctx.stroke();

      const barWidth = 2;
      const step = 3;
      const barCount = Math.floor(w / step);
      const playheadX = timeToX(cur);

      for (let i = 0; i < barCount; i++) {
        const x = i * step;
        const t0 = viewStart + (x / w) * visDur;
        const t1 = viewStart + ((x + step) / w) * visDur;
        const idx0 = Math.max(0, Math.floor((t0 / dur) * peaks.length));
        const idx1 = Math.min(peaks.length - 1, Math.max(idx0, Math.floor((t1 / dur) * peaks.length)));

        let amp = 0;
        for (let k = idx0; k <= idx1; k++) {
          if (peaks[k] > amp) amp = peaks[k];
        }

        const barH = Math.max(2, amp * (trackAreaH * 0.84));
        ctx.fillStyle = x <= playheadX ? "#38bdf8" : "#475569";
        ctx.fillRect(x, midY - barH / 2, barWidth, barH);
      }
    } else if (hasDur) {
      // Precision Progress Bar Mode
      const padX = 10;
      const trackW = Math.max(10, w - padX * 2);
      const barH = 10;
      const barY = midY - barH / 2;

      const mapX = (px) => padX + (Math.max(0, Math.min(w, px)) / w) * trackW;
      const playheadX = mapX(timeToX(cur));
      const bufferedX = mapX(timeToX(player.getBufferedEnd()));

      ctx.fillStyle = "#232a3b";
      drawRoundedRect(padX, barY, trackW, barH, 5);

      if (bufferedX > padX) {
        ctx.fillStyle = "#364159";
        drawRoundedRect(padX, barY, bufferedX - padX, barH, 5);
      }

      if (playheadX > padX) {
        ctx.fillStyle = "#38bdf8";
        drawRoundedRect(padX, barY, playheadX - padX, barH, 5);
      }

      // Playhead thumb knob
      ctx.fillStyle = "#f8fafc";
      ctx.beginPath();
      ctx.arc(playheadX, midY, isDragging ? 9 : 7.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = "rgba(148, 160, 184, 0.5)";
      ctx.font = "13px system-ui, sans-serif";
      ctx.textAlign = "center";
      const placeholder = w < 420 ? "Load a URL or local file above" : "Paste an audio, MP4, MKV, or YouTube URL above — or drop a file here";
      ctx.fillText(placeholder, w / 2, midY + 4);
    }

    // Time Ruler along bottom
    ctx.fillStyle = "#111520";
    ctx.fillRect(0, trackAreaH, w, rulerHeight);
    ctx.strokeStyle = "#262d3f";
    ctx.beginPath();
    ctx.moveTo(0, trackAreaH);
    ctx.lineTo(w, trackAreaH);
    ctx.stroke();

    if (hasDur && visDur > 0) {
      const interval = pickTickInterval(visDur, w);
      const firstTick = Math.ceil(viewStart / interval) * interval;
      ctx.fillStyle = "#94a0b8";
      ctx.strokeStyle = "#475569";
      ctx.font = "11px ui-monospace, monospace";
      ctx.textAlign = "left";

      for (let t = firstTick; t <= viewStart + visDur; t += interval) {
        const tx = timeToX(t);
        ctx.beginPath();
        ctx.moveTo(tx, trackAreaH);
        ctx.lineTo(tx, trackAreaH + 5);
        ctx.stroke();
        if (tx < w - 44) {
          ctx.fillText(formatTime(t), tx + 4, trackAreaH + 16);
        }
      }

      if (peaks) {
        const px = timeToX(cur);
        if (px >= 0 && px <= w) {
          ctx.strokeStyle = "#f8fafc";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(px, 0);
          ctx.lineTo(px, trackAreaH);
          ctx.stroke();
        }
      }
    }

    // Hover / scrub guide line
    if (hoverX !== null && hasDur) {
      ctx.strokeStyle = "rgba(248, 250, 252, 0.35)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hoverX, 0);
      ctx.lineTo(hoverX, trackAreaH);
      ctx.stroke();
    }

    updateTimeDisplays();
    requestAnimationFrame(draw);
  }

  function updateTimeDisplays() {
    currentTimeDisplay.textContent = formatTime(player.getCurrentTime());
    durationDisplay.textContent = formatTime(player.getDuration());
  }

  // Pointer Scrubbing + Two-Finger Pinch Zoom
  function getCanvasX(e) {
    const rect = canvas.getBoundingClientRect();
    return Math.max(0, Math.min(rect.width, e.clientX - rect.left));
  }

  function showTooltip(x, time) {
    hoverTooltip.textContent = formatTime(time);
    hoverTooltip.style.left = `${Math.max(34, Math.min(canvas.clientWidth - 34, x))}px`;
    hoverTooltip.classList.remove("hidden");
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (!player.getDuration()) return;
    canvas.setPointerCapture(e.pointerId);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2) {
      // Switch to pinch-zoom mode
      isDragging = false;
      dragPreviewTime = null;
      const pts = [...activePointers.values()];
      pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      pinchStartZoom = zoom;
      return;
    }

    isDragging = true;
    const x = getCanvasX(e);
    hoverX = x;
    const t = xToTime(x);
    dragPreviewTime = t;
    showTooltip(x, t);
    seekTo(t);
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!player.getDuration()) return;

    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (activePointers.size === 2) {
      const pts = [...activePointers.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const rect = canvas.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (midX - rect.left) / rect.width));
      setZoom(pinchStartZoom * (dist / pinchStartDist), ratio);
      return;
    }

    const x = getCanvasX(e);
    hoverX = x;
    const t = xToTime(x);
    showTooltip(x, t);

    if (isDragging) {
      dragPreviewTime = t;
      const now = performance.now();
      if (mode !== "youtube" || now - lastYtSeekTs > 140) {
        player.seek(t);
        lastYtSeekTs = now;
      }
    }
  });

  function endPointer(e) {
    activePointers.delete(e.pointerId);
    if (isDragging && dragPreviewTime !== null) {
      seekTo(dragPreviewTime);
    }
    isDragging = false;
    dragPreviewTime = null;
    if (e.pointerType !== "mouse") {
      hoverX = null;
      hoverTooltip.classList.add("hidden");
    }
  }

  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);
  canvas.addEventListener("pointerleave", (e) => {
    if (!isDragging && e.pointerType === "mouse") {
      hoverX = null;
      hoverTooltip.classList.add("hidden");
    }
  });

  // Mouse Wheel Zoom / Pan
  timelineContainer.addEventListener(
    "wheel",
    (e) => {
      if (!player.getDuration()) return;
      e.preventDefault();
      if (e.shiftKey && zoom > 1) {
        viewStart += (e.deltaY > 0 ? 1 : -1) * (getVisibleDuration() * 0.15);
        clampViewStart();
      } else {
        const rect = canvas.getBoundingClientRect();
        const ratio = (e.clientX - rect.left) / rect.width;
        setZoom(zoom + (e.deltaY < 0 ? 1.5 : -1.5), Math.max(0, Math.min(1, ratio)));
      }
    },
    { passive: false }
  );

  // UI Event Listeners
  function togglePlay() {
    if (mode === "none") return;
    if (player.isPaused()) player.play();
    else player.pause();
  }

  loadUrlBtn.addEventListener("click", () => {
    urlInput.blur();
    loadFromUrl(urlInput.value);
  });
  urlInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      urlInput.blur();
      loadFromUrl(urlInput.value);
    }
  });

  fileInput.addEventListener("change", (e) => {
    if (e.target.files[0]) loadFromFile(e.target.files[0]);
  });

  toggleVideoBtn.addEventListener("click", () => {
    if (mode === "youtube") {
      const compact = mediaStage.classList.toggle("yt-compact");
      toggleVideoBtn.textContent = compact ? "Expand Video" : "Compact Video";
    } else if (mode === "html5") {
      videoHidden = !videoHidden;
      mediaStage.classList.toggle("hidden", videoHidden);
      toggleVideoBtn.textContent = videoHidden ? "Show Video" : "Hide Video";
    }
  });

  fullscreenBtn.addEventListener("click", () => {
    if (mode === "html5") {
      if (mediaEl.requestFullscreen) mediaEl.requestFullscreen().catch(() => {});
      else if (mediaEl.webkitEnterFullscreen) mediaEl.webkitEnterFullscreen();
    }
  });

  playPauseBtn.addEventListener("click", togglePlay);
  btnBack30.addEventListener("click", () => seekBy(-30));
  btnBack5.addEventListener("click", () => seekBy(-5));
  btnBack1.addEventListener("click", () => seekBy(-1));
  btnFwd1.addEventListener("click", () => seekBy(1));
  btnFwd5.addEventListener("click", () => seekBy(5));
  btnFwd30.addEventListener("click", () => seekBy(30));

  function handleJump() {
    const sec = parseTimeInput(jumpInput.value);
    if (!Number.isNaN(sec)) {
      seekTo(sec);
      jumpInput.blur();
    }
  }
  jumpBtn.addEventListener("click", handleJump);
  jumpInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") handleJump();
  });

  zoomSlider.addEventListener("input", (e) => setZoom(parseFloat(e.target.value)));
  zoomInBtn.addEventListener("click", () => setZoom(zoom + 2));
  zoomOutBtn.addEventListener("click", () => setZoom(zoom - 2));

  speedSelect.addEventListener("change", () => {
    player.setSpeed(parseFloat(speedSelect.value));
  });

  volumeSlider.addEventListener("input", () => {
    const vol = parseFloat(volumeSlider.value);
    player.setVolume(vol);
    muteBtn.textContent = vol === 0 ? "🔇" : "🔊";
  });

  muteBtn.addEventListener("click", () => {
    const isMuted = player.toggleMute();
    muteBtn.textContent = isMuted ? "🔇" : "🔊";
  });

  setABtn.addEventListener("click", () => {
    if (!player.getDuration()) return;
    loopA = player.getCurrentTime();
    if (loopB !== null && loopB <= loopA) loopB = null;
    updateLoopDisplay();
  });

  setBBtn.addEventListener("click", () => {
    if (!player.getDuration()) return;
    if (loopA === null) loopA = 0;
    const now = player.getCurrentTime();
    if (now > loopA) {
      loopB = now;
      updateLoopDisplay();
    }
  });

  clearLoopBtn.addEventListener("click", clearLoop);

  // Drag & Drop Anywhere
  let dragDepth = 0;
  window.addEventListener("dragenter", (e) => {
    e.preventDefault();
    dragDepth++;
    dropOverlay.classList.remove("hidden");
  });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("dragleave", () => {
    dragDepth--;
    if (dragDepth <= 0) {
      dragDepth = 0;
      dropOverlay.classList.add("hidden");
    }
  });
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    dropOverlay.classList.add("hidden");
    const file = e.dataTransfer.files[0];
    if (file) loadFromFile(file);
  });

  // Keyboard Shortcuts
  window.addEventListener("keydown", (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    const key = e.key.toLowerCase();

    if (e.code === "Space" || key === "k") {
      e.preventDefault();
      togglePlay();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) seekBy(-30);
      else if (e.shiftKey) seekBy(-5);
      else seekBy(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) seekBy(30);
      else if (e.shiftKey) seekBy(5);
      else seekBy(1);
    } else if (key === "j") {
      seekBy(-5);
    } else if (key === "l") {
      seekBy(5);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const v = Math.min(1, player.getVolume() + 0.05);
      player.setVolume(v);
      volumeSlider.value = v;
      muteBtn.textContent = "🔊";
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      const v = Math.max(0, player.getVolume() - 0.05);
      player.setVolume(v);
      volumeSlider.value = v;
      muteBtn.textContent = v === 0 ? "🔇" : "🔊";
    } else if (key === "m") {
      muteBtn.click();
    } else if (key === "f") {
      fullscreenBtn.click();
    } else if (key === "[") {
      const idx = Math.max(0, speedSelect.selectedIndex - 1);
      speedSelect.selectedIndex = idx;
      player.setSpeed(parseFloat(speedSelect.value));
    } else if (key === "]") {
      const idx = Math.min(speedSelect.options.length - 1, speedSelect.selectedIndex + 1);
      speedSelect.selectedIndex = idx;
      player.setSpeed(parseFloat(speedSelect.value));
    } else if (key === "a") {
      setABtn.click();
    } else if (key === "b") {
      setBBtn.click();
    } else if (key === "c") {
      clearLoop();
    } else if (e.key === "+" || e.key === "=") {
      setZoom(zoom + 2);
    } else if (e.key === "-") {
      setZoom(zoom - 2);
    } else if (/^[0-9]$/.test(e.key) && player.getDuration()) {
      seekTo((parseInt(e.key, 10) / 10) * player.getDuration());
    }
  });

  // Support direct link loading via ?url=...
  const initialUrl = new URLSearchParams(window.location.search).get("url");
  if (initialUrl) {
    urlInput.value = initialUrl;
    loadFromUrl(initialUrl);
  }

  new ResizeObserver(resizeCanvas).observe(timelineContainer);
  resizeCanvas();
  requestAnimationFrame(draw);
})();