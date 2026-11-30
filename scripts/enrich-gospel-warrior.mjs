#!/usr/bin/env node
/**
 * Enrich the Gospel Warrior archive in place:
 *   - derive postedOn from a relative "postedAgo" stamp ("41m", "2h", "3 days")
 *     when a public capture carried no absolute date
 *   - download the Facebook photo poster for every study that has a public
 *     photo id but no poster yet, normalising to WebP in content/posters/
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agoToDate, readArchive, writeArchive } from "./gospel-warrior-data.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "content", "gospel-warrior.json");
const POSTERS = path.join(ROOT, "content", "posters");
const SNAPSHOTS = path.join(ROOT, ".sources", "facebook", "snapshots");

function photoIdOf(post) {
  if (post.photoId && /^\d+$/.test(post.photoId)) return post.photoId;
  try { return new URL(post.source).searchParams.get("fbid"); } catch { return null; }
}

const AUTHOR = "John Domino Sanchez Asis";
const textKey = (text) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * Harvest signed CDN image URLs from saved captures. Timeline segments carry
 * the post image next to the post text, so map both the photo id and the
 * normalised text prefix of the segment to the image URL.
 */
async function imageIndex() {
  const byPhotoId = new Map();
  const byText = new Map();
  const files = [];
  try { files.push(...(await readdir(SNAPSHOTS)).filter((f) => /\.md$/i.test(f)).map((f) => path.join(SNAPSHOTS, f))); } catch { /* no snapshots */ }
  for (const extra of [".sources/facebook/raw.md", ".sources/facebook/refresh.md"]) {
    const p = path.join(ROOT, extra);
    if (existsSync(p)) files.push(p);
  }
  for (const file of files) {
    let text;
    try { text = await readFile(file, "utf8"); } catch { continue; }
    for (const url of text.matchAll(/https:\/\/[^\s)"']*(?:fbcdn\.net|fbsbx\.com)[^\s)"']*/g)) {
      const u = url[0];
      const id = u.match(/media_id=(\d+)/)?.[1] || u.match(/_(\d{10,})_/)?.[1];
      if (id && !byPhotoId.has(id)) byPhotoId.set(id, u);
    }
    for (const seg of text.split(new RegExp(`^${AUTHOR}\\s*$`, "m")).slice(1)) {
      const img = seg.match(/https:\/\/[^\s)"']*(?:fbcdn\.net|fbsbx\.com)[^\s)"']*/);
      if (!img) continue;
      const clean = seg.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[(https?:\/\/[^\]]+)\]\(https?:\/\/[^)]+\)/g, "$1");
      const body = clean.split("\n").map((l) => l.trim()).filter(Boolean)
        .filter((l) => !/^\d+\s*(?:m|h|d|w|mins?|hrs?|hours?|days?|weeks?)$/i.test(l) && !/^[\d,]+(?:\.\d+)?[KM]?$/i.test(l))
        .join(" ");
      const key = textKey(body);
      if (!byText.has(key.slice(0, 160))) byText.set(key.slice(0, 160), img[0]);
      if (!byText.has(key)) byText.set(key, img[0]);
    }
  }
  return { byPhotoId, byText };
}

async function fetchImageAt(url) {
  const link = new URL(url);
  if (link.protocol !== "https:" || !/(?:^|\.)(?:fbcdn\.net|fbsbx\.com)$/.test(link.hostname)) return null;
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) return null;
  const type = (res.headers.get("content-type") || "").toLowerCase();
  if (!type.startsWith("image/")) return null; // login-gated HTML page, not a poster
  return { bytes: Buffer.from(await res.arrayBuffer()), type };
}

// The text capture can omit a photo that the public HTML embed still serves.
// Only take the image inside the post's photo link (never its author avatar).
async function embeddedPoster(post, photoId) {
  const permalink = /^https:\/\/www\.facebook\.com\/iamGospelWarrior\/posts\/[\w:-]+\/?$/.test(post.source);
  if (!photoId && !permalink) return null;
  const source = photoId ? `https://www.facebook.com/photo.php?fbid=${photoId}&set=pb.100000032478992.-2207520000&type=3` : post.source;
  const response = await fetch(`https://www.facebook.com/plugins/post.php?href=${encodeURIComponent(source)}&show_text=true`, { signal: AbortSignal.timeout(12_000) });
  if (!response.ok) return null;
  const html = await response.text();
  const images = new Map();
  for (const match of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>\s*<img\b[^>]*\bsrc="([^"]+)"/gi)) {
    const photo = new URL(match[1].replaceAll("&amp;", "&"), "https://www.facebook.com");
    const id = photo.searchParams.get("fbid");
    if (!/^(?:web|www)\.facebook\.com$/.test(photo.hostname) || !/^\/photo(?:\.php|\/?)$/.test(photo.pathname) || !/^\d+$/.test(id || "")) continue;
    if (!photoId || id === photoId) images.set(id, match[2].replaceAll("&amp;", "&"));
  }
  if (images.size !== 1) return null;
  return fetchImageAt(images.values().next().value);
}

async function fetchImage(post, index) {
  const photoId = photoIdOf(post);
  const key = post.paragraphs ? textKey(post.paragraphs.join(" ")) : "";
  const candidates = [
    key && index.byText.get(key.slice(0, 160)),
    key && index.byText.get(key),
    photoId && index.byPhotoId.get(photoId),
    photoId && `https://lookaside.fbsbx.com/lookaside/crawler/media/?media_id=${photoId}`,
  ].filter(Boolean);
  for (const url of candidates) {
    const img = await fetchImageAt(url).catch(() => null);
    if (img) return img;
  }
  return embeddedPoster(post, photoId);
}

let hasCwebp = true;
try { execFileSync("cwebp", ["-version"], { stdio: "ignore" }); } catch { hasCwebp = false; }

async function savePoster(name, img) {
  const dest = path.join(POSTERS, `archive-${name}.webp`);
  if (img.type.includes("webp") || !hasCwebp) {
    await writeFile(dest, img.bytes); // browsers sniff the real format when cwebp is unavailable
  } else {
    const tmp = `${dest}.src`;
    await writeFile(tmp, img.bytes);
    try { execFileSync("cwebp", ["-quiet", "-q", "82", tmp, "-o", dest]); }
    finally { await rm(tmp, { force: true }); }
  }
  return `content/posters/archive-${name}.webp`;
}

const archive = await readArchive(OUT);
await mkdir(POSTERS, { recursive: true });
const now = new Date();

let dated = 0;
for (const post of archive.posts) {
  if (post.postedOn) continue;
  const anchor = post.firstSeenOn ? new Date(`${post.firstSeenOn}T12:00:00Z`) : now;
  const derived = agoToDate(post.postedAgo, anchor) || post.firstSeenOn;
  if (derived) { post.postedOn = derived; dated++; }
}

const todo = archive.posts.filter((p) => !p.poster && (photoIdOf(p) || p.paragraphs?.length));
const index = await imageIndex();
let cursor = 0, posters = 0;
const missing = [];
async function worker() {
  while (cursor < todo.length) {
    const post = todo[cursor++];
    const photoId = photoIdOf(post);
    const name = photoId || post.id.replace(/^fb-/, "");
    const rel = `content/posters/archive-${name}.webp`;
    if (existsSync(path.join(ROOT, rel))) { post.poster = rel; posters++; continue; }
    const img = await fetchImage(post, index).catch(() => null);
    if (!img) { missing.push(name); continue; }
    post.poster = await savePoster(name, img);
    posters++;
  }
}
await Promise.all(Array.from({ length: 4 }, () => worker()));

if (dated || posters) await writeArchive(OUT, archive);
console.log(`Dated ${dated} previously undated studies; attached ${posters} posters; ${missing.length} studies have no available source poster.`);
