// The list of this build's own files (scripts and styles), for the service worker to save
// while the tablet is online (2026-12-01). Before this, a screen was saved only after it had
// been opened once, so with no signal every screen not opened since the last update crashed.
// No store data here: only file names that any visitor's browser already asks for.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

let saved: { version: string; files: string[] } | null = null;

async function walk(dir: string, base: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(full, `${base}/${e.name}`)));
    else if (/\.(js|css|woff2?)$/.test(e.name)) out.push(`${base}/${e.name}`);
  }
  return out;
}

export async function GET() {
  if (!saved) {
    try {
      const root = path.join(process.cwd(), ".next");
      const version = (await readFile(path.join(root, "BUILD_ID"), "utf8")).trim();
      saved = { version, files: (await walk(path.join(root, "static"), "/_next/static")).sort() };
    } catch {
      // Development, or a host that keeps the build elsewhere: nothing to save ahead, screens are saved as they open.
      return NextResponse.json({ version: "", files: [] }, { headers: { "Cache-Control": "no-store" } });
    }
  }
  return NextResponse.json(saved, { headers: { "Cache-Control": "no-store" } });
}
