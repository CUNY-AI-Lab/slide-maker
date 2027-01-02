// Images are prepared in this browser before they are stored: made no larger than a slide needs, and
// re-encoded, which also drops the place and camera details phones write into photographs.
import type { Asset } from "../../shared/types";
import { api } from "./api";

const MAX_SIDE = 2400;
const encode = (canvas: HTMLCanvasElement, type: string, q?: number) => new Promise<Blob | null>((done) => canvas.toBlob(done, type, q));

export async function storeImage(deckId: string, blob: Blob, name: string, extra: { alt?: string; from?: string; crop?: { l: number; t: number; r: number; b: number } | null } = {}): Promise<Asset> {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => { throw new Error(`${name} could not be opened as an image. Use PNG, JPEG, GIF or WebP.`); });
    const crop = extra.crop ?? { l: 0, t: 0, r: 0, b: 0 };
    const sw = Math.max(1, image.naturalWidth * (1 - crop.l - crop.r));
    const sh = Math.max(1, image.naturalHeight * (1 - crop.t - crop.b));
    const k = Math.min(1, MAX_SIDE / Math.max(sw, sh));
    const width = Math.max(1, Math.round(sw * k));
    const height = Math.max(1, Math.round(sh * k));
    const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
    let body: Blob = blob;
    // A GIF may move, so it is kept whole.
    if (!(head[0] === 0x47 && head[1] === 0x49) || extra.crop) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
      ctx.drawImage(image, image.naturalWidth * crop.l, image.naturalHeight * crop.t, sw, sh, 0, 0, width, height);
      const jpeg = head[0] === 0xff && head[1] === 0xd8;
      let out = await encode(canvas, jpeg ? "image/jpeg" : "image/png", 0.9);
      if (out && !jpeg && out.size > 3_000_000) out = (await encode(canvas, "image/webp", 0.9)) ?? out;
      if (out) body = out;
    }
    const { id, type } = await (await api.raw("POST", `/decks/${deckId}/assets`, { body, headers: { "content-type": "application/octet-stream" } })).json() as { id: string; type: string };
    return { id, type, name: name.slice(0, 200), width, height, alt: (extra.alt ?? "").slice(0, 900), ...(extra.from ? { from: extra.from.slice(0, 200) } : {}) };
  } finally {
    URL.revokeObjectURL(url);
  }
}
