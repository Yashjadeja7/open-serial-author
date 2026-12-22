// Runs before the page is drawn: which face to show first. Someone new at the plain address gets the
// front page (index.html); everyone else, and every link into the app, goes straight to the app.
(function () {
  var app = location.hash.length > 1;
  try { if (localStorage.getItem('osa.visited')) app = true; } catch (e) { /* storage blocked: the front page is fine */ }
  if (/^#\/about/.test(location.hash)) app = false;
  document.documentElement.setAttribute('data-start', app ? 'app' : 'welcome');
})();
