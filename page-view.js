// Counts one page view: the page's address and the site the visitor came from. When the
// visitor leaves, Plausible adds how long and how far they read. Clicks are never sent.
//
// The address is cut at "?", because ?name= holds the name of the visitor's file. The
// referrer is cut to the other site's name, because its full address can be private too.
//
// This file is the same in every *-viewer.us repo; change them together.
(function () {
  var from = "";
  try {
    var ref = new URL(document.referrer);
    // not .origin: that is "null" for an Android app, which has a name but no site
    if (ref.host !== location.host) from = ref.protocol + "//" + ref.host;
  } catch (e) { /* no referrer */ }
  // Plausible's script takes an address but no referrer; it reads this property. If this
  // line throws, nothing is counted.
  Object.defineProperty(document, "referrer", { value: from });

  window.plausible = window.plausible || function () {
    (window.plausible.q = window.plausible.q || []).push(arguments);
  };
  window.plausible("pageview", { u: location.origin + location.pathname });
})();
