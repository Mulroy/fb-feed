// Pure JS Web Audio Timeline, Beat Detector & Spectral Sound-Motif Matcher.
// Exports pure DSP functions for Node.js unit testing + DirectorAudioTimeline UI controller.

const DB_NAME = "director_audio_cache_v1";
const STORE_NAME = "tracks";
const TARGET_SR = 22050;
const FFT_SIZE = 1024;
const HOP_SIZE = 512;
const NUM_MELS = 32;

// ---------- Pure DSP Helpers (zero DOM/AudioContext dependencies) ----------

export function fftRadix2(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let tmp = re[i]; re[i] = re[j]; re[j] = tmp;
      tmp = im[i]; im[i] = im[j]; im[j] = tmp;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(ang);
    const wLenIm = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let wRe = 1.0, wIm = 0.0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j], uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nxtRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nxtRe;
      }
    }
  }
}

function hzToMel(hz) { return 2595 * Math.log10(1 + hz / 700); }
function melToHz(mel) { return 700 * (Math.pow(10, mel / 2595) - 1); }

function buildMelFilterbank(sampleRate, fftSize, numMels, minHz = 60, maxHz = 10000) {
  const bins = (fftSize >> 1) + 1;
  const hi = Math.min(maxHz, sampleRate * 0.49);
  const mMin = hzToMel(minHz);
  const mMax = hzToMel(hi);
  const points = [];
  for (let m = 0; m < numMels + 2; m++) {
    const hz = melToHz(mMin + ((mMax - mMin) * m) / (numMels + 1));
    points.push(Math.max(0, Math.min(bins - 1, Math.floor(((fftSize + 1) * hz) / sampleRate))));
  }
  const filters = [];
  for (let m = 1; m <= numMels; m++) {
    const left = points[m - 1];
    const center = Math.max(left + 1, points[m]);
    const right = Math.max(center + 1, points[m + 1]);
    const weights = new Float32Array(Math.max(1, right - left + 1));
    for (let k = left; k <= right && k < bins; k++) {
      if (k <= center) weights[k - left] = (k - left) / Math.max(1, center - left);
      else weights[k - left] = (right - k) / Math.max(1, right - center);
    }
    filters.push({ start: left, weights });
  }
  return filters;
}

export function downmixToMonoAtRate(channels, srcSampleRate, targetRate = TARGET_SR) {
  const chCount = channels.length;
  const srcLen = channels[0].length;
  const ratio = srcSampleRate / targetRate;
  const dstLen = Math.max(1, Math.floor(srcLen / ratio));
  const out = new Float32Array(dstLen);
  for (let i = 0; i < dstLen; i++) {
    const srcIdx = Math.min(srcLen - 1, Math.floor(i * ratio));
    let sum = 0;
    for (let c = 0; c < chCount; c++) sum += channels[c][srcIdx];
    out[i] = sum / chCount;
  }
  return out;
}

export function computeMelFeatures(monoPcm, sampleRate = TARGET_SR) {
  const hop = HOP_SIZE;
  const nfft = FFT_SIZE;
  const frameCount = Math.max(1, Math.floor((monoPcm.length - nfft) / hop) + 1);
  const frameSec = hop / sampleRate;
  const filters = buildMelFilterbank(sampleRate, nfft, NUM_MELS);
  const hann = new Float32Array(nfft);
  for (let i = 0; i < nfft; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (nfft - 1));

  const full = new Float32Array(frameCount * NUM_MELS);
  const percussive = new Float32Array(frameCount * NUM_MELS);
  const tonal = new Float32Array(frameCount * NUM_MELS);
  const onsetCurve = new Float32Array(frameCount);
  const re = new Float32Array(nfft);
  const im = new Float32Array(nfft);
  const mag = new Float32Array((nfft >> 1) + 1);

  for (let f = 0; f < frameCount; f++) {
    const base = f * hop;
    for (let i = 0; i < nfft; i++) {
      re[i] = (base + i < monoPcm.length ? monoPcm[base + i] : 0) * hann[i];
      im[i] = 0;
    }
    fftRadix2(re, im);
    for (let k = 0; k < mag.length; k++) mag[k] = Math.hypot(re[k], im[k]);

    const fOff = f * NUM_MELS;
    let fluxSum = 0;
    for (let m = 0; m < NUM_MELS; m++) {
      const flt = filters[m];
      let e = 0;
      for (let j = 0; j < flt.weights.length; j++) {
        const idx = flt.start + j;
        if (idx < mag.length) e += mag[idx] * flt.weights[j];
      }
      const val = Math.log1p(e * 4.0);
      full[fOff + m] = val;
      if (f > 0) {
        const diff = Math.max(0, val - full[fOff - NUM_MELS + m]);
        percussive[fOff + m] = diff;
        fluxSum += diff * (m < 14 ? 1.35 : 0.8);
      }
    }
    onsetCurve[f] = fluxSum;
  }

  // Harmonic/tonal smoothing across 3 frames
  for (let f = 0; f < frameCount; f++) {
    const f0 = Math.max(0, f - 1) * NUM_MELS;
    const f1 = f * NUM_MELS;
    const f2 = Math.min(frameCount - 1, f + 1) * NUM_MELS;
    for (let m = 0; m < NUM_MELS; m++) {
      tonal[f1 + m] = (full[f0 + m] + full[f1 + m] + full[f2 + m]) / 3.0;
    }
  }

  return {
    sampleRate,
    hopSize: hop,
    frameSec,
    frameCount,
    numMels: NUM_MELS,
    durationSec: monoPcm.length / sampleRate,
    full,
    percussive,
    tonal,
    onsetCurve,
  };
}

export function detectBeatsFromFeatures(feat) {
  const { onsetCurve, frameCount, frameSec, durationSec } = feat;
  if (frameCount < 16) return { bpm: 120, beats: [] };

  // Autocorrelation lag search for 72..180 BPM
  const minLag = Math.max(1, Math.floor((60 / 180) / frameSec));
  const maxLag = Math.min(frameCount - 2, Math.ceil((60 / 72) / frameSec));
  let mean = 0;
  for (let i = 0; i < frameCount; i++) mean += onsetCurve[i];
  mean /= frameCount;

  let bestLag = Math.round((60 / 120) / frameSec);
  let bestScore = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let ac = 0;
    const n = frameCount - lag;
    for (let i = 0; i < n; i++) {
      ac += (onsetCurve[i] - mean) * (onsetCurve[i + lag] - mean);
    }
    const score = ac / Math.max(1, n);
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  let bpm = 60 / (bestLag * frameSec);
  while (bpm < 80) bpm *= 2;
  while (bpm > 175) bpm *= 0.5;
  bpm = Number(bpm.toFixed(1));
  const beatPeriod = 60 / bpm;

  // Phase alignment via onset energy comb filter
  const phaseSteps = 32;
  let bestPhase = 0;
  let bestPhaseEnergy = -1;
  for (let p = 0; p < phaseSteps; p++) {
    const ph = (beatPeriod * p) / phaseSteps;
    let e = 0;
    for (let t = ph; t < durationSec; t += beatPeriod) {
      const fi = Math.min(frameCount - 1, Math.max(0, Math.round(t / frameSec)));
      e += onsetCurve[fi];
    }
    if (e > bestPhaseEnergy) {
      bestPhaseEnergy = e;
      bestPhase = ph;
    }
  }

  let maxOnset = 1e-5;
  for (let i = 0; i < frameCount; i++) if (onsetCurve[i] > maxOnset) maxOnset = onsetCurve[i];

  const beats = [];
  let idx = 0;
  for (let t = bestPhase; t < durationSec; t += beatPeriod) {
    const fi = Math.min(frameCount - 1, Math.max(0, Math.round(t / frameSec)));
    const localMax = Math.max(
      onsetCurve[Math.max(0, fi - 1)],
      onsetCurve[fi],
      onsetCurve[Math.min(frameCount - 1, fi + 1)],
    );
    beats.push({
      timeSec: Number(t.toFixed(3)),
      strength: Number(Math.min(1, localMax / maxOnset).toFixed(3)),
      isDownbeat: idx % 4 === 0,
    });
    idx++;
  }
  return { bpm, beats };
}

function buildNormalizedTemplate(mat, numMels, startFrame, tplLen, pitchShift = 0) {
  const vec = new Float32Array(tplLen * numMels);
  let sum = 0;
  for (let t = 0; t < tplLen; t++) {
    const srcRow = (startFrame + t) * numMels;
    const dstRow = t * numMels;
    for (let m = 0; m < numMels; m++) {
      const sm = Math.max(0, Math.min(numMels - 1, m - pitchShift));
      const v = mat[srcRow + sm];
      vec[dstRow + m] = v;
      sum += v;
    }
  }
  const mean = sum / vec.length;
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    vec[i] -= mean;
    normSq += vec[i] * vec[i];
  }
  const invNorm = normSq > 1e-9 ? 1.0 / Math.sqrt(normSq) : 0;
  for (let i = 0; i < vec.length; i++) vec[i] *= invNorm;
  return vec;
}

function resampleTemplate(vec, numMels, tplLen, dstLen) {
  const out = new Float32Array(dstLen * numMels);
  let sum = 0;
  for (let t = 0; t < dstLen; t++) {
    const srcT = Math.min(tplLen - 1, ((t / Math.max(1, dstLen - 1)) * (tplLen - 1)));
    const t0 = Math.floor(srcT);
    const t1 = Math.min(tplLen - 1, t0 + 1);
    const frac = srcT - t0;
    for (let m = 0; m < numMels; m++) {
      const v = vec[t0 * numMels + m] * (1 - frac) + vec[t1 * numMels + m] * frac;
      out[t * numMels + m] = v;
      sum += v;
    }
  }
  const mean = sum / out.length;
  let normSq = 0;
  for (let i = 0; i < out.length; i++) { out[i] -= mean; normSq += out[i] * out[i]; }
  const inv = normSq > 1e-9 ? 1.0 / Math.sqrt(normSq) : 0;
  for (let i = 0; i < out.length; i++) out[i] *= inv;
  return out;
}

export function findSimilarSoundsInFeatures(feat, startSec, endSec, opts = {}) {
  const tolerance = Math.max(0.45, Math.min(0.99, opts.tolerance ?? 0.76));
  const mode = opts.mode || "full";
  const allowVariation = opts.allowVariation !== false;
  const mat = mode === "percussive" ? feat.percussive : mode === "tonal" ? feat.tonal : feat.full;
  const { frameCount, frameSec, numMels } = feat;

  const s0 = Math.max(0, Math.min(frameCount - 2, Math.floor(Math.min(startSec, endSec) / frameSec)));
  const s1 = Math.max(s0 + 2, Math.min(frameCount, Math.ceil(Math.max(startSec, endSec) / frameSec)));
  const baseLen = Math.max(2, Math.min(160, s1 - s0));

  const variants = [];
  const shifts = allowVariation ? [-1, 0, 1] : [0];
  for (const ps of shifts) {
    const baseTpl = buildNormalizedTemplate(mat, numMels, s0, baseLen, ps);
    variants.push({ vec: baseTpl, len: baseLen });
    if (allowVariation && ps === 0 && baseLen >= 6) {
      const lShort = Math.max(3, Math.round(baseLen * 0.9));
      const lLong = Math.min(180, Math.round(baseLen * 1.1));
      variants.push({ vec: resampleTemplate(baseTpl, numMels, baseLen, lShort), len: lShort });
      variants.push({ vec: resampleTemplate(baseTpl, numMels, baseLen, lLong), len: lLong });
    }
  }

  // Sliding normalized cosine similarity (take max over variation bank)
  const scores = new Float32Array(frameCount);
  const maxCheck = Math.max(1, frameCount - baseLen);
  for (const v of variants) {
    const vlen = v.vec.length;
    const wFrames = v.len;
    const lim = frameCount - wFrames;
    for (let f = 0; f <= lim; f++) {
      const base = f * numMels;
      let sum = 0;
      for (let i = 0; i < vlen; i++) sum += mat[base + i];
      const mean = sum / vlen;
      let dot = 0;
      let nSq = 0;
      for (let i = 0; i < vlen; i++) {
        const d = mat[base + i] - mean;
        dot += d * v.vec[i];
        nSq += d * d;
      }
      if (nSq > 1e-8) {
        const sim = dot / Math.sqrt(nSq);
        if (sim > scores[f]) scores[f] = sim;
      }
    }
  }

  // Peak picking with non-max suppression
  const minSpaceFrames = Math.max(4, Math.floor(Math.max(0.18, baseLen * frameSec * 0.65) / frameSec));
  const candidates = [];
  for (let f = 0; f <= maxCheck; f++) {
    const sc = scores[f];
    if (sc < tolerance) continue;
    const left = f > 0 ? scores[f - 1] : -1;
    const right = f < maxCheck ? scores[f + 1] : -1;
    if (sc >= left && sc >= right) candidates.push({ f, sc });
  }
  candidates.sort((a, b) => b.sc - a.sc);
  const picked = [];
  for (const c of candidates) {
    if (picked.some((p) => Math.abs(p.f - c.f) < minSpaceFrames)) continue;
    picked.push(c);
  }
  picked.sort((a, b) => a.f - b.f);

  return picked.map((p) => ({
    timeSec: Number((p.f * frameSec).toFixed(3)),
    score: Number(Math.min(1, p.sc).toFixed(3)),
    enabled: true,
  }));
}

// ---------- IndexedDB Local Audio Cache ----------

function openAudioDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function cacheAudioLocally(name, arrayBuffer) {
  try {
    const db = await openAudioDb();
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put({ name, buf: arrayBuffer }, "latest");
  } catch { /* ignore storage quota errors */ }
}

async function readCachedAudio() {
  try {
    const db = await openAudioDb();
    return await new Promise((resolve) => {
      const req = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get("latest");
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

// ---------- Browser Audio Timeline Controller ----------

export class DirectorAudioTimeline {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.callbacks = callbacks;

    this.audioCtx = null;
    this.audioBuffer = null;
    this.sourceNode = null;
    this.fileName = "";
    this.features = null;
    this.wavePeaks = [];
    this.specCanvas = null;

    this.playing = false;
    this.playStartCtxTime = 0;
    this.playStartOffset = 0;
    this.currentTimeSec = 0;
    this.durationSec = 30;
    this.songOffsetSec = 0;
    this.zoom = 1;
    this.scrollSec = 0;
    this.snapBeats = true;
    this.showSpec = true;

    this.beats = [];
    this.cueGroups = [];
    this.keyframes = [];
    this.selectedKfId = null;
    this.selection = null; // { startSec, endSec }
    this.previewHits = [];

    this.dragMode = null; // null | "select" | "kf" | "scrub"
    this.dragKfId = null;
    this.dragAnchorSec = 0;

    this._bindEvents();
    this.resize();
    this._tick = this._tick.bind(this);
    requestAnimationFrame(this._tick);
  }

  async restoreCached() {
    const hit = await readCachedAudio();
    if (hit?.buf) {
      try {
        await this._decodeAndAnalyze(hit.buf.slice(0), hit.name || "cached_track");
        return true;
      } catch { /* ignore stale cache */ }
    }
    return false;
  }

  async loadFile(file) {
    const buf = await file.arrayBuffer();
    await cacheAudioLocally(file.name, buf.slice(0));
    return this._decodeAndAnalyze(buf, file.name);
  }

  async _decodeAndAnalyze(arrayBuf, name) {
    if (!this.audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AC();
    }
    if (this.audioCtx.state === "suspended") await this.audioCtx.resume();
    this.stop();
    this.audioBuffer = await this.audioCtx.decodeAudioData(arrayBuf);
    this.fileName = name;
    this.durationSec = this.audioBuffer.duration;
    const chs = [];
    for (let c = 0; c < this.audioBuffer.numberOfChannels; c++) chs.push(this.audioBuffer.getChannelData(c));
    const mono = downmixToMonoAtRate(chs, this.audioBuffer.sampleRate, TARGET_SR);
    this.features = computeMelFeatures(mono, TARGET_SR);
    this._buildWavePeaks(mono, 1200);
    this._buildSpectrogramBitmap();
    const res = detectBeatsFromFeatures(this.features);
    this.beats = res.beats;
    this.callbacks.onAudioLoaded?.({ fileName: name, durationSec: this.durationSec, bpm: res.bpm, beats: res.beats });
    this.draw();
    return { fileName: name, durationSec: this.durationSec, bpm: res.bpm, beats: res.beats };
  }

  _buildWavePeaks(mono, count) {
    const step = Math.max(1, Math.floor(mono.length / count));
    const peaks = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      let mx = 0;
      const base = i * step;
      for (let j = 0; j < step && base + j < mono.length; j += 4) {
        const a = Math.abs(mono[base + j]);
        if (a > mx) mx = a;
      }
      peaks[i] = mx;
    }
    this.wavePeaks = peaks;
  }

  _buildSpectrogramBitmap() {
    if (!this.features) return;
    const { frameCount, numMels, full } = this.features;
    const width = Math.min(1600, frameCount);
    const off = document.createElement("canvas");
    off.width = width;
    off.height = numMels;
    const ctx = off.getContext("2d");
    const img = ctx.createImageData(width, numMels);
    let maxV = 1e-4;
    for (let i = 0; i < full.length; i++) if (full[i] > maxV) maxV = full[i];
    for (let x = 0; x < width; x++) {
      const f = Math.min(frameCount - 1, Math.floor((x / width) * frameCount));
      for (let m = 0; m < numMels; m++) {
        const v = Math.min(1, full[f * numMels + m] / maxV);
        const y = numMels - 1 - m;
        const idx = (y * width + x) * 4;
        img.data[idx] = Math.floor(14 + v * 195);
        img.data[idx + 1] = Math.floor(24 + v * v * 170);
        img.data[idx + 2] = Math.floor(48 + Math.sqrt(v) * 190);
        img.data[idx + 3] = 220;
      }
    }
    ctx.putImageData(img, 0, 0);
    this.specCanvas = off;
  }

  detectBeats() {
    if (!this.features) return null;
    const res = detectBeatsFromFeatures(this.features);
    this.beats = res.beats;
    this.draw();
    return res;
  }

  findSimilar(opts) {
    if (!this.features || !this.selection) return [];
    const s0 = Math.max(0, this.selection.startSec - this.songOffsetSec);
    const s1 = Math.max(s0 + 0.05, this.selection.endSec - this.songOffsetSec);
    const hits = findSimilarSoundsInFeatures(this.features, s0, s1, opts).map((h) => ({
      ...h,
      timeSec: Number((h.timeSec + this.songOffsetSec).toFixed(3)),
    }));
    this.previewHits = hits;
    this.draw();
    return hits;
  }

  auditionSelection() {
    if (!this.selection || !this.audioBuffer) return;
    this.stop();
    if (this.audioCtx.state === "suspended") this.audioCtx.resume();
    const rawS = this.selection.startSec - this.songOffsetSec;
    const rawE = this.selection.endSec - this.songOffsetSec;
    const s = Math.max(0, Math.min(this.audioBuffer.duration - 0.05, rawS));
    const d = Math.max(0.1, Math.min(this.audioBuffer.duration - s, rawE - s));
    if (rawE <= 0 || rawS >= this.audioBuffer.duration) return;
    const node = this.audioCtx.createBufferSource();
    node.buffer = this.audioBuffer;
    node.connect(this.audioCtx.destination);
    node.start(0, s, d);
    this.sourceNode = node;
    node.onended = () => { if (this.sourceNode === node) this.sourceNode = null; };
  }

  playToggle() {
    if (this.playing) {
      this.stop();
      return false;
    }
    this.playing = true;
    this.playStartOffset = this.currentTimeSec;
    if (this.audioBuffer && this.audioCtx) {
      if (this.audioCtx.state === "suspended") this.audioCtx.resume();
      this.playStartCtxTime = this.audioCtx.currentTime;
      const rel = this.currentTimeSec - this.songOffsetSec;
      if (rel >= 0 && rel < this.audioBuffer.duration - 0.05) {
        const node = this.audioCtx.createBufferSource();
        node.buffer = this.audioBuffer;
        node.connect(this.audioCtx.destination);
        node.start(0, rel);
        this.sourceNode = node;
      } else if (rel < 0) {
        const node = this.audioCtx.createBufferSource();
        node.buffer = this.audioBuffer;
        node.connect(this.audioCtx.destination);
        node.start(this.audioCtx.currentTime + (-rel), 0);
        this.sourceNode = node;
      }
    } else {
      this.playStartCtxTime = performance.now() * 0.001;
    }
    return true;
  }

  stop() {
    this.playing = false;
    if (this.sourceNode) {
      try { this.sourceNode.stop(); } catch { /* already stopped */ }
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
  }

  seek(sec) {
    const clamped = Math.max(0, Math.min(this.durationSec, sec));
    this.currentTimeSec = clamped;
    this.callbacks.onTimeChange?.(clamped);
    if (this.playing) {
      this.stop();
      this.playToggle();
    }
    this.draw();
  }

  setState({ keyframes, selectedKfId, cueGroups, beats, durationSec, songOffsetSec, zoom, snapBeats, showSpec }) {
    if (keyframes !== undefined) this.keyframes = keyframes;
    if (selectedKfId !== undefined) this.selectedKfId = selectedKfId;
    if (cueGroups !== undefined) this.cueGroups = cueGroups;
    if (beats !== undefined) this.beats = beats;
    if (durationSec !== undefined) this.durationSec = Math.max(2, Number(durationSec) || 30);
    if (songOffsetSec !== undefined) this.songOffsetSec = Math.max(0, Number(songOffsetSec) || 0);
    if (zoom !== undefined) this.zoom = Math.max(1, Math.min(12, zoom));
    if (snapBeats !== undefined) this.snapBeats = Boolean(snapBeats);
    if (showSpec !== undefined) this.showSpec = Boolean(showSpec);
    this._clampScroll();
    this.draw();
  }

  _visibleSpan() { return Math.max(1, this.durationSec / this.zoom); }
  _clampScroll() { this.scrollSec = Math.max(0, Math.min(Math.max(0, this.durationSec - this._visibleSpan()), this.scrollSec)); }
  _timeToX(t, w) { return ((t - this.scrollSec) / this._visibleSpan()) * w; }
  _xToTime(x, w) { return Math.max(0, Math.min(this.durationSec, this.scrollSec + (x / Math.max(1, w)) * this._visibleSpan())); }

  _snapTime(sec) {
    if (!this.snapBeats) return sec;
    let best = sec;
    let bestD = 0.09;
    for (const b of this.beats) {
      const d = Math.abs(b.timeSec - sec);
      if (d < bestD) { bestD = d; best = b.timeSec; }
    }
    for (const cg of this.cueGroups) {
      for (const h of cg.hits || []) {
        if (!h.enabled) continue;
        const d = Math.abs(h.timeSec - sec);
        if (d < bestD) { bestD = d; best = h.timeSec; }
      }
    }
    return best;
  }

  _tick() {
    if (this.playing) {
      const now = this.audioBuffer && this.audioCtx ? this.audioCtx.currentTime : performance.now() * 0.001;
      const t = this.playStartOffset + (now - this.playStartCtxTime);
      if (t >= this.durationSec) {
        this.currentTimeSec = 0;
        this.stop();
        this.callbacks.onPlayStateChange?.(false);
      } else {
        this.currentTimeSec = t;
      }
      this.callbacks.onTimeChange?.(this.currentTimeSec);
      const vis = this._visibleSpan();
      if (this.currentTimeSec > this.scrollSec + vis * 0.92 || this.currentTimeSec < this.scrollSec) {
        this.scrollSec = this.currentTimeSec - vis * 0.15;
        this._clampScroll();
      }
      this.draw();
    }
    requestAnimationFrame(this._tick);
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    this.canvas.width = w;
    this.canvas.height = h;
    this.draw();
  }

  draw() {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#0a0f18";
    ctx.fillRect(0, 0, w, h);

    const rulerH = 24;
    const bodyY = rulerH;
    const bodyH = Math.max(10, h - rulerH);
    const vis = this._visibleSpan();

    // Lead-in shading (when user prepended time before song start)
    if (this.songOffsetSec > 0.05) {
      const lx0 = this._timeToX(0, w);
      const lx1 = this._timeToX(this.songOffsetSec, w);
      if (lx1 > 0 && lx0 < w) {
        ctx.fillStyle = "rgba(148, 163, 184, 0.09)";
        ctx.fillRect(Math.max(0, lx0), bodyY, Math.min(w, lx1) - Math.max(0, lx0), bodyH);
        ctx.strokeStyle = "rgba(148, 163, 184, 0.45)";
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(lx1, bodyY); ctx.lineTo(lx1, h); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "rgba(203, 213, 225, 0.55)";
        ctx.font = "600 10px system-ui, sans-serif";
        ctx.fillText(`Lead-in (${this.songOffsetSec.toFixed(1)}s)`, Math.max(6, lx0 + 6), bodyY + 14);
      }
    }

    const songDur = this.audioBuffer ? this.audioBuffer.duration : this.durationSec;

    // Spectrogram backdrop aligned to [songOffsetSec, songOffsetSec + songDur]
    if (this.showSpec && this.specCanvas && songDur > 0) {
      const dX0 = this._timeToX(this.songOffsetSec, w);
      const dX1 = this._timeToX(this.songOffsetSec + songDur, w);
      const drawW = dX1 - dX0;
      if (drawW > 1 && dX1 > 0 && dX0 < w) {
        ctx.globalAlpha = 0.65;
        ctx.drawImage(this.specCanvas, 0, 0, this.specCanvas.width, this.specCanvas.height, dX0, bodyY, drawW, bodyH);
        ctx.globalAlpha = 1.0;
      }
    }

    // Waveform overlay aligned to [songOffsetSec, songOffsetSec + songDur]
    if (this.wavePeaks.length > 0 && songDur > 0) {
      const midY = bodyY + bodyH * 0.52;
      const amp = bodyH * 0.36;
      ctx.strokeStyle = "rgba(125, 211, 252, 0.72)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x < w; x += 2) {
        const songT = this._xToTime(x, w) - this.songOffsetSec;
        if (songT < 0 || songT > songDur) continue;
        const idx = Math.min(this.wavePeaks.length - 1, Math.floor((songT / songDur) * this.wavePeaks.length));
        const p = this.wavePeaks[idx] * amp;
        ctx.moveTo(x, midY - p);
        ctx.lineTo(x, midY + p);
      }
      ctx.stroke();
    }

    // Ruler background & time ticks
    ctx.fillStyle = "#111827";
    ctx.fillRect(0, 0, w, rulerH);
    const step = vis > 180 ? 30 : vis > 60 ? 10 : vis > 20 ? 5 : vis > 8 ? 1 : 0.5;
    ctx.font = "10px ui-monospace, monospace";
    ctx.fillStyle = "#94a3b8";
    const startTick = Math.floor(this.scrollSec / step) * step;
    for (let t = startTick; t <= this.scrollSec + vis; t += step) {
      const x = this._timeToX(t, w);
      ctx.strokeStyle = "rgba(148,163,184,0.22)";
      ctx.beginPath(); ctx.moveTo(x, rulerH - 6); ctx.lineTo(x, h); ctx.stroke();
      const mm = Math.floor(t / 60);
      const ss = (t % 60).toFixed(step < 1 ? 1 : 0).padStart(step < 1 ? 4 : 2, "0");
      ctx.fillText(`${mm}:${ss}`, x + 3, 14);
    }

    // Beat grid lines
    for (const b of this.beats) {
      if (b.timeSec < this.scrollSec || b.timeSec > this.scrollSec + vis) continue;
      const x = this._timeToX(b.timeSec, w);
      ctx.strokeStyle = b.isDownbeat ? "rgba(251,191,36,0.45)" : "rgba(251,191,36,0.16)";
      ctx.lineWidth = b.isDownbeat ? 1.5 : 1;
      ctx.beginPath(); ctx.moveTo(x, rulerH); ctx.lineTo(x, h); ctx.stroke();
    }

    // Selection range highlight
    if (this.selection) {
      const x0 = this._timeToX(this.selection.startSec, w);
      const x1 = this._timeToX(this.selection.endSec, w);
      ctx.fillStyle = "rgba(56, 189, 248, 0.22)";
      ctx.fillRect(Math.min(x0, x1), bodyY, Math.abs(x1 - x0), bodyH);
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(Math.min(x0, x1), bodyY, Math.abs(x1 - x0), bodyH);
    }

    // Preview matched hits
    for (const hit of this.previewHits) {
      const x = this._timeToX(hit.timeSec, w);
      if (x < -4 || x > w + 4) continue;
      ctx.strokeStyle = "#f472b6";
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x, bodyY); ctx.lineTo(x, h); ctx.stroke();
    }

    // Saved cue group hits
    for (const cg of this.cueGroups) {
      ctx.strokeStyle = cg.color || "#38bdf8";
      ctx.fillStyle = cg.color || "#38bdf8";
      for (const hit of cg.hits || []) {
        if (!hit.enabled) continue;
        const x = this._timeToX(hit.timeSec, w);
        if (x < -4 || x > w + 4) continue;
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x, bodyY + 12); ctx.lineTo(x, h); ctx.stroke();
        ctx.fillRect(x - 3, bodyY + 6, 6, 6);
      }
    }

    // Keyframe diamonds on ruler row
    const sortedKfs = [...this.keyframes].sort((a, b) => a.timeSec - b.timeSec);
    sortedKfs.forEach((kf, i) => {
      const x = this._timeToX(kf.timeSec, w);
      if (x < -12 || x > w + 12) return;
      const isSel = kf.id === this.selectedKfId;
      ctx.save();
      ctx.translate(x, rulerH + 10);
      ctx.rotate(Math.PI / 4);
      const r = isSel ? 7 : 5.5;
      ctx.fillStyle = isSel ? "#f59e0b" : "#38bdf8";
      ctx.strokeStyle = "#090d14";
      ctx.lineWidth = 1.5;
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.strokeRect(-r, -r, r * 2, r * 2);
      ctx.restore();
      ctx.fillStyle = "#e2e8f0";
      ctx.font = "bold 9px ui-monospace, monospace";
      ctx.fillText(`K${i + 1}`, x + 8, rulerH + 13);
    });

    // Playhead
    const px = this._timeToX(this.currentTimeSec, w);
    ctx.strokeStyle = "#22c55e";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
  }

  _bindEvents() {
    window.addEventListener("resize", () => this.resize());
    this.canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        this.zoom = Math.max(1, Math.min(12, this.zoom * (e.deltaY > 0 ? 0.85 : 1.18)));
        this._clampScroll();
        this.callbacks.onZoomChange?.(this.zoom);
      } else {
        this.scrollSec += (e.deltaY > 0 ? 1 : -1) * this._visibleSpan() * 0.14;
        this._clampScroll();
      }
      this.draw();
    }, { passive: false });

    this.canvas.addEventListener("mousedown", (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const t = this._xToTime(x, this.canvas.width);

      // Check keyframe hit first
      for (const kf of this.keyframes) {
        const kx = this._timeToX(kf.timeSec, this.canvas.width);
        if (Math.abs(x - kx) <= 10 && y >= 18 && y <= 46) {
          this.dragMode = "kf";
          this.dragKfId = kf.id;
          this.callbacks.onSelectKeyframe?.(kf.id);
          return;
        }
      }
      if (y <= 24) {
        this.dragMode = "scrub";
        this.seek(this._snapTime(t));
        return;
      }
      // Body drag creates sound-motif selection
      this.dragMode = "select";
      this.dragAnchorSec = t;
      this.selection = { startSec: t, endSec: t };
      this.previewHits = [];
      this.draw();
    });

    window.addEventListener("mousemove", (e) => {
      if (!this.dragMode) return;
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const t = this._xToTime(x, this.canvas.width);
      if (this.dragMode === "scrub") {
        this.seek(this._snapTime(t));
      } else if (this.dragMode === "kf" && this.dragKfId) {
        this.callbacks.onMoveKeyframe?.(this.dragKfId, this._snapTime(t));
      } else if (this.dragMode === "select") {
        this.selection = {
          startSec: Math.min(this.dragAnchorSec, t),
          endSec: Math.max(this.dragAnchorSec, t),
        };
        this.draw();
      }
    });

    window.addEventListener("mouseup", () => {
      if (this.dragMode === "select" && this.selection) {
        if (this.selection.endSec - this.selection.startSec < 0.08) {
          this.seek(this._snapTime(this.selection.startSec));
          this.selection = null;
          this.callbacks.onSelectionChange?.(null);
        } else {
          this.callbacks.onSelectionChange?.(this.selection);
        }
        this.draw();
      }
      this.dragMode = null;
      this.dragKfId = null;
    });
  }
}
