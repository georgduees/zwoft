import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// The deploy runs server/*.mjs without node_modules (deploy/zwoft-deploy.sh):
// the server may only import node built-ins and those files.
describe('server modules', () => {
  it('import only node built-ins and each other (what the deploy copies)', () => {
    const root = new URL('../server/', import.meta.url).pathname;
    const files = [...fs.readdirSync(root).filter((f) => f.endsWith('.mjs')), ...fs.readdirSync(path.join(root, 'rules')).map((f) => `rules/${f}`)];
    for (const f of files) {
      const src = fs.readFileSync(path.join(root, f), 'utf8');
      for (const [, spec] of src.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+'([^']+)'/gm)) {
        if (spec!.startsWith('node:')) continue;
        const target = path.normalize(path.join(root, path.dirname(f), spec!));
        expect(target.startsWith(root), `${f} imports ${spec}`).toBe(true);
        expect(fs.existsSync(target), `${f} imports ${spec}`).toBe(true);
        expect(/^(rules\/)?[^/]+\.mjs$/.test(path.relative(root, target)), `${f} imports ${spec}`).toBe(true);
      }
    }
  });
});
