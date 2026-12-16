/**
 * PAINEL SDR · Robô Transferegov → planilha Parcerias
 *
 * O que faz (todo dia, sozinho, depois de ligado):
 *   1. lê o arquivo que o robô do GitHub gera às 6h (planilha_parcerias.csv) e acha cada coluna PELO NOME do cabeçalho
 *      (pode inserir colunas suas no meio, como DEPARTAMENTO: o robô não mexe nelas);
 *   2. ATUALIZA os instrumentos que já estão na aba (situação, vigência, valores, parlamentar, links...);
 *   3. ACRESCENTA no fim da aba os instrumentos novos (pintados de verde-claro para você ver);
 *   4. grava um resumo na aba "LOG ROBÔ".
 *
 * O que NÃO faz:
 *   • não apaga linha nenhuma (só as de instrumentos de OUTROS ministérios, que o robô lista) e não mexe nas colunas que não vêm do robô (DEPARTAMENTO e as suas colunas manuais ficam intactas);
 *   • não troca um valor preenchido por vazio ou "-";
 *   • não mexe em "Execução Financeira" e "Último Pagamento" (vêm de pagamentos, que o robô não tem);
 *   • não apaga fórmulas: célula com fórmula é preservada.
 *
 * Como instalar (uma vez):
 *   Extensões › Apps Script › "+" › Script › nome "robo-transferegov" › cole este arquivo › salvar.
 *   Recarregue a planilha: aparece o menu "Robô Transferegov".
 *   1º) Robô Transferegov › Atualizar agora   (autorize; leva de 1 a 4 minutos)
 *   2º) Robô Transferegov › Ligar atualização diária (7h45 e 10h30)
 *   16/12/2026: o robô do GitHub roda as APIs às 7h07 e 10h07 (o Transferegov publica a carga do dia ~6h31).
 *   A planilha atualiza depois de cada uma: ~7h45 e ~10h30. Ligue em UMA conta só: o acionamento é por pessoa,
 *   e cada pessoa que clicou em "Ligar" tem o seu (era por isso que rodava 3 vezes de manhã).
 *   Se este projeto já tiver uma função onOpen, apague a onOpen daqui e acrescente na sua a linha: menuRobo_();
 */

const ROBO_CSV  = 'https://raw.githubusercontent.com/painel-sdr/transferegov-sdr/dados/planilha_parcerias.csv';
const ROBO_META = 'https://raw.githubusercontent.com/painel-sdr/transferegov-sdr/dados/atualizacao.json';
const ROBO_FORA = 'https://raw.githubusercontent.com/painel-sdr/transferegov-sdr/dados/instrumentos_outros_orgaos.csv';
const COL_CHAVE = 'Nº Instrumento';
const NAO_MEXER = ['Execução Financeira', 'Último Pagamento'];
const COR_NOVO  = '#e3f6e8';
// colunas que podem ter mais de um valor no Transferegov ("A | B"): se o valor da planilha já é um deles, fica o da planilha
const MULTI = ['Código Programa', 'Link Programa', 'Nome Programa', 'Ação Orçamentária', 'Nº Emenda', 'Nome Parlamentar'];
// colunas que o robô só preenche quando estão vazias (diferenças vão para o LOG para você conferir)
const SO_SE_VAZIO = ['UG'];

function onOpen(){ menuRobo_(); }
function menuRobo_(){
  SpreadsheetApp.getUi().createMenu('Robô Transferegov')
    .addItem('Atualizar agora', 'atualizarPeloRobo')
    .addItem('Ligar atualização diária (7h45 e 10h30)', 'ligarDiario')
    .addItem('Desligar atualização diária', 'desligarDiario')
    .addToUi();
}

function ligarDiario(){
  desligarDiario();
  // o Google roda dentro de ~15 min do horário pedido
  ScriptApp.newTrigger('atualizarPeloRobo').timeBased().everyDays(1).atHour(7).nearMinute(45).inTimezone('America/Sao_Paulo').create();
  ScriptApp.newTrigger('atualizarPeloRobo').timeBased().everyDays(1).atHour(10).nearMinute(30).inTimezone('America/Sao_Paulo').create();
  avisar_('Atualização diária ligada: todo dia ~7h45 e ~10h30 (depois das rodadas de APIs do robô, 7h07 e 10h07).');
}
function desligarDiario(){
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'atualizarPeloRobo').forEach(t => ScriptApp.deleteTrigger(t));
}

function atualizarPeloRobo(){
  const t0 = Date.now(), ss = SpreadsheetApp.getActive();
  const lock = LockService.getDocumentLock(); if(!lock.tryLock(30000)) throw new Error('Outra atualização está rodando.');
  try{
    // 1. arquivo do robô
    const r = UrlFetchApp.fetch(ROBO_CSV, {muteHttpExceptions:true});
    if(r.getResponseCode() !== 200) throw new Error('Não consegui ler o arquivo do robô (HTTP ' + r.getResponseCode() + ').');
    let txt = r.getContentText('UTF-8'); if(txt.charCodeAt(0) === 0xFEFF) txt = txt.slice(1);
    const robo = Utilities.parseCsv(txt), RH = robo.shift();
    let dataCarga = ''; try{ const m = JSON.parse(UrlFetchApp.fetch(ROBO_META).getContentText()); dataCarga = (m.gerado_em || '') + (m.data_carga ? ' · carga Transferegov ' + m.data_carga : ''); }catch(e){}

    // 2. a aba Parcerias (a que tem "Código Programa" em A e "Nº Instrumento" em D)
    const sh = ss.getSheets().find(s => { const h = s.getRange(1, 1, 1, 4).getDisplayValues()[0]; return h[0].trim() === 'Código Programa' && h[3].trim() === COL_CHAVE; });
    if(!sh) throw new Error('Não achei a aba com "Código Programa" na coluna A e "Nº Instrumento" na coluna D.');
    // cada coluna do robô é achada pelo nome do cabeçalho (a ordem e as colunas extras da planilha não importam)
    const H = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(s => s.trim());
    const POS = RH.map(h => H.indexOf(h.trim()));
    const faltando = RH.filter((h, i) => POS[i] < 0);
    if(faltando.length) throw new Error('Não achei na linha 1 da aba as colunas: ' + faltando.join(', ') + '. Confira se o nome do cabeçalho está igual ao do robô.');
    const NC = Math.max.apply(null, POS) + 1, nLin = Math.max(0, sh.getLastRow() - 1);
    const faixa = nLin ? sh.getRange(2, 1, nLin, NC) : null;
    const V = faixa ? faixa.getValues() : [], F = faixa ? faixa.getFormulas() : [];

    // tipo de cada coluna pelo que já existe (data, número ou texto) — o robô grava no mesmo tipo
    const tipo = RH.map((h, c) => {
      let d = 0, n = 0, s = 0;
      for(let i = 0; i < V.length && d + n + s < 300; i += Math.max(1, Math.floor(V.length / 600))){
        const v = V[i][POS[c]]; if(v === '' || v === '-') continue;
        if(v instanceof Date) d++; else if(typeof v === 'number') n++; else s++;
      }
      return d > n && d > s ? 'data' : n > s ? 'num' : 'txt';
    });
    const limpa = s => String(s).replace(/_x00[0-9A-Fa-f]{2}_/g, '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
    const conv = (v, c) => {
      v = limpa(v || ''); if(v === '' || v === '-') return v;
      if(tipo[c] === 'data'){ const m = v.match(/^(\d{2})\/(\d{2})\/(\d{4})/); return m ? new Date(+m[3], m[2]-1, +m[1]) : v; }
      if(tipo[c] === 'num' && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
      return v;
    };
    const igual = (a, b) => (a instanceof Date && b instanceof Date) ? a.getTime() === b.getTime() : String(a) === String(b);

    // 3. atualiza as linhas existentes
    const iChave = RH.indexOf(COL_CHAVE), cChave = POS[iChave], idx = new Map();
    V.forEach((l, i) => { const k = String(l[cChave]).trim(); if(k) idx.set(k, i); });
    const pular = new Set(NAO_MEXER.map(h => RH.indexOf(h)));
    const multi = new Set(MULTI.map(h => RH.indexOf(h))), soVazio = new Set(SO_SE_VAZIO.map(h => RH.indexOf(h)));
    const diverg = [];
    let celulas = 0, linhasMud = 0; const novos = [], novosNum = [];
    robo.forEach(rl => {
      const k = String(rl[iChave]).trim(); if(!k) return;
      const i = idx.get(k);
      if(i === undefined){ const nl = new Array(NC).fill(''); rl.forEach((v, c) => { nl[POS[c]] = pular.has(c) ? '-' : conv(multi.has(c) ? String(v).split(' | ')[0] : v, c); }); novos.push(nl); novosNum.push(k); return; }
      let mudou = false;
      for(let c = 0; c < RH.length; c++){
        const p = POS[c];
        if(pular.has(c) || F[i][p]) continue;
        const nv = conv(rl[c], c), atual = V[i][p];
        if(multi.has(c) && String(rl[c]).split(' | ').map(x => x.trim()).includes(String(atual).trim())) continue;
        if(typeof atual === 'string' && limpa(atual) === String(nv)) continue;
        if(soVazio.has(c) && atual !== '' && atual !== '-'){ if(!igual(nv, atual) && nv !== '' && nv !== '-') diverg.push(k + ': ' + RH[c] + ' planilha ' + atual + ' × Transferegov ' + nv); continue; }
        if(multi.has(c) && /\s\|\s/.test(nv)){ const p1 = String(nv).split(' | ')[0]; if(igual(p1, atual)) continue; }
        if((nv === '' || nv === '-') && atual !== '' && atual !== '-') continue;   // não apaga o que já existe
        if(!igual(nv, atual)){ V[i][p] = nv; celulas++; mudou = true; }
      }
      if(mudou) linhasMud++;
    });
    if(celulas){
      faixa.setValues(V);
      F.forEach((l, i) => l.forEach((f, c) => { if(f) sh.getRange(i + 2, c + 1).setFormula(f); }));   // devolve as fórmulas
    }

    // 4. acrescenta os instrumentos novos no fim
    if(novos.length){
      const ini = nLin + 2;
      if(sh.getMaxRows() < ini + novos.length - 1) sh.insertRowsAfter(sh.getMaxRows(), ini + novos.length - 1 - sh.getMaxRows());
      if(nLin) sh.getRange(nLin + 1, 1, 1, NC).copyFormatToRange(sh, 1, NC, ini, ini + novos.length - 1);
      const dest = sh.getRange(ini, 1, novos.length, NC);
      dest.setValues(novos).setBackground(COR_NOVO);
    }

    // 4b. apaga as linhas de instrumentos de outros ministérios (concedente diferente do 22000 · MAPA)
    let apagados = [];
    try{
      const rf = UrlFetchApp.fetch(ROBO_FORA, {muteHttpExceptions:true});
      if(rf.getResponseCode() === 200){
        const fora = new Set(Utilities.parseCsv(rf.getContentText('UTF-8').replace(/^\uFEFF/, '')).slice(1).map(l => String(l[0]).trim()).filter(Boolean));
        if(fora.size){
          const chaves = sh.getRange(2, cChave + 1, Math.max(1, sh.getLastRow() - 1), 1).getDisplayValues();
          for(let i = chaves.length - 1; i >= 0; i--){ const k = chaves[i][0].trim(); if(fora.has(k)){ sh.deleteRow(i + 2); apagados.push(k); } }
        }
      }
    }catch(e){ Logger.log('lista de outros órgãos: ' + e); }

    // 5. log
    let lg = ss.getSheetByName('LOG ROBÔ');
    if(!lg){ lg = ss.insertSheet('LOG ROBÔ'); lg.appendRow(['Quando', 'Dados do robô', 'Linhas atualizadas', 'Células alteradas', 'Instrumentos novos', 'Nº dos novos (até 300)', 'Tempo', 'Diferenças p/ conferir (não alteradas)', 'Apagados (outros ministérios)']); lg.setFrozenRows(1); }
    registrarAtualizacaoRobo_([sh.getName(), 'PARCERIAS SDR']);
    lg.appendRow([new Date(), dataCarga, linhasMud, celulas, novos.length, novosNum.slice(0, 300).join(', '), ((Date.now() - t0) / 1000).toFixed(0) + ' s', diverg.length + (diverg.length ? ' · ' + diverg.slice(0, 150).join(' ; ') : ''), apagados.join(', ')]);
    avisar_('Pronto: ' + linhasMud + ' instrumentos atualizados (' + celulas + ' células) e ' + novos.length + ' novos acrescentados no fim (em verde)' + (apagados.length ? '; ' + apagados.length + ' de outros ministérios apagados' : '') + '. Detalhes na aba LOG ROBÔ.');
  } finally { lock.releaseLock(); }
}

function avisar_(msg){ try{ SpreadsheetApp.getActive().toast(msg, 'Robô Transferegov', 10); }catch(e){} Logger.log(msg); }

// grava na aba "Atualizacoes" a data em que o robô atualizou a aba (o painel mostra "Atualizado em dd/mm hh:mm" no menu).
// Mesmo formato do registro-atualizacao.gs: edição feita por script não dispara o onEdit, por isso o robô registra sozinho.
function registrarAtualizacaoRobo_(nomes){
  try{
    const ss = SpreadsheetApp.getActive();
    let sh = ss.getSheetByName('Atualizacoes');
    if(!sh){ sh = ss.insertSheet('Atualizacoes'); sh.getRange(1,1,1,3).setValues([['Aba','Atualizado em','Linhas']]).setFontWeight('bold'); sh.setColumnWidth(1, 260); sh.setColumnWidth(2, 150); }
    const quando = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'dd/MM/yyyy HH:mm');
    [...new Set(nomes)].forEach(nome => {
      const alvo = ss.getSheetByName(nome), linhas = alvo ? alvo.getLastRow() : '';
      const n = sh.getLastRow(), lista = n > 1 ? sh.getRange(2,1,n-1,1).getDisplayValues().map(r => r[0]) : [];
      const i = lista.indexOf(nome);
      if(i >= 0) sh.getRange(i+2, 2, 1, 2).setValues([["'"+quando, linhas]]);
      else sh.appendRow([nome, "'"+quando, linhas]);
    });
  }catch(e){ Logger.log('Atualizacoes: ' + e); }
}