// NumSolve's engine in the browser (and in Node for the tests): the same C as the calculator, built to WebAssembly by
// `make -C apps/solve/engine wasm` (src/wasm.c lists the exports). Nothing leaves the page: every run is local.
//
//   const ns = await loadEngine(bytesOrUrl);
//   ns.solve('x^2-5x+6=0', { rank: 6, detail: 1 })   -> the result object (engine/src/out.c: ns_json)

const enc = new TextEncoder();
const dec = new TextDecoder();
export const METHODS = { auto: 0, discriminant: 1, factor: 2, canonical: 3, graphic: 4 };

export async function loadEngine(source) {
  let bytes = source;
  if (typeof source === 'string' || source instanceof URL) bytes = await fetch(source).then((r) => {
    if (!r.ok) throw new Error(`engine ${r.status}`);
    return r.arrayBuffer();
  });
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return wrap(instance.exports);
}

function wrap(x) {
  const mem = () => new Uint8Array(x.memory.buffer);
  const size = x.ns_input_size();
  const put = (ptr, text) => {
    const b = enc.encode(String(text ?? ''));
    if (b.length >= size) throw new RangeError('input too long');
    const m = mem();
    m.set(b, ptr);
    m[ptr + b.length] = 0;
  };
  const str = (ptr) => {
    if (!ptr) return null;
    const m = mem();
    let end = ptr;
    while (m[end]) end++;
    return dec.decode(m.subarray(ptr, end));
  };
  const opts = (o = {}) => x.ns_set_opts(o.rank ?? 0, o.track ?? 0, o.angle ? 1 : 0, o.detail ?? 0,
    o.decimals ?? 4, o.complex ? 1 : 0, METHODS[o.method] ?? 0);
  const json = (ptr) => JSON.parse(str(ptr));
  return {
    version: str(x.ns_version()),
    maxInput: size - 1,
    solve(input, o) { opts(o); put(x.ns_input(), input); return json(x.ns_solve()); },
    verify(problem, answer, o) { opts(o); put(x.ns_input(), problem); put(x.ns_input2(), answer); return json(x.ns_verify()); },
    verifyStep(before, after, o) { opts(o); put(x.ns_input(), before); put(x.ns_input2(), after); return json(x.ns_verify_step()); },
    practice(kind, difficulty, seed, o) { opts(o); put(x.ns_input(), kind); return str(x.ns_practice(difficulty, seed >>> 0)); },
    // values of an expression in x at n points from x0 to x1; null where it is not defined, null overall if it can't be drawn
    plot(expr, x0, x1, n) {
      put(x.ns_input(), expr);
      if (!x.ns_plot(x0, x1, n)) return null;
      const ys = new Float64Array(x.memory.buffer, x.ns_plot_y(), n);
      const ok = new Uint8Array(x.memory.buffer, x.ns_plot_ok(), n);
      return Array.from(ys, (y, i) => (ok[i] ? y : null));
    },
  };
}
