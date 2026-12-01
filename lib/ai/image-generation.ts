export const MAX_IMAGE_PROMPT_LENGTH = 1_000;

export function generatedImageExtension(mediaType: string) {
  switch (mediaType) {
    case "image/jpeg": return "jpg";
    case "image/png": return "png";
    case "image/webp": return "webp";
  }
}
