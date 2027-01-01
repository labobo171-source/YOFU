const FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const PRESETS = {
  flat:   [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  vocal:  [-2, -1, 0, 2, 4, 4, 3, 2, 1, 0],
  bass:   [5, 4, 2, 0, -1, 0, 0, 1, 2, 2],
  rock:   [4, 3, 1, -1, -1, 1, 3, 4, 3, 2]
};

const audioEl = document.getElementById("audioEl");
const playlistEl = document.getElementById("playlist");
const statusText = document.getElementById("statusText");

let ctx, sourceNode, preampNode, bassNode, trebleNode, limiterNode, analyserNode;
let eqFilters = [];
let tracks = [];
let currentIndex = -1;
let onlyFavs = false;
let favorites = new Set(JSON.parse(localStorage.getItem("fav_tracks") || "[]"));

function initAudioGraph() {
  if (ctx) return;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  ctx = new AudioCtx({ latencyHint: "playback" });

  sourceNode = ctx.createMediaElementSource(audioEl);
  preampNode = ctx.createGain();

  eqFilters = FREQS.map((freq, idx) => {
    const f = ctx.createBiquadFilter();
    f.type = idx === 0 ? "lowshelf" : idx === FREQS.length - 1 ? "highshelf" : "peaking";
    f.frequency.value = freq;
    f.Q.value = 1.2;
    f.gain.value = 0;
    return f;
  });

  bassNode = ctx.createBiquadFilter();
  bassNode.type = "lowshelf";
  bassNode.frequency.value = 110;
  bassNode.gain.value = Number(document.getElementById("bassSlider").value);

  trebleNode = ctx.createBiquadFilter();
  trebleNode.type = "highshelf";
  trebleNode.frequency.value = 6500;
  trebleNode.gain.value = Number(document.getElementById("trebleSlider").value);

  limiterNode = ctx.createDynamicsCompressor();
  limiterNode.threshold.value = -1.0;
  limiterNode.knee.value = 0.0;
  limiterNode.ratio.value = 20.0;
  limiterNode.attack.value = 0.003;
  limiterNode.release.value = 0.08;

  analyserNode = ctx.createAnalyser();
  analyserNode.fftSize = 512;

  let chain = sourceNode.connect(preampNode);
  for (const filter of eqFilters) chain = chain.connect(filter);
  chain
    .connect(bassNode)
    .connect(trebleNode)
    .connect(limiterNode)
    .connect(analyserNode)
    .connect(ctx.destination);

  applyHeadroomAndLimiter();
  drawSpectrum();
}

function dbToGain(db) {
  return Math.pow(10, db / 20);
}

function applyHeadroomAndLimiter() {
  if (!ctx) return;
  const preampDb = Number(document.getElementById("preampSlider").value);
  const bassDb = Number(document.getElementById("bassSlider").value);
  const trebleDb = Number(document.getElementById("trebleSlider").value);
  const maxEq = Math.max(0, ...eqFilters.map(f => f.gain.value), bassDb, trebleDb);
  const autoTrim = document.getElementById("autoHeadroomToggle").checked ? -Math.min(9, maxEq * 0.65) : 0;

  preampNode.gain.setTargetAtTime(dbToGain(preampDb + autoTrim), ctx.currentTime, 0.02);
  bassNode.gain.setTargetAtTime(bassDb, ctx.currentTime, 0.02);
  trebleNode.gain.setTargetAtTime(trebleDb, ctx.currentTime, 0.02);

  const limiterOn = document.getElementById("limiterToggle").checked;
  limiterNode.ratio.setTargetAtTime(limiterOn ? 20.0 : 1.0, ctx.currentTime, 0.02);
}

function buildEQ() {
  const wrap = document.getElementById("eqBands");
  wrap.innerHTML = "";
  FREQS.forEach((freq, i) => {
    const col = document.createElement("div");
    col.className = "band";
    const label = freq >= 1000 ? `${freq / 1000}k` : `${freq}`;
    const input = document.createElement("input");
    input.type = "range";
    input.min = -12;
    input.max = 12;
    input.step = 0.5;
    input.value = 0;
    input.addEventListener("input", () => {
      if (eqFilters[i]) eqFilters[i].gain.setTargetAtTime(Number(input.value), ctx.currentTime, 0.02);
      applyHeadroomAndLimiter();
    });
    const span = document.createElement("span");
    span.textContent = label;
    col.append(input, span);
    wrap.appendChild(col);
  });
}

function setTracks(list) {
  tracks = [...list].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  renderPlaylist();
  statusText.textContent = `${tracks.length} فایل صوتی آماده`;
  if (tracks.length && currentIndex === -1) loadTrack(0, false);
}

function renderPlaylist() {
  playlistEl.innerHTML = "";
  const visible = tracks.filter(t => !onlyFavs || favorites.has(t.id));
  visible.forEach((t) => {
    const idx = tracks.indexOf(t);
    const li = document.createElement("li");
    li.className = idx === currentIndex ? "active" : "";
    const star = favorites.has(t.id) ? "★" : "☆";
    li.innerHTML = `<span>${t.title}</span><span>${star}</span>`;
    li.addEventListener("click", () => loadTrack(idx, true));
    playlistEl.appendChild(li);
  });
}

async function loadTrack(idx, autoplay) {
  if (idx < 0 || idx >= tracks.length) return false;
  try {
    initAudioGraph();
    currentIndex = idx;
    const t = tracks[idx];
    audioEl.pause();
    audioEl.src = t.url;
    audioEl.load();
    document.getElementById("trackTitle").textContent = t.title;
    document.getElementById("favBtn").textContent = favorites.has(t.id) ? "★ علاقه‌مندی" : "☆ علاقه‌مندی";
    renderPlaylist();
    if (autoplay) {
      if (ctx.state === "suspended") await ctx.resume();
      await audioEl.play();
    }
    return true;
  } catch (err) {
    statusText.textContent = "خطا در بارگذاری یا پخش آهنگ: " + (err.message || err.name || "خطای ناشناخته");
    console.error("loadTrack failed", err);
    return false;
  }
}

function drawSpectrum() {
  const canvas = document.getElementById("spectrumCanvas");
  const g = canvas.getContext("2d");
  const data = new Uint8Array(analyserNode.frequencyBinCount);

  function frame() {
    requestAnimationFrame(frame);
    analyserNode.getByteFrequencyData(data);
    g.clearRect(0, 0, canvas.width, canvas.height);
    const barW = canvas.width / data.length;
    for (let i = 0; i < data.length; i++) {
      const h = (data[i] / 255) * canvas.height;
      g.fillStyle = "#38bdf8";
      g.fillRect(i * barW, canvas.height - h, Math.max(1, barW - 1), h);
    }
  }
  frame();
}

function fmtTime(sec) {
  if (!Number.isFinite(sec)) return "00:00";
  const m = Math.floor(sec / 60).toString().padStart(2, "0");
  const s = Math.floor(sec % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

document.getElementById("playBtn").addEventListener("click", async () => {
  const btn = document.getElementById("playBtn");
  try {
    if (!tracks.length) {
      statusText.textContent = "ابتدا آهنگ‌ها را اسکن یا انتخاب کنید";
      return;
    }
    initAudioGraph();
    if (ctx.state === "suspended") await ctx.resume();

    // If no track has been selected yet, load the first library item on Play.
    if (currentIndex < 0 || !audioEl.src) {
      const loaded = await loadTrack(0, false);
      if (!loaded) return;
    }

    if (audioEl.paused) {
      await audioEl.play();
      btn.textContent = "توقف";
      statusText.textContent = "در حال پخش";
    } else {
      audioEl.pause();
      btn.textContent = "پخش";
      statusText.textContent = "پخش متوقف شد";
    }
  } catch (err) {
    btn.textContent = "پخش";
    statusText.textContent = "پخش انجام نشد: " + (err.message || err.name || "فایل قابل پخش نیست");
    console.error("play button failed", err);
  }
});

audioEl.addEventListener("playing", () => {
  document.getElementById("playBtn").textContent = "توقف";
  statusText.textContent = "در حال پخش";
});
audioEl.addEventListener("pause", () => {
  document.getElementById("playBtn").textContent = "پخش";
});
audioEl.addEventListener("error", () => {
  const err = audioEl.error;
  statusText.textContent = "خطای فایل صوتی" + (err ? " (کد " + err.code + ")" : "");
});

document.getElementById("prevBtn").addEventListener("click", () => loadTrack((currentIndex - 1 + tracks.length) % tracks.length, true));
document.getElementById("nextBtn").addEventListener("click", () => loadTrack((currentIndex + 1) % tracks.length, true));
document.getElementById("driveModeBtn").addEventListener("click", () => document.body.classList.toggle("driving-mode"));

document.getElementById("favBtn").addEventListener("click", () => {
  const t = tracks[currentIndex];
  if (!t) return;
  if (favorites.has(t.id)) favorites.delete(t.id); else favorites.add(t.id);
  localStorage.setItem("fav_tracks", JSON.stringify([...favorites]));
  renderPlaylist();
  document.getElementById("favBtn").textContent = favorites.has(t.id) ? "★ علاقه‌مندی" : "☆ علاقه‌مندی";
});

document.getElementById("onlyFavsBtn").addEventListener("click", () => {
  onlyFavs = !onlyFavs;
  renderPlaylist();
});

["preampSlider", "bassSlider", "trebleSlider", "limiterToggle", "autoHeadroomToggle"].forEach(id => {
  document.getElementById(id).addEventListener("input", () => {
    document.getElementById("preampVal").textContent = `${Number(document.getElementById("preampSlider").value).toFixed(1)} dB`;
    document.getElementById("bassVal").textContent = `${document.getElementById("bassSlider").value} dB`;
    document.getElementById("trebleVal").textContent = `${document.getElementById("trebleSlider").value} dB`;
    applyHeadroomAndLimiter();
  });
});

document.querySelectorAll("[data-preset]").forEach(btn => {
  btn.addEventListener("click", () => {
    const vals = PRESETS[btn.dataset.preset];
    const inputs = document.querySelectorAll("#eqBands input");
    vals.forEach((v, i) => {
      inputs[i].value = v;
      if (eqFilters[i]) eqFilters[i].gain.setTargetAtTime(v, ctx.currentTime, 0.02);
    });
    applyHeadroomAndLimiter();
  });
});

document.getElementById("fileInput").addEventListener("change", (e) => {
  const list = [...e.target.files].map(f => ({
    id: `${f.name}_${f.size}`,
    title: f.name,
    url: URL.createObjectURL(f),
    addedAt: f.lastModified || Date.now()
  }));
  setTracks(list);
});

document.getElementById("scanBtn").addEventListener("click", () => {
  if (window.AndroidAudio && typeof window.AndroidAudio.scanDeviceAudio === "function") {
    statusText.textContent = "در حال اسکن حافظه...";
    window.AndroidAudio.scanDeviceAudio();
  } else {
    document.getElementById("fileInput").click();
  }
});

window.onDeviceAudioScanned = (jsonStr) => {
  try {
    const parsed = JSON.parse(jsonStr);
    setTracks(parsed);
  } catch {
    statusText.textContent = "خطا در خواندن لیست فایل‌ها";
  }
};

audioEl.addEventListener("timeupdate", () => {
  document.getElementById("curTime").textContent = fmtTime(audioEl.currentTime);
  document.getElementById("durTime").textContent = fmtTime(audioEl.duration);
  if (audioEl.duration) {
    document.getElementById("seekBar").value = Math.floor((audioEl.currentTime / audioEl.duration) * 1000);
  }
});

document.getElementById("seekBar").addEventListener("input", (e) => {
  if (audioEl.duration) audioEl.currentTime = (Number(e.target.value) / 1000) * audioEl.duration;
});

audioEl.addEventListener("ended", () => loadTrack((currentIndex + 1) % tracks.length, true));

buildEQ();
