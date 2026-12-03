/**
 * @file InputController.ts
 * @description Single Responsibility Principle (SRP) Input Manager.
 * Uses the `event.buttons` bitmask (`& 1` for Left Click, `& 2` for Right Click)
 * across mousedown, mouseup, mousemove, pointerdown, pointerup, pointermove, and contextmenu
 * so holding Left Click + Right Click simultaneously works 100% reliably across all browsers.
 */

import * as THREE from 'three';

export class InputController {
  private readonly heldKeys = new Set<string>();
  private readonly moveVector = new THREE.Vector3();

  /** Simultaneous Left & Right mouse trigger states synced from `event.buttons` bitmask */
  public leftMouseHeld = false;
  public rightMouseHeld = false;

  private readonly domElement: HTMLElement;

  constructor(domElement: HTMLElement) {
    this.domElement = domElement;

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);

    // Listen to both mouse and pointer events and read the bitmask `event.buttons`
    // Bit 0 (value 1) = Primary / Left button
    // Bit 1 (value 2) = Secondary / Right button
    this.domElement.addEventListener('mousedown', this.onMouseEvent);
    window.addEventListener('mouseup', this.onMouseEvent);
    window.addEventListener('mousemove', this.onMouseEvent);

    this.domElement.addEventListener('pointerdown', this.onPointerEvent);
    window.addEventListener('pointerup', this.onPointerEvent);
    window.addEventListener('pointermove', this.onPointerEvent);

    this.domElement.addEventListener('contextmenu', this.onContextMenu);
  }

  private syncButtonsBitmask(buttons: number): void {
    this.leftMouseHeld = (buttons & 1) !== 0;
    this.rightMouseHeld = (buttons & 2) !== 0;
  }

  private onMouseEvent = (event: MouseEvent): void => {
    this.syncButtonsBitmask(event.buttons);
  };

  private onPointerEvent = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse') {
      this.syncButtonsBitmask(event.buttons);
    }
  };

  private onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    // Keep bitmask state intact even when the browser attempts a contextmenu dispatch
    this.syncButtonsBitmask(event.buttons);
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    this.heldKeys.add(event.code);
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    this.heldKeys.delete(event.code);
  };

  private onBlur = (): void => {
    this.resetTriggersAndKeys();
  };

  public resetTriggersAndKeys(): void {
    this.heldKeys.clear();
    this.leftMouseHeld = false;
    this.rightMouseHeld = false;
  }

  /**
   * Returns normalized 8-directional movement vector in world XZ coordinates.
   */
  public getMoveDirection(): THREE.Vector3 {
    let x = 0;
    let z = 0;

    if (this.heldKeys.has('KeyW') || this.heldKeys.has('ArrowUp')) z -= 1;
    if (this.heldKeys.has('KeyS') || this.heldKeys.has('ArrowDown')) z += 1;
    if (this.heldKeys.has('KeyA') || this.heldKeys.has('ArrowLeft')) x -= 1;
    if (this.heldKeys.has('KeyD') || this.heldKeys.has('ArrowRight')) x += 1;

    this.moveVector.set(x, 0, z);
    if (this.moveVector.lengthSq() > 0) {
      this.moveVector.normalize();
    }
    return this.moveVector;
  }

  /**
   * [Phase 16 Requirement 1] Returns true while Left or Right Shift is held for Thruster Boost.
   */
  public isShiftHeld(): boolean {
    return this.heldKeys.has('ShiftLeft') || this.heldKeys.has('ShiftRight');
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);

    this.domElement.removeEventListener('mousedown', this.onMouseEvent);
    window.removeEventListener('mouseup', this.onMouseEvent);
    window.removeEventListener('mousemove', this.onMouseEvent);

    this.domElement.removeEventListener('pointerdown', this.onPointerEvent);
    window.removeEventListener('pointerup', this.onPointerEvent);
    window.removeEventListener('pointermove', this.onPointerEvent);

    this.domElement.removeEventListener('contextmenu', this.onContextMenu);
    this.heldKeys.clear();
  }
}
