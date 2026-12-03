/**
 * @file RemoteMechInterpolator.ts
 * @description [Phase 99] Lightweight Remote Mech Snapshot Buffer & Pose Interpolator.
 * Smoothly interpolates world position (`x, y, z`), shortest-arc lower/upper body yaw
 * (`legYaw`, `torsoYaw`), HP, and thruster state across buffered `MechSyncSnapshot` samples
 * without jitter or wrap-around spinning when crossing `±PI`.
 */

import type { MechSyncSnapshot } from './NetworkTypes';

export interface InterpolatedMechPose {
  x: number;
  y: number;
  z: number;
  legYaw: number;
  torsoYaw: number;
  hp: number;
  maxHp: number;
  thruster: number;
  isAlive: boolean;
  isInvincible: boolean;
}

interface BufferedSnapshotSample {
  timestampMs: number;
  snapshot: MechSyncSnapshot;
}

const TWO_PI = Math.PI * 2;
const DEFAULT_INTERPOLATION_DELAY_MS = 100;
const DEFAULT_MAX_BUFFER_SIZE = 16;
const TELEPORT_SNAP_DISTANCE_SQ = 12.0 * 12.0;

/**
 * Shortest-arc angular interpolation (handles `±PI` wraparound cleanly).
 */
export function lerpAngleShortest(
  fromRad: number,
  toRad: number,
  t: number
): number {
  let delta = (toRad - fromRad) % TWO_PI;
  if (delta > Math.PI) delta -= TWO_PI;
  if (delta < -Math.PI) delta += TWO_PI;
  return fromRad + delta * t;
}

function copySnapshotToPose(
  snap: MechSyncSnapshot,
  out: InterpolatedMechPose
): void {
  out.x = snap.x;
  out.y = snap.y;
  out.z = snap.z;
  out.legYaw = snap.legYaw;
  out.torsoYaw = snap.torsoYaw;
  out.hp = snap.hp;
  out.maxHp = snap.maxHp;
  out.thruster = snap.thruster;
  out.isAlive = snap.isAlive;
  out.isInvincible = snap.isInvincible;
}

/**
 * Per-entity snapshot interpolation buffer for remote player / server-replicated Mechs.
 */
export class RemoteMechInterpolator {
  private readonly buffer: BufferedSnapshotSample[] = [];
  private readonly maxBufferSize: number;
  private readonly interpolationDelayMs: number;

  constructor(
    interpolationDelayMs = DEFAULT_INTERPOLATION_DELAY_MS,
    maxBufferSize = DEFAULT_MAX_BUFFER_SIZE
  ) {
    this.interpolationDelayMs = Math.max(0, interpolationDelayMs);
    this.maxBufferSize = Math.max(2, maxBufferSize);
  }

  /**
   * Appends a newly received `MechSyncSnapshot` in chronological order and trims stale entries.
   */
  public pushSnapshot(
    snapshot: MechSyncSnapshot,
    receiveTimeMs = snapshot.timestamp ?? performance.now()
  ): void {
    const sample: BufferedSnapshotSample = {
      timestampMs: receiveTimeMs,
      snapshot: { ...snapshot },
    };

    const len = this.buffer.length;
    if (len === 0 || receiveTimeMs >= this.buffer[len - 1].timestampMs) {
      this.buffer.push(sample);
    } else {
      // Out-of-order insertion guard
      let insertIdx = len - 1;
      while (insertIdx > 0 && this.buffer[insertIdx - 1].timestampMs > receiveTimeMs) {
        insertIdx--;
      }
      this.buffer.splice(insertIdx, 0, sample);
    }

    if (this.buffer.length > this.maxBufferSize) {
      this.buffer.splice(0, this.buffer.length - this.maxBufferSize);
    }
  }

  /**
   * Evaluates an interpolated pose at `nowMs - interpolationDelayMs` into caller-owned `outPose`
   * (zero heap allocations on the hot render path).
   * Returns `false` if no snapshots have arrived yet.
   */
  public sample(nowMs: number, outPose: InterpolatedMechPose): boolean {
    const len = this.buffer.length;
    if (len === 0) return false;

    if (len === 1) {
      copySnapshotToPose(this.buffer[0].snapshot, outPose);
      return true;
    }

    const renderTimeMs = nowMs - this.interpolationDelayMs;

    // Before oldest buffered snapshot -> hold oldest
    if (renderTimeMs <= this.buffer[0].timestampMs) {
      copySnapshotToPose(this.buffer[0].snapshot, outPose);
      return true;
    }

    // Past newest buffered snapshot -> clamp cleanly to latest (prevents runaway rubber-banding)
    const latest = this.buffer[len - 1];
    if (renderTimeMs >= latest.timestampMs) {
      copySnapshotToPose(latest.snapshot, outPose);
      return true;
    }

    // Locate bracketing pair [older, newer]
    let olderIdx = 0;
    for (let i = len - 2; i >= 0; i--) {
      if (this.buffer[i].timestampMs <= renderTimeMs) {
        olderIdx = i;
        break;
      }
    }

    const older = this.buffer[olderIdx];
    const newer = this.buffer[olderIdx + 1];
    const spanMs = newer.timestampMs - older.timestampMs;
    const rawAlpha = spanMs > 0.0001 ? (renderTimeMs - older.timestampMs) / spanMs : 1;
    const t = Math.max(0, Math.min(1, rawAlpha));

    const a = older.snapshot;
    const b = newer.snapshot;

    // Snap immediately on respawn transition or large teleport discontinuity
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const isDiscontinuous =
      a.isAlive !== b.isAlive ||
      dx * dx + dy * dy + dz * dz > TELEPORT_SNAP_DISTANCE_SQ;

    if (isDiscontinuous) {
      copySnapshotToPose(b, outPose);
    } else {
      outPose.x = a.x + dx * t;
      outPose.y = a.y + dy * t;
      outPose.z = a.z + dz * t;
      outPose.legYaw = lerpAngleShortest(a.legYaw, b.legYaw, t);
      outPose.torsoYaw = lerpAngleShortest(a.torsoYaw, b.torsoYaw, t);
      outPose.hp = a.hp + (b.hp - a.hp) * t;
      outPose.maxHp = b.maxHp;
      outPose.thruster = a.thruster + (b.thruster - a.thruster) * t;
      outPose.isAlive = b.isAlive;
      outPose.isInvincible = b.isInvincible;
    }

    // Prune snapshots strictly older than the bracketing start
    if (olderIdx > 1) {
      this.buffer.splice(0, olderIdx - 1);
    }

    return true;
  }

  public getLatestSnapshot(): MechSyncSnapshot | null {
    if (this.buffer.length === 0) return null;
    return this.buffer[this.buffer.length - 1].snapshot;
  }

  public clear(): void {
    this.buffer.length = 0;
  }
}

/**
 * Convenience registry mapping remote entity `netId` -> `RemoteMechInterpolator`.
 */
export class RemoteMechInterpolatorRegistry {
  private readonly interpolators = new Map<string, RemoteMechInterpolator>();
  private readonly defaultDelayMs: number;

  constructor(defaultDelayMs = DEFAULT_INTERPOLATION_DELAY_MS) {
    this.defaultDelayMs = defaultDelayMs;
  }

  public pushSnapshot(snapshot: MechSyncSnapshot, receiveTimeMs?: number): void {
    let interp = this.interpolators.get(snapshot.netId);
    if (!interp) {
      interp = new RemoteMechInterpolator(this.defaultDelayMs);
      this.interpolators.set(snapshot.netId, interp);
    }
    interp.pushSnapshot(snapshot, receiveTimeMs);
  }

  public sample(
    netId: string,
    nowMs: number,
    outPose: InterpolatedMechPose
  ): boolean {
    const interp = this.interpolators.get(netId);
    if (!interp) return false;
    return interp.sample(nowMs, outPose);
  }

  public remove(netId: string): void {
    const interp = this.interpolators.get(netId);
    if (interp) {
      interp.clear();
      this.interpolators.delete(netId);
    }
  }

  public clearAll(): void {
    this.interpolators.forEach((interp) => interp.clear());
    this.interpolators.clear();
  }
}
