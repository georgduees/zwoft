// Room codes: 5-6 characters without look-alikes (no 0/O, 1/I/L).

export const ROOM_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Reads a room code from a URL hash such as "#k7f2q"; null if there is none. */
export function parseRoomCode(hash: string): string | null {
  const code = hash.replace(/^#/, '').trim().toUpperCase();
  if (code.length < 5 || code.length > 6) return null;
  return [...code].every((c) => ROOM_ALPHABET.includes(c)) ? code : null;
}

export function createRoomCode(length = 5, random: () => number = Math.random): string {
  return Array.from({ length }, () => ROOM_ALPHABET[Math.floor(random() * ROOM_ALPHABET.length)]).join('');
}
