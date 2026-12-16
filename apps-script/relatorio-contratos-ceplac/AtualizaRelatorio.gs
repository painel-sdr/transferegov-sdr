/**
 * Relatório de Contratos CEPLAC 2026 · UG 130010 — atualização automática (1x por dia, às 8h).
 *
 * Lê o arquivo que o robô do Painel SDR gera a cada rodada (ceplac/relatorio_contratos.json, ramo "dados")
 * e reescreve as abas "Contratos" e "Empenhos":
 *   · contratos novos entram na lista, com as fórmulas;
 *   · meses pagos, notas de empenho e saldos ficam com os dados do Tesouro do dia;
 *   · a coluna "Repactuação a pagar" (digitada pela equipe) NUNCA é apagada: fica presa ao número do contrato;
 *   · o que mudou vai para a aba "Log".
 *
 * Como instalar: Extensões › Apps Script › cole este arquivo › salve › recarregue a planilha ›
 * menu Relatório › Atualizar agora (autorize) › menu Relatório › Instalar atualização diária (8h).
 */
const URL_REL = 'https://raw.githubusercontent.com/painel-sdr/transferegov-sdr/dados/ceplac/relatorio_contratos.json';
const ABA_C = 'Contratos', ABA_E = 'Empenhos', ABA_LOG = 'Log';
const PRI = 9;               // primeira linha de contrato
const NCOL = 30;             // A:AD
const BRL = '"R$" #,##0.00;[Red]-"R$" #,##0.00;"—"';
const MESES = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Relatório')
    .addItem('Atualizar agora', 'atualizarRelatorio')
    .addItem('Instalar atualização diária (8h)', 'instalarDiaria')
    .addItem('Desligar atualização diária', 'desligarDiaria')
    .addToUi();
}

function instalarDiaria() {
  desligarDiaria(true);
  ScriptApp.newTrigger('atualizarRelatorio').timeBased().everyDays(1).atHour(8).nearMinute(0)
    .inTimezone('America/Sao_Paulo').create();
  aviso_('Atualização diária ligada: todo dia às 8h.');
}

function desligarDiaria(silencioso) {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'atualizarRelatorio')
    .forEach(t => ScriptApp.deleteTrigger(t));
  if (silencioso !== true) aviso_('Atualização diária desligada.');
}

function aviso_(msg) {
  try { SpreadsheetApp.getActive().toast(msg, 'Relatório', 6); } catch (e) { /* sem interface (gatilho) */ }
}

function atualizarRelatorio() {
  const ss = SpreadsheetApp.getActive();
  const agora = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'dd/MM/yyyy HH:mm');
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(30000)) return;
  try {
    // ---------- dados do robô ----------
    const r = UrlFetchApp.fetch(URL_REL + '?t=' + Date.now(), {muteHttpExceptions: true});
    if (r.getResponseCode() !== 200) { log_(ss, agora, 'ERRO', '', 'Arquivo do robô não respondeu (' + r.getResponseCode() + '). Nada foi alterado.'); return; }
    const d = JSON.parse(r.getContentText());
    if (!d.contratos || d.contratos.length < 10) { log_(ss, agora, 'ERRO', '', 'Arquivo do robô veio vazio. Nada foi alterado.'); return; }

    const sh = ss.getSheetByName(ABA_C), se = ss.getSheetByName(ABA_E);
    if (!sh || !se) throw new Error('Abas "Contratos" e "Empenhos" não encontradas.');

    // ---------- o que já está na planilha ----------
    // 11/12/2026: a estrutura da equipe é preservada.
    //  · linha com a coluna B em AMARELO = incluída à mão (contrato em publicação): o script não mexe nela;
    //  · nos contratos do robô, mês a pagar que a equipe digitou (número no lugar da fórmula =-média) fica como está,
    //    até chegar pagamento daquele mês; os pagos, empenhos e saldos atualizam normalmente;
    //  · contrato novo do robô só entra se não houver linha amarela com o mesmo número ou fornecedor.
    const antUlt = ultimaLinhaContrato_(sh);
    const repac = {}, antigos = {}, ant = [];
    if (antUlt >= PRI) {
      const rg = sh.getRange(PRI, 1, antUlt - PRI + 1, NCOL), vs = rg.getValues(), fs = rg.getFormulas(), bg = sh.getRange(PRI, 2, antUlt - PRI + 1, 1).getBackgrounds();
      vs.forEach((l, k) => {
        const n = String(l[0] || '').trim();
        if ((!n && !String(l[1] || '').trim()) || n.indexOf('TOTAL') === 0) return;
        const am = amarelo_(bg[k][0]);
        ant.push({ n: n, v: l, f: fs[k], amarela: am, cor: bg[k][0] });
        if (n) antigos[n] = true;
        if (l[23] !== '' && l[23] !== null && Number(l[23]) !== 0) repac[n] = l[23];   // X = Repactuação a pagar
      });
    }
    const saldoAnt = {};
    const eUltAnt = se.getLastRow();
    if (eUltAnt >= 5) se.getRange(5, 1, eUltAnt - 4, 10).getValues().forEach(l => { if (l[2]) saldoAnt[l[2]] = Number(l[9]) || 0; });

    // ---------- aba Empenhos ----------
    const E = d.empenhos || [];
    if (eUltAnt >= 5) se.getRange(5, 1, eUltAnt - 4, 13).clearContent();
    // coluna L: saldo a liquidar do SIAFI (CONRAZÃO) quando for mais novo que o Tesouro; o Saldo (J) usa ele quando houver
    se.getRange(4, 12).setValue(d.siafi ? 'A liquidar SIAFI (' + d.siafi + ')' : 'A liquidar SIAFI').setFontWeight('bold').setBackground('#1f5f43').setFontColor('#ffffff').setWrap(true);
    // 16/12/2026: coluna M = liquidado. O Saldo (J) da NE do ano é o "a liquidar" (empenhado − cancelado − liquidado),
    // o mesmo da conta 622920101 do SIAFI. Antes era empenhado − pago e nunca batia com o CONRAZÃO.
    se.getRange(4, 13).setValue('Liquidado em ' + d.ano + ' (RAP: pago)').setFontWeight('bold').setBackground('#1f5f43').setFontColor('#ffffff').setWrap(true);
    se.getRange(4, 10).setValue('Saldo (a liquidar; RAP: a pagar)');
    const ultE = 4 + Math.max(E.length, 1);
    const saldoNe = {};
    if (E.length) {
      const linE = E.map((e, i) => {
        const rr = 5 + i;
        const sf = e.siafi !== undefined && e.siafi !== null;
        const lq = (e.liq !== undefined && e.liq !== null) ? e.liq : e.pago;
        saldoNe[e.ne] = sf ? e.siafi : e.emp - e.canc - lq;
        return [e.ctr, e.fav, e.ne, e.ano, e.nat, e.acao, e.emp, e.canc, e.pago,
                '=IF(L' + rr + '<>"",L' + rr + ',G' + rr + '-H' + rr + '-M' + rr + ')',
                '=IF(J' + rr + '<=0.004,"Zerada",IF(I' + rr + '=0,"Sem pagamento em ' + d.ano + '","Com saldo"))', sf ? e.siafi : '', lq];
      });
      se.getRange(5, 1, linE.length, 13).setValues(loc_(linE));
      se.getRange(5, 7, linE.length, 4).setNumberFormat(BRL); se.getRange(5, 12, linE.length, 2).setNumberFormat(BRL);
      se.getRange(5, 1, linE.length, 13).setBorder(true, true, true, true, true, true, '#d5ddd8', SpreadsheetApp.BorderStyle.SOLID);
      se.getRange(5, 10, linE.length, 1).setFontWeight('bold');
    }
    if (se.getFilter()) se.getFilter().remove();
    se.getRange(4, 1, ultE - 3, 13).createFilter();

    // ---------- aba Contratos ----------
    const C = d.contratos, porN = {}; C.forEach(c => porN[c.n] = c);
    const nrm = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const amarelas = ant.filter(a => a.amarela);
    const jaAmarela = c => amarelas.some(a => (a.n && a.n === c.n) || (nrm(a.v[1]) && nrm(c.fav) && (nrm(a.v[1]).indexOf(nrm(c.fav).slice(0, 18)) === 0 || nrm(c.fav).indexOf(nrm(a.v[1]).slice(0, 18)) === 0)));
    // ordem: a da planilha (amarelas e do robô onde estão); contratos novos do robô no fim
    const ordem = [], usados = {}, puladosAmarela = [];
    ant.forEach(a => {
      if (a.amarela) { ordem.push({ tipo: 'amarela', a: a }); if (a.n) usados[a.n] = true; return; }
      if (a.n && porN[a.n] && !usados[a.n]) { ordem.push({ tipo: 'robo', c: porN[a.n], a: a }); usados[a.n] = true; }
    });
    C.forEach(c => { if (usados[c.n]) return; if (jaAmarela(c)) { puladosAmarela.push(c.n); return; } ordem.push({ tipo: 'robo', c: c, a: null }); usados[c.n] = true; });
    const ULT = PRI + ordem.length - 1, TOT = ULT + 1;
    const fim = Math.max(antUlt + 1, TOT);
    sh.getRange(PRI, 1, fim - PRI + 1, NCOL).clearContent();
    const fmtBR = v => 'R$ ' + Number(v).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    const calc = rr => ['=SUMIF(I' + rr + ':U' + rr + ',">0")', '=SUMIF(I' + rr + ':U' + rr + ',"<0")'];
    const calc2 = rr => ['=W' + rr + '-X' + rr];
    const calc3 = rr => ['=SUMIF(Empenhos!$A$5:$A$' + ultE + ',A' + rr + ',Empenhos!$J$5:$J$' + ultE + ')', '=MAX(0,-Y' + rr + '-AA' + rr + ')', '=MAX(0,AA' + rr + '+Y' + rr + ')'];
    const ehMedia = f => /^=-\$?H\$?\d+$/i.test(String(f || '').replace(/\s/g, ''));
    let mantidos = 0, pagoChegou = 0;
    const linhas = ordem.map((o, i) => {
      const rr = PRI + i;
      if (o.tipo === 'amarela') {   // linha da equipe: tudo como está (só as fórmulas da própria linha acompanham a posição)
        const v = o.a.v, f = o.a.f, cel = j => f[j] ? (ehMedia(f[j]) ? '=-$H' + rr : f[j]) : v[j];
        const base = []; for (let j = 0; j < 21; j++) base.push(cel(j));
        return base.concat(calc(rr), [v[23] === null ? '' : v[23]], calc2(rr), [cel(25)], calc3(rr), [cel(29)]);
      }
      const c = o.c, a = o.a;
      const meses = c.ms.map((val, k) => {
        const rob = c.pend[k] ? '=-$H' + rr : (Math.abs(val) > 0.004 ? val : 0);
        if (!a) return rob;
        const fa = a.f[8 + k], va = a.v[8 + k];
        const digitado = !fa && va !== '' && va !== null && Number(va) <= 0 && (c.pend[k] || Number(va) < 0);   // número digitado no lugar da fórmula
        if (!digitado) return rob;
        if (!c.pend[k] && val > 0.004) { pagoChegou++; log_(ss, agora, 'PAGO CHEGOU', c.n, MESES_COL_[k] + ': ' + fmtBR(va) + ' (digitado) → ' + fmtBR(val) + ' (pago)'); return val; }
        mantidos++; return va;
      });
      const nes = E.filter(e => e.ctr === c.n).map(e => e.ne + ' · ' + fmtBR(saldoNe[e.ne])).join('\n');
      const vf = c.fim && c.fim !== 'Indeterminado' ? new Date(c.fim + 'T12:00:00') : 'Indeterminado';
      return [c.n, c.fav, c.tipo, c.uf, c.sit, vf, c.mensal, c.parc || 0].concat(meses).concat(calc(rr),
        [repac[c.n] !== undefined ? repac[c.n] : ''], calc2(rr), [nes], calc3(rr), [c.acum]);
    });
    sh.getRange(PRI, 1, linhas.length, NCOL).setValues(loc_(linhas));
    // cor de fundo: linhas do robô sem cor (a TOTAL pode ter mudado de lugar); as amarelas ficam como a equipe deixou
    ordem.forEach((o, i) => { if (o.tipo !== 'amarela') sh.getRange(PRI + i, 1, 1, NCOL).setBackground(null).setFontColor(null).setFontWeight('normal'); });
    for (let r = PRI + linhas.length; r <= fim; r++) sh.getRange(r, 1, 1, NCOL).setBackground(null).setFontColor(null).setFontWeight('normal');

    // formatos
    const n = linhas.length;
    if (!n) return;
    sh.getRange(PRI, 1, n, NCOL).setBorder(true, true, true, true, true, true, '#d5ddd8', SpreadsheetApp.BorderStyle.SOLID)
      .setVerticalAlignment('top').setFontSize(10);
    sh.getRange(PRI, 1, n, 1).setFontWeight('bold');
    sh.getRange(PRI, 6, n, 1).setNumberFormat('dd/mm/yyyy').setHorizontalAlignment('center');
    sh.getRange(PRI, 7, n, 19).setNumberFormat(BRL);      // G..Y
    sh.getRange(PRI, 27, n, 4).setNumberFormat(BRL);      // AA..AD
    ordem.forEach((o, i) => { if (o.tipo !== 'amarela') sh.getRange(PRI + i, 24).setBackground('#fff6cc'); });  // X Repactuação
    sh.getRange(PRI, 26, n, 1).setWrap(true).setFontSize(9);
    [22, 25, 27].forEach(j => sh.getRange(PRI, j, n, 1).setFontWeight('bold'));

    // linha TOTAL
    const tot = ['TOTAL (respeita o filtro)', '', '', '', '', '', '', ''];
    for (let j = 9; j <= NCOL; j++) {
      const L = colL_(j);
      tot.push(j === 26 ? '' : '=SUBTOTAL(9,' + L + PRI + ':' + L + ULT + ')');
    }
    sh.getRange(TOT, 1, 1, NCOL).setValues(loc_([tot])).setBackground('#0f3d2b').setFontColor('#ffffff').setFontWeight('bold');
    sh.getRange(TOT, 9, 1, NCOL - 8).setNumberFormat(BRL);

    // cartões do topo (Atrasado = competências a pagar até o mês retrasado)
    const mesAt = Number(Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'M'));
    const colAtr = colL_(9 + Math.max(mesAt - 2, 0));
    sh.getRange(4, 3).setValue('Atrasado (até ' + (mesAt >= 3 ? MESES[mesAt - 3] + '.' + String(d.ano).slice(2) : 'DEZ.' + String(d.ano - 1).slice(2)) + ')');
    [['=SUBTOTAL(9,V' + PRI + ':V' + ULT + ')', 1],
     ['=SUMPRODUCT((I' + PRI + ':' + colAtr + ULT + '<0)*I' + PRI + ':' + colAtr + ULT + ')', 3],
     ['=SUBTOTAL(9,W' + PRI + ':W' + ULT + ')', 5], ['=SUBTOTAL(9,X' + PRI + ':X' + ULT + ')', 7],
     ['=SUBTOTAL(9,Y' + PRI + ':Y' + ULT + ')', 9], ['=SUBTOTAL(9,AA' + PRI + ':AA' + ULT + ')', 11],
     ['=SUBTOTAL(9,AB' + PRI + ':AB' + ULT + ')', 13], ['=SUBTOTAL(9,AC' + PRI + ':AC' + ULT + ')', 15]]
      .forEach(([f, col]) => sh.getRange(5, col).setValue(loc_([[f]])[0][0]).setNumberFormat(BRL));
    sh.getRange(2, 1).setValue('Dados do Tesouro Gerencial de ' + (d.tesouro || '-') + (d.siafi ? ' · saldo a liquidar do SIAFI de ' + d.siafi : '') + ' · Contratos.gov.br · lista da Base Contratos (Controle CEPLAC) · '
      + 'atualizado em ' + agora + '. Linha com fornecedor em amarelo = incluída pela equipe (o script não mexe). Mês a pagar digitado fica até chegar o pagamento.');

    // cores (refaz as regras com o tamanho novo)
    const reg = [];
    const meses = sh.getRange(PRI, 9, n, 13);
    reg.push(SpreadsheetApp.newConditionalFormatRule().whenNumberGreaterThan(0).setBackground('#e3f3e8').setRanges([meses]).build());
    reg.push(SpreadsheetApp.newConditionalFormatRule().whenNumberLessThan(0).setBackground('#fde2e2').setFontColor('#b42318').setRanges([meses]).build());
    reg.push(SpreadsheetApp.newConditionalFormatRule().whenNumberGreaterThan(0).setBackground('#fde2e2').setFontColor('#b42318').setBold(true)
      .setRanges([sh.getRange(PRI, 28, n, 1)]).build());
    reg.push(SpreadsheetApp.newConditionalFormatRule().whenNumberGreaterThan(0).setFontColor('#17663a').setBold(true)
      .setRanges([sh.getRange(PRI, 29, n, 1)]).build());
    reg.push(SpreadsheetApp.newConditionalFormatRule().whenNumberLessThan(0).setFontColor('#b42318')
      .setRanges([sh.getRange(PRI, 23, n, 1), sh.getRange(PRI, 25, n, 1)]).build());
    reg.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('ENCERRADO').setFontColor('#8a8f8c').setItalic(true)
      .setRanges([sh.getRange(PRI, 5, n, 1)]).build());
    sh.setConditionalFormatRules(reg);
    if (sh.getFilter()) sh.getFilter().remove();
    sh.getRange(8, 1, n + 1, NCOL).createFilter();

    // ---------- Log ----------
    const novos = ordem.filter(o => o.tipo === 'robo' && !antigos[o.c.n]).map(o => o.c.n);
    const sairam = ant.filter(a => !a.amarela && a.n && a.n.indexOf('TOTAL') < 0 && !porN[a.n]).map(a => a.n);
    const neNovas = E.filter(e => !(e.ne in saldoAnt)).map(e => e.ne + ' (' + e.ctr + ')');
    const mudou = E.filter(e => (e.ne in saldoAnt) && Math.abs(saldoAnt[e.ne] - saldoNe[e.ne]) > 0.01)
      .map(e => e.ne + ' (' + e.ctr + '): ' + fmtBR(saldoAnt[e.ne]) + ' → ' + fmtBR(saldoNe[e.ne]));
    if (antUlt >= PRI) {
      novos.forEach(x => log_(ss, agora, 'CONTRATO NOVO', x, 'entrou no relatório'));
      sairam.forEach(x => log_(ss, agora, 'CONTRATO SAIU', x, 'não veio mais da Base Contratos' + (repac[x] !== undefined ? ' · tinha repactuação a pagar de ' + fmtBR(repac[x]) : '')));
      neNovas.forEach(x => log_(ss, agora, 'NE NOVA', x.split(' ')[0], x));
      puladosAmarela.forEach(x => log_(ss, agora, 'JÁ NA AMARELA', x, 'o robô trouxe este contrato, mas já há linha amarela da equipe para ele: não inseri de novo'));
      mudou.forEach(x => log_(ss, agora, 'SALDO DA NE', x.split(' ')[0], x));
    }
    log_(ss, agora, 'RESUMO', '', C.length + ' contratos · ' + amarelas.length + ' linha(s) amarela(s) mantida(s) · ' + mantidos + ' valor(es) a pagar digitado(s) mantido(s) · ' + pagoChegou + ' substituído(s) por pagamento · ' + E.length + ' NEs · ' + novos.length + ' contrato(s) novo(s) · ' +
      neNovas.length + ' NE(s) nova(s) · ' + mudou.length + ' saldo(s) mudaram · Tesouro de ' + (d.tesouro || '-'));
    aviso_('Relatório atualizado: ' + C.length + ' contratos, ' + E.length + ' notas de empenho.');
  } catch (e) {
    log_(ss, agora, 'ERRO', '', String(e && e.message || e));
    throw e;
  } finally {
    lock.releaseLock();
  }
}

/**
 * As fórmulas são escritas no padrão americano (vírgula separa argumentos, ponto nos decimais).
 * Numa planilha em português (Brasil), o Sheets lê do jeito brasileiro: ponto e vírgula entre argumentos
 * e vírgula nos decimais. Sem esta conversão dá #ERROR!.
 */
function loc_(linhas) {
  const loc = String(SpreadsheetApp.getActive().getSpreadsheetLocale() || 'pt_BR');
  if (/^en/i.test(loc)) return linhas;
  return linhas.map(l => l.map(v => {
    if (typeof v !== 'string' || v.charAt(0) !== '=') return v;
    let f = '', aspas = false;
    for (const ch of v) {           // troca só fora de textos entre aspas
      if (ch === '"') aspas = !aspas;
      f += (!aspas && ch === ',') ? ';' : ch;
    }
    return f.replace(/(\d)\.(\d)/g, (m, a, b, i, t) => (t.charAt(i - 1) === '$' ? m : a + ',' + b));
  }));
}

const MESES_COL_ = ['DEZ ant.', 'JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
/* cor amarela (qualquer tom: amarelo, amarelo claro, ouro) */
function amarelo_(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(String(hex || '')); if (!m) return false;
  const r = parseInt(m[1], 16), g = parseInt(m[2], 16), b = parseInt(m[3], 16);
  return r >= 200 && g >= 180 && b <= 170 && Math.abs(r - g) <= 60 && !(r === 255 && g === 255 && b === 255);
}
function ultimaLinhaContrato_(sh) {
  const last = sh.getLastRow();
  if (last < PRI) return PRI - 1;
  const a = sh.getRange(PRI, 1, last - PRI + 1, 2).getValues();   // contrato (A) ou fornecedor (B): a linha amarela pode estar sem número
  let u = PRI - 1;
  a.forEach((l, i) => { const t = String(l[0] || ''); if ((t || String(l[1] || '').trim()) && t.indexOf('TOTAL') < 0) u = PRI + i; });
  return u;
}

function colL_(j) { let s = ''; while (j > 0) { const m = (j - 1) % 26; s = String.fromCharCode(65 + m) + s; j = Math.floor((j - 1) / 26); } return s; }

function log_(ss, quando, tipo, ref, txt) {
  let lg = ss.getSheetByName(ABA_LOG);
  if (!lg) {
    lg = ss.insertSheet(ABA_LOG);
    lg.getRange(1, 1, 1, 4).setValues([['Quando', 'O quê', 'Contrato / NE', 'Detalhe']]).setFontWeight('bold').setBackground('#1f5f43').setFontColor('#ffffff');
    lg.setColumnWidth(1, 130); lg.setColumnWidth(2, 130); lg.setColumnWidth(3, 130); lg.setColumnWidth(4, 600);
    lg.setFrozenRows(1);
  }
  lg.insertRowAfter(1);
  lg.getRange(2, 1, 1, 4).setValues([[quando, tipo, ref, txt]]);
}
