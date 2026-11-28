import fs from "node:fs";
import path from "node:path";
import { Font } from "@react-pdf/renderer";

export const PDF_FONT_FAMILIES = {
  SANS: "NotoSans",
  DEVANAGARI: "NotoSansDevanagari",
  KANNADA: "NotoSansKannada",
  FALLBACK: "Helvetica",
} as const;

let fontsRegistered = false;

function resolveLocalFontPath(filename: string): string | null {
  const candidates = [
    path.resolve(__dirname, filename),
    path.resolve(process.cwd(), "backend/src/lib/pdf/fonts", filename),
    path.resolve(process.cwd(), "src/lib/pdf/fonts", filename),
    path.resolve(process.cwd(), "../backend/src/lib/pdf/fonts", filename),
  ];

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore inaccessible candidate paths
    }
  }
  return null;
}

/**
 * Registers local Noto Sans, local Noto Sans Devanagari, and Noto Sans Kannada fonts for @react-pdf/renderer.
 * Devanagari and core Sans fonts resolve from bundled local .ttf files (zero Helvetica fallback for Hindi text).
 */
export function registerPdfFonts(): boolean {
  if (fontsRegistered) {
    return true;
  }

  try {
    const sansRegular =
      resolveLocalFontPath("NotoSans-Regular.ttf") ??
      "https://cdn.jsdelivr.net/gh/googlefonts/noto-fonts@main/hinted/ttf/NotoSans/NotoSans-Regular.ttf";
    const sansBold =
      resolveLocalFontPath("NotoSans-Bold.ttf") ??
      "https://cdn.jsdelivr.net/gh/googlefonts/noto-fonts@main/hinted/ttf/NotoSans/NotoSans-Bold.ttf";

    Font.register({
      family: PDF_FONT_FAMILIES.SANS,
      fonts: [
        { src: sansRegular, fontWeight: "normal" },
        { src: sansBold, fontWeight: "bold" },
      ],
    });

    const devRegular = resolveLocalFontPath("NotoSansDevanagari-Regular.ttf");
    const devBold = resolveLocalFontPath("NotoSansDevanagari-Bold.ttf");
    if (devRegular && devBold) {
      Font.register({
        family: PDF_FONT_FAMILIES.DEVANAGARI,
        fonts: [
          { src: devRegular, fontWeight: "normal" },
          { src: devBold, fontWeight: "bold" },
        ],
      });
    } else {
      Font.register({
        family: PDF_FONT_FAMILIES.DEVANAGARI,
        fonts: [
          {
            src: "https://cdn.jsdelivr.net/gh/googlefonts/noto-fonts@main/hinted/ttf/NotoSansDevanagari/NotoSansDevanagari-Regular.ttf",
            fontWeight: "normal",
          },
          {
            src: "https://cdn.jsdelivr.net/gh/googlefonts/noto-fonts@main/hinted/ttf/NotoSansDevanagari/NotoSansDevanagari-Bold.ttf",
            fontWeight: "bold",
          },
        ],
      });
    }

    Font.register({
      family: PDF_FONT_FAMILIES.KANNADA,
      fonts: [
        {
          src: "https://cdn.jsdelivr.net/gh/googlefonts/noto-fonts@main/hinted/ttf/NotoSansKannada/NotoSansKannada-Regular.ttf",
          fontWeight: "normal",
        },
        {
          src: "https://cdn.jsdelivr.net/gh/googlefonts/noto-fonts@main/hinted/ttf/NotoSansKannada/NotoSansKannada-Bold.ttf",
          fontWeight: "bold",
        },
      ],
    });

    fontsRegistered = true;
    return true;
  } catch {
    return false;
  }
}

// Attempt registration at module load without ever throwing
registerPdfFonts();
