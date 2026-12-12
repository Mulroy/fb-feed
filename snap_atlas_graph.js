(function () {
  "use strict";

  const MATCH_WEIGHTS = {
    socket_apt: 4,
    socket_port: 3,
    class_rule: 2,
    surface_rule: 1,
  };

  function classifyTag(tag) {
    if (tag.startsWith("APT_") || tag === "FGBeamAttachmentPoint") return "socket_apt";
    if (tag.startsWith("PORT_")) return "socket_port";
    if (tag.startsWith("Class:")) return "class_rule";
    return "surface_rule";
  }

  function bestMatchKind(tags) {
    let best = "surface_rule";
    let bestW = 0;
    for (const t of tags) {
      const k = classifyTag(t);
      const w = MATCH_WEIGHTS[k] || 0;
      if (w > bestW) {
        bestW = w;
        best = k;
      }
    }
    return best;
  }

  function buildIndex(catalog) {
    const buildables = (catalog && catalog.buildables) || [];
    const byId = new Map();
    const byClassName = new Map();
    const tagHosts = new Map();
    const tagGuests = new Map();
    const categoriesSet = new Set();

    for (const b of buildables) {
      byId.set(b.id, b);
      byClassName.set(b.className, b);
      if (b.category) categoriesSet.add(b.category);

      for (const tag of b.accepts || []) {
        if (!tagHosts.has(tag)) tagHosts.set(tag, []);
        tagHosts.get(tag).push(b);
      }
      for (const tag of b.snapsOnto || []) {
        if (!tagGuests.has(tag)) tagGuests.set(tag, []);
        tagGuests.get(tag).push(b);
      }
    }

    const aptCompat = new Map();
    const aptMap = (catalog && catalog.attachmentPointTypes) || {};
    for (const [aptId, entry] of Object.entries(aptMap)) {
      aptCompat.set(aptId, new Set(entry.compatibleWith || [aptId]));
    }

    return {
      catalog,
      buildables,
      byId,
      byClassName,
      tagHosts,
      tagGuests,
      aptCompat,
      categories: Array.from(categoriesSet).sort(),
    };
  }

  const TAG_PLAIN_MAP = {
    APT_Pillar: "Pillar Snap",
    APT_Walkway: "Walkway Snap",
    APT_Stairs: "Stairs Snap",
    APT_ConveyorCeilingAttachment: "Ceiling Conveyor Snap",
    APT_StorageBox: "Storage Box Snap",
    FGBeamAttachmentPoint: "Beam Snap",
    PORT_Conveyor: "Conveyor Port",
    PORT_Pipe: "Pipe Port",
    PORT_Power: "Power Terminal",
    PORT_Rail: "Railway Port",
    PORT_Hypertube: "Hypertube Port",
    "Surface:Wall": "Wall Surface",
    "Surface:FoundationSide": "Foundation Side",
    "Surface:FoundationCeiling": "Foundation Ceiling",
    "Surface:Foundation": "Foundation Top",
    "Surface:Beam": "Beam Surface",
    "Surface:Pillar": "Pillar Surface",
    "Surface:Ramp": "Ramp Surface",
    "Surface:Roof": "Roof Surface",
    "Class:AFGBuildableFoundation": "Foundations",
    "Class:AFGBuildableWall": "Walls",
    "Class:AFGBuildableBeam": "Beams",
    "Class:AFGBuildablePillar": "Pillars",
    "Class:AFGBuildableRamp": "Ramps",
    "Class:AFGBuildableRailroadTrack": "Train Tracks",
    "Class:AFGBuildablePipeline": "Pipes",
    "Class:AFGBuildablePipeBase": "Pipes",
    "Class:AFGBuildableConveyorBelt": "Conveyor Belts",
    "Class:AFGBuildableConveyorLift": "Conveyor Lifts",
    "Class:AFGBuildableWire": "Power Wires",
    "Class:AFGBuildablePole": "Poles",
    "Class:AFGBuildablePoleStackable": "Stackable Poles",
    "Class:AFGBuildableElevator": "Elevators",
    "Class:AFGBuildablePassthrough": "Passthroughs",
    "Class:AFGBuildablePassthroughBase": "Passthroughs",
    "Class:AFGBuildableWallPassthrough": "Wall Holes",
    "Class:AFGBuildableStackableShelf": "Stackable Shelves",
    "Class:AFGVehiclePathSegment": "Vehicle Paths",
    "Class:AFGBlueprintProxy": "Blueprints",
  };

  const HOLO_PLAIN_MAP = {
    AFGFoundationHologram: "Foundation Snapping",
    AFGWallHologram: "Wall Snapping",
    AFGPillarHologram: "Pillar Snapping",
    AFGBeamHologram: "Beam Snapping",
    AFGRampHologram: "Ramp Snapping",
    AFGWalkwayHologram: "Walkway Snapping",
    AFGStairHologram: "Stair Snapping",
    AFGCornerWallHologram: "Corner Wall Snapping",
    AFGBarrierCornerHologram: "Barrier Corner Snapping",
    AFGGenericBuildableHologram: "Surface / Wall Mount",
    AFGWallAttachmentHologram: "Wall Mount",
    AFGFactoryHologram: "Machine Placement",
    AFGBuildableHologram: "Standard Placement",
    AFGFactoryBuildingHologram: "Building Frame",
    AFGPipelineHologram: "Pipe Spline",
    AFGPipelineAttachmentHologram: "Pipe Mount",
    AFGPipelineSupportHologram: "Pipe Support",
    AFGConveyorBeltHologram: "Belt Spline",
    AFGConveyorLiftHologram: "Conveyor Lift",
    AFGConveyorAttachmentHologram: "Belt Splitter / Merger",
    AFGRailroadTrackHologram: "Railway Spline",
    AFGRailroadSignalHologram: "Rail Signal",
    AFGPipeHyperHologram: "Hypertube Spline",
    AFGSignHologram: "Sign Mount",
    AFGStandaloneSignHologram: "Standing Sign",
    AFGLightHologram: "Light Placement",
    AFGCeilingLightHologram: "Ceiling Light",
    AFGPowerPoleHologram: "Power Pole",
    AFGPowerPoleWallHologram: "Wall Power Outlet",
    AFGBlueprintHologram: "Blueprint Placement",
    AFGBlueprintDesignerHologram: "Blueprint Designer",
    AFGElevatorHologram: "Elevator Placement",
    AFGWireHologram: "Power Wire",
  };

  const GOAL_TAG_PLAIN = {
    arbitrary_yaw: "Any Angle",
    tilt_amplification: "Extra Tilt (2x)",
    "3d_tilt_transfer": "Keep 3D Tilt",
    sub_1m_offset: "Micro Offsets (<1m)",
    off_grid_transfer: "Off-Grid Bridge",
    wall_pivot: "Wall Mounting",
  };

  function _spaceCamel(s) {
    return String(s || "")
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/_/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function formatTag(tag, techMode = false) {
    if (!tag) return "";
    let friendly = TAG_PLAIN_MAP[tag];
    if (!friendly) {
      if (tag.startsWith("APT_Sign")) {
        const rest = tag.slice(8) || "Sign";
        friendly = `Sign Snap (${_spaceCamel(rest)})`;
      } else if (tag.startsWith("APT_")) {
        friendly = `${_spaceCamel(tag.slice(4))} Snap`;
      } else if (tag.startsWith("PORT_")) {
        friendly = `${_spaceCamel(tag.slice(5))} Port`;
      } else if (tag.startsWith("Class:")) {
        const cls = tag.slice(6).replace(/^AFGBuildable/, "").replace(/^AFG/, "");
        friendly = _spaceCamel(cls);
      } else if (tag.startsWith("Surface:")) {
        friendly = `${_spaceCamel(tag.slice(8))} Surface`;
      } else {
        friendly = _spaceCamel(tag);
      }
    }
    return techMode && friendly !== tag ? `${friendly} (${tag})` : friendly;
  }

  function formatHologram(holoClass, techMode = false) {
    if (!holoClass) return "Standard";
    const friendly =
      HOLO_PLAIN_MAP[holoClass] ||
      _spaceCamel(holoClass.replace(/^AFG/, "").replace(/Hologram$/, "")) ||
      holoClass;
    return techMode ? `${friendly} (${holoClass})` : friendly;
  }

  function formatTiltRole(role, maxAmp, techMode = false) {
    const map = {
      amplifier_2x: "Doubles Tilt (2x)",
      propagator: "Passes Tilt Along",
      free3d: "Keeps 3D Angle",
      flattener: "Levels Out Flat",
      none: "Stays Level",
    };
    const friendly = map[role] || "Stays Level";
    if (!techMode) return friendly;
    return maxAmp > 1 ? `${friendly} [${role}, ${maxAmp}x]` : `${friendly} [${role}]`;
  }

  function formatGoalTag(goalTag, techMode = false) {
    const friendly = GOAL_TAG_PLAIN[goalTag] || _spaceCamel(goalTag);
    return techMode && friendly !== goalTag ? `${friendly} (${goalTag})` : friendly;
  }

  function formatSocketName(socket, techMode = false) {
    if (!socket) return "";
    if (techMode) return socket.id;
    const raw = (socket.id || socket.label || "Snap Point")
      .replace(/^AttachmentPoint_/, "")
      .replace(/^port_\d+_/, "");
    return _spaceCamel(raw) || socket.label || socket.id;
  }

  function formatDirection(dir, techMode = false) {
    if (techMode) return dir;
    if (dir === "both") return "Both ways";
    if (dir === "in") return "Accepts";
    if (dir === "out") return "Attaches";
    return dir;
  }

  function _fmtMeters(cm) {
    const m = Math.round((Number(cm) || 0) * 10) / 1000;
    const s = Number.isInteger(m) ? String(m) : m.toFixed(2).replace(/\.?0+$/, "");
    return `${s}m`;
  }

  function formatSizeMeters(sizeCm, techMode = false) {
    const sz = sizeCm || [0, 0, 0];
    const mStr = `${_fmtMeters(sz[0])} × ${_fmtMeters(sz[1])} × ${_fmtMeters(sz[2])}`;
    return techMode ? `${mStr} ([${sz.join(", ")}] cm)` : mStr;
  }

  function formatPosPlain(posCm, techMode = false) {
    const p = posCm || [0, 0, 0];
    if (techMode) return `[${p.join(", ")}] cm`;
    const parts = [];
    if (Math.abs(p[0]) >= 0.5) parts.push(`${_fmtMeters(Math.abs(p[0]))} ${p[0] > 0 ? "front" : "back"}`);
    if (Math.abs(p[1]) >= 0.5) parts.push(`${_fmtMeters(Math.abs(p[1]))} ${p[1] > 0 ? "right" : "left"}`);
    if (Math.abs(p[2]) >= 0.5) parts.push(`${_fmtMeters(Math.abs(p[2]))} ${p[2] > 0 ? "up" : "down"}`);
    return parts.length ? parts.join(", ") : "Center";
  }

  function formatSnapAxis(axis, techMode = false) {
    const map = {
      X: "Front / Back",
      Y: "Left / Right",
      Z: "Up / Down",
      None: "Auto",
    };
    const friendly = map[axis] || "Auto";
    return techMode ? `${friendly} (EAxis::${axis || "None"})` : friendly;
  }

  function formatCodeRulePlain(rule, techMode = false) {
    if (!rule) return { mechanism: "", target: "", detail: "" };
    if (techMode) {
      return {
        mechanism: rule.mechanism,
        target: rule.targetClassOrTag,
        detail: `${rule.vaHex || "CDO"} (${rule.provenance})`,
      };
    }
    const mechMap = {
      SnapToWall: "Snaps flat onto walls",
      SnapToFoundationSide: "Snaps to foundation sides",
      SnapToFloor: "Snaps level to floors",
      SnapHologramToGuidelines: "Aligns to nearby build guidelines",
      SnapToClearanceBox: "Aligns to piece clearance edge",
      GetAttachmentPoints: "Uses discrete snap points",
      ApplyFoundationFloorSnapping: "Doubles floor tilt angle (2x)",
      ExcludeForSnapping: "Ignored when aiming for snaps",
      TrySnapToActor: "Snaps onto matching piece type",
      beamSnappingMode: "Beam snapping rule",
      pillarSnappingMode: "Pillar snapping rule",
    };
    const tgt = rule.targetClassOrTag ? formatTag(rule.targetClassOrTag, false) : "—";
    const detail = rule.offsetRule && !rule.offsetRule.startsWith("Native")
      ? _spaceCamel(rule.offsetRule.replace(/^[A-Z]+_/, ""))
      : "Built-in rule";
    return {
      mechanism: mechMap[rule.mechanism] || _spaceCamel(rule.mechanism),
      target: tgt,
      detail,
    };
  }

  function summarizeSnapRules(buildable, holoObj, techMode = false) {
    if (!buildable) return [];
    const allRules = [...(buildable.codeSnapRules || []), ...((holoObj && holoObj.codeRules) || [])];
    const items = [];
    const seenKeys = new Set();
    const classTargets = [];
    const classVas = new Set();

    const addItem = (key, summary, techDetail) => {
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      items.push({ summary, techDetail: techMode ? techDetail : "" });
    };

    for (const r of allRules) {
      if (r.mechanism === "TrySnapToActor" && String(r.targetClassOrTag || "").startsWith("Class:")) {
        classTargets.push(formatTag(r.targetClassOrTag, false));
        if (r.vaHex) classVas.add(r.vaHex);
        continue;
      }
      if (r.mechanism === "TrySnapToActor + SetHologramLocationAndRotation") {
        addItem(
          "bp_3d_escape",
          "Keeps full 3D pitch & roll when snapped onto Walls or other Blueprints.",
          `${r.vaHex || ""} (${r.provenance})`
        );
        continue;
      }
      if (r.mechanism === "ApplyFoundationFloorSnapping") {
        addItem(
          "wall_2x_amp",
          "Snaps onto foundation floors and doubles any existing tilt angle (up to 2x).",
          `${r.vaHex || ""} (${r.provenance})`
        );
        continue;
      }
      if (r.mechanism === "ExcludeForSnapping") {
        addItem(
          "exclude_snap",
          "Its clearance box is ignored when aiming other pieces near it.",
          `ExcludeForSnapping=True (${r.provenance})`
        );
        continue;
      }
      if (r.mechanism === "beamSnappingMode" || r.mechanism === "pillarSnappingMode") {
        const isBeam = r.mechanism === "beamSnappingMode";
        const kind = isBeam ? "Beams" : "Pillars";
        const val = String(r.offsetRule || "");
        let txt = `Snaps onto ${kind}.`;
        if (val.includes("AllSides")) txt = `Snaps to all sides of ${kind}.`;
        else if (val.includes("Center")) txt = `Snaps to the center line of ${kind}.`;
        else if (val.includes("Ends")) txt = `Snaps to the ends of ${kind}.`;
        addItem(r.mechanism, txt, `${r.mechanism}=${val} (${r.provenance})`);
        continue;
      }

      const helperSentences = {
        SnapToWall: "Snaps flat onto vertical wall faces.",
        SnapToFoundationSide: "Snaps flush against foundation side edges.",
        SnapToFloor: "Aligns level onto floor and foundation tops.",
        SnapHologramToGuidelines: "Aligns with nearby green build guidelines.",
        SnapToClearanceBox: "Snaps against nearby piece clearance edges.",
        GetAttachmentPoints: "Snaps using discrete attachment points on the target piece.",
      };
      const sentence = helperSentences[r.mechanism];
      if (sentence) {
        addItem(r.mechanism, sentence, `${r.mechanism} @ ${r.vaHex || "CDO"} (${r.provenance})`);
      }
    }

    if (classTargets.length) {
      const uniqueTargets = Array.from(new Set(classTargets));
      addItem(
        "class_targets",
        `Snaps directly onto: ${uniqueTargets.join(", ")}.`,
        `TrySnapToActor casts (${Array.from(classVas).join(", ") || "CDO"})`
      );
    }

    const rFlags = buildable.rotation || {};
    if (rFlags.freeformYaw) {
      addItem("free_yaw", "Turns freely to any angle in Freeform mode.", "AFGBeamHologram");
    } else if (rFlags.supportsZoop) {
      addItem(
        "zoop",
        rFlags.supportsVerticalZoop
          ? "Supports Zoop dragging horizontally and vertically."
          : "Supports Zoop dragging in a line.",
        "Zoop build mode"
      );
    }

    for (const c of buildable.clearances || []) {
      const fullSz = [c.extentCm[0] * 2, c.extentCm[1] * 2, c.extentCm[2] * 2];
      const szTxt = formatSizeMeters(fullSz, techMode);
      const label = c.kind === "hard" ? `Hard collision box (${szTxt} — blocks overlap).` : `Soft clearance box (${szTxt} — allows clipping).`;
      addItem(`clr_${c.kind}_${szTxt}`, label, `${c.kind} center=${JSON.stringify(c.centerCm)}`);
    }

    return items;
  }

  const plain = {
    formatTag,
    formatHologram,
    formatTiltRole,
    formatGoalTag,
    formatSocketName,
    formatDirection,
    formatSizeMeters,
    formatPosPlain,
    formatSnapAxis,
    formatCodeRulePlain,
    summarizeSnapRules,
  };

  function evaluateSocketCompatibility(hostBuildable, socket, heldBuildable, index, techMode = false) {
    const cliqueRole = (hostBuildable && hostBuildable.tilt && hostBuildable.tilt.cliqueRole) || "none";
    const isFree3d = cliqueRole === "free3d" || Boolean(hostBuildable && hostBuildable.rotation && hostBuildable.rotation.freeformYaw);
    const isTiltAmp = cliqueRole === "amplifier_2x" || cliqueRole === "propagator";
    const typeLabel = formatTag(socket.attachmentType, techMode);

    if (!heldBuildable) {
      if (cliqueRole === "amplifier_2x") {
        return { state: "special_cyan", reason: `Doubles tilt (${typeLabel})` };
      }
      if ((socket.specialFlags && socket.specialFlags.length > 0) || isFree3d) {
        return { state: "special_amber", reason: `Keeps 3D angle (${typeLabel})` };
      }
      return { state: "compatible", reason: typeLabel };
    }

    if (socket.direction === "out") {
      return { state: "incompatible", reason: "Outgoing point only (doesn't receive pieces)" };
    }

    const socketTags = new Set([socket.attachmentType, ...(socket.allowedTypes || [])]);
    let matchedTag = null;

    for (const tag of heldBuildable.snapsOnto || []) {
      if (socketTags.has(tag)) {
        matchedTag = tag;
        break;
      }
    }

    if (!matchedTag) {
      for (const hs of heldBuildable.sockets || []) {
        if (hs.direction === "in") continue;
        if (socketTags.has(hs.attachmentType)) {
          matchedTag = hs.attachmentType;
          break;
        }
        for (const at of hs.allowedTypes || []) {
          if (socketTags.has(at)) {
            matchedTag = at;
            break;
          }
        }
        if (matchedTag) break;
      }
    }

    if (!matchedTag && socket.attachmentType === "APT_Pillar" && heldBuildable.hologramClass === "AFGFoundationHologram") {
      matchedTag = "APT_Pillar";
    }

    if (!matchedTag) {
      return { state: "incompatible", reason: `Won't snap ${heldBuildable.displayName}` };
    }

    const matchLabel = formatTag(matchedTag, techMode);
    const heldRole = (heldBuildable.tilt && heldBuildable.tilt.cliqueRole) || "none";
    if (heldRole === "amplifier_2x" || isTiltAmp) {
      return { state: "special_cyan", reason: `Passes/doubles tilt via ${matchLabel}` };
    }
    if (isFree3d || (heldBuildable.rotation && heldBuildable.rotation.freeformYaw) || (socket.specialFlags && socket.specialFlags.length > 0)) {
      return { state: "special_amber", reason: `Keeps 3D angle via ${matchLabel}` };
    }
    return { state: "compatible", reason: `Fits ${heldBuildable.displayName} (${matchLabel})` };
  }

  function _collectNeighbors(sourceBuildable, sourceTags, targetMap) {
    const sharedByTargetId = new Map();
    for (const tag of sourceTags || []) {
      const candidates = targetMap.get(tag) || [];
      for (const other of candidates) {
        let list = sharedByTargetId.get(other.id);
        if (!list) {
          list = [];
          sharedByTargetId.set(other.id, list);
        }
        list.push(tag);
      }
    }
    const items = [];
    for (const [otherId, tags] of sharedByTargetId.entries()) {
      const uniqueTags = Array.from(new Set(tags)).sort();
      const matchKind = bestMatchKind(uniqueTags);
      items.push({ id: otherId, sharedTags: uniqueTags, matchKind, weight: MATCH_WEIGHTS[matchKind] || 0 });
    }
    return items;
  }

  function getTwoWayCompatibility(buildable, index) {
    if (!buildable || !index) return { snapsOnto: [], accepts: [] };

    const rawOnto = _collectNeighbors(buildable, buildable.snapsOnto, index.tagHosts);
    const rawAccepts = _collectNeighbors(buildable, buildable.accepts, index.tagGuests);

    const hydrate = (rows, key) =>
      rows
        .map((r) => ({ [key]: index.byId.get(r.id), sharedTags: r.sharedTags, matchKind: r.matchKind, weight: r.weight }))
        .filter((r) => Boolean(r[key]))
        .sort((a, b) => b.weight - a.weight || a[key].displayName.localeCompare(b[key].displayName));

    return {
      snapsOnto: hydrate(rawOnto, "target"),
      accepts: hydrate(rawAccepts, "guest"),
    };
  }

  function _matchesGoal(buildable, goalConfig) {
    const mode = (goalConfig && goalConfig.mode) || "fine_angle";
    if (mode === "piece") {
      return Boolean(goalConfig.targetId && buildable.id === goalConfig.targetId);
    }
    if (mode === "fine_angle") {
      const r = buildable.rotation || {};
      return Boolean(r.freeformYaw || (typeof r.step0Deg === "number" && r.step0Deg <= 15));
    }
    if (mode === "tilt_amp") {
      const role = (buildable.tilt && buildable.tilt.cliqueRole) || "none";
      return role === "amplifier_2x" || role === "propagator";
    }
    if (mode === "wall_pillar") {
      const tags = new Set([...(buildable.snapsOnto || []), ...(buildable.accepts || [])]);
      return tags.has("APT_Pillar") || tags.has("FGBeamAttachmentPoint") || tags.has("Surface:Wall");
    }
    if (mode === "sub_1m_pivot") {
      const p = buildable.pivotOffsetCm || [0, 0, 0];
      const sz = (buildable.boundsCm && buildable.boundsCm.size) || [0, 0, 0];
      return Math.abs(p[0]) > 0.1 || Math.abs(p[1]) > 0.1 || Math.abs(p[2]) > 0.1 || (sz[2] > 0 && sz[2] <= 100);
    }
    return false;
  }

  function findChains(startId, goalConfig, maxHops, index) {
    const start = index.byId.get(startId);
    if (!start) return [];
    const hopsCap = Math.max(1, Math.min(4, Number(maxHops) || 3));
    const results = [];
    const queue = [{ steps: [start], edges: [] }];
    const bestHopSeen = new Map([[start.id, 0]]);
    let expansions = 0;

    while (queue.length > 0 && results.length < 12 && expansions < 800) {
      const cur = queue.shift();
      expansions += 1;
      const last = cur.steps[cur.steps.length - 1];
      const depth = cur.edges.length;

      if (depth > 0 && _matchesGoal(last, goalConfig)) {
        results.push(cur);
        if (results.length >= 12) break;
      }
      if (depth >= hopsCap) continue;

      // Expand forward (last snapsOnto next) and attachment transfer (last accepts next)
      const fwd = _collectNeighbors(last, last.snapsOnto, index.tagHosts);
      const rev = _collectNeighbors(last, last.accepts, index.tagGuests);
      const combined = new Map();
      for (const item of fwd) {
        combined.set(item.id, { ...item, directionLabel: "snaps onto" });
      }
      for (const item of rev) {
        const prev = combined.get(item.id);
        if (!prev || item.weight > prev.weight) {
          combined.set(item.id, { ...item, directionLabel: "accepts" });
        }
      }

      const ranked = Array.from(combined.values())
        .filter((x) => x.id !== last.id && !cur.steps.some((s) => s.id === x.id))
        .sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id))
        .slice(0, 28);

      for (const nextMeta of ranked) {
        const nextB = index.byId.get(nextMeta.id);
        if (!nextB) continue;
        const nextDepth = depth + 1;
        const prevDepth = bestHopSeen.get(nextB.id);
        if (prevDepth !== undefined && prevDepth < nextDepth && !(goalConfig && goalConfig.mode === "piece" && nextB.id === goalConfig.targetId)) {
          continue;
        }
        bestHopSeen.set(nextB.id, nextDepth);
        queue.push({
          steps: [...cur.steps, nextB],
          edges: [
            ...cur.edges,
            {
              viaTags: nextMeta.sharedTags.slice(0, 3),
              matchKind: nextMeta.matchKind,
              directionLabel: nextMeta.directionLabel,
            },
          ],
        });
      }
    }

    return results;
  }

  window.SnapAtlasGraph = {
    buildIndex,
    evaluateSocketCompatibility,
    getTwoWayCompatibility,
    findChains,
    classifyTag,
    plain,
  };
})();
