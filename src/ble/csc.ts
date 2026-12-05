// Cycling Speed and Cadence (CSC) sensor: cadence from crank revolutions.

export const CSC_SERVICE = 0x1816;
export const CSC_MEASUREMENT = 0x2a5b;

export function createCscCadenceParser(): (view: DataView) => { cadenceRpm: number } | null {
  let previous: { revolutions: number; eventTime: number } | null = null;
  return (view) => {
    if (view.byteLength < 1) throw new RangeError('CSC Measurement data must contain at least 1 byte.');
    const flags = view.getUint8(0);
    let offset = 1;
    if (flags & 0x01) {
      if (view.byteLength < offset + 6) throw new RangeError('CSC wheel data is incomplete.');
      offset += 6;
    }
    if (!(flags & 0x02)) return null;
    if (view.byteLength < offset + 4) throw new RangeError('CSC crank data is incomplete.');

    const current = {
      revolutions: view.getUint16(offset, true),
      eventTime: view.getUint16(offset + 2, true),
    };
    const prior = previous;
    previous = current;
    if (!prior) return null;

    const revolutionDelta = (current.revolutions - prior.revolutions + 0x10000) % 0x10000;
    const eventDelta = (current.eventTime - prior.eventTime + 0x10000) % 0x10000;
    if (eventDelta === 0) return null;
    return { cadenceRpm: revolutionDelta * 60 * 1024 / eventDelta };
  };
}
