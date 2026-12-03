/**
 * @file NetworkTransport.ts
 * @description [Phase 99] Network Transport Abstraction (`INetworkTransport`) & Zero-Overhead
 * Offline Loopback Implementation (`LocalLoopbackTransport`).
 *
 * To connect a real multiplayer backend (WebSocket / Colyseus / WebRTC), implement
 * `INetworkTransport` and pass it into `new GameEngine(container, ..., transport)`.
 */

import type {
  CombatEventPacket,
  MatchSyncSnapshot,
  PlayerInputState,
} from './NetworkTypes';

export type SnapshotListener = (snapshot: MatchSyncSnapshot) => void;
export type CombatEventListener = (event: CombatEventPacket) => void;

export interface INetworkTransport {
  connect(endpoint?: string, roomId?: string): Promise<void>;
  disconnect(): void;
  isHost(): boolean;
  getLocalPlayerId(): string;
  getConnectedPlayerCount(): number;
  getReadyPlayerCount(): number;
  resetReadyStates(): void;
  sendInput(input: PlayerInputState): void;
  sendEvent(event: CombatEventPacket): void;
  publishSnapshot(snapshot: MatchSyncSnapshot): void;
  onSnapshot(listener: SnapshotListener): () => void;
  onEvent(listener: CombatEventListener): () => void;
}

/**
 * Default single-player / offline transport implementation.
 * - `isHost()` is always `true`.
 * - `getLocalPlayerId()` is `'player_local'`.
 * - `getConnectedPlayerCount()` is `1`.
 * - Zero network sockets, zero background timers, zero per-frame allocations.
 */
export class LocalLoopbackTransport implements INetworkTransport {
  private readonly localPlayerId: string;
  private connected = true;
  private lastInputSeq = 0;
  private readonly readyPlayerIds = new Set<string>();
  private readonly snapshotListeners = new Set<SnapshotListener>();
  private readonly eventListeners = new Set<CombatEventListener>();

  constructor(localPlayerId = 'player_local') {
    this.localPlayerId = localPlayerId;
  }

  public async connect(_endpoint?: string, _roomId?: string): Promise<void> {
    this.connected = true;
  }

  public disconnect(): void {
    this.connected = false;
    this.readyPlayerIds.clear();
    this.snapshotListeners.clear();
    this.eventListeners.clear();
  }

  public isHost(): boolean {
    return true;
  }

  public getLocalPlayerId(): string {
    return this.localPlayerId;
  }

  public getConnectedPlayerCount(): number {
    return 1;
  }

  public getReadyPlayerCount(): number {
    return this.readyPlayerIds.size;
  }

  public resetReadyStates(): void {
    this.readyPlayerIds.clear();
  }

  public sendInput(input: PlayerInputState): void {
    if (!this.connected) return;
    this.lastInputSeq = input.seq;
  }

  public getLastInputSeq(): number {
    return this.lastInputSeq;
  }

  public sendEvent(event: CombatEventPacket): void {
    if (!this.connected) return;

    if (event.type === 'PLAYER_READY') {
      if (event.isReady) {
        this.readyPlayerIds.add(event.senderNetId);
      } else {
        this.readyPlayerIds.delete(event.senderNetId);
      }
    }

    if (this.eventListeners.size === 0) return;
    this.eventListeners.forEach((listener) => {
      listener(event);
    });
  }

  public publishSnapshot(snapshot: MatchSyncSnapshot): void {
    if (!this.connected || this.snapshotListeners.size === 0) return;
    this.snapshotListeners.forEach((listener) => {
      listener(snapshot);
    });
  }

  public onSnapshot(listener: SnapshotListener): () => void {
    this.snapshotListeners.add(listener);
    return () => {
      this.snapshotListeners.delete(listener);
    };
  }

  public onEvent(listener: CombatEventListener): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }
}
