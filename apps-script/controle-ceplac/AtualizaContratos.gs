/**
 * CONTROLE CEPLAC 2026 · aba "Base Contratos" — atualização automática pelo Contratos.gov.br
 * ------------------------------------------------------------------------------------------
 * Fonte: o robô do Painel SDR baixa o Contratos.gov.br todo dia cedo e publica
 *        contratos_api_ctr.csv (contratos) e contratos_api_emp.csv (NEs de cada contrato).
 *
 * COMO INSTALAR (uma vez):
 *   1. Na planilha: Extensões › Apps Script › "+" › Script › nome "AtualizaContratos" › colar este arquivo › Salvar.
 *   2. Escolher a função  instalarAtualizacaoContratos  e clicar em Executar (autorizar).
 *      Isso liga a rotina diária (9h) e cria o menu "Contratos" na planilha.
 *   3. Para rodar na hora: menu Contratos › Atualizar agora  (ou executar atualizarContratos).
 *
 * O QUE O SCRIPT FAZ (regras combinadas com o David em 07/12/2026):
 *   A Número · B UG (sempre 130010) · H CNPJ · I Fornecedor · J Processo · K Objeto · L/M Vigência
 *   O Valor global · V Modalidade · W Amparo legal · X Nº compra · AC Unidade da compra  ← Contratos.gov.br
 *   C Local e D Formalização ← só preenche quando estão vazios (linha nova); os já classificados ficam
 *   F Categoria ← ATIVO (vigente ou indeterminado) / ENCERRADO (vigência acabou)
 *   N Dias a vencer ← Vig. Fim − hoje, ou "Indeterminado"
 *   Valor Global do Contratos.gov.br é o do PERÍODO VIGENTE (contrato ou última prorrogação), não do contrato inteiro.
 *   Início do Período Atual · Valor Pago no Período · Saldo do Período (Global − Pago no Período) · Valor Pago Total
 *     ← robô (Portal da Transparência 2014–2025 + Tesouro do ano). Indeterminado: período = ano atual e saldo "—".
 *   Valor Mensal ← Valor global ÷ meses do período vigente · indeterminado: Valor global ÷ 12
 *   Valor Anual ← período ≥ 12 meses: mensal × 12 · menor que 12: Valor global · indeterminado: Valor global
 *   Indeterminado = sem data fim, 31/12/2099 ou fim a mais de 20 anos (água/energia).
 *   "Qtd. Meses AAAA Previstos" ← meses do ano AAAA em que o contrato está vigente (mesmo parte do mês);
 *                                  indeterminado vai até 31/12 do ano
 *   "Previsão Gastos AAAA" ← Q × meses do ano
 *   "EMPENHO AAAA EXECUÇÃO" ← NEs do ano AAAA ligadas ao contrato (UG 130010)
 *   "EMPENHO AAAA INSCRITOS EM RP" ← as mesmas NEs, preenchido só depois que o ano AAAA acabou
 *   As colunas de ano são achadas pelo título: criar "Qtd. Meses 2028 Previstos" etc. já passa a valer.
 *   Contrato novo entra no fim, pintado de amarelo, se estiver vigente E (tiver NE do ano atual OU tiver começado há menos de 12 meses).
 *   NÃO MEXE: E Tipo, G CNPJ10, Responsável, UNIDADE, Observações, Pendências, Próximo encaminhamento.
 *   Tudo que muda fica registrado na aba "Log atualização".
 */
const CTR_URL = 'https://raw.githubusercontent.com/painel-sdr/transferegov-sdr/dados/contratos_api_ctr.csv';
const EMP_URL = 'https://raw.githubusercontent.com/painel-sdr/transferegov-sdr/dados/contratos_api_emp.csv';
const NE_URL = 'https://raw.githubusercontent.com/painel-sdr/transferegov-sdr/dados/ceplac/ceplac_ne.json';   // NEs da 130010: favorecido e restos a pagar por ano
const PAGO_URL = 'https://raw.githubusercontent.com/painel-sdr/transferegov-sdr/dados/contratos_pago.csv';   // pago por contrato (Portal 2014–2025 + Tesouro do ano)
const CTR_ABA = 'Base Contratos', CTR_LOG = 'Log atualização', CTR_UG = '130010', CTR_UG_TXT = '130010 - CEPLAC/DIRET/DF';
const AMARELO = '#fff2a8';
const UF_DA_UG = { '130122': 'BA', '130125': 'AM', '130126': 'PA', '130127': 'ES', '130128': 'RO', '130129': 'MT' };

function instalarAtualizacaoContratos() {
  const ss = SpreadsheetApp.getActive();
  ScriptApp.getProjectTriggers().filter(t => /^(atualizarContratos|menuContratos)$/.test(t.getHandlerFunction())).forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('atualizarContratos').timeBased().everyDays(1).atHour(9).inTimezone('America/Sao_Paulo').create();
  ScriptApp.newTrigger('menuContratos').forSpreadsheet(ss).onOpen().create();
  menuContratos();
  ss.toast('Atualização diária ligada (9h) e menu "Contratos" criado.', 'Contratos', 8);
}
function menuContratos() {
  SpreadsheetApp.getUi().createMenu('Contratos').addItem('Atualizar agora', 'atualizarContratos').addItem('Ver log de atualização', 'abrirLogContratos').addToUi();
}
function abrirLogContratos() { const s = SpreadsheetApp.getActive().getSheetByName(CTR_LOG); if (s) s.activate(); }

/* ---------- utilidades ---------- */
const semAc = s => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const dig = s => String(s == null ? '' : s).replace(/\D/g, '');
const numBR = s => { s = String(s == null ? '' : s).trim(); if (!s) return null; const v = Number(s.indexOf(',') >= 0 ? s.replace(/\./g, '').replace(',', '.') : s); return isNaN(v) ? null : v; };
function dataISO(s) { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? new Date(+m[1], +m[2] - 1, +m[3], 12) : null; }   // meio-dia: o dia não muda com fuso do script × fuso da planilha
function comoData(v) {
  if (v instanceof Date) return v;
  const m = String(v || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null;
}
const txtLog = v => v instanceof Date ? Utilities.formatDate(v, 'America/Sao_Paulo', 'dd/MM/yyyy') : (typeof v === 'number' ? (Math.round(v * 100) / 100).toString().replace('.', ',') : String(v == null ? '' : v));
const r2 = v => Math.round(v * 100) / 100;
function lerCsv(url) {
  const r = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('Não consegui baixar ' + url + ' (HTTP ' + r.getResponseCode() + ')');
  const v = Utilities.parseCsv(r.getContentText('UTF-8')); const cab = v.shift();
  return v.filter(l => l.length > 1).map(l => { const o = {}; cab.forEach((c, i) => o[c] = l[i]); return o; });
}
function mesesDuracao(ini, fim) { if (!ini || !fim) return null; return Math.max(1, Math.round((fim - ini) / 86400000 / 30.4375)); }
function mesesNoAno(ini, fim, ano) {   // meses do ano em que o contrato está vigente (conta o mês mesmo que parcial)
  const a = new Date(ano, 0, 1), b = new Date(ano, 11, 31), f = fim || b;
  if (!ini || f < a || ini > b) return 0;
  const i0 = ini < a ? a : ini, f0 = f > b ? b : f;
  return f0.getMonth() - i0.getMonth() + 1;
}
function formalizacao(c) {
  const o = semAc(c['Objeto']), cat = semAc(c['Categoria']), tipo = semAc(c['Tipo']);
  if (tipo === 'EMPENHO') return 'OUTROS';
  if (/FUNDACAO|FUNARBE|FUNDEPAG|APOIO ADMINISTRATIVO E FINANCEIRO/.test(o + ' ' + semAc(c['Fornecedor']))) return 'OUTRAS FORMALIZAÇÕES';
  if (/CONTINU|ENERGIA ELETRICA|AGUA (POTAVEL|TRATADA|ENCANADA)|ESGOT|SANEAMENTO|COMUNICACAO MULTIMIDIA|INTERNET/.test(o) && !/AGUA MINERAL/.test(o)) return 'CONTRATAÇÃO CONTINUADA';
  if (cat === 'COMPRAS' || /AQUISICAO|REGISTRO DE PRECO|FORNECIMENTO DE (CAFE|LEITE|AGUA MINERAL|GENEROS)/.test(o)) return 'ATA';
  return 'ATA';
}
const UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];
const NOMES_UF = { 'BAHIA': 'BA', 'PARA': 'PA', 'RONDONIA': 'RO', 'AMAZONAS': 'AM', 'ESPIRITO SANTO': 'ES', 'MATO GROSSO': 'MT', 'DISTRITO FEDERAL': 'DF', 'TOCANTINS': 'TO',
  'LINHARES': 'ES', 'ILHEUS': 'BA', 'ITABUNA': 'BA', 'BELEM': 'PA', 'ALTAMIRA': 'PA', 'MEDICILANDIA': 'PA', 'TOME-ACU': 'PA', 'ARIQUEMES': 'RO', 'JARU': 'RO', 'OURO PRETO': 'RO', 'PORTO VELHO': 'RO', 'MANAUS': 'AM', 'ALTA FLORESTA': 'MT', 'BRASILIA': 'DF' };
function localDe(c) {
  if (UF_DA_UG[c['UG de origem']]) return UF_DA_UG[c['UG de origem']];
  const o = semAc(c['Objeto']);
  const m = o.match(/[\/\- ](AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)(\b|$)/); if (m && UFS.indexOf(m[1]) >= 0) return m[1];
  for (const n in NOMES_UF) if (o.indexOf(n) >= 0) return NOMES_UF[n];
  return 'DF';
}

/* ---------- rotina principal ---------- */
function atualizarContratos() {
  const lock = LockService.getDocumentLock(); if (!lock.tryLock(30000)) return;
  try {
    const ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(CTR_ABA);
    if (!sh) throw new Error('Aba "' + CTR_ABA + '" não encontrada.');
    const api = lerCsv(CTR_URL).filter(c => String(c['UG atual']) === CTR_UG), emp = lerCsv(EMP_URL);
    let pago = {}; try { lerCsv(PAGO_URL).forEach(p => pago[p['ID contrato (API)']] = p); } catch (e) { pago = null; }   // sem o arquivo: não mexe nas colunas de pago
    const hoje = new Date(); hoje.setHours(0, 0, 0, 0); const anoAtual = hoje.getFullYear();

    // colunas pelo título (independe de posição)
    const nt = t => semAc(t).replace(/\s+/g, ' ').trim();   // título com quebra de linha ou espaço duplo vale igual
    const ult = sh.getLastColumn(), cab = sh.getRange(1, 1, 1, ult).getValues()[0].map(nt);
    // título exato; senão, o que começa com ele (ex.: "Valor Global Período Vigente", "Início do Período Atual (Contrato ou…)")
    const col = (...ts) => { for (const t of ts) { const i = cab.indexOf(nt(t)); if (i >= 0) return i; }
      for (const t of ts) { const i = cab.findIndex(c => c.startsWith(nt(t))); if (i >= 0) return i; } return -1; };
    const C = { num: col('Número do Contrato'), ug: col('Unidade Gestora Origem do Contrato'), local: col('Local de Atuação'), form: col('Formalização'), cat: col('Categoria'),
      cnpj: col('CNPJ'), forn: col('Fornecedor'), proc: col('Processo Raiz'), obj: col('Objeto'), ini: col('Vig. Início'), fim: col('Vig. Fim'), dias: col('Dias a Vencer'),
      glob: col('Valor Global Período Vigente', 'Valor Global'), anual: col('Valor Anual 12 meses'), mens: col('Valor Mensal'), modal: col('Modalidade da Compra'), amparo: col('Amparo Legal'),
      ncompra: col('Número Compra'), ucompra: col('Unidade da Compra'),
      perIni: col('Início do Período Atual'), pagoPer: col('Valor Pago no Período'), saldoPer: col('Saldo do Período'), pagoTot: col('Valor Pago Total', 'Valor Pago no Total') };
    ['num', 'cnpj', 'glob'].forEach(k => { if (C[k] < 0) throw new Error('Coluna não encontrada: ' + k); });
    const anos = [];   // colunas por ano: meses, previsão, empenho execução, empenho RP
    cab.forEach((t, i) => { let m;
      if ((m = t.match(/^QTD\. MESES (\d{4}) PREVISTOS/))) anos.push({ tipo: 'meses', ano: +m[1], i: i });
      else if ((m = t.match(/^PREVISAO GASTOS (\d{4})/))) anos.push({ tipo: 'prev', ano: +m[1], i: i });
      else if ((m = t.match(/^EMPENHO (\d{4}) EXECUCAO/))) anos.push({ tipo: 'exe', ano: +m[1], i: i });
      else if ((m = t.match(/^EMPENHO (\d{4}) INSCRITOS EM RP/))) anos.push({ tipo: 'rp', ano: +m[1], i: i }); });

    // NEs por contrato (só UG 130010). NE ligada a mais de um contrato: fica com o contrato do mesmo CNPJ do favorecido da NE
    // (ex.: 2026NE000095, da EDP, ligada também ao 00001/2025 da Força Tática); empate: o mais recente
    let NE = null; try { NE = JSON.parse(UrlFetchApp.fetch(NE_URL, { muteHttpExceptions: true }).getContentText()).nes; } catch (e) { NE = null; }
    const neDe = n => NE ? NE[CTR_UG + '|' + n] : null;
    // inscrita em restos a pagar no ano seguinte (processados ou não processados); sem o arquivo de NEs, lista todas do ano
    const inscritaRP = (n, ano) => { if (!NE) return true; const x = neDe(n), y = x && x.y && x.y[String(ano)]; return !!(y && ((+y[3] || 0) + (+y[6] || 0)) > 0.004); };
    const nesDe = {}, donoNe = {};
    const iniDe = {}, cnpjDe = {}; api.forEach(c => { iniDe[c['ID contrato (API)']] = c['Início vigência'] || ''; cnpjDe[c['ID contrato (API)']] = dig(c['CNPJ/CPF']); });
    const mesmoCnpj = (id, ne) => { const x = neDe(ne); return !!(x && x.c && dig(x.c) === cnpjDe[id]); };
    emp.filter(e => String(e['UG da NE']) === CTR_UG).forEach(e => {
      const id = e['ID contrato (API)'], ne = String(e['Nota de empenho']).trim(); if (!ne) return;
      const at = donoNe[ne]; if (!at) { donoNe[ne] = id; return; }
      const a1 = mesmoCnpj(at, ne), a2 = mesmoCnpj(id, ne);
      if ((a2 && !a1) || (a2 === a1 && iniDe[id] > iniDe[at])) donoNe[ne] = id; });
    Object.keys(donoNe).forEach(ne => (nesDe[donoNe[ne]] = nesDe[donoNe[ne]] || []).push(ne));

    // casar planilha × Contratos.gov.br: número + CNPJ (número sozinho se só houver um)
    const porNum = {}; api.forEach(c => (porNum[semAc(c['Nº contrato'])] = porNum[semAc(c['Nº contrato'])] || []).push(c));
    const acha = (n, cnpj) => { const cs = porNum[semAc(n)] || []; if (cs.length <= 1) return cs[0] || null;
      const k = cs.filter(c => dig(c['CNPJ/CPF']) === dig(cnpj)); const z = k.length ? k : cs;
      return z.sort((a, b) => (a['UG de origem'] === CTR_UG ? -1 : 0) - (b['UG de origem'] === CTR_UG ? -1 : 0) || String(b['Início vigência']).localeCompare(String(a['Início vigência'])))[0]; };

    // nome das unidades de compra ("130128 - CEPLAC/SUERO/RO"): da própria coluna e do log (recupera o nome que a rodada de 08/12 trocou só pelo código)
    const nomeUC = { [CTR_UG]: CTR_UG_TXT };
    const lgUC = ss.getSheetByName(CTR_LOG);
    if (lgUC && lgUC.getLastRow() > 1) lgUC.getRange(2, 1, lgUC.getLastRow() - 1, 5).getValues().forEach(r => {
      if (String(r[2]) === 'Unidade da Compra' && / - /.test(String(r[3]))) nomeUC[dig(r[3]).slice(0, 6)] = String(r[3]).trim(); });
    const nLin = Math.max(0, sh.getLastRow() - 1);
    const vals = nLin ? sh.getRange(2, 1, nLin, ult).getValues() : [];
    if (api.length < 10) throw new Error('O arquivo do Contratos.gov.br veio com ' + api.length + ' contratos (a API deles falhou na rodada do robô). Nada foi alterado; rode de novo depois.');
    const avisos = [], usados = {}, log = [], agora = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'dd/MM/yyyy HH:mm');

    function calcula(c, linhaAtual) {   // devolve {índice: valor} das colunas automáticas
      const o = {}, ini = dataISO(c['Início vigência']); let fim = dataISO(c['Fim vigência']);
      const indet = !fim || fim.getFullYear() >= 2099 || fim.getFullYear() > hoje.getFullYear() + 20; if (indet) fim = null;
      const pg = pago ? (pago[c['ID contrato (API)']] || {}) : null, perIni = (pg && dataISO(pg['Início período atual'])) || ini;
      let glob = numBR(c['Valor global']) || 0; const dur = indet ? null : mesesDuracao(perIni, fim);   // valor global é do período vigente
      // queda de mais de 30% no mesmo contrato (mesmo CNPJ) não é supressão (limite legal 25%): é erro de cadastro no Contratos.gov.br
      // (ex.: 00026/2025, apostilamento de repactuação registrado com valor global de R$ 5.129,48). Mantém o da planilha e avisa no log.
      if (linhaAtual && C.glob >= 0) { const g0 = numBR(linhaAtual[C.glob]) || Number(linhaAtual[C.glob]) || 0;
        if (g0 > 0 && glob < 0.7 * g0 && dig(linhaAtual[C.cnpj]) === dig(c['CNPJ/CPF'])) { avisos.push([c['Nº contrato'], 'VERIFICAR VALOR GLOBAL', g0, glob]); glob = g0; } }
      const mens = indet ? r2(glob / 12) : r2(glob / dur), anual = indet ? glob : (dur >= 12 ? r2(mens * 12) : glob);
      const set = (k, v) => { if (k >= 0) o[k] = v; };
      set(C.num, c['Nº contrato']); set(C.ug, CTR_UG_TXT);
      if (C.local >= 0 && !String(linhaAtual ? linhaAtual[C.local] : '').trim()) set(C.local, localDe(c));
      if (C.form >= 0 && !String(linhaAtual ? linhaAtual[C.form] : '').trim()) set(C.form, formalizacao(c));
      set(C.cat, (indet || fim >= hoje) ? 'ATIVO' : 'ENCERRADO');
      const d = dig(c['CNPJ/CPF']); set(C.cnpj, d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : c['CNPJ/CPF']);
      set(C.forn, String(c['Fornecedor'] || '').replace(/^\d{2}\.\d{3}\.\d{3}\s+/, '').trim());   // MEI: tira o começo do CNPJ que vem no nome
      set(C.proc, c['Processo']); set(C.obj, String(c['Objeto'] || '').trim());
      set(C.ini, ini || ''); set(C.fim, indet ? 'Indeterminado' : fim);
      set(C.dias, indet ? 'Indeterminado' : Math.round((fim - hoje) / 86400000));
      set(C.glob, glob); set(C.anual, anual); set(C.mens, mens);
      if (pg) { const pp = Number(pg['Pago no período'] || 0), pt = Number(pg['Pago total'] || 0);
        set(C.perIni, perIni || ''); set(C.pagoPer, r2(pp)); set(C.saldoPer, indet ? '—' : r2(glob - pp)); set(C.pagoTot, r2(pt)); }
      set(C.modal, c['Modalidade'] || ''); if (c['Amparo legal'] !== undefined) set(C.amparo, c['Amparo legal']);
      if (c['Nº compra'] !== undefined) set(C.ncompra, c['Nº compra']); if (c['Unidade da compra'] !== undefined && C.ucompra >= 0) {   // mantém "130010 - CEPLAC/DIRET/DF" quando o código é o mesmo
        const uc = String(c['Unidade da compra'] || ''), atual = String(linhaAtual ? linhaAtual[C.ucompra] : '');
        const cod = dig(uc).slice(0, 6), comNome = nomeUC[cod] || uc;
        if (!uc || dig(atual).slice(0, 6) !== cod || (!/ - /.test(atual) && comNome !== uc)) set(C.ucompra, comNome); }
      const nes = (nesDe[c['ID contrato (API)']] || []).slice().sort();
      anos.forEach(a => {
        if (a.tipo === 'meses') o[a.i] = mesesNoAno(ini, fim, a.ano);
        else if (a.tipo === 'prev') o[a.i] = r2(mens * mesesNoAno(ini, fim, a.ano));
        else if (a.tipo === 'exe') o[a.i] = nes.filter(n => n.slice(0, 4) === String(a.ano)).join('\n') || '-';
        else if (a.tipo === 'rp' && anoAtual > a.ano) o[a.i] = nes.filter(n => n.slice(0, 4) === String(a.ano) && inscritaRP(n, a.ano + 1)).join('\n') || '-';
      });
      return o;
    }
    const igual = (a, b) => { if (a instanceof Date || b instanceof Date) return txtLog(a) === txtLog(b);
      if (typeof a === 'number' || typeof b === 'number') return Math.abs((Number(a) || 0) - (Number(b) || 0)) < 0.005 && String(a).trim() !== '';
      return String(a == null ? '' : a).trim() === String(b == null ? '' : b).trim(); };

    // 1) linhas que já existem
    let mudou = 0;
    vals.forEach((l, k) => {
      const n = String(l[C.num] || '').trim(); if (!n) return;
      const c = acha(n, l[C.cnpj]); if (!c) return;
      usados[c['ID contrato (API)']] = 1;
      const novo = calcula(c, l);
      Object.keys(novo).forEach(i => { if (!igual(l[i], novo[i])) {
        if (+i !== C.dias) log.push([agora, n, sh.getRange(1, +i + 1).getValue(), txtLog(l[i]), txtLog(novo[i])]);
        l[i] = novo[i]; mudou++; } });
    });
    // grava só as colunas automáticas (as manuais ficam intocadas)
    const idxAuto = new Set(); Object.keys(C).forEach(k => { if (C[k] >= 0 && ['local', 'form'].indexOf(k) < 0) idxAuto.add(C[k]); }); anos.forEach(a => idxAuto.add(a.i));
    if (C.local >= 0) idxAuto.add(C.local); if (C.form >= 0) idxAuto.add(C.form);
    if (nLin) idxAuto.forEach(i => sh.getRange(2, i + 1, nLin, 1).setValues(vals.map(l => [l[i]])));
    if (nLin && C.saldoPer >= 0) sh.getRange(2, C.saldoPer + 1, nLin, 1).setFontColors(vals.map(l => [typeof l[C.saldoPer] === 'number' && l[C.saldoPer] < -0.01 ? '#c5221f' : '#000000']));   // saldo negativo em vermelho: conferir

    // 2) contratos novos: vigentes e com NE do ano atual ou do anterior
    const novos = api.filter(c => !usados[c['ID contrato (API)']]).filter(c => {
      const fim = dataISO(c['Fim vigência']), indet = !fim || fim.getFullYear() >= 2099 || fim.getFullYear() > anoAtual + 20;
      const nes = nesDe[c['ID contrato (API)']] || [];
      const ini = dataISO(c['Início vigência']), umAno = new Date(hoje.getFullYear() - 1, hoje.getMonth(), hoje.getDate());
      // contrato velho (ex.: água de 2017/2022 já substituído) só entra se tiver NE do ano atual; contrato recente (até 12 meses) entra mesmo sem NE
      return String(c['Situação']).toUpperCase() === 'ATIVO' && (indet || fim >= hoje) && (nes.some(n => +n.slice(0, 4) === anoAtual) || (ini && ini >= umAno)); });
    if (novos.length) {
      const ini = sh.getLastRow() + 1;
      const linhas = novos.map(c => { const l = new Array(ult).fill(''); const o = calcula(c, null); Object.keys(o).forEach(i => l[i] = o[i]); return l; });
      sh.getRange(ini, 1, linhas.length, ult).setValues(linhas);
      if (nLin) sh.getRange(2, 1, 1, ult).copyTo(sh.getRange(ini, 1, linhas.length, ult), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      sh.getRange(ini, 1, linhas.length, ult).setBackground(AMARELO);
      novos.forEach(c => log.push([agora, c['Nº contrato'], 'CONTRATO NOVO', '', c['Fornecedor'] + ' · ' + (c['Fim vigência'] || 'indeterminado')]));
    }

    // 3) log
    let lg = ss.getSheetByName(CTR_LOG);
    if (!lg) { lg = ss.insertSheet(CTR_LOG); lg.appendRow(['Quando', 'Contrato', 'Coluna', 'Antes', 'Depois']); lg.getRange(1, 1, 1, 5).setFontWeight('bold').setBackground('#1f4e78').setFontColor('#fff'); lg.setFrozenRows(1); }
    avisos.forEach(v => log.push([agora, v[0], v[1], txtLog(v[2]), 'Contratos.gov.br: ' + txtLog(v[3]) + ' (mantido o da planilha)']));
    if (log.length) lg.getRange(lg.getLastRow() + 1, 1, log.length, 5).setValues(log);
    lg.appendRow([agora, '—', 'RESUMO', '', 'contratos na API: ' + api.length + ' · células alteradas: ' + mudou + ' · novos: ' + novos.length]);
    ss.toast('Contratos atualizados: ' + mudou + ' células alteradas, ' + novos.length + ' contrato(s) novo(s).', 'Contratos', 8);
  } finally { lock.releaseLock(); }
}
