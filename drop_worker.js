// browser_visond, drop-in page: ViSoND's Python, run in a worker of this tab (drop_page.js starts it).
//
// The note rules of the drop-in page (which note each event plays; which units are shown, in what order and clusters) and
// the writing of the session's files are ViSoND's own Python, ViSoND/standard.py with webview.py and builders/, run here by
// Pyodide (Python built for browsers).
// Pyodide and the Python files come from this page's own server (pyodide/ and py.zip: ViSoND/tools/serve_drop.py), and
// nothing is asked of any other server. A dropped file's numbers stay in this tab: a spike file is kept in Python's
// memory here ("load") while its lane is there. A module worker: Pyodide refuses a classic one.
import "./pyodide/pyodide.js";             // (it sets self.loadPyodide)

let python = null, standard = null;
const started = (async () => {
  python = await self.loadPyodide({ indexURL: new URL("pyodide/", self.location.href).href, stdout: () => {}, stderr: (s) => console.warn("python:", s) });
  await python.loadPackage(["numpy", "pandas", "scipy", "scikit-learn", "matplotlib"], { messageCallback: () => {}, errorCallback: (s) => console.warn("python:", s) });
  const r = await fetch("py.zip");
  if (!r.ok) throw new Error("ViSoND's Python files were not found (HTTP " + r.status + ")");
  python.unpackArchive(await r.arrayBuffer(), "zip", { extractDir: "/visond" });
  python.runPython("import sys; sys.path.insert(0, '/visond')");
  standard = python.pyimport("standard");
})();
started.catch(() => {});                 // (every request reports the failure)

// a Python answer as plain JavaScript (dicts as objects, NumPy arrays as typed arrays)
function plain(out) {
  if (!out || typeof out.toJs !== "function") return out;
  const v = out.toJs({ dict_converter: Object.fromEntries });
  out.destroy();
  return v;
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    await started;
    let out = true;
    const transfer = [];
    if (m.type === "load") standard.load(m.slot, m.version, m.times, m.unitIdx, m.unitIds);
    else if (m.type === "forget") standard.forget(python.toPy(m.keep));
    else if (m.type === "load_trace") standard.load_trace(m.slot, m.version, m.values, m.t0, m.dt);
    else if (m.type === "trace") {
      out = plain(standard.trace_of(m.slot, m.version, m.offset, python.toPy(m.settings)));
      if (out.times) { out.times = out.times.slice(); out.rows = out.rows.slice(); out.edges = Array.from(out.edges); transfer.push(out.times.buffer, out.rows.buffer); }
    }
    else if (m.type === "spikes") {
      out = plain(standard.spikes_of(m.slot, m.version, m.offset, m.i0, python.toPy(m.settings)));
      if (out.ticks) { out.ticks = out.ticks.slice(); out.rows = out.rows.slice(); transfer.push(out.ticks.buffer, out.rows.buffer); }   // (copies of their own)
    } else if (m.type === "pulse") {
      // (a box left empty is None in Python: null would arrive as a value of its own)
      out = plain(standard.pulse_of(python.toPy(m.times), m.rows, m.rateLo ?? undefined, m.rateHi ?? undefined));
      for (const l of out.lanes) if (l.rows) { l.rows = l.rows.slice(); transfer.push(l.rows.buffer); }
    } else if (m.type === "ethogram") {
      out = plain(standard.ethogram(m.labels, m.fps, m.offset));
      if (out.bounds) for (const k of ["bounds", "labels", "changes"]) { out[k] = out[k].slice(); transfer.push(out[k].buffer); }
    } else if (m.type === "session") {
      out = plain(standard.session_json(m.json));
      if (out.trace_files) for (const k of Object.keys(out.trace_files)) { out.trace_files[k] = out.trace_files[k].slice(); transfer.push(out.trace_files[k].buffer); }   // (the lines' float32 files, the ethograms' strips)
    }
    self.postMessage({ id: m.id, ok: true, out }, transfer);
  } catch (err) {
    self.postMessage({ id: m.id, ok: false, error: String((err && err.message) || err) });
  }
};
