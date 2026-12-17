/**
 * Backend gratuito do protótipo de agendamento (Google Apps Script + Planilha Google).
 * Cole este arquivo em Extensões > Apps Script da planilha do salão (ver COMO-INSTALAR.md).
 * Os agendamentos ficam na aba "Agendamentos"; a configuração do salão fica na aba "Config".
 */
const TZ = 'America/Sao_Paulo';
const COLS = ['id', 'criado_em', 'data', 'hora', 'duracao', 'servico', 'preco', 'cliente', 'telefone', 'status', 'obs', 'sinal', 'whatsapp'];

function doGet() {
  const cfg = getConfig_();
  // Sem o arquivo index (app hospedado na Vercel), responde só que a API está ativa.
  try { HtmlService.createHtmlOutputFromFile('index'); } catch (e) {
    return ContentService.createTextOutput('API da agenda ativa.');
  }
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle((cfg && cfg.nome) || 'Agendamento')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

function sheet_(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange('A:Z').setNumberFormat('@');
    if (headers) {
      sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
  } else if (headers && sh.getRange(1, headers.length).getValue() === '') {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  }
  return sh;
}

function getConfig_() {
  const v = sheet_('Config').getRange('A1').getValue();
  if (!v) return null;
  try { return JSON.parse(v); } catch (e) { return null; }
}

function rows_() {
  const sh = sheet_('Agendamentos', COLS);
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, COLS.length).getDisplayValues().map(function (r, i) {
    const o = { _row: i + 2 };
    COLS.forEach(function (c, j) { o[c] = r[j]; });
    return o;
  });
}

function strip_(r) { const o = Object.assign({}, r); delete o._row; return o; }
function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function daysAgo_(n) { return Utilities.formatDate(new Date(Date.now() - n * 864e5), TZ, 'yyyy-MM-dd'); }
function toMin_(h) { const p = String(h).split(':'); return Number(p[0]) * 60 + Number(p[1]); }
// Evita que textos digitados virem fórmula na planilha.
function clean_(s, max) { s = String(s == null ? '' : s).trim().slice(0, max || 200); return /^[=+\-@]/.test(s) ? "'" + s : s; }

/* ---------- Acesso da manicure (só quem pagou) ----------
 * A aba "Acessos" da planilha diz quem pode entrar na área da manicure.
 * Colunas: usuario | senha | nome | pago (SIM/NÃO) | valido_ate (dd/mm/aaaa, vazio = sem prazo) | observacao
 * A senha digitada na planilha vira um código embaralhado no primeiro login (ninguém consegue ler depois).
 * Para trocar a senha, é só apagar o código e digitar uma senha nova na célula.
 */
const ACESSO_COLS = ['usuario', 'senha', 'nome', 'pago', 'valido_ate', 'observacao'];
const SESSAO_DIAS = 30;

function acessosSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName('Acessos');
  if (!sh) {
    sh = sheet_('Acessos', ACESSO_COLS);
    sh.getRange(2, 1, 1, ACESSO_COLS.length).setValues([['exemplo', '', 'Exemplo (pode apagar esta linha)', 'NÃO', '31/12/2026', 'Usuário e senha que você combinar com a manicure']]);
    sh.setColumnWidth(6, 320);
  }
  return sh;
}

function acessos_() {
  const sh = acessosSheet_();
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, ACESSO_COLS.length).getValues().map(function (r, i) {
    const o = { _row: i + 2 };
    ACESSO_COLS.forEach(function (c, j) { o[c] = r[j]; });
    return o;
  });
}

function norm_(s) { return String(s == null ? '' : s).trim().toLowerCase(); }
function hash_(txt) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, txt, Utilities.Charset.UTF_8));
}
// Aceita data da planilha ou texto dd/mm/aaaa. Vazio = sem prazo.
function validoAte_(v) {
  if (v === '' || v == null) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  const m = String(v).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(v).trim())) return String(v).trim();
  return 'invalida';
}
function acessoLiberado_(a) {
  if (!a) return 'Usuário não encontrado.';
  if (!/^sim$/i.test(String(a.pago).trim())) return 'Acesso não liberado. Fale com o suporte do app para ativar sua assinatura.';
  const v = validoAte_(a.valido_ate);
  if (v === 'invalida') return 'Acesso com data de validade inválida. Fale com o suporte do app.';
  if (v && v < today_()) return 'Sua assinatura venceu. Fale com o suporte do app para renovar.';
  return '';
}
function fmtValido_(a) { const v = validoAte_(a.valido_ate); return v && v !== 'invalida' ? v.split('-').reverse().join('/') : ''; }

function managerLogin(usuario, senha) {
  const u = norm_(usuario);
  senha = String(senha == null ? '' : senha);
  if (!u || !senha) throw new Error('Digite o usuário e a senha.');
  const cache = CacheService.getScriptCache(), ck = 'tent_' + hash_(u).slice(0, 20);
  const tent = Number(cache.get(ck) || 0);
  if (tent >= 5) throw new Error('Muitas tentativas. Espere 15 minutos e tente de novo.');
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const a = acessos_().filter(function (x) { return norm_(x.usuario) === u; })[0];
    const guardada = a ? String(a.senha || '') : '';
    let ok = false;
    if (a && guardada) {
      if (/^sha256:/.test(guardada)) {
        const p = guardada.split(':'); // sha256:sal:hash
        ok = p.length === 3 && hash_(p[1] + senha) === p[2];
      } else if (guardada === senha) {
        ok = true;
        const sal = Utilities.getUuid().slice(0, 8);
        acessosSheet_().getRange(a._row, ACESSO_COLS.indexOf('senha') + 1).setValue('sha256:' + sal + ':' + hash_(sal + senha));
      }
    }
    if (!ok) { cache.put(ck, String(tent + 1), 900); throw new Error('Usuário ou senha incorretos.'); }
    const motivo = acessoLiberado_(a);
    if (motivo) throw new Error(motivo);
    cache.remove(ck);
    const props = PropertiesService.getScriptProperties(), agora = Date.now();
    // Limpa sessões vencidas.
    const all = props.getProperties();
    Object.keys(all).forEach(function (k) {
      if (k.indexOf('SESS_') !== 0) return;
      try { if (JSON.parse(all[k]).exp < agora) props.deleteProperty(k); } catch (e) { props.deleteProperty(k); }
    });
    const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('SESS_' + token, JSON.stringify({ u: u, exp: agora + SESSAO_DIAS * 864e5 }));
    return { token: token, nome: String(a.nome || a.usuario), validoAte: fmtValido_(a) };
  } finally {
    lock.releaseLock();
  }
}

function managerLogout(token) {
  if (/^[a-f0-9]{64}$/.test(String(token))) PropertiesService.getScriptProperties().deleteProperty('SESS_' + token);
  return { ok: true };
}

// Confere a sessão E se o acesso continua pago (se você marcar NÃO na planilha, ela sai na hora).
function checkPin_(token) {
  const msg = 'Sua sessão expirou. Entre de novo.';
  if (!/^[a-f0-9]{64}$/.test(String(token))) throw new Error(msg);
  const props = PropertiesService.getScriptProperties();
  let s = null;
  try { s = JSON.parse(props.getProperty('SESS_' + token)); } catch (e) {}
  if (!s || s.exp < Date.now()) { props.deleteProperty('SESS_' + token); throw new Error(msg); }
  const a = acessos_().filter(function (x) { return norm_(x.usuario) === s.u; })[0];
  const motivo = acessoLiberado_(a);
  if (motivo) { props.deleteProperty('SESS_' + token); throw new Error(motivo); }
  return a;
}

function overlaps_(data, hora, dur) {
  const ini = toMin_(hora), fim = ini + Number(dur);
  return rows_().some(function (r) {
    if (r.data !== data || r.status === 'cancelado') return false;
    const a = toMin_(r.hora), b = a + Number(r.duracao);
    return ini < b && fim > a;
  });
}

function append_(o) {
  sheet_('Agendamentos', COLS).appendRow(COLS.map(function (c) { return o[c] == null ? '' : String(o[c]); }));
}

/* ---------- API para o app hospedado fora do Google (ex.: Vercel) ---------- */
const API_FNS = ['getPublic', 'book', 'getMine', 'managerLogin', 'managerLogout', 'adminLogin', 'adminSaveConfig', 'adminSetStatus', 'adminSetSinal',
  'adminBlock', 'adminUnblock', 'adminAddPhoto', 'adminRemovePhoto', 'adminSetWhats', 'adminTestWhats'];
const API_IMPL = {
  getPublic: function (a) { return getPublic(); }, book: function (a) { return book(a[0]); }, getMine: function (a) { return getMine(a[0]); },
  managerLogin: function (a) { return managerLogin(a[0], a[1]); }, managerLogout: function (a) { return managerLogout(a[0]); },
  adminLogin: function (a) { return adminLogin(a[0]); }, adminSaveConfig: function (a) { return adminSaveConfig(a[0], a[1]); },
  adminSetStatus: function (a) { return adminSetStatus(a[0], a[1], a[2]); }, adminSetSinal: function (a) { return adminSetSinal(a[0], a[1], a[2]); },
  adminBlock: function (a) { return adminBlock(a[0], a[1]); }, adminUnblock: function (a) { return adminUnblock(a[0], a[1]); },
  adminAddPhoto: function (a) { return adminAddPhoto(a[0], a[1]); }, adminRemovePhoto: function (a) { return adminRemovePhoto(a[0], a[1]); },
  adminSetWhats: function (a) { return adminSetWhats(a[0], a[1]); }, adminTestWhats: function (a) { return adminTestWhats(a[0], a[1]); }
};
function doPost(e) {
  let out;
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (API_FNS.indexOf(req.fn) < 0) throw new Error('Função desconhecida.');
    out = { ok: true, data: API_IMPL[req.fn](req.args || []) };
  } catch (err) {
    out = { ok: false, error: (err && err.message) || String(err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- Público (cliente) ---------- */

function getPublic() {
  const cfg = getConfig_();
  if (cfg) delete cfg.pin;
  const hoje = today_();
  const busy = rows_()
    .filter(function (r) { return r.data >= hoje && r.status !== 'cancelado'; })
    .map(function (r) { return { data: r.data, hora: r.hora, duracao: r.duracao }; });
  return { config: cfg, busy: busy, fotos: fotos_() };
}

function book(p) {
  p = p || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.data) || !/^\d{2}:\d{2}$/.test(p.hora)) throw new Error('Data ou horário inválido.');
  const dur = parseInt(p.duracao, 10);
  if (!(dur >= 5 && dur <= 600)) throw new Error('Duração inválida.');
  const tel = String(p.telefone || '').replace(/\D/g, '');
  if (tel.length < 10 || tel.length > 13) throw new Error('Confira o número de WhatsApp (com DDD).');
  if (String(p.cliente || '').trim().length < 2) throw new Error('Informe seu nome.');
  if (p.data < today_()) throw new Error('Essa data já passou.');

  const lock = LockService.getScriptLock();
  let id;
  lock.waitLock(15000);
  try {
    if (overlaps_(p.data, p.hora, dur)) throw new Error('Esse horário acabou de ser reservado. Escolha outro, por favor.');
    id = Utilities.getUuid().slice(0, 8);
    const cfg = getConfig_();
    const cobra = cfg ? !!cfg.cobrarSinal : true;
    append_({
      sinal: cobra ? 'pendente' : '',
      id: id, criado_em: Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'),
      data: p.data, hora: p.hora, duracao: dur, servico: clean_(p.servico, 80), preco: clean_(p.preco, 12),
      cliente: clean_(p.cliente, 80), telefone: tel, status: 'agendado', obs: clean_(p.obs, 300)
    });
  } finally {
    lock.releaseLock();
  }
  // Confirmação no WhatsApp (se estiver ligado). Uma falha aqui não desfaz o agendamento.
  try { if (waOn_()) waMark_(id, waSend_('confirmacao', { id: id, data: p.data, hora: p.hora, servico: p.servico, cliente: p.cliente, telefone: tel })); } catch (e) {}
  return { ok: true, id: id };
}

// Horários da própria cliente, pelo WhatsApp que ela usou para entrar (protótipo: sem senha).
function getMine(tel) {
  const t = String(tel || '').replace(/\D/g, '');
  if (t.length < 10) return [];
  const from = daysAgo_(180);
  return rows_().filter(function (r) { return r.telefone === t && r.data >= from && r.status !== 'bloqueado'; })
    .map(function (r) { return { id: r.id, data: r.data, hora: r.hora, duracao: r.duracao, servico: r.servico, preco: r.preco, status: r.status, sinal: r.sinal }; });
}

/* ---------- Manicure (protegido pelo login da aba Acessos) ---------- */

function adminLogin(pin) {
  const a = checkPin_(pin);
  const from = daysAgo_(120);
  const cfg = getConfig_();
  if (cfg) delete cfg.pin;
  return {
    acesso: { nome: String(a.nome || a.usuario), validoAte: fmtValido_(a) },
    config: cfg, url: ScriptApp.getService().getUrl(), fotos: fotos_(), whats: waStatus_(),
    bookings: rows_().filter(function (r) { return r.data >= from; }).map(strip_)
  };
}

function adminSaveConfig(pin, cfg) {
  checkPin_(pin);
  cfg = cfg || {};
  delete cfg.pin;
  const s = JSON.stringify(cfg);
  if (s.length > 48000) throw new Error('A configuração ficou grande demais (provavelmente a logo). Use uma imagem menor.');
  sheet_('Config').getRange('A1').setValue(s);
  return { ok: true };
}

function adminSetStatus(pin, id, status) {
  checkPin_(pin);
  if (['agendado', 'concluido', 'faltou', 'cancelado'].indexOf(status) < 0) throw new Error('Status inválido.');
  const r = rows_().filter(function (x) { return x.id === id; })[0];
  if (!r) throw new Error('Agendamento não encontrado.');
  sheet_('Agendamentos', COLS).getRange(r._row, COLS.indexOf('status') + 1).setValue(status);
  return { ok: true };
}

function adminBlock(pin, b) {
  checkPin_(pin);
  b = b || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.data) || !/^\d{2}:\d{2}$/.test(b.hora)) throw new Error('Data ou horário inválido.');
  const dur = parseInt(b.duracao, 10) || 60;
  append_({
    id: Utilities.getUuid().slice(0, 8), criado_em: Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'),
    data: b.data, hora: b.hora, duracao: dur, servico: 'Horário bloqueado', preco: '', cliente: '—', telefone: '',
    status: 'bloqueado', obs: clean_(b.obs, 200)
  });
  return { ok: true };
}

function adminUnblock(pin, id) {
  checkPin_(pin);
  const r = rows_().filter(function (x) { return x.id === id && x.status === 'bloqueado'; })[0];
  if (!r) throw new Error('Bloqueio não encontrado.');
  sheet_('Agendamentos', COLS).getRange(r._row, COLS.indexOf('status') + 1).setValue('cancelado');
  return { ok: true };
}

function adminSetSinal(pin, id, val) {
  checkPin_(pin);
  if (['pendente', 'pago', ''].indexOf(val) < 0) throw new Error('Valor inválido.');
  const r = rows_().filter(function (x) { return x.id === id; })[0];
  if (!r) throw new Error('Agendamento não encontrado.');
  sheet_('Agendamentos', COLS).getRange(r._row, COLS.indexOf('sinal') + 1).setValue(val);
  return { ok: true };
}

/* ---------- Portfólio (fotos dos trabalhos) ---------- */
const MAX_FOTOS = 12;

function fotos_() {
  const sh = sheet_('Fotos', ['id', 'img']);
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 2).getValues()
    .filter(function (r) { return r[0] && r[1]; })
    .map(function (r) { return { id: String(r[0]), img: String(r[1]) }; });
}

function adminAddPhoto(pin, dataUrl) {
  checkPin_(pin);
  dataUrl = String(dataUrl || '');
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(dataUrl)) throw new Error('Imagem inválida.');
  if (dataUrl.length > 49000) throw new Error('Foto grande demais. Tente outra.');
  if (fotos_().length >= MAX_FOTOS) throw new Error('Limite de ' + MAX_FOTOS + ' fotos. Remova uma para adicionar outra.');
  sheet_('Fotos', ['id', 'img']).appendRow([Utilities.getUuid().slice(0, 8), dataUrl]);
  return { ok: true, fotos: fotos_() };
}

function adminRemovePhoto(pin, id) {
  checkPin_(pin);
  const sh = sheet_('Fotos', ['id', 'img']);
  const last = sh.getLastRow();
  if (last >= 2) {
    const ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === id) { sh.deleteRow(i + 2); break; }
  }
  return { ok: true, fotos: fotos_() };
}

/* ---------- WhatsApp automático ----------
 * Dois serviços de envio, escolhidos no painel (Meu salão > WhatsApp automático):
 *  - 'zapi' (Z-API Omni, WhatsApp comum conectado por QR code): manda texto livre.
 *    Propriedades: ZAPI_CANAL (ID do canal) e ZAPI_TOKEN (Secret Key).
 *  - 'meta' (API oficial da Meta / WhatsApp Cloud API): usa modelos aprovados no WhatsApp Manager,
 *    confirmacao_agendamento e lembrete_agendamento (pt_BR), com 5 variáveis:
 *    {{1}} nome da cliente, {{2}} serviço, {{3}} data, {{4}} horário, {{5}} nome do salão.
 *    Propriedades: WA_PHONE_ID e WA_TOKEN.
 * Tokens ficam só nas Propriedades do script (nunca na aba Config, que é pública, nem no código).
 */
const WA_API = 'https://graph.facebook.com/v21.0/';
const ZAPI_API = 'https://api.omni.z-api.io/v1/channels/';
const WA_TPL = { confirmacao: 'confirmacao_agendamento', lembrete: 'lembrete_agendamento' };
const LEMBRETE_HORAS = 24;

function waProps_() { return PropertiesService.getScriptProperties(); }
// Sem escolha salva, continua na Meta (como era antes da Z-API).
function waProv_(p) { return (p || waProps_()).getProperty('WA_PROVEDOR') === 'zapi' ? 'zapi' : 'meta'; }
function waConf_(p, prov) {
  return prov === 'zapi' ? !!p.getProperty('ZAPI_TOKEN') && !!p.getProperty('ZAPI_CANAL')
    : !!p.getProperty('WA_TOKEN') && !!p.getProperty('WA_PHONE_ID');
}
function waOn_() { const p = waProps_(); return p.getProperty('WA_ATIVO') === '1' && waConf_(p, waProv_(p)); }
function waStatus_() {
  const p = waProps_(), prov = waProv_(p);
  return { ativo: p.getProperty('WA_ATIVO') === '1', provedor: prov, configurado: waConf_(p, prov),
    metaConfigurado: waConf_(p, 'meta'), zapiConfigurado: waConf_(p, 'zapi'),
    phoneId: p.getProperty('WA_PHONE_ID') || '', canal: p.getProperty('ZAPI_CANAL') || '',
    ultimoErro: p.getProperty('WA_ULTIMO_ERRO') || '' };
}
function waPhone_(tel) { const t = String(tel || '').replace(/\D/g, ''); return t.length <= 11 ? '55' + t : t; }
function waDate_(d) { const p = String(d).split('-'); return p[2] + '/' + p[1]; }

// Texto livre (Z-API), com as mesmas palavras dos modelos da Meta.
function waTexto_(tipo, v) {
  return tipo === 'lembrete'
    ? 'Oi, ' + v[0] + '! Passando para lembrar do seu horário de ' + v[1] + ' amanhã, ' + v[2] + ', às ' + v[3] + ', no ' + v[4] + '. Até lá!'
    : 'Olá, ' + v[0] + '! Seu horário de ' + v[1] + ' está confirmado para ' + v[2] + ' às ' + v[3] + ', no ' + v[4] + '. Se precisar remarcar, é só responder esta mensagem.';
}

function waSend_(tipo, b) {
  const p = waProps_(), prov = waProv_(p);
  const cfg = getConfig_() || {};
  const vars = [String(b.cliente || '').split(' ')[0] || 'cliente', b.servico || 'atendimento', waDate_(b.data), b.hora, cfg.nome || 'o salão']
    .map(function (v) { return String(v).slice(0, 60); });
  let url, body, token;
  if (prov === 'zapi') {
    url = ZAPI_API + encodeURIComponent(p.getProperty('ZAPI_CANAL')) + '/messages';
    token = p.getProperty('ZAPI_TOKEN');
    body = { recipient: { identifier: waPhone_(b.telefone) }, content: { type: 'TEXT', body: { message: waTexto_(tipo, vars) } } };
  } else {
    url = WA_API + p.getProperty('WA_PHONE_ID') + '/messages';
    token = p.getProperty('WA_TOKEN');
    body = {
      messaging_product: 'whatsapp', to: waPhone_(b.telefone), type: 'template',
      template: { name: WA_TPL[tipo], language: { code: 'pt_BR' },
        components: [{ type: 'body', parameters: vars.map(function (v) { return { type: 'text', text: v }; }) }] }
    };
  }
  let code = 0, txt = '';
  try {
    const r = UrlFetchApp.fetch(url, {
      method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + token }
    });
    code = r.getResponseCode(); txt = r.getContentText();
  } catch (e) { txt = String(e.message || e); }
  if (code >= 200 && code < 300) { p.deleteProperty('WA_ULTIMO_ERRO'); return tipo + ' ' + Utilities.formatDate(new Date(), TZ, 'dd/MM HH:mm'); }
  const msg = waErro_(prov, code, txt);
  p.setProperty('WA_ULTIMO_ERRO', Utilities.formatDate(new Date(), TZ, 'dd/MM HH:mm') + ': ' + msg);
  return 'falhou: ' + msg.slice(0, 120);
}

// Traduz os erros mais comuns para português.
function waErro_(prov, code, txt) {
  let j = {};
  try { j = JSON.parse(txt) || {}; } catch (e) {}
  if (prov === 'meta') return (j.error && j.error.message) || ('Erro ' + code + (txt && !code ? ': ' + txt : ''));
  const det = j.subCode || j.error || j.code || '';
  if (/CHANNEL_DISCONNECTED/.test(txt)) return 'o WhatsApp do canal está desconectado. Leia o QR code no painel da Z-API e tente de novo.';
  if (code === 401) return 'a Z-API não aceitou o token (Secret Key). Confira se copiou certo.';
  if (code === 403) return 'a Z-API recusou o envio (' + (det || 'sem permissão') + '). Confira se o plano/canal está ativo.';
  if (code === 404) return 'canal não encontrado na Z-API. Confira o ID do canal.';
  if (code === 429) return 'limite de envios da Z-API atingido por hoje.';
  return 'Erro ' + (code || '') + ' na Z-API' + (j.message ? ': ' + j.message : det ? ': ' + det : txt && !code ? ': ' + txt : '');
}

function waMark_(id, txt) {
  const r = rows_().filter(function (x) { return x.id === id; })[0];
  if (!r) return;
  const sh = sheet_('Agendamentos', COLS), col = COLS.indexOf('whatsapp') + 1;
  const prev = String(sh.getRange(r._row, col).getValue() || '');
  sh.getRange(r._row, col).setValue(prev ? prev + ' | ' + txt : txt);
}

// Roda de hora em hora (gatilho criado ao ligar o WhatsApp): manda o lembrete ~24h antes.
function enviarLembretes() {
  if (!waOn_()) return;
  const agora = new Date(), limite = new Date(agora.getTime() + LEMBRETE_HORAS * 36e5), minimo = new Date(agora.getTime() + 2 * 36e5);
  rows_().forEach(function (r) {
    if (r.status !== 'agendado' || !r.telefone || /lembrete/.test(r.whatsapp || '')) return;
    const ini = new Date(r.data + 'T' + r.hora + ':00-03:00');
    if (ini > minimo && ini <= limite) waMark_(r.id, waSend_('lembrete', r));
  });
}

function waTrigger_(ligar) {
  const existentes = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'enviarLembretes'; });
  if (ligar && !existentes.length) ScriptApp.newTrigger('enviarLembretes').timeBased().everyHours(1).create();
  if (!ligar) existentes.forEach(function (t) { ScriptApp.deleteTrigger(t); });
}

function adminSetWhats(pin, w) {
  checkPin_(pin);
  w = w || {};
  const p = waProps_();
  if (w.provedor === 'zapi' || w.provedor === 'meta') p.setProperty('WA_PROVEDOR', w.provedor);
  if (w.phoneId !== undefined) { const id = String(w.phoneId).replace(/\D/g, ''); id ? p.setProperty('WA_PHONE_ID', id) : p.deleteProperty('WA_PHONE_ID'); }
  if (w.token) p.setProperty('WA_TOKEN', String(w.token).trim());
  if (w.apagarToken) p.deleteProperty('WA_TOKEN');
  if (w.canal !== undefined) { const c = String(w.canal).replace(/[^0-9A-Za-z_-]/g, ''); c ? p.setProperty('ZAPI_CANAL', c) : p.deleteProperty('ZAPI_CANAL'); }
  if (w.zapiToken) p.setProperty('ZAPI_TOKEN', String(w.zapiToken).trim());
  if (w.ativo !== undefined) p.setProperty('WA_ATIVO', w.ativo ? '1' : '0');
  p.deleteProperty('WA_ULTIMO_ERRO');
  waTrigger_(waOn_());
  return waStatus_();
}

function adminTestWhats(pin, tel) {
  checkPin_(pin);
  const p = waProps_();
  if (!waConf_(p, waProv_(p))) throw new Error(waProv_(p) === 'zapi' ? 'Preencha o ID do canal e o token da Z-API e salve primeiro.' : 'Preencha o ID do número e o token primeiro.');
  const t = String(tel || '').replace(/\D/g, '');
  if (t.length < 10) throw new Error('Digite um WhatsApp com DDD para o teste.');
  const amanha = Utilities.formatDate(new Date(Date.now() + 864e5), TZ, 'yyyy-MM-dd');
  const res = waSend_('confirmacao', { cliente: 'Teste', servico: 'Teste de mensagem', data: amanha, hora: '10:00', telefone: t });
  if (/^falhou/.test(res)) throw new Error('O WhatsApp recusou: ' + res.replace('falhou: ', ''));
  return { ok: true };
}

/* ---------- Deixar o app em branco (modelo para vender) ----------
 * Rode UMA VEZ no editor do Apps Script. Não apaga nada: copia a configuração, as fotos e os
 * agendamentos atuais para abas "Backup ..." e deixa o app com os textos "Preencha aqui".
 * O WhatsApp automático (token e número) continua como está.
 */
function prepararModelo() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const quando = Utilities.formatDate(new Date(), TZ, 'dd-MM HH.mm');
  ['Config', 'Fotos', 'Agendamentos'].forEach(function (n) {
    const sh = ss.getSheetByName(n);
    if (!sh || sh.getLastRow() < 1) return;
    const cp = sh.copyTo(ss).setName('Backup ' + n + ' ' + quando);
    cp.hideSheet();
    if (n === 'Config') sh.getRange('A1').clearContent();
    else if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent();
  });
  acessosSheet_();
  return 'Pronto: app em branco. Os dados antigos estão nas abas ocultas "Backup ... ' + quando + '".';
}

/* ---------- Trazer de volta os dados guardados por prepararModelo ----------
 * Use numa CÓPIA da planilha modelo, para montar o app de uma cliente que já tinha dados.
 * Para cada aba (Config, Fotos, Agendamentos) pega o backup mais recente que tem conteúdo,
 * coloca no lugar da aba atual e esconde a aba atual com o nome "Antes ...". Não apaga nada.
 */
function restaurarBackup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const quando = Utilities.formatDate(new Date(), TZ, 'dd-MM HH.mm');
  const feitos = [];
  ['Config', 'Fotos', 'Agendamentos'].forEach(function (n) {
    const backups = ss.getSheets().filter(function (sh) { return sh.getName().indexOf('Backup ' + n + ' ') === 0; });
    const bk = backups.reverse().filter(function (sh) {
      return n === 'Config' ? sh.getRange('A1').getValue() !== '' : sh.getLastRow() > 1;
    })[0];
    if (!bk) return;
    const atual = ss.getSheetByName(n);
    if (atual) { atual.setName('Antes ' + n + ' ' + quando); atual.hideSheet(); }
    bk.setName(n);
    bk.showSheet();
    feitos.push(n);
  });
  if (!feitos.length) throw new Error('Não achei nenhuma aba "Backup ..." com dados nesta planilha.');
  return 'Pronto: voltaram ' + feitos.join(', ') + '.';
}

// Rode esta função uma vez no editor para autorizar o envio do WhatsApp.
function autorizarWhats() {
  ScriptApp.getProjectTriggers();
  UrlFetchApp.fetch('https://api.omni.z-api.io/', { muteHttpExceptions: true });
  return 'ok';
}
