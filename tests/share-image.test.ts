import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE } from '../src/physics/ride';
import type { Ride } from '../src/record/ride';
import { drawText, textWidth } from '../src/share/pixel-font';
import { SHARE_SIZE, ZONE_COLORS, drawShareImage, zoneOf } from '../src/share/share-image';

const ride: Ride = {
  id: 'r', startedAt: Date.UTC(2026, 11, 5, 18), status: 'done', profile: DEFAULT_PROFILE,
  samples: Array.from({ length: 600 }, (_, i) => ({
    t: Date.UTC(2026, 11, 5, 18) + i * 1000, powerW: i < 300 ? 150 : 330, cadenceRpm: 90, heartRate: 120 + i / 10,
    speedKmh: 33, distanceM: i * 9, altitudeM: i / 10, gear: 12,
  })),
};

describe('share image', () => {
  it('maps power to the cart zones', () => {
    expect(zoneOf(0.5)).toBe(0);
    expect(zoneOf(0.8)).toBe(2);
    expect(zoneOf(1.0)).toBe(3);
    expect(zoneOf(1.5)).toBe(5);
  });

  it('draws inside 1080x1080 with zone-coloured power bars and the heart-rate line', () => {
    const rects: [number, number, number, number, string][] = [];
    drawShareImage((x, y, w, h, c) => rects.push([x, y, w, h, c]), ride, { ftpW: 250 });
    for (const [x, y, w, h] of rects) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x + w).toBeLessThanOrEqual(SHARE_SIZE);
      expect(y + h).toBeLessThanOrEqual(SHARE_SIZE);
    }
    const colors = new Set(rects.map((r) => r[4]));
    expect(colors.has(ZONE_COLORS[1]!)).toBe(true); // 150 W of 250 W FTP = 60 %
    expect(colors.has(ZONE_COLORS[5]!)).toBe(true); // 330 W = 132 %
    expect(rects.filter((r) => r[4] === '#ff004d').length).toBeGreaterThan(100);
  });

  it('pixel font measures and draws text', () => {
    expect(textWidth('ZWOFT', 2)).toBe((5 * 4 - 1) * 2);
    const px: number[][] = [];
    drawText((x, y) => px.push([x, y]), '1', 0, 0, 1, '#fff');
    expect(px).toHaveLength(8);
  });
});
