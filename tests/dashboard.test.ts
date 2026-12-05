import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE } from '../src/physics/ride';
import type { Ride } from '../src/record/ride';
import { DASHBOARD_H, DASHBOARD_W, drawDashboard } from '../src/share/dashboard';

const ride: Ride = {
  id: 'r', startedAt: Date.UTC(2026, 11, 5, 10), status: 'done', title: 'PIXEL PARK LOOP', profile: { ...DEFAULT_PROFILE },
  samples: Array.from({ length: 1500 }, (_, i) => ({
    t: Date.UTC(2026, 11, 5, 10) + i * 1000, powerW: 150 + (i % 300), cadenceRpm: 90, heartRate: 120 + (i % 40),
    speedKmh: 33, distanceM: i * 9, altitudeM: Math.sin(i / 100) * 20, gear: 12,
  })),
};

function render(frame?: { width: number; height: number; data: Uint8ClampedArray }) {
  const rects: [number, number, number, number, string][] = [];
  drawDashboard((x, y, w, h, c) => void rects.push([x, y, w, h, c]), ride, { frame });
  return rects;
}

describe('dashboard image', () => {
  it('stays inside the 1080x1350 image on the 5 px grid', () => {
    for (const [x, y, w, h] of render()) {
      expect(x % 5 + y % 5 + w % 5 + h % 5).toBe(0);
      expect(x >= 0 && y >= 0 && x + w <= DASHBOARD_W && y + h <= DASHBOARD_H).toBe(true);
    }
  });

  it('paints the game frame as the hero picture', () => {
    const data = new Uint8ClampedArray(128 * 128 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([0xff, 0x00, 0x4d, 255], i); // PICO-8 red
    const reds = render({ width: 128, height: 128, data }).filter((r) => r[4] === '#ff004d' && r[2] === 640);
    expect(reds).toHaveLength(128); // one run per row, 128 grid px wide
  });
});
