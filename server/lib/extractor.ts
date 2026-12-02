import mammoth from 'mammoth';
import JSZip from 'jszip';

export function splitIntoChunks(text: string, maxChunkChars: number = 14000): string[] {
  const cleaned = text.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChunkChars) return [cleaned];

  const lines = cleaned.split('\n');
  const chunks: string[] = [];
  let current = '';

  const isHeading = (line: string) =>
    /^(#{1,4}\s+|bab\s+[ivx0-9]+|chapter\s+\d+|bagian\s+\d+|\d+\.\s+[A-Z])/i.test(line.trim());

  for (const line of lines) {
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > maxChunkChars && current) {
      chunks.push(current.trim());
      current = line;
    } else if (isHeading(line) && current.length > maxChunkChars * 0.65) {
      chunks.push(current.trim());
      current = line;
    } else {
      current = candidate;
    }
  }

  if (current.trim()) {
    chunks.push(current.trim());
  }

  return chunks;
}

export async function extractTextFromDocx(buffer: Buffer): Promise<string> {
  const res = await mammoth.extractRawText({ buffer });
  return res.value.trim();
}

export async function extractTextFromPptx(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const slideFiles = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
      const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
      return na - nb;
    });

  const slideTexts: string[] = [];
  for (let i = 0; i < slideFiles.length; i++) {
    const xml = await zip.files[slideFiles[i]].async('text');
    const matches = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)).map((m) =>
      m[1]
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'"),
    );
    const body = matches.join(' ').replace(/\s+/g, ' ').trim();
    if (body) {
      slideTexts.push(`Slide ${i + 1}: ${body}`);
    }
  }

  return slideTexts.join('\n\n');
}

export function detectFileKind(filename: string, mimeType?: string): 'pdf' | 'docx' | 'pptx' | 'text' | 'image' | 'unknown' {
  const lower = filename.toLowerCase();
  const mime = (mimeType || '').toLowerCase();
  if (lower.endsWith('.pdf') || mime === 'application/pdf') return 'pdf';
  if (lower.endsWith('.docx') || mime.includes('wordprocessingml')) return 'docx';
  if (lower.endsWith('.pptx') || mime.includes('presentationml')) return 'pptx';
  if (lower.endsWith('.txt') || lower.endsWith('.md') || mime.startsWith('text/')) return 'text';
  if (/\.(png|jpe?g|webp)$/i.test(lower) || mime.startsWith('image/')) return 'image';
  return 'unknown';
}
