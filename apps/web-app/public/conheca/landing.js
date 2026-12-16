// Landing do Luna Fin: escolhe a aba do celular (Android/iPhone) e oferece o botão de instalar quando o navegador permite.
(function () {
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[role="tab"]'));
  if (tabs.length === 0) return;

  function select(tab, focus) {
    tabs.forEach(function (t) {
      var on = t === tab;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    });
    if (focus) tab.focus();
  }

  tabs.forEach(function (tab, i) {
    tab.addEventListener('click', function () {
      select(tab, false);
    });
    tab.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      var next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      select(next, true);
    });
  });

  // iPhone/iPad (inclusive iPad que se apresenta como Mac): já abre na aba do iPhone.
  var ua = navigator.userAgent || '';
  var isApple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (isApple) select(document.getElementById('tab-iphone'), false);

  // Android (Chrome, Edge, Samsung Internet): o navegador avisa quando dá para instalar; aí mostramos o botão.
  var deferred = null;
  var button = document.getElementById('install-android');
  var done = document.getElementById('install-done');
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    button.hidden = false;
  });
  button.addEventListener('click', function () {
    if (!deferred) return;
    deferred.prompt();
    deferred.userChoice.then(function (choice) {
      deferred = null;
      button.hidden = true;
      if (choice && choice.outcome === 'accepted') done.hidden = false;
    });
  });
  window.addEventListener('appinstalled', function () {
    button.hidden = true;
    done.hidden = false;
  });
})();
