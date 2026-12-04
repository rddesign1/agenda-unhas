// ===== Salões =====
// Cada cliente ganha o link agendaunhas.vercel.app/<nome>.
// Para uma cliente nova: copie uma linha, troque o nome (só letras minúsculas, números e hífen)
// e cole a URL /exec da planilha dela. Salve (Commit) e em 1 minuto o link funciona.
var SALOES = {
  'modelo': 'https://script.google.com/macros/s/AKfycbypHDnIbc20Z6XzcYAjRhKbMWzBRMVMsWIzDHcU5ty4u3l9yFiLGtovOsnqDN5sdDyUHw/exec',
  'alessandra': 'https://script.google.com/macros/s/AKfycbzfRlJ0aeQ_g6cASVHtjsuAYa_G5P9wAyC31P15-cZwqI0AF3rOvXOQqc3w3mqIXqrM/exec',
  'demo': '' // sem planilha: modo demonstração, nada é salvo de verdade
};

// Planilha usada no endereço sem nome (agendaunhas.vercel.app).
var PRINCIPAL = 'modelo';

// ===== Não precisa mexer daqui para baixo =====
(function () {
  var slug = decodeURIComponent((location.pathname.split('/')[1] || '')).toLowerCase().replace(/\.html$/, '');
  if (slug === 'index') slug = '';
  if (!slug) { window.APP_SALAO = ''; window.APP_API_URL = SALOES[PRINCIPAL] || ''; return; }
  if (!Object.prototype.hasOwnProperty.call(SALOES, slug)) {
    window.APP_SALAO = ''; window.APP_API_URL = '';
    document.addEventListener('DOMContentLoaded', function () {
      var d = document.createElement('div');
      d.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#fff';
      d.innerHTML = '<div style="font-family:system-ui,sans-serif;max-width:360px;margin:30vh auto 0;padding:0 16px;text-align:center;color:#333">'
        + '<p style="font-size:18px;font-weight:600;margin:0 0 8px">Link não encontrado</p>'
        + '<p style="margin:0;color:#777">Confira o endereço que o salão te mandou.</p></div>';
      document.body.appendChild(d);
    });
    return;
  }
  window.APP_SALAO = slug;
  window.APP_API_URL = SALOES[slug];
  // App instalado na tela inicial abre direto no link deste salão.
  try {
    var o = location.origin, l = document.querySelector('link[rel="manifest"]');
    var m = { name: 'Agenda', short_name: 'Agenda', start_url: o + '/' + slug, scope: o + '/', display: 'standalone',
      background_color: '#F6F6F7', theme_color: '#FFFFFF', lang: 'pt-BR',
      icons: [{ src: o + '/icon-192.png', sizes: '192x192', type: 'image/png' },
              { src: o + '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }] };
    if (l) l.href = URL.createObjectURL(new Blob([JSON.stringify(m)], { type: 'application/manifest+json' }));
  } catch (e) {}
})();
