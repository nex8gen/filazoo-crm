import "server-only";

import { WebsiteImageError } from "@/lib/data/website-images";
import { maxWebsiteImageUploadBytes, websiteImageUploadTypes } from "@/lib/website-image";

const maxFormBytes = maxWebsiteImageUploadBytes + 64 * 1024;

export async function readWebsiteImageForm(request: Request, missingFormMessage: string) {
  const contentType = request.headers.get("content-type");
  if (!contentType?.toLowerCase().startsWith("multipart/form-data;") || !request.body) {
    throw new WebsiteImageError(missingFormMessage, 400);
  }
  if (Number(request.headers.get("content-length")) > maxFormBytes) {
    throw new WebsiteImageError("Choose an image up to 4 MB.", 413);
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxFormBytes) {
        void reader.cancel().catch(() => undefined);
        throw new WebsiteImageError("Choose an image up to 4 MB.", 413);
      }
      chunks.push(value);
    }
    return await new Response(Buffer.concat(chunks, size), { headers: { "Content-Type": contentType } }).formData();
  } catch (cause) {
    if (cause instanceof WebsiteImageError) throw cause;
    throw new WebsiteImageError("Unable to read this image request.", 400);
  } finally {
    reader.releaseLock();
  }
}

export async function readWebsiteImageFile(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File) || !file.size || !websiteImageUploadTypes.some(type => type === file.type)) {
    throw new WebsiteImageError("Choose a JPG, PNG, WebP, GIF, or AVIF image.", 400);
  }
  if (file.size > maxWebsiteImageUploadBytes) {
    throw new WebsiteImageError("Choose an image up to 4 MB.", 413);
  }
  return new Uint8Array(await file.arrayBuffer());
}
