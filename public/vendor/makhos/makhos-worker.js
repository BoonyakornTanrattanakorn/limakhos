'use strict';

var encoder = new TextEncoder();
var decoder = new TextDecoder();

var precompiledModule = null;
var wasmUrl = null;
var abortView = null;
var wasmExports = null;
var exportsPromise = null;
var activeRequestId = null;

function buildImports() {
  return {
    env: {
      host_now_ms: function() {
        return performance.now();
      },
      host_should_abort: function() {
        return abortView && Atomics.load(abortView, 0) !== 0 ? 1 : 0;
      },
      host_on_progress: function(ptr, len) {
        if (activeRequestId === null || !wasmExports) return;
        try {
          var bytes = new Uint8Array(wasmExports.memory.buffer, ptr, len).slice();
          var parsed = JSON.parse(decoder.decode(bytes));
          self.postMessage({ id: activeRequestId, progress: parsed });
        } catch (_) {
          // Ignore malformed progress ticks
        }
      }
    }
  };
}

function loadWasm() {
  if (!exportsPromise) {
    exportsPromise = (function() {
      var imports = buildImports();
      var instPromise;
      if (precompiledModule) {
        instPromise = WebAssembly.instantiate(precompiledModule, imports).then(function(instance) {
          return instance;
        });
      } else {
        var url = wasmUrl || new URL('makhos_wasm.wasm', self.location.href).toString();
        instPromise = fetch(url).then(function(res) {
          if (!res.ok) {
            throw new Error('Failed to fetch ' + url + ' (HTTP ' + res.status + ')');
          }
          return res.arrayBuffer();
        }).then(function(bytes) {
          return WebAssembly.instantiate(bytes, imports);
        }).then(function(res) {
          return res.instance;
        });
      }
      return instPromise.then(function(instance) {
        wasmExports = instance.exports;
        return wasmExports;
      }, function(err) {
        exportsPromise = null;
        throw err;
      });
    })();
  }
  return exportsPromise;
}

function callDispatch(wasm, payload) {
  var reqBytes = encoder.encode(payload);
  var reqPtr = wasm.wasm_alloc(reqBytes.length);
  new Uint8Array(wasm.memory.buffer, reqPtr, reqBytes.length).set(reqBytes);

  var packed = wasm.wasm_dispatch(reqPtr, reqBytes.length);
  wasm.wasm_dealloc(reqPtr, reqBytes.length);

  var mask = BigInt(0xffffffff);
  var respPtr = Number(packed & mask);
  var respLen = Number((packed >> BigInt(32)) & mask);
  var respBytes = new Uint8Array(wasm.memory.buffer, respPtr, respLen).slice();
  wasm.wasm_dealloc(respPtr, respLen);

  return decoder.decode(respBytes);
}

self.onmessage = function(ev) {
  var data = ev.data;
  if (!data) return;
  if (data.type === 'init') {
    if (data.module) precompiledModule = data.module;
    if (data.wasmUrl) wasmUrl = data.wasmUrl;
    if (data.abortBuffer) abortView = new Int32Array(data.abortBuffer);
    loadWasm().catch(function() {});
    return;
  }

  var id = data.id;
  var req = data.req;
  loadWasm().then(function(wasm) {
    activeRequestId = id;
    var raw;
    try {
      raw = callDispatch(wasm, JSON.stringify(req));
    } finally {
      activeRequestId = null;
    }
    self.postMessage({ id: id, resp: JSON.parse(raw) });
  }).catch(function(err) {
    activeRequestId = null;
    var message = err && err.message ? err.message : String(err);
    self.postMessage({ id: id, resp: { ok: 'error', message: message } });
  });
};
