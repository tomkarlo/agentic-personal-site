import { person } from "../content/profile";

/** "Alex Example" -> "AE". Used by the generated icon. */
export const initials = person.name
  .split(/\s+/)
  .filter(Boolean)
  .map((word) => word[0]!.toUpperCase())
  .slice(0, 2)
  .join("");
