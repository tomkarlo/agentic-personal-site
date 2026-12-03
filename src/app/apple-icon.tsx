import { ImageResponse } from "next/og";
import { initials } from "@/lib/initials";

// Home-screen icon for iOS, generated from the person's initials. Colour matches --accent in globals.css.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#4f46e5",
          color: "#ffffff",
          borderRadius: 0,
          fontSize: 84,
          fontWeight: 700,
        }}
      >
        {initials}
      </div>
    ),
    size,
  );
}
