(function () {
  var KEY = "family-chat:offline-auto-reload";
  var MAX_AUTO_RELOADS = 3;
  var WINDOW_MS = 60000;

  function allowAutoReload() {
    try {
      var now = Date.now();
      var state = JSON.parse(sessionStorage.getItem(KEY) || "null") || {
        count: 0,
        since: now,
      };
      if (now - state.since > WINDOW_MS) {
        state = { count: 0, since: now };
      }
      if (state.count >= MAX_AUTO_RELOADS) return false;
      state.count += 1;
      sessionStorage.setItem(KEY, JSON.stringify(state));
      return true;
    } catch (e) {
      return true;
    }
  }

  function reload() {
    location.reload();
  }

  function autoReload() {
    if (allowAutoReload()) reload();
  }

  // The service worker leaves non-navigation same-origin requests to "/"
  // untouched, so this HEAD request tests the real network, not the cache.
  // The abort timeout keeps a hung connection (stale VPN tunnel, blackholed
  // QUIC session) from stalling the probe loop.
  function probeNetwork() {
    if (navigator.onLine === false) return;
    var options = { method: "HEAD", cache: "no-store" };
    if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) {
      options.signal = AbortSignal.timeout(4000);
    }
    fetch("/", options)
      .then(function (res) {
        if (res && res.ok) autoReload();
      })
      .catch(function () {});
  }

  var button = document.getElementById("offline-reload");
  if (button) {
    button.addEventListener("click", reload);
  }
  window.addEventListener("online", autoReload);
  setTimeout(probeNetwork, 1500);
  setInterval(probeNetwork, 5000);
})();
