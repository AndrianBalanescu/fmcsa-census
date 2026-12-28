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
  var post = function (payload) {
    try { channel.postMessage(payload); } catch (_) {}
  };
  var open = XMLHttpRequest.prototype.open;
  var send = XMLHttpRequest.prototype.send;
  var started = {};
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__omcUrl = url;
    return open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    var xhr = this;
    var url = xhr.__omcUrl || '';
    // One start notice per URL; a scan issues many range reads of the same file.
    if (!started[url]) {
      started[url] = true;
      post({ start: true, url: url });
    }
    xhr.addEventListener('load', function () {
      var size = 0;
      try {
        size = xhr.responseType === '' || xhr.responseType === 'text'
          ? (xhr.responseText ? xhr.responseText.length : 0)
          : (xhr.response ? (xhr.response.byteLength || xhr.response.length || 0) : 0);
      } catch (_) { size = 0; }
      post({ done: true, url: url, bytes: size > 0 ? size : 0 });
    });
    return send.apply(this, arguments);
  };
})();
