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
    const antUlt = ultimaLinhaContrato_(sh);
    const repac = {}, antigos = {};
    if (antUlt >= PRI) {
      sh.getRange(PRI, 1, antUlt - PRI + 1, NCOL).getValues().forEach(l => {
        const n = String(l[0] || '').trim();
        if (!n) return;
        antigos[n] = true;
        if (l[23] !== '' && l[23] !== null && Number(l[23]) !== 0) repac[n] = l[23];   // X = Repactuação a pagar
      });
    }
    const saldoAnt = {};
    const eUltAnt = se.getLastRow();
    if (eUltAnt >= 5) se.getRange(5, 1, eUltAnt - 4, 10).getValues().forEach(l => { if (l[2]) saldoAnt[l[2]] = Number(l[9]) || 0; });

    // ---------- aba Empenhos ----------
    const E = d.empenhos || [];
    if (eUltAnt >= 5) se.getRange(5, 1, eUltAnt - 4, 11).clearContent();
    const ultE = 4 + Math.max(E.length, 1);
    const saldoNe = {};
    if (E.length) {
      const linE = E.map((e, i) => {
        const rr = 5 + i;
        saldoNe[e.ne] = e.emp - e.canc - e.pago;
        return [e.ctr, e.fav, e.ne, e.ano, e.nat, e.acao, e.emp, e.canc, e.pago,
                '=G' + rr + '-H' + rr + '-I' + rr,
                '=IF(J' + rr + '<=0.004,"Zerada",IF(I' + rr + '=0,"Sem pagamento em ' + d.ano + '","Com saldo"))'];
      });
      se.getRange(5, 1, linE.length, 11).setValues(loc_(linE));
      se.getRange(5, 7, linE.length, 4).setNumberFormat(BRL);
      se.getRange(5, 1, linE.length, 11).setBorder(true, true, true, true, true, true, '#d5ddd8', SpreadsheetApp.BorderStyle.SOLID);
      se.getRange(5, 10, linE.length, 1).setFontWeight('bold');
    }
    if (se.getFilter()) se.getFilter().remove();
    se.getRange(4, 1, ultE - 3, 11).createFilter();

    // ---------- aba Contratos ----------
    const C = d.contratos;
    const ULT = PRI + C.length - 1, TOT = ULT + 1;
    const fim = Math.max(antUlt + 1, TOT);
    sh.getRange(PRI, 1, fim - PRI + 1, NCOL).clearContent().setBackground(null).setFontColor(null).setFontWeight('normal');
    const fmtBR = v => 'R$ ' + Number(v).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    const linhas = C.map((c, i) => {
      const rr = PRI + i;
      const meses = c.ms.map((v, k) => c.pend[k] ? '=-$H' + rr : (Math.abs(v) > 0.004 ? v : 0));   // DEZ anterior + JAN..DEZ
      const nes = E.filter(e => e.ctr === c.n).map(e => e.ne + ' · ' + fmtBR(saldoNe[e.ne])).join('\n');
      const vf = c.fim && c.fim !== 'Indeterminado' ? new Date(c.fim + 'T12:00:00') : 'Indeterminado';
      return [c.n, c.fav, c.tipo, c.uf, c.sit, vf, c.mensal, c.parc || 0].concat(meses).concat([
        '=SUMIF(I' + rr + ':U' + rr + ',">0")', '=SUMIF(I' + rr + ':U' + rr + ',"<0")',
        repac[c.n] !== undefined ? repac[c.n] : '', '=W' + rr + '-X' + rr, nes,
        '=SUMIF(Empenhos!$A$5:$A$' + ultE + ',A' + rr + ',Empenhos!$J$5:$J$' + ultE + ')',
        '=MAX(0,-Y' + rr + '-AA' + rr + ')', '=MAX(0,AA' + rr + '+Y' + rr + ')', c.acum]);
    });
    sh.getRange(PRI, 1, linhas.length, NCOL).setValues(loc_(linhas));

    // formatos
    const n = linhas.length;
    sh.getRange(PRI, 1, n, NCOL).setBorder(true, true, true, true, true, true, '#d5ddd8', SpreadsheetApp.BorderStyle.SOLID)
      .setVerticalAlignment('top').setFontSize(10);
    sh.getRange(PRI, 1, n, 1).setFontWeight('bold');
    sh.getRange(PRI, 6, n, 1).setNumberFormat('dd/mm/yyyy').setHorizontalAlignment('center');
    sh.getRange(PRI, 7, n, 19).setNumberFormat(BRL);      // G..Y
    sh.getRange(PRI, 27, n, 4).setNumberFormat(BRL);      // AA..AD
    sh.getRange(PRI, 24, n, 1).setBackground('#fff6cc');  // X Repactuação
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
    sh.getRange(2, 1).setValue('Dados do Tesouro Gerencial de ' + (d.tesouro || '-') + ' · Contratos.gov.br · lista da Base Contratos (Controle CEPLAC) · '
      + 'atualizado em ' + agora + '. Só a coluna "Repactuação a pagar" é digitada; o resto é calculado.');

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
    const novos = C.filter(c => !antigos[c.n]).map(c => c.n);
    const sairam = Object.keys(antigos).filter(k => k.indexOf('TOTAL') < 0 && !C.some(c => c.n === k));
    const neNovas = E.filter(e => !(e.ne in saldoAnt)).map(e => e.ne + ' (' + e.ctr + ')');
    const mudou = E.filter(e => (e.ne in saldoAnt) && Math.abs(saldoAnt[e.ne] - saldoNe[e.ne]) > 0.01)
      .map(e => e.ne + ' (' + e.ctr + '): ' + fmtBR(saldoAnt[e.ne]) + ' → ' + fmtBR(saldoNe[e.ne]));
    if (antUlt >= PRI) {
      novos.forEach(x => log_(ss, agora, 'CONTRATO NOVO', x, 'entrou no relatório'));
      sairam.forEach(x => log_(ss, agora, 'CONTRATO SAIU', x, 'não veio mais da Base Contratos' + (repac[x] !== undefined ? ' · tinha repactuação a pagar de ' + fmtBR(repac[x]) : '')));
      neNovas.forEach(x => log_(ss, agora, 'NE NOVA', x.split(' ')[0], x));
      mudou.forEach(x => log_(ss, agora, 'SALDO DA NE', x.split(' ')[0], x));
    }
    log_(ss, agora, 'RESUMO', '', C.length + ' contratos · ' + E.length + ' NEs · ' + novos.length + ' contrato(s) novo(s) · ' +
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

function ultimaLinhaContrato_(sh) {
  const last = sh.getLastRow();
  if (last < PRI) return PRI - 1;
  const a = sh.getRange(PRI, 1, last - PRI + 1, 1).getValues();
  let u = PRI - 1;
  a.forEach((l, i) => { const t = String(l[0] || ''); if (t && t.indexOf('TOTAL') < 0) u = PRI + i; });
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
