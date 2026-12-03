import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { PHOTO, SITE_URL, person } from "@/content/profile";

// Link-preview card (Open Graph and X), generated from the profile at build time.
// Colours match the light scheme in globals.css.
export const alt = person.seoTitle;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const photoType = extname(PHOTO.src).toLowerCase() === ".png" ? "image/png" : "image/jpeg";
const photoData = await readFile(join(process.cwd(), "public", PHOTO.src), "base64");
const photoSrc = `data:${photoType};base64,${photoData}`;

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", background: "#f5f6fb", color: "#161a2b" }}>
        <img src={photoSrc} width={630} height={630} alt="" style={{ objectFit: "cover" }} />
        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", padding: "0 60px" }}>
          <div style={{ fontSize: 26, color: "#4f46e5" }}>{new URL(SITE_URL).host}</div>
          <div style={{ fontSize: 72, fontWeight: 700, marginTop: 14, lineHeight: 1.05 }}>{person.name}</div>
          <div style={{ width: 72, height: 8, background: "#4f46e5", margin: "28px 0", borderRadius: 4 }} />
          <div style={{ fontSize: 32, lineHeight: 1.35, color: "#5b6178" }}>{person.title}</div>
        </div>
      </div>
    ),
    size,
  );
}
