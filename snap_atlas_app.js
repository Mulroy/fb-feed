(function () {
  "use strict";

  const CATALOG_URLS = ["./snap_catalog.json?v=20261212_1109", "../data/snap_catalog.json?v=20261212_1109"];

  const SHAPE_PLAIN_LABELS = {
    socket: "Diamond — discrete snap point on the piece",
    rotationArc: "Ring / Ticks — allowed rotation angles (90°, 45°, 15°, or free)",
    axisTriad: "Axis Lines — piece Forward (+X), Right (+Y), and Up (+Z) directions",
    hardClearance: "Dashed Box — hard collision zone (blocks overlapping builds)",
    softClearance: "Dotted Box — soft clearance zone (allows soft clipping)",
    depthShade: "Bright vs. Dim Dashed — front points glow; obscured rear points dim & dash",
  };

  const COLOR_LABELS = {
    compatible: "Fits the held piece",
    specialAmber: "Special angle / 3D / offset rule",
    specialCyan: "Passes or doubles tilt (2x)",
    incompatible: "Does not fit held piece",
    axisX: "Forward (+X)",
    axisY: "Right (+Y)",
    axisZ: "Up (+Z)",
  };

  const state = {
    catalog: null,
    index: null,
    viewport: null,
    techMode: false,
    selectedId: null,
    heldId: "",
    selectedSocketId: null,
    cardFilter: "all",
    cardCategory: "",
    cardSearch: "",
    matrixFocusId: null,
    matrixFilter: "all",
    matrixSearch: "",
    techGoalFilter: "",
  };

  function P() {
    return window.SnapAtlasGraph.plain;
  }

  function createShapeSvg(key) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", "shape-icon");
    svg.setAttribute("aria-hidden", "true");

    if (key === "socket") {
      const poly = document.createElementNS(ns, "polygon");
      poly.setAttribute("points", "12,3 21,12 12,21 3,12");
      poly.setAttribute("fill", "#22c55e");
      poly.setAttribute("stroke", "#22c55e");
      poly.setAttribute("stroke-width", "2");
      svg.appendChild(poly);
    } else if (key === "depthShade") {
      const poly = document.createElementNS(ns, "polygon");
      poly.setAttribute("points", "12,4 20,12 12,20 4,12");
      poly.setAttribute("fill", "rgba(11,18,32,0.85)");
      poly.setAttribute("stroke", "#22c55e");
      poly.setAttribute("stroke-width", "1.75");
      poly.setAttribute("stroke-dasharray", "3 2");
      poly.setAttribute("opacity", "0.55");
      svg.appendChild(poly);
    } else if (key === "rotationArc") {
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", "M5 16 A8 8 0 1 1 19 16");
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", "#f59e0b");
      path.setAttribute("stroke-width", "2");
      svg.appendChild(path);
    } else if (key === "axisTriad") {
      const lines = [
        ["6,18 18,18", "#ef4444"],
        ["6,18 6,6", "#3b82f6"],
        ["6,18 14,10", "#22c55e"],
      ];
      for (const [pts, stroke] of lines) {
        const line = document.createElementNS(ns, "polyline");
        line.setAttribute("points", pts);
        line.setAttribute("fill", "none");
        line.setAttribute("stroke", stroke);
        line.setAttribute("stroke-width", "2");
        svg.appendChild(line);
      }
    } else {
      const rect = document.createElementNS(ns, "rect");
      rect.setAttribute("x", "4");
      rect.setAttribute("y", "4");
      rect.setAttribute("width", "16");
      rect.setAttribute("height", "16");
      rect.setAttribute("fill", "none");
      rect.setAttribute("stroke", key === "hardClearance" ? "#e2e8f0" : "#94a3b8");
      rect.setAttribute("stroke-width", "1.75");
      rect.setAttribute("stroke-dasharray", key === "hardClearance" ? "4 2" : "2 3");
      svg.appendChild(rect);
    }
    return svg;
  }

  function renderGrammar(visualGrammar) {
    const shapesList = document.getElementById("grammar-shapes");
    const colorsList = document.getElementById("grammar-colors");
    shapesList.textContent = "";
    colorsList.textContent = "";

    const rawShapes = (visualGrammar && visualGrammar.shapes) || {};
    const shapeEntries = state.techMode
      ? [...Object.entries(rawShapes), ["depthShade", SHAPE_PLAIN_LABELS.depthShade]]
      : Object.entries(SHAPE_PLAIN_LABELS);

    for (const [key, desc] of shapeEntries) {
      const li = document.createElement("li");
      li.className = "grammar-item";
      li.appendChild(createShapeSvg(key));
      const span = document.createElement("span");
      span.textContent = desc;
      li.appendChild(span);
      shapesList.appendChild(li);
    }

    for (const [key, hex] of Object.entries((visualGrammar && visualGrammar.colors) || {})) {
      const li = document.createElement("li");
      li.className = "grammar-item";
      const swatch = document.createElement("span");
      swatch.className = "swatch";
      swatch.style.backgroundColor = hex;
      li.appendChild(swatch);
      const text = document.createElement("span");
      const label = COLOR_LABELS[key] || key;
      text.textContent = state.techMode ? `${label} (${hex})` : label;
      li.appendChild(text);
      colorsList.appendChild(li);
    }
  }

  function switchTab(tabName) {
    for (const b of document.querySelectorAll(".tab-btn")) {
      const active = b.getAttribute("data-tab") === tabName;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", active ? "true" : "false");
    }
    for (const p of document.querySelectorAll(".tab-panel")) {
      const match = p.id === `tab-${tabName}`;
      p.classList.toggle("active", match);
      p.hidden = !match;
    }
    if (tabName === "cards" && state.viewport) {
      requestAnimationFrame(() => state.viewport.resize());
    }
  }

  function matchesCardFilter(b) {
    if (state.cardCategory && b.category !== state.cardCategory) return false;
    if (state.cardFilter === "apt" && !b.sockets.some((s) => s.provenance === "tier0_asset")) return false;
    if (state.cardFilter === "port" && !b.sockets.some((s) => s.provenance === "tier0_catalog")) return false;
    if (state.cardFilter === "tilt" && !b.tilt.preservesPitchRoll) return false;
    if (state.cardFilter === "freeform" && !b.rotation.freeformYaw && !b.rotation.freeformPitch) return false;
    if (state.cardFilter === "exclude" && !b.clearances.some((c) => c.excludeForSnapping)) return false;

    if (state.cardSearch) {
      const q = state.cardSearch.toLowerCase();
      const plainHolo = P().formatHologram(b.hologramClass, false);
      const hay = `${b.displayName} ${plainHolo} ${b.className} ${b.hologramClass} ${b.hologramCdo || ""} ${b.category}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  function renderBuildableList() {
    const listEl = document.getElementById("card-list");
    const countEl = document.getElementById("card-list-count");
    const items = state.index.buildables.filter(matchesCardFilter);
    countEl.textContent = `${items.length} / ${state.index.buildables.length} pieces`;
    listEl.textContent = "";

    const frag = document.createDocumentFragment();
    for (const b of items) {
      const li = document.createElement("li");
      li.className = `buildable-item${b.id === state.selectedId ? " active" : ""}`;
      li.addEventListener("click", () => selectBuildable(b.id));

      const left = document.createElement("div");
      const name = document.createElement("div");
      name.className = "buildable-name";
      name.textContent = b.displayName;
      const sub = document.createElement("div");
      sub.className = "buildable-sub";
      sub.textContent = `${b.category} · ${P().formatHologram(b.hologramClass, state.techMode)}`;
      left.append(name, sub);

      const chip = document.createElement("span");
      chip.className = "count-chip";
      chip.textContent = b.sockets.length ? `${b.sockets.length} pts` : "Surface";
      li.append(left, chip);
      frag.appendChild(li);
    }
    listEl.appendChild(frag);
  }

  function addBadge(container, text, cls) {
    const span = document.createElement("span");
    span.className = `badge ${cls || "badge-muted"}`;
    span.textContent = text;
    container.appendChild(span);
  }

  function formatVec(v) {
    return `[${(v || [0, 0, 0]).join(", ")}]`;
  }

  function buildPlainSummarySentence(b, plain) {
    const tiltTxt = plain.formatTiltRole(b.tilt.cliqueRole, b.tilt.maxAmplification, false).toLowerCase();
    const turnTxt = b.rotation.freeformYaw ? "turns freely to any angle" : `turns in ${b.rotation.step0Deg || 45}° steps`;
    const ptsTxt = b.sockets.length
      ? `has ${b.sockets.length} snap ${b.sockets.length === 1 ? "point" : "points"}`
      : "aligns directly to surfaces without discrete snap dots";
    return `${b.displayName} ${ptsTxt}, ${turnTxt}, and ${tiltTxt}.`;
  }

  function renderCardDetail() {
    const b = state.index.byId.get(state.selectedId);
    if (!b) return;
    const held = state.heldId ? state.index.byId.get(state.heldId) : null;
    const plain = P();
    const holo = state.catalog.hologramClasses[b.hologramClass];

    document.getElementById("detail-title").textContent = b.displayName;
    const subEl = document.getElementById("detail-subtitle");
    if (state.techMode) {
      subEl.className = "mono muted-text";
      subEl.textContent = `${b.className} · ${b.hologramClass}${b.hologramCdo ? ` (${b.hologramCdo})` : ""}`;
    } else {
      subEl.className = "muted-text";
      subEl.textContent = `${b.category} · ${plain.formatHologram(b.hologramClass, false)}`;
    }

    const badges = document.getElementById("detail-badges");
    badges.textContent = "";
    addBadge(badges, b.category, "badge-muted");
    addBadge(
      badges,
      plain.formatTiltRole(b.tilt.cliqueRole, b.tilt.maxAmplification, state.techMode),
      b.tilt.cliqueRole === "amplifier_2x" ? "badge-amber" : b.tilt.preservesPitchRoll ? "" : "badge-muted"
    );
    addBadge(
      badges,
      b.rotation.freeformYaw ? "Turns: Free Angle" : `Turns: ${b.rotation.step0Deg || 45}° steps`,
      b.rotation.freeformYaw ? "badge-green" : "badge-muted"
    );
    if (b.rotation.supportsZoop) {
      addBadge(badges, b.rotation.supportsVerticalZoop ? "Zoop + Vertical Zoop" : "Supports Zoop", "badge-muted");
    }

    const metricsEl = document.getElementById("detail-metrics");
    metricsEl.textContent = "";
    const metrics = [
      ["Piece Size", plain.formatSizeMeters(b.boundsCm.size, state.techMode)],
      ["Placement Anchor", plain.formatPosPlain(b.pivotOffsetCm, state.techMode)],
      ["Snap Direction", plain.formatSnapAxis(b.rotation.snapAxis, state.techMode)],
      [
        "Snaps To",
        [
          b.rotation.canSnapToWalls ? "Walls" : null,
          b.rotation.canSnapToFoundations ? "Foundations" : null,
          b.rotation.canSnapToCeilings ? "Ceilings" : null,
        ]
          .filter(Boolean)
          .join(", ") || "Ground / Snap Points",
      ],
    ];
    for (const [lbl, val] of metrics) {
      const box = document.createElement("div");
      box.className = "metric-box";
      const s = document.createElement("span");
      s.textContent = lbl;
      const st = document.createElement("strong");
      if (state.techMode) st.className = "mono";
      st.textContent = val;
      box.append(s, st);
      metricsEl.appendChild(box);
    }

    // Plain-English summary + deduped snap targets
    const summaryCard = document.getElementById("detail-plain-summary");
    summaryCard.textContent = "";
    const pLead = document.createElement("p");
    pLead.textContent = buildPlainSummarySentence(b, plain);
    summaryCard.appendChild(pLead);

    const ontoLabels = Array.from(
      new Set((b.snapsOnto || []).map((t) => plain.formatTag(t, state.techMode)))
    );
    if (ontoLabels.length) {
      const tagRow = document.createElement("div");
      tagRow.className = "tag-row";
      const lblChip = document.createElement("span");
      lblChip.className = "muted-text";
      lblChip.style.fontSize = "0.76rem";
      lblChip.textContent = "Snaps onto:";
      tagRow.appendChild(lblChip);
      for (const txt of ontoLabels.slice(0, 8)) {
        const chip = document.createElement("span");
        chip.className = "tag-chip";
        chip.textContent = txt;
        tagRow.appendChild(chip);
      }
      summaryCard.appendChild(tagRow);
    }

    // Snap Points table (inside collapsed drawer)
    document.getElementById("sockets-count").textContent = String(b.sockets.length);
    const sHead = document.getElementById("sockets-thead");
    sHead.innerHTML = state.techMode
      ? "<tr><th>Socket</th><th>Type</th><th>Dir</th><th>Pos [X, Y, Z] cm</th><th>Rot [P, Y, R]°</th><th>Status</th></tr>"
      : "<tr><th>Point</th><th>Snap Type</th><th>Direction</th><th>Position</th><th>Status</th></tr>";
    const sBody = document.getElementById("sockets-tbody");
    sBody.textContent = "";
    if (!b.sockets.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = state.techMode ? 6 : 5;
      td.className = "muted-text";
      td.textContent = "No discrete snap points — aligns directly to surfaces and edges.";
      tr.appendChild(td);
      sBody.appendChild(tr);
    } else {
      for (const s of b.sockets) {
        const ev = window.SnapAtlasGraph.evaluateSocketCompatibility(b, s, held, state.index, state.techMode);
        const tr = document.createElement("tr");
        if (s.id === state.selectedSocketId) tr.className = "selected-row";
        tr.style.cursor = "pointer";
        tr.addEventListener("click", () => {
          state.selectedSocketId = s.id;
          if (state.viewport) state.viewport.revealAndSelectSocket(s.id);
          updateSocketReadout(s, ev);
          renderCardDetail();
        });
        const cells = state.techMode
          ? [s.id, s.attachmentType, s.direction, formatVec(s.localPosCm), formatVec(s.localRotDeg), ev.reason]
          : [
              plain.formatSocketName(s, false),
              plain.formatTag(s.attachmentType, false),
              plain.formatDirection(s.direction, false),
              plain.formatPosPlain(s.localPosCm, false),
              ev.reason,
            ];
        for (const txt of cells) {
          const td = document.createElement("td");
          td.textContent = txt;
          tr.appendChild(td);
        }
        sBody.appendChild(tr);
      }
    }

    // Plain-English Snap Rules & Clearances (inside collapsed drawer)
    const ruleItems = plain.summarizeSnapRules(b, holo, state.techMode);
    document.getElementById("rules-count").textContent = String(ruleItems.length);
    const rulesList = document.getElementById("rules-plain-list");
    rulesList.textContent = "";
    if (!ruleItems.length) {
      const li = document.createElement("li");
      li.className = "muted-text";
      li.textContent = "Uses standard placement behavior.";
      rulesList.appendChild(li);
    } else {
      for (const item of ruleItems) {
        const li = document.createElement("li");
        li.textContent = item.summary;
        if (item.techDetail) {
          const sub = document.createElement("span");
          sub.className = "rule-tech mono";
          sub.textContent = item.techDetail;
          li.appendChild(sub);
        }
        rulesList.appendChild(li);
      }
    }

    // Optional Engine & Binary Details Box (hidden unless Engine Details toggle is ON)
    const engBox = document.getElementById("engine-details-box");
    engBox.hidden = !state.techMode;
    if (state.techMode) {
      document.getElementById("engine-meta-line").textContent =
        `Class: ${b.className} | Hologram: ${b.hologramClass}${b.hologramCdo ? ` (${b.hologramCdo})` : ""} | TrySnapToActor: ${(holo && holo.trySnapToActorVa) || "inherited"} | SetLocRot: ${(holo && holo.setLocationAndRotationVa) || "inherited"} | Runtime: ${b.runtimeVerified ? "F9 Verified" : "Tier-0 Static"}`;

      const allRules = [...(b.codeSnapRules || []), ...((holo && holo.codeRules) || [])];
      const eBody = document.getElementById("engine-rules-tbody");
      eBody.textContent = "";
      if (!allRules.length) {
        const tr = document.createElement("tr");
        const td = document.createElement("td");
        td.colSpan = 3;
        td.className = "muted-text";
        td.textContent = "No special C++ overrides.";
        tr.appendChild(td);
        eBody.appendChild(tr);
      } else {
        for (const r of allRules) {
          const tr = document.createElement("tr");
          for (const txt of [r.mechanism, r.targetClassOrTag, `${r.vaHex || "CDO"} (${r.provenance})`]) {
            const td = document.createElement("td");
            td.textContent = txt;
            tr.appendChild(td);
          }
          eBody.appendChild(tr);
        }
      }
    }

    if (state.viewport) {
      state.viewport.setData(b, held, state.index, state.selectedSocketId);
    }
  }

  function updateSocketReadout(socket, evalResult) {
    const bar = document.getElementById("socket-readout");
    if (!socket) {
      bar.textContent = "Tap any dot to pop its callout · Drag boxes to move · Dim/dashed = rear side.";
      return;
    }
    const plain = P();
    const sName = plain.formatSocketName(socket, state.techMode);
    const posTxt = plain.formatPosPlain(socket.localPosCm, state.techMode);
    const dirTxt = plain.formatDirection(socket.direction, state.techMode);
    bar.textContent = `Selected: ${sName} (${dirTxt}) · ${posTxt} — ${evalResult.reason}`;
  }

  function selectBuildable(id, options = {}) {
    if (!state.index.byId.has(id)) return;
    state.selectedId = id;
    state.selectedSocketId = null;
    const mobileSel = document.getElementById("mobile-piece-select");
    if (mobileSel) mobileSel.value = id;
    if (options.heldId !== undefined) {
      state.heldId = options.heldId;
      document.getElementById("held-select").value = state.heldId;
    }
    updateSocketReadout(null, null);
    renderBuildableList();
    renderCardDetail();
    if (options.switchToCards) switchTab("cards");
  }

  function renderMatrix() {
    const focus = state.index.byId.get(state.matrixFocusId);
    if (!focus) return;
    const plain = P();
    const { snapsOnto, accepts } = window.SnapAtlasGraph.getTwoWayCompatibility(focus, state.index);

    const filterList = (rows, key) =>
      rows.filter((r) => {
        if (state.matrixFilter !== "all" && r.matchKind !== state.matrixFilter) return false;
        if (state.matrixSearch) {
          const q = state.matrixSearch.toLowerCase();
          const b = r[key];
          const plainTags = r.sharedTags.map((t) => plain.formatTag(t, false)).join(" ");
          if (!`${b.displayName} ${b.className} ${plainTags} ${r.sharedTags.join(" ")}`.toLowerCase().includes(q)) return false;
        }
        return true;
      });

    const ontoRows = filterList(snapsOnto, "target");
    const accRows = filterList(accepts, "guest");
    document.getElementById("matrix-onto-count").textContent = String(ontoRows.length);
    document.getElementById("matrix-accepts-count").textContent = String(accRows.length);

    const fillCompatList = (elId, rows, key, emptyMsg) => {
      const ul = document.getElementById(elId);
      ul.textContent = "";
      if (!rows.length) {
        const li = document.createElement("li");
        li.className = "muted-text";
        li.textContent = emptyMsg;
        ul.appendChild(li);
        return;
      }
      const frag = document.createDocumentFragment();
      for (const row of rows.slice(0, 120)) {
        const b = row[key];
        const li = document.createElement("li");
        li.className = "compat-item";

        const left = document.createElement("div");
        const title = document.createElement("div");
        title.className = "buildable-name";
        title.textContent = b.displayName;
        const tags = document.createElement("div");
        tags.className = "tag-row";
        for (const t of row.sharedTags.slice(0, 4)) {
          const chip = document.createElement("span");
          chip.className = "tag-chip";
          chip.textContent = plain.formatTag(t, state.techMode);
          tags.appendChild(chip);
        }
        left.append(title, tags);

        const actions = document.createElement("div");
        actions.className = "badges";
        const inspectBtn = document.createElement("button");
        inspectBtn.type = "button";
        inspectBtn.className = "btn btn-sm";
        inspectBtn.textContent = "Inspect";
        inspectBtn.addEventListener("click", () => selectBuildable(b.id, { switchToCards: true }));

        const holdBtn = document.createElement("button");
        holdBtn.type = "button";
        holdBtn.className = "btn btn-sm btn-primary";
        holdBtn.textContent = "Preview Snap";
        holdBtn.addEventListener("click", () => {
          if (key === "target") {
            selectBuildable(b.id, { heldId: focus.id, switchToCards: true });
          } else {
            selectBuildable(focus.id, { heldId: b.id, switchToCards: true });
          }
        });
        actions.append(inspectBtn, holdBtn);
        li.append(left, actions);
        frag.appendChild(li);
      }
      ul.appendChild(frag);
    };

    fillCompatList("matrix-onto-list", ontoRows, "target", "No matching target pieces.");
    fillCompatList("matrix-accepts-list", accRows, "guest", "No matching pieces snap onto this.");
  }

  function renderAptReference() {
    const plain = P();
    const apts = Object.values(state.catalog.attachmentPointTypes || {});
    document.getElementById("apt-ref-count").textContent = String(apts.length);
    const tbody = document.getElementById("apt-ref-tbody");
    tbody.textContent = "";
    for (const a of apts) {
      const tr = document.createElement("tr");
      const nameTxt = state.techMode ? a.id : plain.formatTag(a.id, false);
      const compatTxt = (a.compatibleWith || []).map((t) => plain.formatTag(t, state.techMode)).join(", ");
      const descTxt = state.techMode ? a.description : `${nameTxt} connection rule`;
      for (const txt of [nameTxt, a.category, compatTxt, descTxt]) {
        const td = document.createElement("td");
        td.textContent = txt;
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
  }

  function renderTechniques() {
    const plain = P();
    const techs = (state.catalog.techniques || []).filter(
      (t) => !state.techGoalFilter || t.goalTag === state.techGoalFilter
    );
    document.getElementById("tech-count").textContent = String(techs.length);
    const grid = document.getElementById("tech-grid");
    grid.textContent = "";

    for (const t of techs) {
      const card = document.createElement("div");
      card.className = "tech-card";

      const title = document.createElement("h4");
      title.textContent = t.title;
      const meta = document.createElement("div");
      meta.className = "badges";
      addBadge(meta, plain.formatGoalTag(t.goalTag, state.techMode), "");
      addBadge(meta, t.resultingPrecision, "badge-green");
      if (state.techMode) addBadge(meta, t.provenance, "badge-muted");

      const stepsRow = document.createElement("div");
      stepsRow.className = "chain-card";
      t.steps.forEach((stepClass, idx) => {
        if (idx > 0) {
          const arr = document.createElement("span");
          arr.className = "chain-arrow";
          arr.textContent = "→";
          stepsRow.appendChild(arr);
        }
        const match = state.index.byClassName.get(stepClass);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chain-step-btn";
        btn.textContent = match ? match.displayName : plain.formatHologram(stepClass, state.techMode);
        if (match) {
          btn.addEventListener("click", () => selectBuildable(match.id, { switchToCards: true }));
        } else {
          btn.disabled = true;
        }
        stepsRow.appendChild(btn);
      });

      const notes = document.createElement("div");
      notes.className = "muted-text";
      notes.style.fontSize = "0.8rem";
      notes.textContent = t.notes;

      card.append(title, meta, stepsRow, notes);
      grid.appendChild(card);
    }
  }

  function runChainSolver() {
    const plain = P();
    const startId = document.getElementById("chain-start").value;
    const mode = document.getElementById("chain-goal").value;
    const targetId = document.getElementById("chain-target").value;
    const maxHops = Number(document.getElementById("chain-hops").value) || 3;

    const chains = window.SnapAtlasGraph.findChains(startId, { mode, targetId }, maxHops, state.index);
    const out = document.getElementById("chain-results");
    out.textContent = "";
    if (!chains.length) {
      const p = document.createElement("p");
      p.className = "muted-text";
      p.textContent = "No chains found within that step limit. Try increasing Max Steps to 4 or picking a different starting piece.";
      out.appendChild(p);
      return;
    }

    for (const ch of chains) {
      const row = document.createElement("div");
      row.className = "chain-card";
      ch.steps.forEach((stepB, idx) => {
        if (idx > 0) {
          const edge = ch.edges[idx - 1];
          const arr = document.createElement("span");
          arr.className = "chain-arrow";
          const via = edge.viaTags.map((t) => plain.formatTag(t, state.techMode)).join(", ");
          arr.textContent = `—[${via}]→`;
          row.appendChild(arr);
        }
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chain-step-btn";
        btn.textContent = stepB.displayName;
        btn.addEventListener("click", () => selectBuildable(stepB.id, { switchToCards: true }));
        row.appendChild(btn);
      });
      out.appendChild(row);
    }
  }

  function populateDropdowns() {
    const plain = P();
    const sorted = [...state.index.buildables].sort((a, b) => a.displayName.localeCompare(b.displayName));
    const catSel = document.getElementById("card-category");
    for (const c of state.index.categories) {
      const opt = document.createElement("option");
      opt.value = c;
      opt.textContent = c;
      catSel.appendChild(opt);
    }

    for (const selId of ["mobile-piece-select", "held-select", "matrix-focus", "chain-start", "chain-target"]) {
      const sel = document.getElementById(selId);
      for (const b of sorted) {
        const opt = document.createElement("option");
        opt.value = b.id;
        opt.textContent = `${b.displayName} (${b.category})`;
        sel.appendChild(opt);
      }
    }

    const goalTags = Array.from(new Set((state.catalog.techniques || []).map((t) => t.goalTag))).sort();
    const tSel = document.getElementById("tech-goal-filter");
    for (const g of goalTags) {
      const opt = document.createElement("option");
      opt.value = g;
      opt.textContent = plain.formatGoalTag(g, state.techMode);
      tSel.appendChild(opt);
    }
  }

  function refreshAllViews() {
    if (!state.catalog) return;
    const bCount = (state.catalog.buildables || []).length;
    const hCount = Object.keys(state.catalog.hologramClasses || {}).length;
    const aCount = Object.keys(state.catalog.attachmentPointTypes || {}).length;
    const tCount = (state.catalog.techniques || []).length;

    document.getElementById("catalog-counts-badge").textContent = state.techMode
      ? `${bCount} pieces · ${hCount} holos · ${aCount} types · ${tCount} tricks`
      : `${bCount} pieces · ${tCount} tricks`;

    if (state.viewport) state.viewport.setTechMode(state.techMode);
    renderGrammar(state.catalog.visualGrammar);
    renderBuildableList();
    renderCardDetail();
    renderMatrix();
    renderAptReference();
    renderTechniques();
    runChainSolver();
  }

  function wireUi() {
    const legendBtn = document.getElementById("toggle-legend-btn");
    const drawer = document.getElementById("grammar-drawer");
    legendBtn.addEventListener("click", () => {
      const next = drawer.hidden;
      drawer.hidden = !next;
      legendBtn.setAttribute("aria-expanded", next ? "true" : "false");
    });

    const techBtn = document.getElementById("toggle-tech-btn");
    techBtn.addEventListener("click", () => {
      state.techMode = !state.techMode;
      techBtn.setAttribute("aria-pressed", state.techMode ? "true" : "false");
      techBtn.classList.toggle("is-on", state.techMode);
      refreshAllViews();
    });

    for (const btn of document.querySelectorAll(".tab-btn")) {
      btn.addEventListener("click", () => switchTab(btn.getAttribute("data-tab")));
    }

    document.getElementById("card-search").addEventListener("input", (e) => {
      state.cardSearch = e.target.value.trim();
      renderBuildableList();
    });
    document.getElementById("card-category").addEventListener("change", (e) => {
      state.cardCategory = e.target.value;
      renderBuildableList();
    });
    for (const pill of document.querySelectorAll("#card-filter-pills .pill")) {
      pill.addEventListener("click", () => {
        for (const p of document.querySelectorAll("#card-filter-pills .pill")) p.classList.remove("active");
        pill.classList.add("active");
        state.cardFilter = pill.getAttribute("data-filter");
        renderBuildableList();
      });
    }

    document.getElementById("mobile-piece-select").addEventListener("change", (e) => {
      selectBuildable(e.target.value);
    });
    document.getElementById("mobile-browse-btn").addEventListener("click", () => {
      const sb = document.querySelector(".sidebar");
      if (sb) sb.scrollIntoView({ behavior: "smooth", block: "start" });
      const search = document.getElementById("card-search");
      if (search) search.focus({ preventScroll: true });
    });

    document.getElementById("held-select").addEventListener("change", (e) => {
      state.heldId = e.target.value;
      renderCardDetail();
    });
    document.getElementById("held-clear-btn").addEventListener("click", () => {
      state.heldId = "";
      document.getElementById("held-select").value = "";
      renderCardDetail();
    });

    for (const pbtn of document.querySelectorAll(".preset-btn")) {
      pbtn.addEventListener("click", () => {
        for (const b of document.querySelectorAll(".preset-btn")) b.classList.remove("active");
        pbtn.classList.add("active");
        if (state.viewport) state.viewport.setPreset(pbtn.getAttribute("data-preset"));
      });
    }

    document.getElementById("vp-zoom-in").addEventListener("click", () => {
      if (state.viewport) state.viewport.zoomBy(1.22);
    });
    document.getElementById("vp-zoom-out").addEventListener("click", () => {
      if (state.viewport) state.viewport.zoomBy(0.82);
    });
    document.getElementById("vp-reset").addEventListener("click", () => {
      for (const b of document.querySelectorAll(".preset-btn")) {
        b.classList.toggle("active", b.getAttribute("data-preset") === "iso");
      }
      state.selectedSocketId = null;
      updateSocketReadout(null, null);
      if (state.viewport) state.viewport.resetViewAndLayout();
      renderCardDetail();
    });

    for (const cb of document.querySelectorAll("[data-layer]")) {
      cb.addEventListener("change", () => {
        if (state.viewport) state.viewport.setLayer(cb.getAttribute("data-layer"), cb.checked);
      });
    }

    document.getElementById("matrix-focus").addEventListener("change", (e) => {
      state.matrixFocusId = e.target.value;
      renderMatrix();
    });
    document.getElementById("matrix-filter").addEventListener("change", (e) => {
      state.matrixFilter = e.target.value;
      renderMatrix();
    });
    document.getElementById("matrix-search").addEventListener("input", (e) => {
      state.matrixSearch = e.target.value.trim();
      renderMatrix();
    });

    document.getElementById("tech-goal-filter").addEventListener("change", (e) => {
      state.techGoalFilter = e.target.value;
      renderTechniques();
    });
    document.getElementById("chain-goal").addEventListener("change", (e) => {
      document.getElementById("chain-target-wrap").hidden = e.target.value !== "piece";
    });
    document.getElementById("chain-solve-btn").addEventListener("click", runChainSolver);

    window.addEventListener("resize", () => {
      if (state.viewport) state.viewport.resize();
    });
  }

  function initCatalog(catalog) {
    state.catalog = catalog;
    state.index = window.SnapAtlasGraph.buildIndex(catalog);

    document.getElementById("build-badge").textContent = `Build: ${catalog.gameBuild || "unknown"}`;

    populateDropdowns();

    const canvas = document.getElementById("snap-viewport");
    const tooltip = document.getElementById("viewport-tooltip");
    state.viewport = new window.SnapAtlasViewport.SnapViewport(canvas, tooltip, {
      onSelectSocket(socket, evalResult) {
        state.selectedSocketId = socket ? socket.id : null;
        updateSocketReadout(socket, evalResult);
        renderCardDetail();
      },
    });
    state.viewport.setGrammarColors(catalog.visualGrammar && catalog.visualGrammar.colors);

    const preferred =
      state.index.byClassName.get("Build_PillarMiddle_Concrete_C") || state.index.buildables[0];
    if (preferred) {
      state.selectedId = preferred.id;
      state.matrixFocusId = preferred.id;
      document.getElementById("mobile-piece-select").value = preferred.id;
      document.getElementById("matrix-focus").value = preferred.id;
      document.getElementById("chain-start").value = preferred.id;
    }
    const targetDefault =
      state.index.byClassName.get("Build_Foundation_8x4_01_C") || state.index.buildables[0];
    if (targetDefault) {
      document.getElementById("chain-target").value = targetDefault.id;
    }

    refreshAllViews();
  }

  async function boot() {
    wireUi();
    const notice = document.getElementById("catalog-notice");
    for (const url of CATALOG_URLS) {
      try {
        const resp = await fetch(url);
        if (!resp.ok) continue;
        const catalog = await resp.json();
        notice.hidden = true;
        initCatalog(catalog);
        return;
      } catch (_err) {
        // Fallback to next URL.
      }
    }
    document.getElementById("build-badge").textContent = "Build: offline";
    notice.hidden = false;
    notice.textContent =
      'Unable to fetch snap_catalog.json over this origin. Serve public/ via HTTP (e.g. python -m http.server 8080 --directory "C:\\AntiGravity Projects\\snap-atlas\\public").';
  }

  boot();
})();
