export async function workspaceLogoForPdf(logoDataUrl?: string | null) {
  const base64 = logoDataUrl?.match(/^data:image\/webp;base64,([A-Za-z0-9+/=]+)$/)?.[1];
  if (!base64) return null;
  // The workspace stores WebP, while React PDF embeds PNG and JPEG.
  const sharp = (await import("sharp")).default;
  const data = await sharp(Buffer.from(base64, "base64"), { limitInputPixels: 256 * 256 }).png().toBuffer();
  return { data, format: "png" as const };
}
