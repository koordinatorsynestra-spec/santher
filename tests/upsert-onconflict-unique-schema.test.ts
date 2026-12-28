import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Guard (maintenance 29 Des 2026): every `.from('<table>') ... .upsert(..., { onConflict: 'a,b' })`
 * in app code needs a matching UNIQUE constraint / unique index in the repo schema, otherwise
 * PostgREST rejects the upsert with 42P10 (this broke "Tutup Buku" for monthly_snapshots).
 */

const ROOT = process.cwd();
const SCHEMA = readFileSync(join(ROOT, 'supabase/migrations/001_santer_schema.sql'), 'utf8');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

const norm = (cols: string) =>
  cols
    .split(',')
    .map((c) => c.trim().toLowerCase())
    .filter(Boolean)
    .join(',');

function collectUpsertTargets(): Array<{ file: string; table: string; cols: string }> {
  const found: Array<{ file: string; table: string; cols: string }> = [];
  for (const dir of ['app', 'lib', 'components']) {
    for (const file of walk(join(ROOT, dir))) {
      const src = readFileSync(file, 'utf8');
      const re = /onConflict:\s*'([^']+)'/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        const before = src.slice(0, m.index);
        const fromIdx = before.lastIndexOf(".from('");
        if (fromIdx < 0) continue;
        const table = before.slice(fromIdx + 7, before.indexOf("'", fromIdx + 7));
        found.push({ file: relative(ROOT, file), table, cols: norm(m[1]) });
      }
    }
  }
  return found;
}

function schemaUniqueSets(table: string): Set<string> {
  const sets = new Set<string>();
  const tableRe = new RegExp(
    `CREATE TABLE IF NOT EXISTS public\\.${table} \\(([\\s\\S]*?)\\n\\);`,
    'i'
  );
  const body = tableRe.exec(SCHEMA)?.[1] ?? '';
  for (const line of body.split('\n')) {
    const col = /^\s*([a-z_0-9]+)\s/i.exec(line)?.[1];
    if (col && /\b(PRIMARY KEY|UNIQUE)\b/i.test(line) && !/^\s*(UNIQUE|PRIMARY)/i.test(line)) {
      sets.add(col.toLowerCase());
    }
    const tableLevel = /^\s*(?:UNIQUE|PRIMARY KEY)\s*\(([^)]+)\)/i.exec(line);
    if (tableLevel) sets.add(norm(tableLevel[1]));
  }
  const idxRe = new RegExp(
    `CREATE UNIQUE INDEX[^;]*?ON public\\.${table}\\s*(?:USING \\w+\\s*)?\\(([^)]+)\\)([^;]*);`,
    'gi'
  );
  let m: RegExpExecArray | null;
  while ((m = idxRe.exec(SCHEMA))) {
    // Partial unique indexes (WHERE ...) cannot back a plain ON CONFLICT (cols) target.
    if (/\bWHERE\b/i.test(m[2])) continue;
    sets.add(norm(m[1]));
  }
  return sets;
}

describe('upsert onConflict targets are backed by unique constraints in the schema', () => {
  const targets = collectUpsertTargets();

  it('finds the composite upserts used by the app (sanity)', () => {
    expect(targets.some((t) => t.table === 'monthly_snapshots' && t.cols === 'period_key,studio_id')).toBe(true);
    expect(targets.some((t) => t.table === 'manifests' && t.cols === 'period_key,studio_id')).toBe(true);
  });

  it('monthly_snapshots has a unique index on (period_key, studio_id) for Tutup Buku', () => {
    expect(schemaUniqueSets('monthly_snapshots').has('period_key,studio_id')).toBe(true);
  });

  it('a table without a matching unique key is reported as missing', () => {
    // negative control: no unique key on (period_key, studio_id) for ff_items
    expect(schemaUniqueSets('ff_items').has('period_key,studio_id')).toBe(false);
  });

  it('every onConflict target in app/lib/components has a matching unique key', () => {
    const missing = targets
      .filter((t) => !schemaUniqueSets(t.table).has(t.cols))
      .map((t) => `${t.file}: ${t.table} onConflict '${t.cols}'`);
    expect(missing).toEqual([]);
  });
});
