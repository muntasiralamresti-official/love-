(() => {
  'use strict';

  const PHRASE = 'My love for you will never diminish.';
  const BOTTOM_PHRASE = 'You are my first and last love.';
  const canvas = document.getElementById('starCanvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  const titleEl = document.getElementById('typewriterText');
  const bottomEl = document.getElementById('bottomText');
  const hintEl = document.getElementById('hintText');
  const replayBtn = document.getElementById('replayBtn');
  const toggleBtn = document.getElementById('toggleBtn');
  const toggleLabel = document.getElementById('toggleLabel');

  let viewW = window.innerWidth;
  let viewH = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  let imgAspect = 1;
  let normalizedPoints = []; // { nx, ny, color, size, glow, isAccent }
  let particles = [];
  let ambientStars = [];

  // Animation state
  let phase = 'void'; // 'void' | 'forming' | 'formed' | 'scattered'
  let phaseStartTime = 0;
  let lastFrameTime = 0;
  let rafId = null;

  // Typewriter state
  let typingTimer = null;
  let hasTyped = false;

  // Pointer interaction state
  const pointer = { x: -9999, y: -9999, active: false, radius: 90 };

  const VOID_DURATION = 1100; // ms of starry drift before convergence

  // Pre-rendered soft radial glow sprites keyed by color for 60fps bloom
  const glowSprites = new Map();
  function getGlowSprite(color) {
    if (glowSprites.has(color)) return glowSprites.get(color);
    const size = 24;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const gctx = c.getContext('2d');
    const half = size / 2;
    const grad = gctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.28, color);
    grad.addColorStop(0.6, color + '55');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    gctx.fillStyle = grad;
    gctx.fillRect(0, 0, size, size);
    glowSprites.set(color, c);
    return c;
  }

  function resizeCanvas() {
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.floor(viewW * dpr);
    canvas.height = Math.floor(viewH * dpr);
    canvas.style.width = `${viewW}px`;
    canvas.style.height = `${viewH}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    pointer.radius = Math.max(65, Math.min(viewW, viewH) * 0.14);
    reprojectTargets();
    initAmbientStars();
  }

  function getPortraitBounds() {
    const isNarrow = viewW < 640;
    const isShortLandscape = viewH < 520 && viewW > viewH;

    const topReserve = isShortLandscape ? 46 : Math.max(76, viewH * 0.13);
    const bottomReserve = isShortLandscape ? 64 : Math.max(110, viewH * 0.17);
    const sidePad = isNarrow ? viewW * 0.06 : viewW * 0.1;

    const availW = Math.max(160, viewW - sidePad * 2);
    const availH = Math.max(180, viewH - topReserve - bottomReserve);

    let drawW = availW;
    let drawH = drawW / imgAspect;

    if (drawH > availH) {
      drawH = availH;
      drawW = drawH * imgAspect;
    }

    const centerX = viewW * 0.5;
    const centerY = topReserve + availH * 0.5;

    return { centerX, centerY, drawW, drawH };
  }

  function reprojectTargets() {
    if (!particles.length) return;
    const { centerX, centerY, drawW, drawH } = getPortraitBounds();
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      p.tx = centerX + p.nx * drawW;
      p.ty = centerY + p.ny * drawH;
    }
  }

  function initAmbientStars() {
    const count = viewW < 640 ? 150 : 260;
    ambientStars = [];
    for (let i = 0; i < count; i++) {
      ambientStars.push({
        x: Math.random() * viewW,
        y: Math.random() * viewH,
        r: 0.4 + Math.random() * 1.2,
        baseAlpha: 0.18 + Math.random() * 0.55,
        speed: 0.8 + Math.random() * 2.2,
        phase: Math.random() * Math.PI * 2,
        vx: (Math.random() - 0.5) * 0.08,
        vy: (Math.random() - 0.5) * 0.08,
        tint: Math.random() < 0.25 ? '#ffd6e7' : '#ffffff',
      });
    }
  }

  /**
   * Extracts clean ink-line contours (face, eyes, lips, hand, hair strands, heart)
   * without rectangular artifacts or noisy background splashes.
   */
  function extractPortraitPoints(img) {
    imgAspect = img.naturalWidth / img.naturalHeight;

    const sampleW = 540;
    const sampleH = Math.round(sampleW / imgAspect);

    const off = document.createElement('canvas');
    off.width = sampleW;
    off.height = sampleH;
    const octx = off.getContext('2d', { willReadFrequently: true });
    octx.drawImage(img, 0, 0, sampleW, sampleH);

    const { data } = octx.getImageData(0, 0, sampleW, sampleH);
    const total = sampleW * sampleH;
    const lum = new Float32Array(total);
    const sat = new Float32Array(total);

    for (let i = 0; i < total; i++) {
      const idx = i * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      sat[i] = maxC === 0 ? 0 : (maxC - minC) / maxC;
    }

    // Sobel edge magnitude
    const edge = new Float32Array(total);
    for (let y = 1; y < sampleH - 1; y++) {
      for (let x = 1; x < sampleW - 1; x++) {
        const i = y * sampleW + x;
        const tl = lum[i - sampleW - 1];
        const tc = lum[i - sampleW];
        const tr = lum[i - sampleW + 1];
        const ml = lum[i - 1];
        const mr = lum[i + 1];
        const bl = lum[i + sampleW - 1];
        const bc = lum[i + sampleW];
        const br = lum[i + sampleW + 1];

        const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
        const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
        edge[i] = Math.sqrt(gx * gx + gy * gy);
      }
    }

    const candidates = [];
    for (let y = 2; y < sampleH - 2; y++) {
      for (let x = 2; x < sampleW - 2; x++) {
        const i = y * sampleW + x;
        const e = edge[i];
        const l = lum[i];
        const s = sat[i];

        const idx = i * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];

        // Skip plain paper & soft watercolor background splashes
        if (l > 185 && e < 75) continue;

        let score = 0;
        let kind = 'line';

        // Crisp ink lines (eyes, nose, jawline, hand, hair strands, heart, dress outlines)
        if (e > 72) {
          score = e * 1.5 + (l < 120 ? 60 : 0);
          if (s > 0.35 && r > b + 30 && l < 175) {
            kind = 'pink';
          } else if (s > 0.30 && b > r + 20 && l < 165) {
            kind = 'blue';
          } else {
            kind = 'line';
          }
        } else if (l < 115 && e > 38) {
          // Delicate facial lines (nose bridge, eyelids, lip contour)
          score = 80 + e;
          kind = (s > 0.32 && r > b + 28) ? 'pink' : 'line';
        }

        if (score > 0) {
          candidates.push({ x, y, r, g, b, score, kind });
        }
      }
    }

    // Prioritize strongest ink lines first
    candidates.sort((a, b) => b.score - a.score);

    const isMobile = viewW < 640;
    const maxParticles = isMobile ? 4200 : 5800;
    const spacing = isMobile ? 1.5 : 1.3;
    const gridW = Math.ceil(sampleW / spacing);
    const occupied = new Set();

    const selected = [];
    for (let i = 0; i < candidates.length && selected.length < maxParticles; i++) {
      const c = candidates[i];
      const gx = Math.floor(c.x / spacing);
      const gy = Math.floor(c.y / spacing);

      let tooClose = false;
      for (let oy = -1; oy <= 1 && !tooClose; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          if (occupied.has((gy + oy) * gridW + (gx + ox))) {
            tooClose = true;
            break;
          }
        }
      }
      if (tooClose) continue;

      occupied.add(gy * gridW + gx);

      selected.push({
        nx: c.x / sampleW - 0.5,
        ny: c.y / sampleH - 0.5,
        color: pickStarColor(c),
        size: 0.78 + Math.random() * 0.55,
        baseAlpha: 0.92,
        isSparkle: Math.random() < 0.05,
      });
    }

    return selected;
  }

  function pickStarColor(c) {
    if (c.kind === 'pink') {
      return Math.random() < 0.65 ? '#ff8fab' : '#ffb3c6';
    }
    if (c.kind === 'blue') {
      return Math.random() < 0.6 ? '#a2d2ff' : '#dbeafe';
    }
    const roll = Math.random();
    if (roll < 0.72) return '#ffffff';
    if (roll < 0.90) return '#ffe5ec';
    return '#ffd6e7';
  }

  function createParticles() {
    const { centerX, centerY, drawW, drawH } = getPortraitBounds();
    particles = normalizedPoints.map((pt) => {
      const tx = centerX + pt.nx * drawW;
      const ty = centerY + pt.ny * drawH;
      const sx = Math.random() * viewW;
      const sy = Math.random() * viewH;

      return {
        nx: pt.nx,
        ny: pt.ny,
        tx,
        ty,
        sx,
        sy,
        x: sx,
        y: sy,
        vx: (Math.random() - 0.5) * 0.35,
        vy: (Math.random() - 0.5) * 0.35,
        ox: 0,
        oy: 0,
        color: pt.color,
        size: pt.size,
        baseAlpha: pt.baseAlpha,
        isSparkle: pt.isSparkle,
        delay: Math.random() * 0.28,
        duration: 0.65 + Math.random() * 0.35,
        swirl: (Math.random() - 0.5) * 1.4,
        twinklePhase: Math.random() * Math.PI * 2,
        twinkleSpeed: 1.5 + Math.random() * 3.0,
      };
    });
  }

  function scatterParticles() {
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      p.sx = p.x;
      p.sy = p.y;
      p.tx = Math.random() * viewW;
      p.ty = Math.random() * viewH;
      p.vx = (Math.random() - 0.5) * 0.5;
      p.vy = (Math.random() - 0.5) * 0.5;
    }
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function startTypewriter() {
    if (hasTyped) return;
    hasTyped = true;
    clearTimeout(typingTimer);
    titleEl.textContent = '';
    bottomEl.textContent = '';
    titleEl.classList.add('typing');

    let index = 0;
    const stepTop = () => {
      if (index < PHRASE.length) {
        titleEl.textContent += PHRASE.charAt(index);
        index++;
        const delay = PHRASE.charAt(index - 1) === ' ' ? 50 : 65 + Math.random() * 40;
        typingTimer = setTimeout(stepTop, delay);
      } else {
        titleEl.classList.remove('typing');
        let bIndex = 0;
        const stepBottom = () => {
          if (bIndex < BOTTOM_PHRASE.length) {
            bottomEl.textContent += BOTTOM_PHRASE.charAt(bIndex);
            bIndex++;
            const delay = BOTTOM_PHRASE.charAt(bIndex - 1) === ' ' ? 45 : 60 + Math.random() * 35;
            typingTimer = setTimeout(stepBottom, delay);
          }
        };
        typingTimer = setTimeout(stepBottom, 250);
      }
    };
    stepTop();
  }

  function startSequence() {
    clearTimeout(typingTimer);
    hasTyped = false;
    titleEl.textContent = '';
    bottomEl.textContent = '';
    titleEl.classList.remove('typing');
    toggleLabel.textContent = 'Scatter';

    createParticles();
    phase = 'void';
    phaseStartTime = performance.now();
  }

  function drawSparkle(x, y, radius, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(x - radius, y);
    ctx.lineTo(x + radius, y);
    ctx.moveTo(x, y - radius);
    ctx.lineTo(x, y + radius);
    ctx.stroke();
    ctx.restore();
  }

  function render(now) {
    if (!lastFrameTime) lastFrameTime = now;
    const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
    lastFrameTime = now;

    // Deep starry night clear
    ctx.fillStyle = '#050508';
    ctx.fillRect(0, 0, viewW, viewH);

    // Subtle radial nebula behind portrait
    const { centerX, centerY, drawW } = getPortraitBounds();
    const grad = ctx.createRadialGradient(centerX, centerY, 10, centerX, centerY, drawW * 0.75);
    grad.addColorStop(0, 'rgba(255, 165, 205, 0.055)');
    grad.addColorStop(0.55, 'rgba(130, 160, 255, 0.025)');
    grad.addColorStop(1, 'rgba(5, 5, 8, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, viewW, viewH);

    // Ambient twinkling background stars
    const timeSec = now * 0.001;
    for (let i = 0; i < ambientStars.length; i++) {
      const s = ambientStars[i];
      s.x = (s.x + s.vx + viewW) % viewW;
      s.y = (s.y + s.vy + viewH) % viewH;
      const alpha = s.baseAlpha * (0.55 + 0.45 * Math.sin(timeSec * s.speed + s.phase));
      ctx.globalAlpha = alpha;
      ctx.fillStyle = s.tint;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    const elapsed = now - phaseStartTime;

    if (phase === 'void') {
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.x = (p.x + p.vx + viewW) % viewW;
        p.y = (p.y + p.vy + viewH) % viewH;
        p.sx = p.x;
        p.sy = p.y;
      }
      if (elapsed >= VOID_DURATION) {
        phase = 'forming';
        phaseStartTime = now;
      }
    } else if (phase === 'forming') {
      const totalFormMs = 3600;
      const globalT = elapsed / totalFormMs;
      let allDone = true;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const localT = Math.max(0, Math.min(1, (globalT - p.delay) / p.duration));
        if (localT < 1) allDone = false;

        const eased = easeOutCubic(localT);
        const arc = Math.sin(localT * Math.PI) * p.swirl * 36;
        const dx = p.tx - p.sx;
        const dy = p.ty - p.sy;
        const len = Math.hypot(dx, dy) || 1;
        const perpX = -dy / len;
        const perpY = dx / len;

        p.x = p.sx + dx * eased + perpX * arc;
        p.y = p.sy + dy * eased + perpY * arc;
      }

      if (allDone || globalT >= 1.05) {
        phase = 'formed';
        startTypewriter();
      }
    } else if (phase === 'formed') {
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const breatheX = Math.sin(timeSec * 0.9 + p.twinklePhase) * 0.65;
        const breatheY = Math.cos(timeSec * 0.8 + p.twinklePhase) * 0.65;

        // Pointer repulsion
        if (pointer.active) {
          const dx = p.tx + p.ox - pointer.x;
          const dy = p.ty + p.oy - pointer.y;
          const dist = Math.hypot(dx, dy);
          if (dist < pointer.radius && dist > 0.1) {
            const force = (1 - dist / pointer.radius) * 26;
            p.ox += (dx / dist) * force * dt * 10;
            p.oy += (dy / dist) * force * dt * 10;
          }
        }

        // Spring back smoothly
        p.ox *= 0.9;
        p.oy *= 0.9;

        p.x = p.tx + breatheX + p.ox;
        p.y = p.ty + breatheY + p.oy;
      }
    } else if (phase === 'scattered') {
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.x += (p.tx - p.x) * 0.04 + p.vx;
        p.y += (p.ty - p.y) * 0.04 + p.vy;
      }
    }

    // Draw portrait particles with luminous additive star glow
    const scaleFactor = Math.max(0.78, Math.min(1.25, Math.min(viewW, viewH) / 650));
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const twinkle = (0.64 + 0.36 * Math.sin(timeSec * p.twinkleSpeed + p.twinklePhase)) * (p.baseAlpha || 0.9);
      ctx.globalAlpha = phase === 'void' ? twinkle * 0.72 : twinkle;

      const r = p.size * scaleFactor;
      const spriteSize = r * 5.2;
      const sprite = getGlowSprite(p.color);
      ctx.drawImage(sprite, p.x - spriteSize * 0.5, p.y - spriteSize * 0.5, spriteSize, spriteSize);

      if (p.isSparkle && phase === 'formed' && twinkle > 0.92) {
        drawSparkle(p.x, p.y, r * 3.4, (twinkle - 0.9) * 6.5);
      }
    }
    ctx.restore();

    ctx.globalAlpha = 1;
    rafId = requestAnimationFrame(render);
  }

  // Pointer & touch handlers
  function updatePointer(clientX, clientY) {
    pointer.x = clientX;
    pointer.y = clientY;
    pointer.active = true;
    hintEl.classList.add('hidden');
  }

  canvas.addEventListener('pointerdown', (e) => updatePointer(e.clientX, e.clientY));
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse' || e.buttons > 0) {
      updatePointer(e.clientX, e.clientY);
    }
  });
  canvas.addEventListener('pointerup', () => { pointer.active = false; });
  canvas.addEventListener('pointercancel', () => { pointer.active = false; });
  canvas.addEventListener('pointerleave', () => { pointer.active = false; });

  replayBtn.addEventListener('click', () => {
    startSequence();
  });

  toggleBtn.addEventListener('click', () => {
    if (phase === 'scattered') {
      for (let i = 0; i < particles.length; i++) {
        particles[i].sx = particles[i].x;
        particles[i].sy = particles[i].y;
      }
      reprojectTargets();
      phase = 'forming';
      phaseStartTime = performance.now();
      toggleLabel.textContent = 'Scatter';
    } else {
      scatterParticles();
      phase = 'scattered';
      toggleLabel.textContent = 'Form';
    }
  });

  window.addEventListener('resize', resizeCanvas);
  window.addEventListener('orientationchange', () => setTimeout(resizeCanvas, 120));

  // Initialize with embedded portrait data (works over file:// and http://)
  function boot() {
    resizeCanvas();
    const img = new Image();
    img.onload = () => {
      normalizedPoints = extractPortraitPoints(img);
      startSequence();
      if (!rafId) rafId = requestAnimationFrame(render);
    };
    img.src = window.PORTRAIT_DATA_URL || 'portrait.jpg';
  }

  boot();
})();
