import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { CARD_GRID, cardClock, cardTitle, decodeRideCard, drawRideCard, encodeRideCard, type RideCard } from '../server/ride-card.mjs';
import { encodePng, paintPng } from '../server/png.mjs';
import { buckets, rideCard } from '../src/share/ride-link';
import type { Ride } from '../src/record/ride';

const ride = (): Ride => ({
  id: 'r1', startedAt: Date.UTC(2026, 11, 6, 18, 30), status: 'done', title: 'Pixel Park Loop (ä)',
  profile: { riderKg: 75, heightCm: 178, bikeKg: 8, ftpW: 250 } as Ride['profile'],
  samples: Array.from({ length: 3600 }, (_, i) => ({
    t: i * 1000, powerW: 180 + (i % 600 < 60 ? 150 : 0), cadenceRpm: 88, heartRate: 140 + (i % 10),
    speedKmh: 32, distanceM: i * 9, altitudeM: 50 + 30 * Math.sin(i / 500), gear: 12,
  })),
});

describe('ride links', () => {
  it('pack a ride into a short link and back', () => {
    const card = rideCard(ride());
    const data = encodeRideCard(card);
    expect(data).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(data.length).toBeLessThan(300);
    const back = decodeRideCard(data) as RideCard;
    expect(back).toMatchObject({ startedAt: card.startedAt, durationS: 3600, distanceM: card.distanceM, avgW: card.avgW, ftpW: 250, title: 'PIXEL PARK LOOP' });
    expect(back.power).toHaveLength(48);
    back.power.forEach((w, i) => expect(Math.abs(w - card.power[i]!)).toBeLessThan(card.maxW / 255 + 1));
    expect(back.hr[0]).toBeGreaterThan(130);
  });

  it('refuse what is not a ride link', () => {
    expect(decodeRideCard('x')).toBeNull();
    expect(decodeRideCard('A'.repeat(60))).toBeNull();
    expect(decodeRideCard(`${encodeRideCard(rideCard(ride()))}AA`)).toBeNull();
    expect(decodeRideCard('<script>alert(1)</script>aaaaaaaaaaaaaaaaaaaaaaaaaa')).toBeNull();
  });

  it('keep titles to what the pixel font draws', () => {
    expect(cardTitle('Crit – Circuit!')).toBe('CRIT CIRCUIT');
    expect(cardClock(2710)).toBe('45:10');
    expect(cardClock(5530)).toBe('1H32M');
    expect(buckets([1, 2, 3, 4], 2)).toEqual([1.5, 3.5]);
  });

  it('draw inside the grid', () => {
    let outside = 0;
    drawRideCard((x, y, w, h) => { if (x < 0 || y < 0 || x + w > CARD_GRID.w || y + h > CARD_GRID.h) outside++; }, rideCard(ride()));
    expect(outside).toBe(0);
  });

  it('become a 1200x630 PNG', () => {
    const png = paintPng(CARD_GRID.w, CARD_GRID.h, CARD_GRID.px, (fill) => drawRideCard(fill, rideCard(ride())));
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
    const tiny = encodePng(1, 1, new Uint8Array([255, 0, 77]));
    const idat = tiny.indexOf('IDAT');
    const raw = zlib.inflateSync(tiny.subarray(idat + 4, tiny.length - 16));
    expect([...raw]).toEqual([0, 255, 0, 77]);
    // a row like the one above is sent as "the same" (filter 2)
    const two = encodePng(1, 2, new Uint8Array([255, 0, 77, 255, 0, 77]));
    expect([...zlib.inflateSync(two.subarray(two.indexOf('IDAT') + 4, two.length - 16))]).toEqual([0, 255, 0, 77, 2, 0, 0, 0]);
  });
});
