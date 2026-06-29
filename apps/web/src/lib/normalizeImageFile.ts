/** True when the browser likely cannot render this file in an `<img>` / canvas. */
export function isHeicLike(file: File): boolean {
  const type = file.type.toLowerCase();
  const name = file.name.toLowerCase();
  return (
    type === "image/heic" ||
    type === "image/heif" ||
    name.endsWith(".heic") ||
    name.endsWith(".heif")
  );
}

/**
 * Converts HEIC/HEIF to JPEG when the browser supports `createImageBitmap`.
 * Returns the original file for standard web image types.
 */
export async function normalizeImageFile(file: File): Promise<File> {
  if (!isHeicLike(file)) return file;

  if (typeof createImageBitmap !== "function") {
    throw new Error(
      "HEIC photos are not supported in this browser. Export as JPEG or PNG and try again.",
    );
  }

  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(
      "Could not read this photo. Try exporting as JPEG or PNG and upload again.",
    );
  });

  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not process photo.");

    ctx.drawImage(bitmap, 0, 0);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("Could not convert photo."))),
        "image/jpeg",
        0.92,
      );
    });

    const base = file.name.replace(/\.(heic|heif)$/i, "") || "photo";
    return new File([blob], `${base}.jpg`, { type: "image/jpeg" });
  } finally {
    bitmap.close();
  }
}
