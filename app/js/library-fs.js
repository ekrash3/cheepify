// File access for the library folder (library.js), one adapter per platform. Paths are relative
// to the library root and '/' separated; `base` puts the library in a subfolder of what was picked.

const enc = new TextEncoder(), dec = new TextDecoder();
const parts = p => String(p).split('/').filter(Boolean);
const safe = p => { const a = parts(p); if (a.some(x => x === '..' || x === '.')) throw new Error('Bad path: ' + p); return a; };

// In memory: tests, and a reference for what the others must do.
export function memoryFs(files = new Map()) {
  const norm = p => safe(p).join('/');
  return {
    files,
    async list(dir) {
      const d = norm(dir), pre = d ? d + '/' : '', seen = new Map();
      for (const k of files.keys()) {
        if (!k.startsWith(pre)) continue;
        const rest = k.slice(pre.length).split('/');
        seen.set(rest[0], seen.get(rest[0]) || rest.length > 1);
      }
      return [...seen].map(([name, dir]) => ({ name, dir }));
    },
    async read(p) { const v = files.get(norm(p)); return v == null ? null : (typeof v === 'string' ? v : dec.decode(v)); },
    async writeText(p, s) { files.set(norm(p), String(s)); },
    async readBytes(p) { const v = files.get(norm(p)); return v == null ? null : (typeof v === 'string' ? enc.encode(v) : v); },
    async writeBytes(p, b) { files.set(norm(p), new Uint8Array(b)); },
    async remove(p) { const k = norm(p); for (const f of [...files.keys()]) if (f === k || f.startsWith(k + '/')) files.delete(f); },
    async move(a, b) {
      const from = norm(a), to = norm(b);
      for (const [f, v] of [...files]) if (f === from || f.startsWith(from + '/')) { files.delete(f); files.set(to + f.slice(from.length), v); }
    },
  };
}

// Desktop Chrome and Edge (web app and extension): a folder from showDirectoryPicker.
// No move here (directory handles can't be moved everywhere): library.js copies, then removes.
export const webFolderSupported = () => typeof globalThis.showDirectoryPicker === 'function';
export function webFs(root, base = '') {
  const pre = parts(base);
  async function dirAt(a, create) {
    let h = root;
    for (const x of a) {
      try { h = await h.getDirectoryHandle(x, { create }); }
      catch (e) { if (!create && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError')) return null; throw e; }
    }
    return h;
  }
  async function fileAt(p, create) {
    const a = [...pre, ...safe(p)], name = a.pop();
    const d = await dirAt(a, create);
    if (!d) return null;
    try { return await d.getFileHandle(name, { create }); }
    catch (e) { if (!create && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError')) return null; throw e; }
  }
  async function write(p, data) {
    const fh = await fileAt(p, true);
    const w = await fh.createWritable();
    await w.write(data); await w.close();
  }
  return {
    async list(dir) {
      const d = await dirAt([...pre, ...safe(dir)], false);
      if (!d) return [];
      const out = [];
      for await (const [name, h] of d.entries()) if (!name.startsWith('.')) out.push({ name, dir: h.kind === 'directory' });
      return out;
    },
    async read(p) { const fh = await fileAt(p, false); return fh ? (await fh.getFile()).text() : null; },
    async writeText(p, s) { await write(p, s); },
    async readBytes(p) { const fh = await fileAt(p, false); return fh ? new Uint8Array(await (await fh.getFile()).arrayBuffer()) : null; },
    async writeBytes(p, b) { await write(p, b); },
    async remove(p) {
      const a = [...pre, ...safe(p)], name = a.pop();
      const d = await dirAt(a, false);
      if (d) await d.removeEntry(name, { recursive: true }).catch(e => { if (e.name !== 'NotFoundError') throw e; });
    },
  };
}

// iPhone: a folder picked in Files, through the CheepifySpeech plugin's lib* methods
// (ios/App/App/CheepifyLibrary.swift). Bytes cross the bridge as base64.
const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => { const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
export function nativeFs(plugin, base = '') {
  const full = p => [...parts(base), ...safe(p)].join('/');
  return {
    async list(dir) { return (await plugin.libList({ path: full(dir) })).items || []; },
    async read(p) { const r = await plugin.libRead({ path: full(p) }); return r.exists ? r.text : null; },
    async writeText(p, text) { await plugin.libWrite({ path: full(p), text }); },
    async readBytes(p) { const r = await plugin.libRead({ path: full(p), base64: true }); return r.exists ? unb64(r.data) : null; },
    async writeBytes(p, b) { await plugin.libWrite({ path: full(p), data: b64(b) }); },
    async remove(p) { await plugin.libRemove({ path: full(p) }); },
    async move(a, b) { await plugin.libMove({ from: full(a), to: full(b) }); },
  };
}
