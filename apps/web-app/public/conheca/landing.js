// Landing do Luna Fin: põe primeiro o passo a passo do celular de quem abre e oferece o botão de instalar no Android.
(function () {
  // O endereço mostrado nos passos é o do próprio site: quando trocar o domínio, ele muda sozinho.
  var host = location.host;
  if (host && !/^(localhost|127\.0\.0\.1)(:|$)/.test(host)) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-host]'), function (a) {
      a.textContent = host;
    });
  }

  var ua = navigator.userAgent || '';
  var isApple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  var grid = document.querySelector('.install-grid');
  var iphone = document.getElementById('card-iphone');
  if (isApple && grid && iphone) grid.insertBefore(iphone, grid.firstChild);

  // Chrome, Edge e Samsung Internet avisam quando dá para instalar; só então o botão aparece.
  var deferred = null;
  var button = document.getElementById('install-android');
  var done = document.getElementById('install-done');
  if (!button || !done) return;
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
