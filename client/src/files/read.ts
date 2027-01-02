// Reads what a person drops in, all in this browser: words become sources, pictures go to the deck's tray.
import JSZip from "jszip";

export interface ReadFile { name: string; text: string; images: Array<{ name: string; blob: Blob; from?: string }> }
export const isPptx = (f: File) => /\.pptx$/iu.test(f.name);
const IMAGE = /\.(png|jpe?g|gif|webp)$/iu;
const MAX_FILE = 100;
// Pictures are made smaller before they are stored, so a PowerPoint full of photographs is fine.
const MAX_PPTX = 300;
const MAX_TEXT = 1_500_000;
export const ACCEPT = ".pdf,.docx,.pptx,.txt,.md,.csv,.png,.jpg,.jpeg,.gif,.webp";

export async function readFile(file: File): Promise<ReadFile> {
  const { name } = file;
  const most = isPptx(file) ? MAX_PPTX : MAX_FILE;
  if (file.size > most * 1024 * 1024) throw new Error(`${name} is over ${most} MB. Use a smaller file.`);
  if (IMAGE.test(name)) return { name, text: "", images: [{ name, blob: file }] };
  if (/\.(ppt|doc)$/iu.test(name)) throw new Error(`${name} is in an old Office format. Open it in PowerPoint or Word, save it as .${name.toLowerCase().endsWith("ppt") ? "pptx" : "docx"}, and add that.`);
  let text = "";
  let images: ReadFile["images"] = [];
  if (/\.pdf$/iu.test(name)) text = await pdfText(file);
  else if (/\.docx$/iu.test(name)) {
    const data = await file.arrayBuffer();
    const { default: mammoth } = await import("mammoth");
    text = (await mammoth.extractRawText({ arrayBuffer: data })).value;
    images = await zipImages(data, "word/media/", name);
  } else if (isPptx(file)) {
    const { pptxText } = await import("./pptx");
    const data = await file.arrayBuffer();
    text = await pptxText(data);
    images = await zipImages(data, "ppt/media/", name);
  } else if (/\.(txt|md|csv|tsv|markdown)$/iu.test(name) || file.type.startsWith("text/")) text = await file.text();
  else throw new Error(`${name} can't be read here. Use PDF, Word, PowerPoint, text or image files.`);
  text = text.replace(/\u0000/gu, "").trim();
  if (!text && !images.length) throw new Error(`${name} has no text to read. If it is a scan, run it through the PDF Accessibility tool first.`);
  return { name, text: text.slice(0, MAX_TEXT), images };
}

async function zipImages(data: ArrayBuffer, folder: string, from: string): Promise<ReadFile["images"]> {
  const zip = await JSZip.loadAsync(data);
  const found = Object.values(zip.files).filter((f) => f.name.startsWith(folder) && IMAGE.test(f.name)).slice(0, 60);
  const images = await Promise.all(found.map(async (f) => ({ name: f.name.slice(folder.length), blob: await f.async("blob"), from })));
  // Very small files are icons and bullets.
  return images.filter((i) => i.blob.size > 4000);
}

async function pdfText(file: File): Promise<string> {
  const [lib, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  lib.GlobalWorkerOptions.workerSrc = worker.default;
  const base = `${import.meta.env.BASE_URL}pdfjs/`;
  const task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), wasmUrl: `${base}wasm/`, standardFontDataUrl: `${base}standard_fonts/`, cMapUrl: `${base}cmaps/`, cMapPacked: true, enableXfa: false });
  const doc = await task.promise.catch((e: { name?: string }) => {
    throw new Error(e?.name === "PasswordException" ? `${file.name} is protected by a password. Remove it and add the file again.` : `${file.name} could not be read as a PDF.`);
  });
  const pages: string[] = [];
  for (let n = 1; n <= doc.numPages && n <= 600; n++) {
    const content = await (await doc.getPage(n)).getTextContent();
    pages.push(`[page ${n}]\n${content.items.map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : "") : "")).join("").replace(/-\n(?=\p{Ll})/gu, "")}`);
  }
  await task.destroy();
  const text = pages.join("\n\n");
  return text.replace(/\[page \d+\]/gu, "").trim() ? text : "";
}
