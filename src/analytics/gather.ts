// pCRM analytics — сбор записей из кеша метаданных Obsidian
// Приватность: читаются ТОЛЬКО frontmatter и имена файлов.
import { TFile, MetadataCache, Vault } from "obsidian";
import { ConsultRecord, recordFromFrontmatter } from "./collect";

export interface GatherCtx { vault: Vault; metadata: MetadataCache; consultDir: string; }

function inConsultFolder(path: string, dir: string): boolean {
  const norm = path.replace(/\\/g, "/").toLowerCase();
  const d = dir.replace(/\\/g, "/").toLowerCase().replace(/\/+$/, "");
  return norm.startsWith(d + "/");
}

export function gatherConsultations(ctx: GatherCtx): ConsultRecord[] {
  const out: ConsultRecord[] = [];
  for (const f of ctx.vault.getMarkdownFiles()) {
    if (!inConsultFolder(f.path, ctx.consultDir)) continue;
    const cache = ctx.metadata.getFileCache(f);
    const fm: Record<string, unknown> = {};
    if (cache && cache.frontmatter) {
      for (const k of Object.keys(cache.frontmatter)) fm[k] = cache.frontmatter[k];
    }
    out.push(recordFromFrontmatter(f.name, fm));
  }
  return out;
}

export function reflectionByMonth(files: TFile[], reflectDir: string, months: string[]): Map<string, number> {
  const out = new Map<string, number>(months.map(m => [m, 0]));
  const prefix = reflectDir.replace(/\\/g, "/").toLowerCase().replace(/\/+$/, "") + "/";
  for (const f of files) {
    const p = f.path.replace(/\\/g, "/").toLowerCase();
    if (!p.startsWith(prefix)) continue;
    const m = /(\d{4})-(\d{2})/.exec(f.name);
    if (m) {
      const key = `${m[1]}-${m[2]}`;
      if (out.has(key)) out.set(key, (out.get(key) ?? 0) + 1);
    }
  }
  return out;
}
