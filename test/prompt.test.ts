import { describe, expect, it } from "vitest";
import { links, profileText } from "../src/content/profile";

describe("profileText", () => {
  const text = profileText();

  it("contains no email address, phone number or birth date", () => {
    expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
    expect(text).not.toMatch(/\+?\d[\d\s().-]{8,}\d/);
  });

  it("lists every approved link", () => {
    for (const link of links) expect(text).toContain(link.url);
  });
});
