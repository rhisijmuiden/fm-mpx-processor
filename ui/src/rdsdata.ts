// RDS programme types (Europe, IEC 62106). Names are the same in EN and NL receivers.
export const PTY_RDS = [
  "None", "News", "Current affairs", "Information", "Sport", "Education", "Drama", "Culture",
  "Science", "Varied", "Pop music", "Rock music", "Easy listening", "Light classical", "Serious classical", "Other music",
  "Weather", "Finance", "Children's programmes", "Social affairs", "Religion", "Phone-in", "Travel", "Leisure",
  "Jazz music", "Country music", "National music", "Oldies music", "Folk music", "Documentary", "Alarm test", "Alarm",
];

/** Same page split as the engine (rds/encoder.rs `scroll_frames`), for the preview. */
export function scrollFrames(text: string, mode: "word" | "char"): string[] {
  const t = text.split(/\s+/).filter(Boolean).join(" ");
  const chars = [...t];
  if (!chars.length) return [];
  const center = (s: string) => " ".repeat(Math.floor((8 - Math.min([...s].length, 8)) / 2)) + s;
  const pad = (s: string) => [...s].slice(0, 8).join("").padEnd(8, " ");
  if (chars.length <= 8) return [pad(center(t))];
  if (mode === "char") {
    const p = [...Array(8).fill(" "), ...chars, ...Array(8).fill(" ")];
    const out: string[] = [];
    for (let i = 1; i <= chars.length + 7; i++) out.push(p.slice(i, i + 8).join(""));
    return out;
  }
  const pages: string[] = [];
  let line = "";
  for (const word of t.split(" ")) {
    const w = [...word];
    if (w.length > 8) {
      if (line) { pages.push(line); line = ""; }
      for (let i = 0; i < w.length; i += 8) pages.push(w.slice(i, i + 8).join(""));
      continue;
    }
    if ([...line].length + (line ? 1 : 0) + w.length > 8) { pages.push(line); line = ""; }
    line = line ? `${line} ${word}` : word;
  }
  if (line) pages.push(line);
  return pages.map((p) => pad(center(p)));
}

/** UTF-8 byte length (the Long PS limit is 32 bytes). */
export const utf8Len = (s: string) => new TextEncoder().encode(s).length;

/** Cut to at most `max` UTF-8 bytes without splitting a character. */
export function cutUtf8(s: string, max: number): string {
  let out = "";
  for (const c of s) {
    if (utf8Len(out + c) > max) break;
    out += c;
  }
  return out;
}
