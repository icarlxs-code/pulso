// Leitura de metadados embutidos no arquivo (sem bibliotecas): título, artista e capa do álbum.
// FLAC: VORBIS_COMMENT e PICTURE. MP3: ID3v2.2/2.3/2.4 (TIT2/TT2, TPE1/TP1, APIC/PIC). M4A/MP4: átomos ©nam, ©ART e covr.

export interface MediaTags {
  title?: string;
  artist?: string;
  album?: string;
  cover?: Blob;
}

export function readTags(buf: ArrayBuffer): MediaTags {
  const u = new Uint8Array(buf);
  try {
    if (u[0] === 0x49 && u[1] === 0x44 && u[2] === 0x33) return readId3(u);
    if (String.fromCharCode(u[4], u[5], u[6], u[7]) === 'ftyp') return readMp4(u);
    if (u[0] === 0x66 && u[1] === 0x4c && u[2] === 0x61 && u[3] === 0x43) return readFlac(u);
  } catch {
    /* metadados quebrados: segue sem eles */
  }
  return {};
}

function syncsafe(u: Uint8Array, o: number): number {
  return ((u[o] & 0x7f) << 21) | ((u[o + 1] & 0x7f) << 14) | ((u[o + 2] & 0x7f) << 7) | (u[o + 3] & 0x7f);
}

function decodeText(enc: number, b: Uint8Array): string {
  const label = enc === 1 ? 'utf-16' : enc === 2 ? 'utf-16be' : enc === 3 ? 'utf-8' : 'latin1';
  return new TextDecoder(label).decode(b).replace(/\0+$/g, '').split('\0')[0].trim();
}

/** Fim de uma string terminada em zero (1 ou 2 bytes conforme a codificação). */
function strEnd(b: Uint8Array, from: number, enc: number): number {
  if (enc === 1 || enc === 2) {
    for (let i = from; i + 1 < b.length; i += 2) if (b[i] === 0 && b[i + 1] === 0) return i + 2;
    return b.length;
  }
  const i = b.indexOf(0, from);
  return i < 0 ? b.length : i + 1;
}

function readId3(u: Uint8Array): MediaTags {
  const ver = u[3];
  const size = syncsafe(u, 6);
  const end = Math.min(u.length, 10 + size);
  let o = 10;
  if (u[5] & 0x40 && ver >= 3) o += ver === 4 ? syncsafe(u, 10) : ((u[10] << 24) | (u[11] << 16) | (u[12] << 8) | u[13]) + 4;
  const tags: MediaTags = {};
  const idLen = ver === 2 ? 3 : 4;
  while (o + idLen * 2 < end) {
    const id = String.fromCharCode(...u.subarray(o, o + idLen));
    if (!/^[A-Z0-9]+$/.test(id)) break;
    let len: number;
    if (ver === 2) len = (u[o + 3] << 16) | (u[o + 4] << 8) | u[o + 5];
    else if (ver === 4) len = syncsafe(u, o + 4);
    else len = ((u[o + 4] << 24) | (u[o + 5] << 16) | (u[o + 6] << 8) | u[o + 7]) >>> 0;
    const head = ver === 2 ? 6 : 10;
    const body = u.subarray(o + head, Math.min(end, o + head + len));
    o += head + len;
    if (!len) continue;
    const enc = body[0];
    if (id === 'TIT2' || id === 'TT2') tags.title = decodeText(enc, body.subarray(1));
    else if (id === 'TPE1' || id === 'TP1') tags.artist = decodeText(enc, body.subarray(1));
    else if (id === 'TALB' || id === 'TAL') tags.album = decodeText(enc, body.subarray(1));
    else if ((id === 'APIC' || id === 'PIC') && !tags.cover) {
      let p = 1;
      let mime = 'image/jpeg';
      if (id === 'PIC') {
        mime = String.fromCharCode(...body.subarray(1, 4)).toLowerCase() === 'png' ? 'image/png' : 'image/jpeg';
        p = 4;
      } else {
        const z = body.indexOf(0, 1);
        mime = new TextDecoder('latin1').decode(body.subarray(1, z)) || mime;
        if (!mime.includes('/')) mime = `image/${mime.toLowerCase()}`;
        p = z + 1;
      }
      p += 1; // tipo da imagem
      p = strEnd(body, p, enc); // descrição
      const img = body.slice(p);
      if (img.length > 100) tags.cover = new Blob([img], { type: mime });
    }
  }
  return tags;
}

function readMp4(u: Uint8Array): MediaTags {
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const tags: MediaTags = {};
  const walk = (from: number, to: number, depth: number) => {
    let o = from;
    while (o + 8 <= to && depth < 8) {
      let size = dv.getUint32(o);
      const type = String.fromCharCode(u[o + 4], u[o + 5], u[o + 6], u[o + 7]);
      let head = 8;
      if (size === 1) {
        size = Number(dv.getBigUint64(o + 8));
        head = 16;
      } else if (size === 0) size = to - o;
      if (size < head || o + size > to) break;
      const start = o + head, end = o + size;
      if (type === 'moov' || type === 'udta' || type === 'ilst' || type === 'trak' || type === 'mdia') walk(start, end, depth + 1);
      else if (type === 'meta') walk(start + 4, end, depth + 1);
      else if (type === '©nam' || type === '©ART' || type === '©alb' || type === 'covr') {
        // filho "data": 4 tamanho, 4 "data", 4 tipo, 4 local
        const ds = dv.getUint32(start);
        const dtype = dv.getUint32(start + 8) & 0xffffff;
        const payload = u.subarray(start + 16, Math.min(end, start + ds));
        if (type === 'covr') tags.cover = new Blob([payload.slice()], { type: dtype === 14 ? 'image/png' : 'image/jpeg' });
        else {
          const text = new TextDecoder('utf-8').decode(payload).trim();
          if (type === '©nam') tags.title = text;
          else if (type === '©ART') tags.artist = text;
          else tags.album = text;
        }
      }
      o = end;
    }
  };
  walk(0, u.length, 0);
  return tags;
}

function readFlac(u: Uint8Array): MediaTags {
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const tags: MediaTags = {};
  let o = 4;
  for (let guard = 0; guard < 64 && o + 4 <= u.length; guard++) {
    const last = (u[o] & 0x80) !== 0, type = u[o] & 0x7f;
    const len = (u[o + 1] << 16) | (u[o + 2] << 8) | u[o + 3];
    const b = o + 4;
    if (type === 4) {
      // comentários Vorbis (little-endian)
      let p = b + 4 + dv.getUint32(b, true);
      const n = dv.getUint32(p, true);
      p += 4;
      for (let i = 0; i < n && p < b + len; i++) {
        const l = dv.getUint32(p, true);
        const kv = new TextDecoder('utf-8').decode(u.subarray(p + 4, p + 4 + l));
        p += 4 + l;
        const eq = kv.indexOf('=');
        const k = kv.slice(0, eq).toUpperCase(), v = kv.slice(eq + 1).trim();
        if (k === 'TITLE') tags.title = v;
        else if (k === 'ARTIST') tags.artist = v;
        else if (k === 'ALBUM') tags.album = v;
      }
    } else if (type === 6 && !tags.cover) {
      // PICTURE (big-endian): tipo, mime, descrição, w, h, profundidade, cores, tamanho, dados
      let p = b + 4;
      const ml = dv.getUint32(p);
      const mime = new TextDecoder('latin1').decode(u.subarray(p + 4, p + 4 + ml));
      p += 4 + ml;
      p += 4 + dv.getUint32(p) + 16;
      const dl = dv.getUint32(p);
      tags.cover = new Blob([u.slice(p + 4, p + 4 + dl)], { type: mime || 'image/jpeg' });
    }
    o = b + len;
    if (last) break;
  }
  return tags;
}
