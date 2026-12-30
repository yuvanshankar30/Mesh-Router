import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Without their names here, our own text sizes count as colours, and a text colour removes them.
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ["page-title", "row-title", "row-detail"] } },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
