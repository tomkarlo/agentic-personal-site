import { ImageResponse } from "next/og";
import { initials } from "@/lib/initials";

// Browser-tab icon, generated from the person's initials. Colour matches --accent in globals.css.
export const size = { width: 64, height: 64 };
export const contentType = "image/png";

export default function Icon() {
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
          borderRadius: 14,
          fontSize: 30,
          fontWeight: 700,
        }}
      >
        {initials}
      </div>
    ),
    size,
  );
}
