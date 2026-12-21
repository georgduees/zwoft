// Browser side of sharing: turns rides and game pictures into files (PNG
// dashboard, square card, GIF and MP4 time-lapse) and hands them to the share sheet
// or downloads them. Shared by the game page and the ride page.

import { fitFileName, toFit } from '../record/fit';
import type { Ride } from '../record/ride';
import type { Shot } from '../record/store';
import { tcxFileName, toTcx } from '../record/tcx';
import { DASHBOARD_H, DASHBOARD_W, drawDashboard, type Frame } from './dashboard';
import { encodeGif } from './gif';
import { muxMp4, videoPlan, type Mp4Sample } from './mp4';
import { SHARE_SIZE, drawShareImage } from './share-image';

/** The game draws 128x128 pixels. */
export const GAME_PX = 128;

export function download(name: string, type: string, data: BlobPart): void {
  const link = document.createElement('a');
  link.download = name;
  link.href = URL.createObjectURL(new Blob([data], { type }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** format 0 = TCX, 1 = FIT */
export function exportRide(ride: Ride, format: number): void {
  if (format === 1) download(fitFileName(ride), 'application/vnd.ant.fit', toFit(ride) as Uint8Array<ArrayBuffer>);
  else download(tcxFileName(ride), 'application/vnd.garmin.tcx+xml', toTcx(ride));
}

/** File name stem for a ride: zwoft-2026-12-05-18-30 */
export const rideStem = (ride: Ride) => fitFileName(ride).replace(/\.fit$/, '');

/** Phones: the share sheet (Instagram, Strava, messengers…); else a download. */
export async function shareFile(blob: Blob, name: string, title = 'Zwoft ride'): Promise<void> {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return;
    } catch (error) {
      if ((error as Error).name === 'AbortError') return;
    }
  }
  download(name, blob.type, blob);
}

function canvasBlob(canvas: HTMLCanvasElement, type = 'image/png'): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), type));
}

function painter(w: number, h: number) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d canvas');
  const fill = (x: number, y: number, rw: number, rh: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, rw, rh);
  };
  return { canvas, fill };
}

/** 1080x1350 dashboard PNG, with a game picture as hero when given. */
export function dashboardBlob(ride: Ride, frame?: Frame): Promise<Blob> {
  const { canvas, fill } = painter(DASHBOARD_W, DASHBOARD_H);
  drawDashboard(fill, ride, { ftpW: ride.profile.ftpW, frame });
  return canvasBlob(canvas);
}

/** 1080x1080 square card PNG. */
export function cardBlob(ride: Ride): Promise<Blob> {
  const { canvas, fill } = painter(SHARE_SIZE, SHARE_SIZE);
  drawShareImage(fill, ride, { ftpW: ride.profile.ftpW ?? 250, title: ride.title || undefined });
  return canvasBlob(canvas);
}

/** The current game picture as PNG, `size` px square without smoothing (null before the game runs). */
export async function grabGame(size = GAME_PX, source = document.querySelector<HTMLCanvasElement>('#canvas')): Promise<Blob | null> {
  if (!source || !source.width) return null;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = false;
  // the player canvas is a multiple of 128; sample its pixel grid first
  if (size !== GAME_PX) {
    const native = await grabGame(GAME_PX, source);
    if (!native) return null;
    ctx.drawImage(await createImageBitmap(native), 0, 0, size, size);
  } else {
    ctx.drawImage(source, 0, 0, size, size);
  }
  return canvasBlob(c);
}

/** RGBA pixels of a stored picture. */
export async function frameOf(blob: Blob): Promise<Frame> {
  const bitmap = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = bitmap.width;
  c.height = bitmap.height;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('no 2d canvas');
  ctx.drawImage(bitmap, 0, 0);
  const { width, height, data } = ctx.getImageData(0, 0, c.width, c.height);
  return { width, height, data };
}

/** Animated GIF of the ride's pictures, 3x scaled (384 px), ~5 frames per second. */
export async function timelapseBlob(shots: Shot[]): Promise<Blob> {
  const frames = await Promise.all(shots.map((s) => frameOf(s.blob)));
  return new Blob([encodeGif(frames, 200, 3) as Uint8Array<ArrayBuffer>], { type: 'image/gif' });
}

/** The video time-lapse: square, 8x the game's pixels, 25 fps, at most 29 s (Strava keeps 30). */
export const VIDEO = { px: 1024, fps: 25, maxS: 29, keyEveryS: 1 };
/** H.264 profiles to try: high, main, baseline (level 4.0 fits 1024x1024 at 25 fps) */
const AVC = ['avc1.640028', 'avc1.4d4028', 'avc1.42e028'];

/** Whether this browser can encode the video time-lapse (WebCodecs H.264). */
export async function canMakeVideo(): Promise<boolean> {
  return (await videoConfig()) !== null;
}

async function videoConfig(): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined') return null;
  for (const codec of AVC) {
    const config: VideoEncoderConfig = { codec, width: VIDEO.px, height: VIDEO.px, bitrate: 4_000_000, framerate: VIDEO.fps, avc: { format: 'avc' } };
    try {
      if ((await VideoEncoder.isConfigSupported(config)).supported) return config;
    } catch { /* try the next profile */ }
  }
  return null;
}

/** MP4 time-lapse of the ride's pictures (H.264, for Strava, which takes no GIFs); null where the browser cannot encode. */
export async function timelapseVideo(shots: Shot[]): Promise<Blob | null> {
  const config = await videoConfig();
  if (!config || !shots.length) return null;
  const { every, repeat } = videoPlan(shots.length, VIDEO.fps, VIDEO.maxS);
  const kept = shots.filter((_, i) => i % every === 0 || i === shots.length - 1);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = VIDEO.px;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = false;
  const samples: Mp4Sample[] = [];
  let avcC: Uint8Array | null = null;
  let failed: unknown = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === 'key' });
      const d = meta?.decoderConfig?.description;
      if (d && !avcC) avcC = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() : new Uint8Array(d).slice();
    },
    error: (e) => { failed = e; },
  });
  encoder.configure(config);
  const frameUs = 1_000_000 / VIDEO.fps;
  let n = 0;
  for (const shot of kept) {
    const bitmap = await createImageBitmap(shot.blob);
    ctx.drawImage(bitmap, 0, 0, VIDEO.px, VIDEO.px);
    bitmap.close();
    for (let r = 0; r < repeat; r++) {
      const frame = new VideoFrame(canvas, { timestamp: n * frameUs, duration: frameUs });
      encoder.encode(frame, { keyFrame: n % (VIDEO.fps * VIDEO.keyEveryS) === 0 });
      frame.close();
      n++;
    }
    // keep the encoder's queue short
    while (encoder.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 5));
  }
  await encoder.flush();
  encoder.close();
  if (failed || !avcC || samples.length !== n) return null;
  const file = muxMp4({ width: VIDEO.px, height: VIDEO.px, avcC, timescale: VIDEO.fps * 1000, frameTicks: 1000 }, samples);
  return new Blob([file as Uint8Array<ArrayBuffer>], { type: 'video/mp4' });
}
