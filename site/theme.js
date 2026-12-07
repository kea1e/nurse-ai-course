// Apply saved theme before the page paints. 'system' follows the device setting.
(function () {
  var pref = 'system';
  try { pref = localStorage.getItem('nurse-course-theme') || 'system'; } catch (e) {}
  var dark = pref === 'dark' || (pref === 'system' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  window.setCourseTheme = function (next) {
    try { localStorage.setItem('nurse-course-theme', next); } catch (e) {}
    var d = next === 'dark' || (next === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = d ? 'dark' : 'light';
  };
  window.getCourseTheme = function () { try { return localStorage.getItem('nurse-course-theme') || 'system'; } catch (e) { return 'system'; } };
  if (window.matchMedia) matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
    if (window.getCourseTheme() === 'system') window.setCourseTheme('system');
  });
})();
