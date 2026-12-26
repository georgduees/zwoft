// PICO-8 opens its own menu (with RESET CART, which throws the ride away) once
// pause is held for half a second, whatever the cart does against it. The
// carts use Enter/P for their own pause, so the player only ever sees a tap:
// after TAP_MS the key counts as released until it really is.

export const TAP_MS = 200;
/** the pause bit of pico8_buttons (gamepad start, the touch menu button) */
export const PAUSE_BIT = 0x40;
/** a masked button that stays away this long was let go (touch writes the bit only when the finger moves) */
const RELEASED_MS = 500;

const PAUSE_KEYS = new Set(['Enter', 'KeyP']);
/** The page's own fields and buttons (the player's hidden textarea, which takes the game's keys, is none). */
const onPage = (target: EventTarget | null) => {
  const el = target as Partial<Element> | null;
  return el?.id !== 'codo_textarea' && /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(el?.tagName ?? '');
};

/** Cuts held pause keys short. `win` hears the keys first, the player listens on `doc`. */
export function tapPauseKeys(win: EventTarget, doc: EventTarget): void {
  const held = new Map<string, ReturnType<typeof setTimeout>>();
  win.addEventListener('keydown', (event) => {
    const e = event as KeyboardEvent;
    if (!PAUSE_KEYS.has(e.code) || onPage(e.target)) return;
    if (held.has(e.code)) {
      // key repeat
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }
    const { key, code, keyCode, which } = e;
    held.set(code, setTimeout(() => {
      const up = new Event('keyup', { bubbles: true, cancelable: true });
      for (const [name, value] of Object.entries({ key, code, keyCode, which })) Object.defineProperty(up, name, { value });
      doc.dispatchEvent(up);
    }, TAP_MS));
  }, true);
  const release = (code: string) => {
    clearTimeout(held.get(code));
    held.delete(code);
  };
  // (our own keyup is not trusted: the key is still down)
  win.addEventListener('keyup', (event) => { if (event.isTrusted) release((event as KeyboardEvent).code); }, true);
  win.addEventListener('blur', () => { for (const code of [...held.keys()]) release(code); });
}

/** The same for buttons: call every frame after the player wrote them. */
export class PauseButtonTap {
  private since: (number | null)[] = [];
  private seen: number[] = [];

  apply(buttons: number[], now: number): void {
    for (let i = 0; i < buttons.length; i++) {
      const since = this.since[i] ?? null;
      if (!((buttons[i] ?? 0) & PAUSE_BIT)) {
        if (since !== null && (now - since < TAP_MS || now - (this.seen[i] ?? 0) > RELEASED_MS)) this.since[i] = null;
        continue;
      }
      this.seen[i] = now;
      if (since === null) this.since[i] = now;
      else if (now - since >= TAP_MS) buttons[i] = (buttons[i] ?? 0) & ~PAUSE_BIT;
    }
  }
}
