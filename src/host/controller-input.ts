// Turns Zwift Click buttons into PICO-8 buttons and game events.
//
//  D-pad            -> PICO-8 arrows (menus, lanes)
//  A                -> X button (confirm)
//  B                -> O button (back)
//  +/- short press  -> shift up/down
//  +/- held         -> lane right/left (once per hold)
//  Z held           -> push (races)
//  Y, Z             -> events (reserved: pause, power-ups)
//
// Buttons of both pods are merged, so either pod can be connected alone.

import { CLICK_BUTTONS, noButtons, type ClickButton, type ClickButtons } from '../ble/zwift-click';

/** PICO-8 button bits (btn 0..5). */
export const P8 = { LEFT: 1, RIGHT: 2, UP: 4, DOWN: 8, O: 16, X: 32 } as const;

const BUTTON_BITS: Partial<Record<ClickButton, number>> = {
  left: P8.LEFT, right: P8.RIGHT, up: P8.UP, down: P8.DOWN, a: P8.X, b: P8.O,
};

export const InputEvent = {
  SHIFT_UP: 1,
  SHIFT_DOWN: 2,
  LANE_RIGHT: 3,
  LANE_LEFT: 4,
  Y: 5,
  Z: 6,
  /** Z held (races: push the rider alongside) */
  Z_HOLD: 7,
} as const;
export type InputEventCode = (typeof InputEvent)[keyof typeof InputEvent];

export const HOLD_MS = 500;

export class ControllerInput {
  private pods: ClickButtons[] = [noButtons(), noButtons()];
  private pressed = noButtons();
  private downAt: Partial<Record<'plus' | 'minus' | 'z', number>> = {};
  private held = { plus: false, minus: false, z: false };
  private events: InputEventCode[] = [];

  /** New button state from pod 0 or 1. */
  update(pod: number, buttons: ClickButtons, now: number): void {
    this.pods[pod] = buttons;
    const merged = noButtons();
    for (const b of CLICK_BUTTONS) merged[b] = this.pods.some((p) => p[b]);
    for (const b of CLICK_BUTTONS) {
      if (merged[b] === this.pressed[b]) continue;
      this.pressed[b] = merged[b];
      if (b === 'plus' || b === 'minus' || b === 'z') {
        // a press counts on release; held HOLD_MS it is a lane switch (+/-) or a push (z)
        if (merged[b]) {
          this.downAt[b] = now;
          this.held[b] = false;
        } else {
          if (!this.held[b]) this.events.push(b === 'plus' ? InputEvent.SHIFT_UP : b === 'minus' ? InputEvent.SHIFT_DOWN : InputEvent.Z);
          delete this.downAt[b];
        }
      } else if (merged[b] && b === 'y') {
        this.events.push(InputEvent.Y);
      }
    }
  }

  /** Forgets one pod (disconnected). */
  clear(pod: number, now: number): void {
    this.update(pod, noButtons(), now);
  }

  /** PICO-8 button bits currently held. */
  bits(): number {
    let bits = 0;
    for (const [b, bit] of Object.entries(BUTTON_BITS) as [ClickButton, number][]) if (this.pressed[b]) bits |= bit;
    return bits;
  }

  /** Pending events, including holds that just reached HOLD_MS. */
  takeEvents(now: number): InputEventCode[] {
    for (const b of ['plus', 'minus', 'z'] as const) {
      const at = this.downAt[b];
      if (at !== undefined && !this.held[b] && now - at >= HOLD_MS) {
        this.held[b] = true;
        this.events.push(b === 'plus' ? InputEvent.LANE_RIGHT : b === 'minus' ? InputEvent.LANE_LEFT : InputEvent.Z_HOLD);
      }
    }
    const out = this.events;
    this.events = [];
    return out;
  }

  /** Buttons currently held on one pod (debug page). */
  pod(pod: number): ClickButtons {
    return { ...(this.pods[pod] ?? noButtons()) };
  }

  /** Names of the buttons currently pressed (for the start page test line). */
  pressedNames(): ClickButton[] {
    return CLICK_BUTTONS.filter((b) => this.pressed[b]);
  }
}
