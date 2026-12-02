// 최소 ZIP 작성·읽기
//  - 작성: 무압축(store) 방식, UTF-8 파일명. 사진은 이미 JPEG 로 압축돼 있어 다시 압축할 필요 없음
//  - 읽기: 무압축(store) + deflate (브라우저 DecompressionStream 이 있으면) 지원
//  - 데이터 Blob 은 CRC 계산 때만 읽고, 결과 Blob 에는 참조로 연결 → 메모리 절약

const enc = new TextEncoder();
const dec = new TextDecoder();

// ---------- CRC32 ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes, crc = 0) {
  let c = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

function dosDateTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

async function toBytesAndBlob(data) {
  if (typeof data === 'string') {
    const b = enc.encode(data);
    return { bytes: b, part: b, size: b.length };
  }
  if (data instanceof Uint8Array) return { bytes: data, part: data, size: data.length };
  if (data instanceof Blob) return { bytes: null, part: data, size: data.size };
  throw new Error('지원하지 않는 데이터 형식');
}

/**
 * ZIP 만들기. entries: [{ name, data: string | Uint8Array | Blob }]
 * onProgress(done, total)
 */
export async function createZip(entries, { date = new Date(), onProgress = () => {} } = {}) {
  const { time, date: ddate } = dosDateTime(date);
  const parts = [];
  const central = [];
  let offset = 0;

  for (let i = 0; i < entries.length; i++) {
    const { name, data } = entries[i];
    const nameBytes = enc.encode(name);
    const { bytes, part, size } = await toBytesAndBlob(data);
    const crc = crc32(bytes || new Uint8Array(await part.arrayBuffer()));

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);        // 필요한 버전
    local.setUint16(6, 0x0800, true);    // UTF-8 파일명
    local.setUint16(8, 0, true);         // 무압축
    local.setUint16(10, time, true);
    local.setUint16(12, ddate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, part);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, time, true);
    cd.setUint16(14, ddate, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, size, true);
    cd.setUint32(24, size, true);
    cd.setUint16(28, nameBytes.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), nameBytes);

    offset += 30 + nameBytes.length + size;
    onProgress(i + 1, entries.length);
  }

  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}

export class ZipError extends Error {}

/**
 * ZIP 읽기 → Map(이름 → { size, blob(type), text() })
 */
export async function readZip(blob) {
  const tailLen = Math.min(blob.size, 22 + 65535);
  const tail = new Uint8Array(await blob.slice(blob.size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError('ZIP 파일이 아닙니다');
  const ev = new DataView(tail.buffer, eocd);
  const count = ev.getUint16(10, true);
  const cdSize = ev.getUint32(12, true);
  const cdOffset = ev.getUint32(16, true);
  if (cdOffset + cdSize > blob.size) throw new ZipError('ZIP 파일이 손상되었습니다');
  const cd = new Uint8Array(await blob.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const cv = new DataView(cd.buffer);

  const files = new Map();
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (cv.getUint32(p, true) !== 0x02014b50) throw new ZipError('ZIP 목록이 손상되었습니다');
    const method = cv.getUint16(p + 10, true);
    const crc = cv.getUint32(p + 16, true);
    const compSize = cv.getUint32(p + 20, true);
    const size = cv.getUint32(p + 24, true);
    const nameLen = cv.getUint16(p + 28, true);
    const extraLen = cv.getUint16(p + 30, true);
    const commentLen = cv.getUint16(p + 32, true);
    const localOffset = cv.getUint32(p + 42, true);
    const name = dec.decode(cd.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue; // 폴더

    const lh = new DataView(await blob.slice(localOffset, localOffset + 30).arrayBuffer());
    if (lh.getUint32(0, true) !== 0x04034b50) throw new ZipError('ZIP 파일이 손상되었습니다');
    const start = localOffset + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
    const raw = blob.slice(start, start + compSize);

    files.set(name, {
      name, size, crc, method,
      async blob(type = '') {
        if (method === 0) return type ? raw.slice(0, raw.size, type) : raw;
        if (method === 8) {
          if (typeof DecompressionStream === 'undefined') throw new ZipError('압축된 ZIP 은 이 기기에서 열 수 없습니다');
          const out = await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
          return type ? out.slice(0, out.size, type) : out;
        }
        throw new ZipError(`지원하지 않는 압축 방식 (${method})`);
      },
      async text() {
        return dec.decode(await (await this.blob()).arrayBuffer());
      },
      async verify() {
        const b = new Uint8Array(await (await this.blob()).arrayBuffer());
        return crc32(b) === crc;
      },
    });
  }
  return files;
}
