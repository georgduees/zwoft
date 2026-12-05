/** Moving average over the last `size` samples. */
export function createSmoother(size: number) {
  const buf: number[] = [];
  return {
    push(v: number): number {
      buf.push(v);
      if (buf.length > size) buf.shift();
      return buf.reduce((a, b) => a + b, 0) / buf.length;
    },
    reset(): void {
      buf.length = 0;
    },
  };
}
