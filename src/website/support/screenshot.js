const inputTypes = new Set(['image/png','image/webp','image/jpeg']);

export async function prepareScreenshot(file, doc = document) {
  if (!inputTypes.has(file?.type) || !file.size || file.size > 10 * 1024 * 1024) throw new Error('invalid_image');
  const bitmap = await createImageBitmap(file);
  try {
    if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 50_000_000) throw new Error('invalid_image');
    const canvas = doc.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('invalid_image');
    let scale = Math.min(1,1600 / Math.max(bitmap.width,bitmap.height));
    for (let attempt = 0; attempt < 4; attempt++) {
      canvas.width = Math.max(1,Math.floor(bitmap.width * scale));
      canvas.height = Math.max(1,Math.floor(bitmap.height * scale));
      context.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const output = await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
      if (output?.size && output.size <= 2 * 1024 * 1024) return output;
      scale *= 0.7;
    }
    throw new Error('image_too_large');
  } finally { bitmap.close(); }
}
