// 최소 PDF 작성기: JPEG 이미지를 페이지에 배치하는 기능만 지원 (글자는 이미지로 넣음)
//  - JPEG 는 그대로 넣음 (DCTDecode) → 재압축 없음
//  - 이미지 Blob 을 메모리로 읽지 않고 최종 Blob 의 일부로 연결 → 메모리 절약
//  - 좌표 단위: pt (1/72 inch), 원점은 왼쪽 위 (내부에서 PDF 좌표로 변환)

export const A4 = { width: 595.28, height: 841.89 };
const enc = new TextEncoder();

/** JPEG 크기(px) 읽기 (SOF 마커) */
export async function jpegSize(blob) {
  const buf = new Uint8Array(await blob.slice(0, Math.min(blob.size, 256 * 1024)).arrayBuffer());
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('JPEG 이 아닙니다');
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { i += m === 0xff ? 1 : 2; continue; }
    const len = (buf[i + 2] << 8) | buf[i + 3];
    if ((m >= 0xc0 && m <= 0xcf) && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { height: (buf[i + 5] << 8) | buf[i + 6], width: (buf[i + 7] << 8) | buf[i + 8], components: buf[i + 9] };
    }
    i += 2 + len;
  }
  throw new Error('JPEG 크기를 읽을 수 없습니다');
}

const num = n => (Math.round(n * 100) / 100).toString();

export class PdfWriter {
  constructor() {
    this.objects = [null, null]; // 1: Catalog, 2: Pages (나중에 채움)
    this.pageRefs = [];
  }

  /** 객체 추가 → 객체 번호. parts: (string | Uint8Array | Blob)[] */
  add(parts) {
    this.objects.push(parts);
    return this.objects.length;
  }

  /** JPEG 이미지 등록 → 이미지 객체 번호 */
  async addJpeg(blob) {
    const { width, height, components } = await jpegSize(blob);
    const cs = components === 1 ? '/DeviceGray' : components === 4 ? '/DeviceCMYK' : '/DeviceRGB';
    const id = this.add([
      `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace ${cs} ` +
      `/BitsPerComponent 8 /Filter /DCTDecode /Length ${blob.size} >>\nstream\n`,
      blob,
      '\nendstream',
    ]);
    return { id, width, height };
  }

  /**
   * 페이지 추가.
   * draws: [{ image: {id}, x, y, w, h }]  (pt, 왼쪽 위 기준)
   * rects: [{ x, y, w, h, gray }]         (선·배경용 채운 사각형, gray 0~1)
   */
  addPage({ width = A4.width, height = A4.height, draws = [], rects = [] } = {}) {
    let ops = '';
    for (const r of rects) {
      ops += `${num(r.gray ?? 0)} g ${num(r.x)} ${num(height - r.y - r.h)} ${num(r.w)} ${num(r.h)} re f\n`;
    }
    const xobjs = new Map();
    for (const d of draws) {
      const name = `Im${d.image.id}`;
      xobjs.set(name, d.image.id);
      ops += `q ${num(d.w)} 0 0 ${num(d.h)} ${num(d.x)} ${num(height - d.y - d.h)} cm /${name} Do Q\n`;
    }
    const content = enc.encode(ops);
    const contentId = this.add([`<< /Length ${content.length} >>\nstream\n`, content, '\nendstream']);
    const res = [...xobjs].map(([n, id]) => `/${n} ${id} 0 R`).join(' ');
    const pageId = this.add([
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(width)} ${num(height)}] ` +
      `/Resources << /XObject << ${res} >> >> /Contents ${contentId} 0 R >>`,
    ]);
    this.pageRefs.push(pageId);
    return pageId;
  }

  get pageCount() {
    return this.pageRefs.length;
  }

  /** 최종 PDF Blob */
  toBlob() {
    this.objects[0] = ['<< /Type /Catalog /Pages 2 0 R >>'];
    this.objects[1] = [`<< /Type /Pages /Kids [${this.pageRefs.map(r => `${r} 0 R`).join(' ')}] /Count ${this.pageRefs.length} >>`];

    const out = [];
    let offset = 0;
    const push = part => {
      if (typeof part === 'string') part = enc.encode(part);
      out.push(part);
      offset += part instanceof Blob ? part.size : part.length;
    };
    push('%PDF-1.4\n');
    push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // 바이너리 표시 주석
    const offsets = [];
    this.objects.forEach((parts, i) => {
      offsets.push(offset);
      push(`${i + 1} 0 obj\n`);
      parts.forEach(push);
      push('\nendobj\n');
    });
    const xref = offset;
    let x = `xref\n0 ${this.objects.length + 1}\n0000000000 65535 f \n`;
    for (const o of offsets) x += `${String(o).padStart(10, '0')} 00000 n \n`;
    push(x);
    push(`trailer\n<< /Size ${this.objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(out, { type: 'application/pdf' });
  }
}
