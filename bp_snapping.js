// Vanilla Snapping, Free Place, H-Lock Nudge, Zoop Array, and Spline Routing Engine.
// UE Coordinates: X=forward, Y=right, Z=up (cm).

import { transformPointByQuat, invTransformPoint } from "./bp_viewport_3d.js?v=20261212_1109";

export function yawDegToQuat(yawDeg, pitchDeg = 0, rollDeg = 0) {
  const hr = (rollDeg * Math.PI) / 360;
  const hp = (pitchDeg * Math.PI) / 360;
  const hy = (yawDeg * Math.PI) / 360;
  const cr = Math.cos(hr), sr = Math.sin(hr);
  const cp = Math.cos(hp), sp = Math.sin(hp);
  const cy = Math.cos(hy), sy = Math.sin(hy);
  return [
    sr * cp * cy - cr * sp * sy,
    cr * sp * cy + sr * cp * sy,
    cr * cp * sy - sr * sp * cy,
    cr * cp * cy + sr * sp * sy,
  ];
}

export function normalizeDeg(deg) {
  let d = Number(deg) || 0;
  d = ((d + 180) % 360 + 360) % 360 - 180;
  if (Math.abs(d + 180) < 1e-6) d = 180;
  return Math.round(d * 10) / 10;
}

export function rotateQuatWorldZ(q, deltaYawDeg) {
  const [bx, by, bz, bw] = q || [0, 0, 0, 1];
  const half = (deltaYawDeg * Math.PI) / 360;
  const sz = Math.sin(half);
  const cw = Math.cos(half);
  const rx = cw * bx - sz * by;
  const ry = cw * by + sz * bx;
  const rz = cw * bz + sz * bw;
  const rw = cw * bw - sz * bz;
  const len = Math.hypot(rx, ry, rz, rw) || 1;
  return [rx / len, ry / len, rz / len, rw / len];
}

export function quatToEulerDeg(q) {
  const [x, y, z, w] = q || [0, 0, 0, 1];
  const sinr = 2 * (w * x + y * z);
  const cosr = 1 - 2 * (x * x + y * y);
  const roll = Math.atan2(sinr, cosr) * (180 / Math.PI);

  const sinp = 2 * (w * y - z * x);
  const pitch = Math.abs(sinp) >= 1 ? Math.sign(sinp) * 90 : Math.asin(sinp) * (180 / Math.PI);

  const siny = 2 * (w * z + x * y);
  const cosy = 1 - 2 * (y * y + z * z);
  const yaw = Math.atan2(siny, cosy) * (180 / Math.PI);
  return [Math.round(pitch * 10) / 10, Math.round(yaw * 10) / 10, Math.round(roll * 10) / 10];
}

export function normalToYawDeg(normal) {
  if (!normal) return 0;
  const [nx, ny] = normal;
  if (Math.hypot(nx, ny) < 0.25) return 0;
  return Math.round((Math.atan2(ny, nx) * 180) / Math.PI);
}

export const WHEEL_NUDGE_STEPS = [5, 10, 25, 50, 100];

export function cycleWheelSnapStep(currentCm, dir) {
  const cur = Number(currentCm) || 5;
  if (cur < WHEEL_NUDGE_STEPS[0]) return WHEEL_NUDGE_STEPS[0];
  let idx = WHEEL_NUDGE_STEPS.indexOf(cur);
  if (idx < 0) {
    let bestDist = Infinity;
    idx = 0;
    for (let i = 0; i < WHEEL_NUDGE_STEPS.length; i++) {
      const d = Math.abs(WHEEL_NUDGE_STEPS[i] - cur);
      if (d < bestDist) {
        bestDist = d;
        idx = i;
      }
    }
  }
  const nextIdx = Math.max(0, Math.min(WHEEL_NUDGE_STEPS.length - 1, idx + (dir > 0 ? 1 : -1)));
  return WHEEL_NUDGE_STEPS[nextIdx];
}

export function snapNum(val, step) {
  if (!step || step <= 0) {
    const r = Math.round(val);
    return r === 0 ? 0 : r;
  }
  const r = Math.round(val / step) * step;
  return r === 0 ? 0 : r;
}

export function quantizePos(pos, step = 5, minZ = 0) {
  const s = step > 0 ? step : 5;
  const qMinZ = minZ > 0 ? Math.max(0, snapNum(minZ, s)) : 0;
  return [
    snapNum(pos?.[0] || 0, s),
    snapNum(pos?.[1] || 0, s),
    Math.max(qMinZ, snapNum(pos?.[2] || 0, s)),
  ];
}

export function groundOffsetZ(buildable) {
  const mnZ = buildable?.bounds?.min?.[2];
  if (mnZ != null && mnZ < -1) {
    const raw = -mnZ;
    const nearTen = Math.round(raw / 10) * 10;
    return Math.abs(raw - nearTen) <= 3 ? nearTen : Math.round(raw);
  }
  return 0;
}

export function topOffsetZ(buildable) {
  const mxZ = buildable?.bounds?.max?.[2];
  if (mxZ != null) {
    if (buildable?.kind === "foundation" || buildable?.kind === "ramp") {
      const nearFifty = Math.round(mxZ / 50) * 50;
      if (Math.abs(mxZ - nearFifty) <= 12) return nearFifty;
    }
    return Math.round(mxZ);
  }
  return Math.round((buildable?.bounds?.size?.[2] || 0) - groundOffsetZ(buildable));
}

export function intersectRayPlane(ray, planePoint, planeNormal) {
  if (!ray || !planePoint || !planeNormal) return null;
  const denom =
    ray.dir[0] * planeNormal[0] +
    ray.dir[1] * planeNormal[1] +
    ray.dir[2] * planeNormal[2];
  if (Math.abs(denom) < 1e-4) return null;
  const t =
    ((planePoint[0] - ray.origin[0]) * planeNormal[0] +
      (planePoint[1] - ray.origin[1]) * planeNormal[1] +
      (planePoint[2] - ray.origin[2]) * planeNormal[2]) /
    denom;
  if (t <= 1 || t > 150000) return null;
  return [
    ray.origin[0] + ray.dir[0] * t,
    ray.origin[1] + ray.dir[1] * t,
    ray.origin[2] + ray.dir[2] * t,
  ];
}

export function isDraggableBeam(buildable) {
  return Boolean(buildable && buildable.kind === "beam" && !/Connector/i.test(buildable.className || ""));
}

export function dirToBeamQuat(dir) {
  const [ux, uy, uz] = dir || [1, 0, 0];
  const yaw = Math.atan2(uy, ux);
  const horiz = Math.hypot(ux, uy);
  const elev = Math.atan2(uz, horiz);
  const qYaw = [0, 0, Math.sin(yaw * 0.5), Math.cos(yaw * 0.5)];
  const qPitch = [0, Math.sin(-elev * 0.5), 0, Math.cos(-elev * 0.5)];
  return [
    -qYaw[2] * qPitch[1],
    qYaw[3] * qPitch[1],
    qYaw[2] * qPitch[3],
    qYaw[3] * qPitch[3],
  ];
}

export function isInsideDesignerBounds(pos, dims, bld) {
  const halfX = dims[0] * 400;
  const halfY = dims[1] * 400;
  const maxZ = dims[2] * 800;
  const tol = 2;
  const minZ = Math.max(0, groundOffsetZ(bld));
  const zFloorOk = bld ? pos[2] - minZ >= -tol : pos[2] >= -tol;
  return (
    pos[0] >= -halfX - tol &&
    pos[0] <= halfX + tol &&
    pos[1] >= -halfY - tol &&
    pos[1] <= halfY + tol &&
    zFloorOk &&
    pos[2] <= maxZ + tol
  );
}

export function computeBeamPlacement(
  startPos,
  endPos,
  { snapEnabled = true, enforceBounds = true, dims = [6, 6, 6], forceVertical = false, forceHorizontal = false, posStep = 5 } = {},
) {
  if (!startPos) return null;
  const qStart = quantizePos(startPos, posStep, 0);
  let dx = endPos ? endPos[0] - qStart[0] : 400;
  let dy = endPos ? endPos[1] - qStart[1] : 0;
  let dz = endPos ? endPos[2] - qStart[2] : 0;

  if (forceVertical) {
    dx = 0;
    dy = 0;
  } else if (forceHorizontal) {
    dz = 0;
  }

  if (!forceVertical && snapEnabled) {
    const preLen = Math.hypot(dx, dy, dz);
    if (preLen >= 10) {
      const ax = Math.abs(dx), ay = Math.abs(dy), az = Math.abs(dz);
      const maxComp = Math.max(ax, ay, az);
      if (maxComp / preLen > 0.985) {
        if (ax === maxComp) { dy = 0; dz = 0; }
        else if (ay === maxComp) { dx = 0; dz = 0; }
        else { dx = 0; dy = 0; }
      }
    }
  }

  const rawLen = Math.hypot(dx, dy, dz);
  const axisMode = forceVertical ? "vertical" : forceHorizontal ? "horizontal" : "free";
  if (rawLen < 10) {
    const defDir = forceVertical ? [0, 0, 1] : [1, 0, 0];
    const defQuat = dirToBeamQuat(defDir);
    const defEnd = quantizePos([qStart[0] + defDir[0] * 400, qStart[1] + defDir[1] * 400, qStart[2] + defDir[2] * 400], posStep, 0);
    const valid = !enforceBounds || (isInsideDesignerBounds(qStart, dims) && isInsideDesignerBounds(defEnd, dims));
    return {
      pos: [...qStart],
      quat: defQuat,
      beamLength: 400,
      endPos: defEnd,
      valid,
      axisMode,
    };
  }

  let length = snapEnabled ? Math.max(100, snapNum(rawLen, 100)) : Math.max(posStep, snapNum(rawLen, posStep));
  if (enforceBounds) length = Math.min(4000, length);

  const dir = [dx / rawLen, dy / rawLen, dz / rawLen];
  const quat = dirToBeamQuat(dir);
  const snappedEnd = quantizePos([
    qStart[0] + dir[0] * length,
    qStart[1] + dir[1] * length,
    qStart[2] + dir[2] * length,
  ], posStep, 0);
  const valid = !enforceBounds || (isInsideDesignerBounds(qStart, dims) && isInsideDesignerBounds(snappedEnd, dims));
  return {
    pos: [...qStart],
    quat,
    beamLength: length,
    endPos: snappedEnd,
    valid,
    axisMode,
  };
}

export function computePlacement({
  hit,
  buildable,
  yawDeg,
  snapEnabled,
  actors,
  catalogByClass,
  dims,
  enforceBounds,
  posStep = 5,
}) {
  if (!buildable || (!hit?.actorHit && !hit?.floorPoint)) return null;

  const guides = [];
  const kind = buildable.kind;
  const minZ = groundOffsetZ(buildable);
  let pos = hit.actorHit ? [...hit.actorHit.point] : [...hit.floorPoint];
  let outQuat = yawDegToQuat(yawDeg);

  if (!snapEnabled) {
    // Free Place: place cleanly on hit surface quantized to posStep (default 5cm, 1cm only when enabled)
    if (!hit.actorHit) {
      pos = quantizePos([pos[0], pos[1], minZ], posStep, minZ);
    } else if (hit.actorHit.normal[2] > 0.6) {
      pos = quantizePos([pos[0], pos[1], pos[2] + minZ], posStep, minZ);
    } else {
      pos = quantizePos(pos, posStep, 0);
    }
    if (kind === "sign" && hit.actorHit && Math.hypot(hit.actorHit.normal[0], hit.actorHit.normal[1]) > 0.5) {
      const n = hit.actorHit.normal;
      const depth = buildable.snap?.signSizeCm?.[2] || 10;
      const push = depth * 0.5 + (posStep === 1 ? 1 : 0);
      pos[0] += n[0] * push;
      pos[1] += n[1] * push;
      outQuat = yawDegToQuat(normalToYawDeg(n) - 90 + yawDeg);
    }
    pos = quantizePos(pos, posStep, minZ);
    const valid = !enforceBounds || isInsideDesignerBounds(pos, dims, buildable);
    return { pos, quat: outQuat, valid, guides };
  }

  // VANILLA SNAPPING MODE
  const targetActor = hit.actorHit?.actor || null;
  const targetBld = hit.actorHit?.buildable || null;

  if (kind === "foundation" || kind === "ramp") {
    const h = Math.max(100, Math.round((buildable.bounds?.size?.[2] || 200) / 100) * 100);
    if (targetActor && (targetBld?.kind === "foundation" || targetBld?.kind === "ramp")) {
      const localN = invTransformPoint(
        [targetActor.pos[0] + hit.actorHit.normal[0], targetActor.pos[1] + hit.actorHit.normal[1], targetActor.pos[2] + hit.actorHit.normal[2]],
        targetActor.pos,
        targetActor.quat,
      );
      const th = Math.max(100, Math.round((targetBld.bounds?.size?.[2] || 200) / 100) * 100);
      let off = [0, 0, 0];
      if (Math.abs(localN[2]) > 0.6) {
        const dz = (th + h) * 0.5;
        off = [0, 0, localN[2] > 0 ? dz : -dz];
      } else if (Math.abs(localN[0]) >= Math.abs(localN[1])) {
        off = [Math.sign(localN[0]) * 800, 0, (th - h) * 0.5];
      } else {
        off = [0, Math.sign(localN[1]) * 800, (th - h) * 0.5];
      }
      const wOff = transformPointByQuat(off, targetActor.quat);
      pos = [
        Math.round(targetActor.pos[0] + wOff[0]),
        Math.round(targetActor.pos[1] + wOff[1]),
        Math.max(minZ, Math.round(targetActor.pos[2] + wOff[2])),
      ];
      outQuat = [...targetActor.quat];
    } else {
      // Snap foundation center to 800cm grid centered on (0, 0)
      const halfX = dims[0] * 400;
      const halfY = dims[1] * 400;
      let baseZ = minZ;
      if (hit.actorHit && hit.actorHit.normal[2] > 0.6) {
        baseZ = Math.max(minZ, Math.round(hit.actorHit.point[2] + minZ));
      } else if (pos[2] >= 1) {
        baseZ = Math.max(minZ, snapNum(pos[2], 100) + minZ);
      }
      pos = [
        Math.floor((pos[0] + halfX) / 800) * 800 + 400 - halfX,
        Math.floor((pos[1] + halfY) / 800) * 800 + 400 - halfY,
        baseZ,
      ];
    }
  } else if (kind === "wall") {
    const wh = Math.max(100, Math.round((buildable.bounds?.size?.[2] || 400) / 100) * 100);
    if (targetActor && targetBld?.kind === "foundation") {
      const localHit = invTransformPoint(pos, targetActor.pos, targetActor.quat);
      const ax = Math.abs(localHit[0]), ay = Math.abs(localHit[1]);
      const fhTop = topOffsetZ(targetBld);
      let edgeOff, wallYawOffset;
      if (ax >= ay) {
        const sx = localHit[0] >= 0 ? 1 : -1;
        edgeOff = [sx * 400, 0, fhTop + minZ];
        wallYawOffset = sx > 0 ? 0 : 180;
      } else {
        const sy = localHit[1] >= 0 ? 1 : -1;
        edgeOff = [0, sy * 400, fhTop + minZ];
        wallYawOffset = sy > 0 ? 90 : -90;
      }
      const wOff = transformPointByQuat(edgeOff, targetActor.quat);
      const baseYaw = quatToEulerDeg(targetActor.quat)[1];
      pos = [
        Math.round(targetActor.pos[0] + wOff[0]),
        Math.round(targetActor.pos[1] + wOff[1]),
        Math.max(minZ, Math.round(targetActor.pos[2] + wOff[2])),
      ];
      outQuat = yawDegToQuat(baseYaw + wallYawOffset);
    } else if (targetActor && targetBld?.kind === "wall") {
      const th = Math.max(100, Math.round((targetBld.bounds?.size?.[2] || 400) / 100) * 100);
      const n = hit.actorHit.normal;
      if (Math.abs(n[2]) > 0.5) {
        pos = [targetActor.pos[0], targetActor.pos[1], Math.max(minZ, targetActor.pos[2] + (n[2] > 0 ? th : -wh))];
        outQuat = [...targetActor.quat];
      } else {
        // Side-by-side wall snap along local Y (800cm)
        const lh = invTransformPoint(pos, targetActor.pos, targetActor.quat);
        const side = lh[1] >= 0 ? 800 : -800;
        const wOff = transformPointByQuat([0, side, 0], targetActor.quat);
        pos = [targetActor.pos[0] + wOff[0], targetActor.pos[1] + wOff[1], targetActor.pos[2]];
        outQuat = [...targetActor.quat];
      }
    } else {
      pos = [snapNum(pos[0], 400), snapNum(pos[1], 400), Math.max(minZ, snapNum(pos[2], 100) + minZ)];
    }
  } else if (kind === "sign") {
    const [sw, sh, sd] = buildable.snap?.signSizeCm || [200, 50, 10];
    if (targetActor && targetBld?.kind === "sign") {
      // Edge-to-edge tiling next to another sign (local X = width, local Z = height)
      const [tw, th] = targetBld.snap?.signSizeCm || [sw, sh];
      const lh = invTransformPoint(pos, targetActor.pos, targetActor.quat);
      let off = [0, 0, 0];
      if (Math.abs(lh[0]) / (tw || 1) >= Math.abs(lh[2]) / (th || 1)) {
        off = [(lh[0] >= 0 ? 1 : -1) * (tw * 0.5 + sw * 0.5), 0, 0];
      } else {
        off = [0, 0, (lh[2] >= 0 ? 1 : -1) * (th * 0.5 + sh * 0.5)];
      }
      const wOff = transformPointByQuat(off, targetActor.quat);
      pos = [targetActor.pos[0] + wOff[0], targetActor.pos[1] + wOff[1], targetActor.pos[2] + wOff[2]];
      outQuat = [...targetActor.quat];
    } else if (hit.actorHit) {
      const n = hit.actorHit.normal;
      if (Math.abs(n[2]) > 0.7) {
        // Floor/ceiling horizontal sign (+Y screen faces up on roll=+90, down on roll=-90)
        const zOff = Math.sign(n[2]) * (sd * 0.5 + (posStep === 1 ? 1 : 0));
        pos = [snapNum(pos[0], 50), snapNum(pos[1], 50), pos[2] + zOff];
        outQuat = yawDegToQuat(yawDeg, 0, n[2] > 0 ? 90 : -90);
      } else {
        const nyaw = normalToYawDeg(n) - 90;
        const push = sd * 0.5 + (posStep === 1 ? 1 : 0);
        pos = [
          snapNum(pos[0], 50) + n[0] * push,
          snapNum(pos[1], 50) + n[1] * push,
          snapNum(pos[2], 50),
        ];
        outQuat = yawDegToQuat(nyaw);
      }
    } else {
      pos = [snapNum(pos[0], 50), snapNum(pos[1], 50), Math.max(sh * 0.5, snapNum(pos[2], 50))];
    }
  } else if (kind === "pillar") {
    const h = Math.max(100, Math.round((buildable.bounds?.size?.[2] || 400) / 100) * 100);
    if (targetActor && targetBld?.kind === "pillar") {
      const localN = invTransformPoint(
        [targetActor.pos[0] + hit.actorHit.normal[0], targetActor.pos[1] + hit.actorHit.normal[1], targetActor.pos[2] + hit.actorHit.normal[2]],
        targetActor.pos,
        targetActor.quat,
      );
      const th = Math.max(100, Math.round((targetBld.bounds?.size?.[2] || 400) / 100) * 100);
      const baseYaw = quatToEulerDeg(targetActor.quat)[1];
      if (Math.abs(localN[2]) > 0.5) {
        const dz = (th + h) * 0.5;
        const wOff = transformPointByQuat([0, 0, localN[2] > 0 ? dz : -dz], targetActor.quat);
        pos = [
          Math.round(targetActor.pos[0] + wOff[0]),
          Math.round(targetActor.pos[1] + wOff[1]),
          Math.max(minZ, Math.round(targetActor.pos[2] + wOff[2])),
        ];
        outQuat = yawDegToQuat(baseYaw + yawDeg);
      } else {
        const mySx = Math.max(100, Math.round((buildable.bounds?.size?.[0] || 400) / 100) * 100);
        const mySy = Math.max(100, Math.round((buildable.bounds?.size?.[1] || 400) / 100) * 100);
        const tSx = Math.max(100, Math.round((targetBld.bounds?.size?.[0] || 400) / 100) * 100);
        const tSy = Math.max(100, Math.round((targetBld.bounds?.size?.[1] || 400) / 100) * 100);
        const off = Math.abs(localN[0]) >= Math.abs(localN[1])
          ? [Math.sign(localN[0]) * (tSx + mySx) * 0.5, 0, 0]
          : [0, Math.sign(localN[1]) * (tSy + mySy) * 0.5, 0];
        const wOff = transformPointByQuat(off, targetActor.quat);
        pos = [
          Math.round(targetActor.pos[0] + wOff[0]),
          Math.round(targetActor.pos[1] + wOff[1]),
          Math.max(minZ, Math.round(targetActor.pos[2] + wOff[2])),
        ];
        outQuat = [...targetActor.quat];
      }
    } else if (hit.actorHit && hit.actorHit.normal[2] > 0.6) {
      const surfaceZ = targetBld?.bounds?.max?.[2] != null
        ? Math.round(targetActor.pos[2] + topOffsetZ(targetBld))
        : Math.round(hit.actorHit.point[2]);
      pos = [snapNum(pos[0], 100), snapNum(pos[1], 100), Math.max(minZ, surfaceZ + minZ)];
    } else {
      const baseZ = pos[2] >= 1 ? Math.max(minZ, snapNum(pos[2], 100) + minZ) : minZ;
      pos = [snapNum(pos[0], 100), snapNum(pos[1], 100), baseZ];
    }
  } else {
    // Machines, Logistics, Pipes, Supports, Roofs, Pillars, Beams, Lights -> 100cm grid + port alignment guides
    let baseZ = minZ;
    if (hit.actorHit && hit.actorHit.normal[2] > 0.6) {
      const surfaceZ = targetBld?.bounds?.max?.[2] != null
        ? Math.round(targetActor.pos[2] + topOffsetZ(targetBld))
        : Math.round(hit.actorHit.point[2]);
      baseZ = Math.max(minZ, surfaceZ + minZ);
    } else if (pos[2] >= 1) {
      baseZ = Math.max(minZ, snapNum(pos[2], 100) + minZ);
    }
    pos = [snapNum(pos[0], 100), snapNum(pos[1], 100), baseZ];

    // Check alignment against nearby machines/ports within 65cm
    const myPorts = buildable.ports || [];
    if (myPorts.length > 0 && actors.length > 0) {
      for (const mp of myPorts) {
        const rmp = transformPointByQuat(mp.pos, outQuat);
        const wmp = [pos[0] + rmp[0], pos[1] + rmp[1], pos[2] + rmp[2]];
        for (const other of actors) {
          if (Math.abs(other.pos[2] - pos[2]) > 250) continue;
          const ob = other.buildable || catalogByClass.get((other.classPath || "").split(".").pop());
          for (const op of ob?.ports || []) {
            if (op.type !== mp.type) continue;
            const rop = transformPointByQuat(op.pos, other.quat);
            const wop = [other.pos[0] + rop[0], other.pos[1] + rop[1], other.pos[2] + rop[2]];
            if (Math.abs(wop[0] - wmp[0]) < 65 && Math.abs(wop[1] - wmp[1]) > 100) {
              pos[0] += wop[0] - wmp[0];
              guides.push({ a: [wop[0], wop[1], wop[2]], b: [wop[0], pos[1] + rmp[1], wop[2]], color: [0.2, 0.95, 0.5, 0.9] });
            } else if (Math.abs(wop[1] - wmp[1]) < 65 && Math.abs(wop[0] - wmp[0]) > 100) {
              pos[1] += wop[1] - wmp[1];
              guides.push({ a: [wop[0], wop[1], wop[2]], b: [pos[0] + rmp[0], wop[1], wop[2]], color: [0.2, 0.95, 0.5, 0.9] });
            }
          }
        }
      }
    }
  }

  pos = quantizePos(pos, posStep, minZ);
  const valid = !enforceBounds || isInsideDesignerBounds(pos, dims, buildable);
  return { pos, quat: outQuat, valid, guides };
}

export function computeZoopTransforms(startPos, endPos, buildable, baseQuat, { verticalOnly = false, posStep = 5 } = {}) {
  const empty = { transforms: [], axis: "x", count: 0, guide: null };
  if (!startPos || !endPos || !buildable) return empty;
  const kind = buildable.kind;
  const minZ = groundOffsetZ(buildable);
  let stepX = 800, stepY = 800, stepZ = 400;
  if (kind === "foundation" || kind === "ramp" || kind === "roof") {
    stepX = Math.max(100, Math.round((buildable.bounds?.size?.[0] || 800) / 100) * 100);
    stepY = Math.max(100, Math.round((buildable.bounds?.size?.[1] || 800) / 100) * 100);
    stepZ = Math.max(100, Math.round((buildable.bounds?.size?.[2] || 200) / 100) * 100);
  } else if (kind === "wall") {
    stepX = 800;
    stepY = 800;
    stepZ = Math.max(100, Math.round((buildable.bounds?.size?.[2] || 400) / 100) * 100);
  } else if (kind === "sign") {
    const [sw, sh] = buildable.snap?.signSizeCm || [100, 100, 10];
    stepX = sw;
    stepY = sw;
    stepZ = sh;
  } else {
    stepX = Math.max(100, snapNum(buildable.bounds?.size?.[0] || 400, 100));
    stepY = Math.max(100, snapNum(buildable.bounds?.size?.[1] || 400, 100));
    stepZ = Math.max(100, snapNum(buildable.bounds?.size?.[2] || 400, 100));
  }

  // Transform world delta into local basis of baseQuat
  const localDelta = invTransformPoint(endPos, startPos, baseQuat);
  let axis = "x";
  let n = 0;

  if (verticalOnly) {
    axis = "z";
    n = Math.round(localDelta[2] / stepZ);
  } else if (kind === "wall") {
    if (Math.abs(localDelta[2]) > Math.abs(localDelta[1])) {
      axis = "z";
      n = Math.round(localDelta[2] / stepZ);
    } else {
      axis = "y";
      n = Math.round(localDelta[1] / stepY);
    }
  } else if (kind === "sign") {
    if (Math.abs(localDelta[2]) > Math.abs(localDelta[0])) {
      axis = "z";
      n = Math.round(localDelta[2] / stepZ);
    } else {
      axis = "x";
      n = Math.round(localDelta[0] / stepX);
    }
  } else {
    if (Math.abs(localDelta[0]) >= Math.abs(localDelta[1])) {
      axis = "x";
      n = Math.round(localDelta[0] / stepX);
    } else {
      axis = "y";
      n = Math.round(localDelta[1] / stepY);
    }
  }

  n = Math.max(-20, Math.min(20, n));
  const stepSign = n >= 0 ? 1 : -1;
  const countAbs = Math.abs(n);
  const transforms = [];

  for (let i = 0; i <= countAbs; i++) {
    const idx = i * stepSign;
    const localOff =
      axis === "x" ? [idx * stepX, 0, 0] :
      axis === "y" ? [0, idx * stepY, 0] :
      [0, 0, idx * stepZ];
    const wOff = transformPointByQuat(localOff, baseQuat);
    transforms.push({
      pos: quantizePos([startPos[0] + wOff[0], startPos[1] + wOff[1], startPos[2] + wOff[2]], posStep, minZ),
      quat: [...baseQuat],
    });
  }

  const lastPos = transforms[transforms.length - 1]?.pos || startPos;
  const guideColor =
    axis === "x" ? [0.95, 0.3, 0.3, 0.9] :
    axis === "y" ? [0.2, 0.9, 0.4, 0.9] :
    [0.3, 0.6, 1.0, 0.9];
  return {
    transforms,
    axis,
    count: transforms.length,
    guide: { a: [...startPos], b: [...lastPos], color: guideColor },
  };
}

export function findNearestPort(worldPt, actors, catalogByClass, wantType, maxDist = 160) {
  let best = null;
  let bestD = maxDist;
  for (const act of actors) {
    const bld = act.buildable || catalogByClass.get((act.classPath || "").split(".").pop());
    for (const p of bld?.ports || []) {
      if (wantType && p.type !== wantType) continue;
      const rp = transformPointByQuat(p.pos, act.quat);
      const wp = [act.pos[0] + rp[0], act.pos[1] + rp[1], act.pos[2] + rp[2]];
      const d = Math.hypot(wp[0] - worldPt[0], wp[1] - worldPt[1], wp[2] - worldPt[2]);
      if (d < bestD) {
        bestD = d;
        const portQuat = yawDegToQuat(p.rot?.[1] || 0, p.rot?.[0] || 0, p.rot?.[2] || 0);
        const fwdLocal = transformPointByQuat([1, 0, 0], portQuat);
        const fwdWorld = transformPointByQuat(fwdLocal, act.quat);
        best = {
          actorId: act.id,
          portName: p.name,
          type: p.type,
          dir: p.dir,
          worldPos: wp,
          worldDir: fwdWorld,
        };
      }
    }
  }
  return best;
}

export function buildSplinePoints(startPos, startDir, endPos, endDir, mode = "default") {
  const dx = endPos[0] - startPos[0];
  const dy = endPos[1] - startPos[1];
  const dz = endPos[2] - startPos[2];
  const dist = Math.hypot(dx, dy, dz) || 100;

  const sDir = startDir || [dx / dist, dy / dist, 0];
  const eDir = endDir || [dx / dist, dy / dist, 0];

  if (mode === "straight" && Math.abs(dx) > 150 && Math.abs(dy) > 150) {
    // 90-degree straight + corner bend
    const turn = Math.min(200, Math.min(Math.abs(dx), Math.abs(dy)) * 0.45);
    const sx = Math.sign(dx), sy = Math.sign(dy);
    const alongX = Math.abs(sDir[0]) >= Math.abs(sDir[1]);
    const mid1 = alongX
      ? [endPos[0] - sx * turn, startPos[1], startPos[2]]
      : [startPos[0], endPos[1] - sy * turn, startPos[2]];
    const mid2 = alongX
      ? [endPos[0], startPos[1] + sy * turn, endPos[2]]
      : [startPos[0] + sx * turn, endPos[1], endPos[2]];
    return [
      { pos: [0, 0, 0], arriveTangent: [0, 0, 0], leaveTangent: [sDir[0] * 100, sDir[1] * 100, 0] },
      { pos: [mid1[0] - startPos[0], mid1[1] - startPos[1], mid1[2] - startPos[2]], arriveTangent: [sDir[0] * turn, sDir[1] * turn, 0], leaveTangent: [sDir[0] * turn, sDir[1] * turn, 0] },
      { pos: [mid2[0] - startPos[0], mid2[1] - startPos[1], mid2[2] - startPos[2]], arriveTangent: [0, sy * turn, 0], leaveTangent: [0, sy * turn, 0] },
      { pos: [dx, dy, dz], arriveTangent: [eDir[0] * 100, eDir[1] * 100, 0], leaveTangent: [0, 0, 0] },
    ];
  }

  const tangentScale = mode === "curved" ? dist * 0.85 : dist * 0.55;
  return [
    {
      pos: [0, 0, 0],
      arriveTangent: [sDir[0] * tangentScale, sDir[1] * tangentScale, sDir[2] * tangentScale],
      leaveTangent: [sDir[0] * tangentScale, sDir[1] * tangentScale, sDir[2] * tangentScale],
    },
    {
      pos: [dx, dy, dz],
      arriveTangent: [eDir[0] * tangentScale, eDir[1] * tangentScale, eDir[2] * tangentScale],
      leaveTangent: [eDir[0] * tangentScale, eDir[1] * tangentScale, eDir[2] * tangentScale],
    },
  ];
}
