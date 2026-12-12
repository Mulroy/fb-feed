(function () {
  "use strict";

  const PRESETS = {
    iso: { yawDeg: 38, pitchDeg: 28 },
    top: { yawDeg: -90, pitchDeg: 89.9 },
    front: { yawDeg: 0, pitchDeg: 0 },
    side: { yawDeg: 90, pitchDeg: 0 },
  };

  function degToRad(d) {
    return (d * Math.PI) / 180;
  }

  function clamp(val, lo, hi) {
    return Math.max(lo, Math.min(hi, val));
  }

  function rotateEulerUE(v, rotDeg) {
    if (!rotDeg) return v;
    const p = degToRad(rotDeg[0] || 0);
    const y = degToRad(rotDeg[1] || 0);
    const r = degToRad(rotDeg[2] || 0);
    const cp = Math.cos(p), sp = Math.sin(p);
    const cy = Math.cos(y), sy = Math.sin(y);
    const cr = Math.cos(r), sr = Math.sin(r);

    const [x, y0, z] = v;
    const y1 = y0 * cr - z * sr;
    const z1 = y0 * sr + z * cr;
    const x2 = x * cp + z1 * sp;
    const z2 = -x * sp + z1 * cp;
    const x3 = x2 * cy - y1 * sy;
    const y3 = x2 * sy + y1 * cy;
    return [x3, y3, z2];
  }

  function boxCorners(center, extent, rotDeg) {
    const [cx, cy, cz] = center;
    const [ex, ey, ez] = extent;
    const local = [
      [-ex, -ey, -ez],
      [ex, -ey, -ez],
      [ex, ey, -ez],
      [-ex, ey, -ez],
      [-ex, -ey, ez],
      [ex, -ey, ez],
      [ex, ey, ez],
      [-ex, ey, ez],
    ];
    return local.map((pt) => {
      const r = rotateEulerUE(pt, rotDeg);
      return [cx + r[0], cy + r[1], cz + r[2]];
    });
  }

  const BOX_EDGES = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];

  const BOX_FACES = [
    { idx: [0, 1, 2, 3], n: [0, 0, -1] },
    { idx: [4, 5, 6, 7], n: [0, 0, 1] },
    { idx: [0, 1, 5, 4], n: [0, -1, 0] },
    { idx: [2, 3, 7, 6], n: [0, 1, 0] },
    { idx: [1, 2, 6, 5], n: [1, 0, 0] },
    { idx: [3, 0, 4, 7], n: [-1, 0, 0] },
  ];

  function roundRectPath(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  function formatCalloutLines(socket, techMode, isRear) {
    const plain = window.SnapAtlasGraph && window.SnapAtlasGraph.plain;
    let label = plain
      ? plain.formatSocketName(socket, techMode)
      : (socket.id || socket.label || "Snap Point").replace(/^AttachmentPoint_/, "");
    if (label.length > 20) label = label.slice(0, 18) + "…";
    if (isRear) label += " (Rear)";

    const p = socket.localPosCm || [0, 0, 0];
    let sub;
    if (plain && !techMode) {
      const tShort = plain.formatTag(socket.attachmentType, false).replace(/ Snap$/, "");
      const posTxt = plain.formatPosPlain(p, false);
      sub = `${tShort} · ${posTxt}`;
    } else {
      const tShort = (socket.attachmentType || "").replace(/^APT_/, "").replace(/^PORT_/, "");
      sub = `${tShort} · [${p[0]},${p[1]},${p[2]}]`;
    }
    if (sub.length > 28) sub = sub.slice(0, 26) + "…";
    return { line1: label, line2: sub };
  }

  class SnapViewport {
    constructor(canvas, tooltipEl, options = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.tooltipEl = tooltipEl;
      this.onSelectSocket = options.onSelectSocket || null;

      this.buildable = null;
      this.heldBuildable = null;
      this.graphIndex = null;
      this.techMode = false;
      this.colors = {
        compatible: "#22c55e",
        specialAmber: "#f59e0b",
        specialCyan: "#06b6d4",
        incompatible: "#64748b",
        axisX: "#ef4444",
        axisY: "#22c55e",
        axisZ: "#3b82f6",
      };

      this.layers = {
        showSockets: true,
        showIncompatible: true,
        showClearances: true,
        showPivotAxes: true,
        showRotationRing: true,
        showLabels: false,
      };

      this.yawDeg = PRESETS.iso.yawDeg;
      this.pitchDeg = PRESETS.iso.pitchDeg;
      this.zoom = 1.0;
      this.center = [0, 0, 0];
      this.radius = 250;

      this.hitSockets = [];
      this.hitCallouts = [];
      this.pinnedCallouts = new Map();
      this.userDraggedCallouts = new Set();
      this.revealedCallouts = new Set();
      this.hoveredSocketId = null;
      this.selectedSocketId = null;

      this.activePointers = new Map();
      this._dragMode = null;
      this._dragSocketId = null;
      this._grabDx = 0;
      this._grabDy = 0;
      this._dragMoved = false;
      this._downX = 0;
      this._downY = 0;
      this._lastX = 0;
      this._lastY = 0;
      this._pinchDist = 0;

      this._bindEvents();
      this.resize();
    }

    setGrammarColors(colors) {
      if (colors) this.colors = { ...this.colors, ...colors };
      this.render();
    }

    setTechMode(enabled) {
      this.techMode = Boolean(enabled);
      this.render();
    }

    setData(buildable, heldBuildable, graphIndex, selectedSocketId) {
      const changedHost = !this.buildable || !buildable || this.buildable.id !== buildable.id;
      this.buildable = buildable;
      this.heldBuildable = heldBuildable || null;
      this.graphIndex = graphIndex || null;
      this.selectedSocketId = selectedSocketId || null;
      if (this.selectedSocketId) this.revealedCallouts.add(this.selectedSocketId);
      if (changedHost) {
        this.pinnedCallouts.clear();
        this.userDraggedCallouts.clear();
        this.revealedCallouts.clear();
        this._fitToBuildable();
      }
      this.render();
    }

    setLayer(name, enabled) {
      this.layers[name] = Boolean(enabled);
      this.render();
    }

    setPreset(name) {
      const p = PRESETS[name] || PRESETS.iso;
      this.yawDeg = p.yawDeg;
      this.pitchDeg = p.pitchDeg;
      this.zoom = 1.0;
      this.render();
    }

    zoomBy(factor) {
      this.zoom = clamp(this.zoom * factor, 0.35, 6.0);
      this.render();
    }

    resetViewAndLayout() {
      this.pinnedCallouts.clear();
      this.userDraggedCallouts.clear();
      this.revealedCallouts.clear();
      this.selectedSocketId = null;
      this.yawDeg = PRESETS.iso.yawDeg;
      this.pitchDeg = PRESETS.iso.pitchDeg;
      this._fitToBuildable();
      this.render();
    }

    revealAndSelectSocket(socketId) {
      if (!socketId) return;
      this.selectedSocketId = socketId;
      this.revealedCallouts.add(socketId);
      this.render();
    }

    _fitToBuildable() {
      if (!this.buildable) {
        this.center = [0, 0, 0];
        this.radius = 250;
        this.zoom = 1.0;
        return;
      }
      const b = this.buildable;
      const mn = (b.boundsCm && b.boundsCm.min) || [-100, -100, -100];
      const mx = (b.boundsCm && b.boundsCm.max) || [100, 100, 100];
      let minX = mn[0], minY = mn[1], minZ = mn[2];
      let maxX = mx[0], maxY = mx[1], maxZ = mx[2];

      for (const s of b.sockets || []) {
        const p = s.localPosCm || [0, 0, 0];
        minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
        minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
        minZ = Math.min(minZ, p[2]); maxZ = Math.max(maxZ, p[2]);
      }
      for (const c of b.clearances || []) {
        const cc = c.centerCm || [0, 0, 0];
        const ex = c.extentCm || [0, 0, 0];
        minX = Math.min(minX, cc[0] - ex[0]); maxX = Math.max(maxX, cc[0] + ex[0]);
        minY = Math.min(minY, cc[1] - ex[1]); maxY = Math.max(maxY, cc[1] + ex[1]);
        minZ = Math.min(minZ, cc[2] - ex[2]); maxZ = Math.max(maxZ, cc[2] + ex[2]);
      }

      this.center = [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5];
      const dx = maxX - minX, dy = maxY - minY, dz = maxZ - minZ;
      this.radius = Math.max(80, Math.sqrt(dx * dx + dy * dy + dz * dz) * 0.5);
      this.zoom = 1.0;
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = window.devicePixelRatio || 1;
      this.canvas.width = Math.round(rect.width * dpr);
      this.canvas.height = Math.round(rect.height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.width = rect.width;
      this.height = rect.height;
      this.render();
    }

    _cameraBasis() {
      const y = degToRad(this.yawDeg);
      const p = degToRad(this.pitchDeg);
      const cp = Math.cos(p), sp = Math.sin(p);
      const cy = Math.cos(y), sy = Math.sin(y);
      const eye = [cp * cy, cp * sy, sp];
      const right = [-sy, cy, 0];
      const up = [-sp * cy, -sp * sy, cp];
      const span = Math.min(this.width || 640, this.height || 420);
      const scale = (span * 0.36 * this.zoom) / Math.max(this.radius, 1);
      return { eye, right, up, scale, cx: (this.width || 640) * 0.5, cy: (this.height || 420) * 0.5 };
    }

    _project(pt, cam) {
      const dx = pt[0] - this.center[0];
      const dy = pt[1] - this.center[1];
      const dz = pt[2] - this.center[2];
      const x = cam.cx + (dx * cam.right[0] + dy * cam.right[1] + dz * cam.right[2]) * cam.scale;
      const y = cam.cy - (dx * cam.up[0] + dy * cam.up[1] + dz * cam.up[2]) * cam.scale;
      const depth = dx * cam.eye[0] + dy * cam.eye[1] + dz * cam.eye[2];
      return { x, y, depth };
    }

    _localCoords(e) {
      const rect = this.canvas.getBoundingClientRect();
      return { mx: e.clientX - rect.left, my: e.clientY - rect.top, rect };
    }

    _hitTestCallout(mx, my) {
      for (let i = this.hitCallouts.length - 1; i >= 0; i -= 1) {
        const box = this.hitCallouts[i];
        if (mx >= box.x && mx <= box.x + box.w && my >= box.y && my <= box.y + box.h) {
          return box;
        }
      }
      return null;
    }

    _hitTestSocket(mx, my, maxRadius) {
      let best = null;
      let bestDist = maxRadius;
      for (const item of this.hitSockets) {
        const d = Math.hypot(item.sx - mx, item.sy - my);
        if (d < bestDist) {
          bestDist = d;
          best = item;
        }
      }
      return best;
    }

    _bindEvents() {
      this.canvas.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        const { mx, my } = this._localCoords(e);
        this.activePointers.set(e.pointerId, { x: mx, y: my, pointerType: e.pointerType });
        try {
          this.canvas.setPointerCapture(e.pointerId);
        } catch (_err) {
          // Ignore if synthetic event cannot capture.
        }

        if (this.activePointers.size === 2) {
          const pts = Array.from(this.activePointers.values());
          this._pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
          this._dragMode = "pinch";
          this._dragMoved = true;
          return;
        }

        this._downX = mx;
        this._downY = my;
        this._lastX = mx;
        this._lastY = my;
        this._dragMoved = false;

        const calloutHit = this._hitTestCallout(mx, my);
        if (calloutHit) {
          this._dragMode = "callout";
          this._dragSocketId = calloutHit.socket.id;
          this._grabDx = mx - calloutHit.x;
          this._grabDy = my - calloutHit.y;
          this.canvas.style.cursor = "grabbing";
        } else {
          this._dragMode = "orbit";
          this._dragSocketId = null;
        }
      });

      this.canvas.addEventListener("pointermove", (e) => {
        const { mx, my, rect } = this._localCoords(e);
        if (this.activePointers.has(e.pointerId)) {
          this.activePointers.set(e.pointerId, { x: mx, y: my, pointerType: e.pointerType });
        }

        if (this.activePointers.size >= 2) {
          const pts = Array.from(this.activePointers.values());
          const newDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          if (this._pinchDist > 4 && newDist > 4) {
            this.zoom = clamp(this.zoom * (newDist / this._pinchDist), 0.35, 6.0);
            this._pinchDist = newDist;
            this.render();
          }
          return;
        }

        if (this._dragMode === "callout" && this._dragSocketId) {
          if (Math.hypot(mx - this._downX, my - this._downY) > 4) {
            this._dragMoved = true;
            this.userDraggedCallouts.add(this._dragSocketId);
          }
          const hit = this.hitCallouts.find((c) => c.socket.id === this._dragSocketId);
          const bw = hit ? hit.w : 150;
          const bh = hit ? hit.h : 40;
          const nx = clamp(mx - this._grabDx, 6, Math.max(6, this.width - bw - 6));
          const ny = clamp(my - this._grabDy, 6, Math.max(6, this.height - bh - 6));
          this.pinnedCallouts.set(this._dragSocketId, { x: nx, y: ny });
          if (this.tooltipEl) this.tooltipEl.hidden = true;
          this.render();
          return;
        }

        if (this._dragMode === "orbit") {
          const dx = mx - this._lastX;
          const dy = my - this._lastY;
          if (Math.hypot(mx - this._downX, my - this._downY) > 5) this._dragMoved = true;
          this._lastX = mx;
          this._lastY = my;
          this.yawDeg = (this.yawDeg - dx * 0.45) % 360;
          this.pitchDeg = clamp(this.pitchDeg + dy * 0.45, -89.9, 89.9);
          if (this.tooltipEl) this.tooltipEl.hidden = true;
          this.render();
          return;
        }

        if (e.pointerType === "mouse") {
          this._updateHover(mx, my, rect);
        }
      });

      const endPointer = (e, cancelled) => {
        const wasMode = this._dragMode;
        const wasSocketId = this._dragSocketId;
        const wasMoved = this._dragMoved;
        const { mx, my } = this._localCoords(e);
        this.activePointers.delete(e.pointerId);

        if (this.activePointers.size === 1) {
          const rem = Array.from(this.activePointers.values())[0];
          this._lastX = rem.x;
          this._lastY = rem.y;
          this._dragMode = "orbit";
          this._dragMoved = true;
          return;
        }

        this._dragMode = null;
        this._dragSocketId = null;
        this._pinchDist = 0;

        if (!cancelled && !wasMoved) {
          if (wasMode === "callout" && wasSocketId) {
            const box = this.hitCallouts.find((c) => c.socket.id === wasSocketId);
            if (box) {
              this.selectedSocketId = box.socket.id;
              if (this.onSelectSocket) this.onSelectSocket(box.socket, box.evalResult);
              this.render();
            }
          } else if (wasMode === "orbit") {
            const radius = e.pointerType === "mouse" ? 16 : 24;
            const hit = this._hitTestSocket(mx, my, radius);
            if (
              hit &&
              !this.layers.showLabels &&
              this.selectedSocketId === hit.socket.id &&
              !this.userDraggedCallouts.has(hit.socket.id)
            ) {
              this.revealedCallouts.delete(hit.socket.id);
              this.selectedSocketId = null;
              if (this.onSelectSocket) this.onSelectSocket(null, null);
            } else {
              this.selectedSocketId = hit ? hit.socket.id : null;
              if (hit) this.revealedCallouts.add(hit.socket.id);
              if (this.onSelectSocket) this.onSelectSocket(hit ? hit.socket : null, hit ? hit.evalResult : null);
            }
            this.render();
          }
        }
        this.canvas.style.cursor = "grab";
      };

      this.canvas.addEventListener("pointerup", (e) => endPointer(e, false));
      this.canvas.addEventListener("pointercancel", (e) => endPointer(e, true));

      this.canvas.addEventListener("pointerleave", (e) => {
        if (e.pointerType === "mouse" && !this._dragMode) {
          this.hoveredSocketId = null;
          if (this.tooltipEl) this.tooltipEl.hidden = true;
          this.render();
        }
      });

      this.canvas.addEventListener(
        "wheel",
        (e) => {
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.12 : 0.89;
          this.zoomBy(factor);
        },
        { passive: false }
      );
    }

    _updateHover(mx, my, rect) {
      const boxHit = this._hitTestCallout(mx, my);
      const sockHit = boxHit ? null : this._hitTestSocket(mx, my, 16);
      const nextId = boxHit ? boxHit.socket.id : sockHit ? sockHit.socket.id : null;

      if (nextId !== this.hoveredSocketId) {
        this.hoveredSocketId = nextId;
        this.render();
      }

      if (boxHit) {
        this.canvas.style.cursor = "grab";
        if (this.tooltipEl) this.tooltipEl.hidden = true;
        return;
      }

      if (!sockHit) {
        if (this.tooltipEl) this.tooltipEl.hidden = true;
        this.canvas.style.cursor = "grab";
        return;
      }

      this.canvas.style.cursor = "pointer";
      if (!this.tooltipEl) return;
      const s = sockHit.socket;
      const plain = window.SnapAtlasGraph && window.SnapAtlasGraph.plain;
      const sName = plain ? plain.formatSocketName(s, this.techMode) : s.label;
      const posTxt = plain ? plain.formatPosPlain(s.localPosCm, this.techMode) : `[${(s.localPosCm || [0, 0, 0]).join(", ")}] cm`;
      const depthTag = sockHit.depthClass === "rear" ? " [Rear]" : sockHit.depthClass === "side" ? " [Side]" : "";
      this.tooltipEl.hidden = false;
      this.tooltipEl.textContent = `${sName}${depthTag} (${posTxt}) — ${sockHit.evalResult.reason}`;
      this.tooltipEl.style.left = `${clamp(mx + 12, 8, Math.max(8, rect.width - 260))}px`;
      this.tooltipEl.style.top = `${Math.max(8, my - 34)}px`;
    }

    _drawShadedBoundsBox(corners, cam) {
      const ctx = this.ctx;
      const proj = corners.map((c) => this._project(c, cam));
      const faces = BOX_FACES.map((f) => {
        const avgDepth =
          (proj[f.idx[0]].depth + proj[f.idx[1]].depth + proj[f.idx[2]].depth + proj[f.idx[3]].depth) * 0.25;
        const dot = f.n[0] * cam.eye[0] + f.n[1] * cam.eye[1] + f.n[2] * cam.eye[2];
        return { f, avgDepth, dot };
      }).sort((a, b) => a.avgDepth - b.avgDepth);

      ctx.save();
      for (const { f, dot } of faces) {
        const alpha = dot > 0 ? 0.14 + dot * 0.12 : 0.06;
        ctx.fillStyle = `rgba(51, 65, 85, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(proj[f.idx[0]].x, proj[f.idx[0]].y);
        ctx.lineTo(proj[f.idx[1]].x, proj[f.idx[1]].y);
        ctx.lineTo(proj[f.idx[2]].x, proj[f.idx[2]].y);
        ctx.lineTo(proj[f.idx[3]].x, proj[f.idx[3]].y);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      this._drawWireBox(corners, cam, "rgba(148, 163, 184, 0.45)", []);
    }

    _drawWireBox(corners, cam, strokeStyle, dash) {
      const ctx = this.ctx;
      const proj = corners.map((c) => this._project(c, cam));
      ctx.save();
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = 1.35;
      ctx.setLineDash(dash || []);
      ctx.beginPath();
      for (const [a, b] of BOX_EDGES) {
        ctx.moveTo(proj[a].x, proj[a].y);
        ctx.lineTo(proj[b].x, proj[b].y);
      }
      ctx.stroke();
      ctx.restore();
    }

    _colorForState(state) {
      if (state === "special_cyan") return this.colors.specialCyan;
      if (state === "special_amber") return this.colors.specialAmber;
      if (state === "incompatible") return this.colors.incompatible;
      return this.colors.compatible;
    }

    _classifyDepth(pos, fwd, proj, cam) {
      const dx = pos[0] - this.center[0];
      const dy = pos[1] - this.center[1];
      const dz = pos[2] - this.center[2];
      const dist = Math.hypot(dx, dy, dz);
      let faceDot = 0;
      if (dist > 5) {
        faceDot = (dx * cam.eye[0] + dy * cam.eye[1] + dz * cam.eye[2]) / dist;
      } else {
        const flen = Math.hypot(fwd[0], fwd[1], fwd[2]) || 1;
        faceDot = (fwd[0] * cam.eye[0] + fwd[1] * cam.eye[1] + fwd[2] * cam.eye[2]) / flen;
      }
      const depthNorm = clamp((proj.depth / Math.max(this.radius * 0.75, 40) + 1) * 0.5, 0, 1);
      if (faceDot > 0.22 || depthNorm > 0.62) return "front";
      if (faceDot >= -0.22 && depthNorm >= 0.38) return "side";
      return "rear";
    }

    _layoutAndDrawCallouts(socketItems, pieceCenterProj) {
      const ctx = this.ctx;
      this.hitCallouts = [];
      if (!socketItems.length) return;

      const compact = this.width < 520;
      const maxBoxes = compact ? 8 : 10;

      let chosen;
      if (this.layers.showLabels) {
        chosen = socketItems;
        if (socketItems.length > maxBoxes) {
          const ranked = [...socketItems].sort((a, b) => {
            const score = (it) => {
              const id = it.socket.id;
              if (id === this.selectedSocketId) return 100;
              if (id === this.hoveredSocketId) return 90;
              if (this.userDraggedCallouts.has(id)) return 85;
              if (this.pinnedCallouts.has(id)) return 80;
              if (this.revealedCallouts.has(id)) return 70;
              if (it.evalResult.state !== "incompatible") return 30;
              return 10;
            };
            return score(b) - score(a);
          });
          chosen = ranked.slice(0, maxBoxes);
        }
      } else {
        chosen = socketItems.filter((it) => {
          const id = it.socket.id;
          return (
            id === this.selectedSocketId ||
            this.revealedCallouts.has(id) ||
            this.userDraggedCallouts.has(id)
          );
        });
        if (!chosen.length) return;
      }

      const pad = 8;
      const boxH = compact ? 36 : 40;
      const pushDist = compact ? 62 : 86;
      const boxes = [];
      let hasNewUnpinned = false;

      chosen.forEach((item, idx) => {
        const s = item.socket;
        const isRear = item.depthClass === "rear";
        const { line1, line2 } = formatCalloutLines(s, this.techMode, isRear);

        ctx.font = compact ? "600 10.5px system-ui, sans-serif" : "600 11px system-ui, sans-serif";
        const w1 = ctx.measureText(line1).width;
        ctx.font = compact ? "500 9.5px ui-monospace, monospace" : "500 10px ui-monospace, monospace";
        const w2 = ctx.measureText(line2).width;

        const w = clamp(Math.ceil(Math.max(w1, w2) + 26), 110, compact ? 168 : 216);
        const pinned = this.pinnedCallouts.get(s.id);
        let x, y, isLocked;

        if (pinned) {
          x = clamp(pinned.x, pad, Math.max(pad, this.width - w - pad));
          y = clamp(pinned.y, pad, Math.max(pad, this.height - boxH - pad));
          isLocked = true;
        } else {
          hasNewUnpinned = true;
          let vx = item.proj.x - pieceCenterProj.x;
          let vy = item.proj.y - pieceCenterProj.y;
          const vlen = Math.hypot(vx, vy);
          if (vlen < 10) {
            const ang = (idx / Math.max(1, chosen.length)) * Math.PI * 2 - Math.PI * 0.5;
            vx = Math.cos(ang);
            vy = Math.sin(ang);
          } else {
            vx /= vlen;
            vy /= vlen;
          }
          const cx = item.proj.x + vx * pushDist;
          const cy = item.proj.y + vy * pushDist;
          x = clamp(cx - w * 0.5, pad, Math.max(pad, this.width - w - pad));
          y = clamp(cy - boxH * 0.5, pad, Math.max(pad, this.height - boxH - pad));
          isLocked = false;
        }

        boxes.push({
          item,
          socket: s,
          evalResult: item.evalResult,
          depthClass: item.depthClass,
          color: this._colorForState(item.evalResult.state),
          line1,
          line2,
          x,
          y,
          w,
          h: boxH,
          isLocked,
        });
      });

      // Run overlap separation ONLY on newly placed boxes, then lock them in place!
      if (hasNewUnpinned) {
        const gap = 6;
        for (let pass = 0; pass < 16; pass += 1) {
          let moved = false;
          for (let i = 0; i < boxes.length; i += 1) {
            for (let j = i + 1; j < boxes.length; j += 1) {
              const a = boxes[i];
              const b = boxes[j];
              if (a.isLocked && b.isLocked) continue;
              const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + gap;
              const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + gap;
              if (overlapX <= 0 || overlapY <= 0) continue;

              const pushVertical = overlapY <= overlapX * 1.15;
              if (pushVertical) {
                const dir = a.y + a.h * 0.5 <= b.y + b.h * 0.5 ? -1 : 1;
                if (!a.isLocked && !b.isLocked) {
                  a.y += dir * overlapY * 0.5;
                  b.y -= dir * overlapY * 0.5;
                } else if (!a.isLocked) {
                  a.y += dir * overlapY;
                } else if (!b.isLocked) {
                  b.y -= dir * overlapY;
                }
              } else {
                const dir = a.x + a.w * 0.5 <= b.x + b.w * 0.5 ? -1 : 1;
                if (!a.isLocked && !b.isLocked) {
                  a.x += dir * overlapX * 0.5;
                  b.x -= dir * overlapX * 0.5;
                } else if (!a.isLocked) {
                  a.x += dir * overlapX;
                } else if (!b.isLocked) {
                  b.x -= dir * overlapX;
                }
              }

              if (!a.isLocked) {
                a.x = clamp(a.x, pad, Math.max(pad, this.width - a.w - pad));
                a.y = clamp(a.y, pad, Math.max(pad, this.height - a.h - pad));
              }
              if (!b.isLocked) {
                b.x = clamp(b.x, pad, Math.max(pad, this.width - b.w - pad));
                b.y = clamp(b.y, pad, Math.max(pad, this.height - b.h - pad));
              }
              moved = true;
            }
          }
          if (!moved) break;
        }

        // Lock every newly arranged box so orbiting/zooming never bounces them around
        for (const box of boxes) {
          if (!this.pinnedCallouts.has(box.socket.id)) {
            this.pinnedCallouts.set(box.socket.id, { x: box.x, y: box.y });
          }
        }
      }

      // 1. Draw depth-shaded leader lines + anchor dots
      for (const box of boxes) {
        const isFocus =
          box.socket.id === this.selectedSocketId ||
          box.socket.id === this.hoveredSocketId ||
          (this._dragMode === "callout" && this._dragSocketId === box.socket.id);
        const isRear = box.depthClass === "rear" && !isFocus;
        const isSide = box.depthClass === "side" && !isFocus;

        const sx = box.item.proj.x;
        const sy = box.item.proj.y;
        const ax = clamp(sx, box.x, box.x + box.w);
        const ay = clamp(sy, box.y, box.y + box.h);

        ctx.save();
        ctx.globalAlpha = isRear ? 0.44 : isSide ? 0.8 : 1.0;
        if (isRear) ctx.setLineDash([4, 4]);

        ctx.strokeStyle = "rgba(15, 23, 42, 0.85)";
        ctx.lineWidth = isRear ? 2.4 : 3.2;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ax, ay);
        ctx.stroke();

        ctx.strokeStyle = box.color;
        ctx.lineWidth = isFocus ? 2.1 : isRear ? 1.25 : 1.5;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ax, ay);
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.fillStyle = box.color;
        ctx.beginPath();
        ctx.arc(ax, ay, isRear ? 2.6 : 3.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 2. Draw locked / draggable callout boxes
      for (const box of boxes) {
        const isSelected = box.socket.id === this.selectedSocketId;
        const isHovered = box.socket.id === this.hoveredSocketId;
        const isDragging = this._dragMode === "callout" && this._dragSocketId === box.socket.id;
        const isFocus = isSelected || isHovered || isDragging;
        const isRear = box.depthClass === "rear" && !isFocus;
        const isSide = box.depthClass === "side" && !isFocus;

        ctx.save();
        ctx.globalAlpha = isRear ? 0.66 : isSide ? 0.9 : 1.0;
        roundRectPath(ctx, box.x, box.y, box.w, box.h, 6);
        ctx.fillStyle = "rgba(11, 18, 32, 0.93)";
        ctx.fill();
        ctx.lineWidth = isSelected || isDragging ? 1.8 : 1.1;
        if (isRear) ctx.setLineDash([4, 3]);
        ctx.strokeStyle = isSelected || isDragging ? "#ffffff" : isHovered ? "#e2e8f0" : box.color;
        ctx.stroke();
        ctx.setLineDash([]);

        roundRectPath(ctx, box.x, box.y, 4, box.h, 2);
        ctx.fillStyle = box.color;
        ctx.fill();

        ctx.fillStyle = isRear ? "#cbd5e1" : "#f1f5f9";
        ctx.font = compact ? "600 10.5px system-ui, sans-serif" : "600 11px system-ui, sans-serif";
        ctx.fillText(box.line1, box.x + 9, box.y + (compact ? 14 : 15));

        ctx.fillStyle = "#94a3b8";
        ctx.font = compact ? "500 9.5px ui-monospace, monospace" : "500 10px ui-monospace, monospace";
        ctx.fillText(box.line2, box.x + 9, box.y + (compact ? 28 : 31));

        ctx.fillStyle = this.userDraggedCallouts.has(box.socket.id) ? box.color : "rgba(148, 163, 184, 0.55)";
        const gx = box.x + box.w - 8;
        const gy = box.y + box.h * 0.5;
        for (const dy of [-4, 0, 4]) {
          ctx.beginPath();
          ctx.arc(gx, gy + dy, 1.15, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        this.hitCallouts.push(box);
      }
    }

    render() {
      if (!this.ctx || !this.width || !this.height) return;
      const ctx = this.ctx;
      ctx.clearRect(0, 0, this.width, this.height);

      const cam = this._cameraBasis();
      this.hitSockets = [];
      this.hitCallouts = [];

      const gridStep = 100;
      const halfGrid = Math.max(200, Math.ceil(this.radius / 100) * 100);
      const gx0 = Math.round(this.center[0] / 100) * 100;
      const gy0 = Math.round(this.center[1] / 100) * 100;
      ctx.save();
      ctx.strokeStyle = "rgba(148, 163, 184, 0.12)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = gx0 - halfGrid; x <= gx0 + halfGrid; x += gridStep) {
        const a = this._project([x, gy0 - halfGrid, 0], cam);
        const b = this._project([x, gy0 + halfGrid, 0], cam);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      for (let y = gy0 - halfGrid; y <= gy0 + halfGrid; y += gridStep) {
        const a = this._project([gx0 - halfGrid, y, 0], cam);
        const b = this._project([gx0 + halfGrid, y, 0], cam);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
      ctx.restore();

      if (!this.buildable) return;
      const b = this.buildable;

      if (b.boundsCm && b.boundsCm.min && b.boundsCm.max) {
        const mn = b.boundsCm.min;
        const mx = b.boundsCm.max;
        const bCenter = [(mn[0] + mx[0]) * 0.5, (mn[1] + mx[1]) * 0.5, (mn[2] + mx[2]) * 0.5];
        const bExtent = [Math.abs(mx[0] - mn[0]) * 0.5, Math.abs(mx[1] - mn[1]) * 0.5, Math.abs(mx[2] - mn[2]) * 0.5];
        this._drawShadedBoundsBox(boxCorners(bCenter, bExtent, [0, 0, 0]), cam);
      }

      if (this.layers.showClearances) {
        for (const clr of b.clearances || []) {
          const isHard = clr.kind === "hard";
          const color = clr.excludeForSnapping
            ? "rgba(245, 158, 11, 0.8)"
            : isHard
            ? "rgba(239, 68, 68, 0.78)"
            : "rgba(56, 189, 248, 0.75)";
          const dash = isHard ? [7, 4] : [2, 4];
          this._drawWireBox(boxCorners(clr.centerCm, clr.extentCm, clr.rotationDeg), cam, color, dash);
        }
      }

      const pivot = b.pivotOffsetCm || [0, 0, 0];

      if (this.layers.showRotationRing) {
        const ringR = Math.max(60, Math.min(this.radius * 0.55, 220));
        const rot = b.rotation || {};
        const stepDeg = rot.step0Deg || 45;
        const ringColor = rot.freeformYaw ? this.colors.specialCyan : this.colors.specialAmber;
        ctx.save();
        ctx.strokeStyle = ringColor;
        ctx.globalAlpha = 0.72;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        const segs = 48;
        for (let i = 0; i <= segs; i += 1) {
          const a = (i / segs) * Math.PI * 2;
          const p = this._project([pivot[0] + Math.cos(a) * ringR, pivot[1] + Math.sin(a) * ringR, pivot[2]], cam);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();

        if (!rot.freeformYaw && stepDeg > 0 && stepDeg <= 180) {
          ctx.beginPath();
          for (let deg = 0; deg < 360; deg += stepDeg) {
            const a = degToRad(deg);
            const p0 = this._project([pivot[0] + Math.cos(a) * (ringR - 8), pivot[1] + Math.sin(a) * (ringR - 8), pivot[2]], cam);
            const p1 = this._project([pivot[0] + Math.cos(a) * (ringR + 8), pivot[1] + Math.sin(a) * (ringR + 8), pivot[2]], cam);
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
          }
          ctx.stroke();
        }
        ctx.restore();
      }

      if (this.layers.showPivotAxes) {
        const axLen = Math.max(50, Math.min(this.radius * 0.45, 160));
        const pOrig = this._project(pivot, cam);
        const axes = [
          { vec: [axLen, 0, 0], color: this.colors.axisX, label: "+X" },
          { vec: [0, axLen, 0], color: this.colors.axisY, label: "+Y" },
          { vec: [0, 0, axLen], color: this.colors.axisZ, label: "+Z" },
        ];
        ctx.save();
        for (const ax of axes) {
          const tip = this._project([pivot[0] + ax.vec[0], pivot[1] + ax.vec[1], pivot[2] + ax.vec[2]], cam);
          ctx.strokeStyle = ax.color;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(pOrig.x, pOrig.y);
          ctx.lineTo(tip.x, tip.y);
          ctx.stroke();
          ctx.fillStyle = ax.color;
          ctx.font = "600 11px system-ui, sans-serif";
          ctx.fillText(ax.label, tip.x + 4, tip.y - 3);
        }
        ctx.fillStyle = "#f8fafc";
        ctx.beginPath();
        ctx.arc(pOrig.x, pOrig.y, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      if (this.layers.showSockets) {
        const evalFn = window.SnapAtlasGraph && window.SnapAtlasGraph.evaluateSocketCompatibility;
        const items = (b.sockets || []).map((socket) => {
          const pos = socket.localPosCm || [0, 0, 0];
          const proj = this._project(pos, cam);
          const fwd = rotateEulerUE([45, 0, 0], socket.localRotDeg || [0, 0, 0]);
          const tip = this._project([pos[0] + fwd[0], pos[1] + fwd[1], pos[2] + fwd[2]], cam);
          const evalResult = evalFn
            ? evalFn(b, socket, this.heldBuildable, this.graphIndex, this.techMode)
            : { state: "compatible", reason: socket.attachmentType };
          const depthClass = this._classifyDepth(pos, fwd, proj, cam);
          return { socket, proj, tip, evalResult, depthClass };
        });

        items.sort((a, c) => a.proj.depth - c.proj.depth);
        const visibleItems = [];

        for (const item of items) {
          const { socket, proj, tip, evalResult, depthClass } = item;
          if (evalResult.state === "incompatible" && !this.layers.showIncompatible) continue;
          visibleItems.push(item);

          const color = this._colorForState(evalResult.state);
          const isSelected = socket.id === this.selectedSocketId;
          const isHovered = socket.id === this.hoveredSocketId;
          const isFocus = isSelected || isHovered;
          const isRear = depthClass === "rear" && !isFocus;
          const isSide = depthClass === "side" && !isFocus;
          const r = isFocus ? 9 : isRear ? 6.5 : 7.5;

          ctx.save();
          ctx.globalAlpha = isRear ? 0.42 : isSide ? 0.78 : 1.0;

          if (isRear) ctx.setLineDash([3, 3]);
          ctx.strokeStyle = color;
          ctx.lineWidth = isRear ? 1.15 : 1.6;
          ctx.beginPath();
          ctx.moveTo(proj.x, proj.y);
          ctx.lineTo(tip.x, tip.y);
          ctx.stroke();

          ctx.fillStyle = isRear
            ? "rgba(11, 18, 32, 0.85)"
            : evalResult.state === "incompatible"
            ? "rgba(100, 116, 139, 0.4)"
            : color;
          ctx.strokeStyle = isSelected ? "#ffffff" : color;
          ctx.lineWidth = isSelected ? 2.4 : isRear ? 1.4 : 1.8;
          ctx.setLineDash(isRear ? [3, 2] : []);
          ctx.beginPath();
          ctx.moveTo(proj.x, proj.y - r);
          ctx.lineTo(proj.x + r, proj.y);
          ctx.lineTo(proj.x, proj.y + r);
          ctx.lineTo(proj.x - r, proj.y);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);

          if (depthClass === "front" && evalResult.state !== "incompatible") {
            ctx.fillStyle = "#ffffff";
            ctx.beginPath();
            ctx.arc(proj.x, proj.y, 2.0, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();

          this.hitSockets.push({ socket, evalResult, depthClass, sx: proj.x, sy: proj.y });
        }

        const pieceCenterProj = this._project(this.center, cam);
        this._layoutAndDrawCallouts(visibleItems, pieceCenterProj);
      }
    }
  }

  window.SnapAtlasViewport = { SnapViewport };
})();
