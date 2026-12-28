// Injected before the DuckDB worker script. DuckDB-WASM issues synchronous
// XMLHttpRequest range reads from inside its worker; those requests never
// appear in the page's Resource Timing (especially without Timing-Allow-Origin),
// so the page meter under-reported 712 MB of traffic as 579 KB. Tally every
// completed XHR's response bytes on a separate BroadcastChannel so we never
// touch DuckDB's own postMessage protocol (which expects data.type strings).
(function () {
  var channel = null;
  try {
    channel = new BroadcastChannel('omc-db-net-bytes');
  } catch (_) {}
  if (!channel) return;
  var pending = 0;
  var timer = null;
  var flush = function () {
    if (timer) return;
    timer = setTimeout(function () {
      timer = null;
      var b = pending;
      pending = 0;
      if (b > 0) {
        try { channel.postMessage(b); } catch (_) {}
      }
    }, 250);
  };
  var open = XMLHttpRequest.prototype.open;
  var send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__omcUrl = url;
    return open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    var xhr = this;
    xhr.addEventListener('load', function () {
      var size = 0;
      try {
        size = xhr.responseType === '' || xhr.responseType === 'text'
          ? (xhr.responseText ? xhr.responseText.length : 0)
          : (xhr.response ? (xhr.response.byteLength || xhr.response.length || 0) : 0);
      } catch (_) { size = 0; }
      if (size > 0) { pending += size; flush(); }
    });
    return send.apply(this, arguments);
  };
})();
