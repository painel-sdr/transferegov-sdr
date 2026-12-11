/**
 * PAINEL DE EXECUÇÃO FINANCEIRA — base e API · versão 2 (TESTE)
 *
 * >>> CÓPIA DO MODO TESTE (06/12/2026): colar SÓ no Apps Script da planilha "BASE EXECUÇÃO 2027 — TESTE".
 *     Diferença do oficial: demanda sem NE pode ir para "aguardar empenho" (reforço); ao financeiro continua exigindo NE.
 *     Velocidade: índice de NEs (cruzamento instantâneo), base pronta em cache por 10 min (limpa a cada gravação),
 *     a fila de gravação é liberada antes de montar a resposta, CONFIG lida uma vez.
 *     Tesouro D-1: carga única às 8h (rode ligarRodadas uma vez); saldo livre da NE = Tesouro − demandas comprometidas;
 *     ações de pagamento devolvem só a aba PAGAMENTOS (resposta rápida).
 *
 * ATUALIZAR A PARTIR DA VERSÃO 1 (uma vez):
 *  1. Apps Script da planilha BASE EXECUÇÃO 2027 › apague tudo e cole este arquivo › Salvar.
 *  2. Escolha a função  reiniciarTeste  e clique em Executar (autorize se pedir).
 *     Ela recria as abas no formato novo, mantém USUARIOS e SESSOES e coloca dados de TESTE.
 *  3. Escolha  carregarTesouro  e Executar: lê os CSVs da aba FONTES (EXE e, quando tiver, RAP).
 *  4. Implantar › Gerenciar implantações › lápis (editar) › Versão: "Nova versão" › Implantar.
 *     (Assim o link /exec continua o mesmo.)
 *  5. Rotina automática: escolha  ligarRodadas  e Executar (uma vez). Ela apaga os acionadores antigos da rotinaDiaria
 *     e cria 3 rodadas por dia: 8h, 14h e 16h (lê o Tesouro, completa favorecido/CNPJ pela NE, importa e confere).
 *
 * CADASTRO AUTOMÁTICO (importarCadastro): o robô do GitHub gera todo dia, na branch "dados",
 *  execucao_instrumentos.csv (contratos vigentes da API Contratos, parcerias com parcela prevista no ano, TED enviados
 *  em execução) e execucao_previsao.csv. A importação atualiza só os campos que vêm das bases; o que foi ajustado no
 *  painel (orçamento, sigla, atividade, natureza, previsão, anos anteriores, NEs acrescentadas) fica. Quem sai da
 *  lista vira ENCERRADO (não é apagado: pode ter pagamentos). Contrato vencido só entra se a NE tiver saldo no Tesouro.
 *
 * ABAS
 *  CONFIG        ano do exercício
 *  FONTES        links dos CSVs publicados do Tesouro (EXE/RAP) — ficam só aqui, não vão para a página
 *  USUARIOS      email · nome · perfil (ADMIN | CHEFE_ORCAMENTO | ORCAMENTO | EXECUTOR) · ativo
 *                ADMIN = coordenador e chefe de divisão financeiro (distribuem o pagamento); CHEFE_ORCAMENTO = responsável
 *                do orçamento (registra a chegada do processo e distribui ao analista); ORCAMENTO = analista do orçamento
 *                (NE e saldo); EXECUTOR = equipe financeira (paga e informa).
 *  INSTRUMENTOS  cadastro (contrato, ata, parceria, TED, suprimento…) com o processo raiz
 *  PREVISAO      previsão de gasto por competência do ano (gerada pela parcela e vigência; editável)
 *  PAGAMENTOS    cada processo de pagamento: demanda → saldo → distribuição → informado → conferido
 *  DDO           autorizações do ano (controle interno, não afeta Tesouro)
 *  TESOURO_NE    uma linha por NE, lida dos CSVs (empenhado, liquidado, pago, saldo)
 *  HISTORICO     quem fez o quê
 *  PARCELAS      (10/12/2026) parcela prevista remarcada para outro mês ou travada por motivo (cláusula suspensiva, prestação de contas…)
 */

const ABAS = {
  CONFIG: ['chave', 'valor', 'nota'],
  FONTES: ['nome', 'tipo', 'url', 'ativo'],
  USUARIOS: ['email', 'nome', 'perfil', 'ativo', 'afastado', 'afast_ini', 'afast_fim'],
  INSTRUMENTOS: ['id', 'formalizacao', 'orcamento', 'ug', 'sigla', 'atividade', 'natureza', 'numero', 'instrumento', 'proposta',
    'processo_raiz', 'favorecido', 'cnpj', 'modalidade', 'objeto', 'vigencia_ini', 'vigencia_fim', 'prorrogacao_prevista',
    'valor_global', 'valor_parcela', 'executado_anteriores', 'nes', 'regiao', 'uf', 'origem', 'criado_em', 'criado_por', 'alterado_em', 'alterado_por', 'justificativa',
    'chave', 'situacao_cadastro', 'sincronizado_em', 'acao', 'base_previsao', 'a_desembolsar', 'a_desembolsar_futuro', 'orcamento_robo', 'aguardando_ne'],
  PREVISAO: ['instrumento_id', 'competencia', 'valor', 'alterado_por', 'alterado_em'],
  PAGAMENTOS: ['id', 'instrumento_id', 'competencia', 'processo_pagamento', 'area_demandante', 'valor', 'ne', 'recurso', 'fonte',
    'obs_orcamento', 'orcamento_por', 'orcamento_em', 'situacao', 'executor', 'distribuido_por', 'distribuido_em',
    'obs', 'informado_por', 'informado_em', 'conferido_em',
    'analista', 'recebido_por', 'recebido_em', 'dist_orc_por', 'dist_orc_em', 'devolvido_por', 'devolvido_em', 'motivo_devolucao',
    'status_dicof', 'np', 'data_pagamento', 'imposto_federal', 'nf_fatura', 'envio_conformidade'],   // 10/12/2026: Minha fila no modelo da DICOF
  DDO: ['id', 'instrumento_id', 'data', 'processo', 'valor', 'situacao', 'ne', 'objeto', 'periodo', 'por', 'em'],
  TESOURO_NE: ['ne', 'tipo', 'ug', 'processo', 'favorecido', 'acao', 'fonte', 'pi', 'nd', 'desc_nd', 'empenhado', 'liquidado', 'em_liquidacao', 'pago', 'saldo', 'base_liquidado', 'carga', 'origem', 'po', 'base_pago'],
  HISTORICO: ['quando', 'email', 'acao', 'ref', 'detalhe'],
  PF: ['id', 'recurso', 'fonte', 'categoria', 'vinculacao', 'rp', 'ug', 'tipo', 'lancamento', 'data', 'pf', 'valor', 'atendido', 'instrumento_id', 'obs', 'comunica', 'por', 'em'],   // 10/12/2026: solicitação de financeiro
  LISTAS: ['lista', 'valor', 'por', 'em'],   // valores digitados à mão nas listas (entram na lista para todos)
  PARCELAS: ['instrumento_id', 'competencia', 'remarcada_para', 'motivo', 'obs', 'por', 'em'],   // 10/12/2026: parcela remarcada (o cronograma original fica) ou travada por motivo
  SESSOES: ['token', 'email', 'exp']
};
const SIT = { RECEBIDO: 'RECEBIDO', NO_ORCAMENTO: 'NO_ORCAMENTO', DEVOLVIDO: 'DEVOLVIDO', REFORCO: 'REFORCO', SALDO_OK: 'SALDO_OK', DISTRIBUIDO: 'DISTRIBUIDO', INFORMADO: 'INFORMADO', CONFIRMADO: 'CONFIRMADO', AJUSTAR: 'AJUSTAR' };
const UGS = ['130010', '420013', '130141', '130255', '135098'];
const NOME_UG = { '130010': 'CEPLAC', '420013': 'SDR', '130141': 'SDR · CGPI', '130255': 'SDR · PROMAQ', '135098': 'SDR · CGPI (repasse)' };

/* =========================== INSTALAÇÃO =========================== */

function instalar() {
  const ss = SpreadsheetApp.getActive();
  Object.keys(ABAS).forEach(n => {
    const sh = ss.getSheetByName(n) || ss.insertSheet(n);
    const cab = ABAS[n];
    sh.getRange(1, 1, 1, cab.length).setValues([cab]).setFontWeight('bold').setBackground('#155a30').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  });
  ['COMPETENCIAS', 'NES', 'TESOURO_OB', 'Página1', 'Sheet1'].forEach(n => { const s = ss.getSheetByName(n); if (s && ss.getSheets().length > 1) ss.deleteSheet(s); });
  garantirCabecalhos();
  if (!lerTudo('CONFIG').length) anexar('CONFIG', { chave: 'ANO', valor: 2027, nota: 'exercício: competências dez/(ANO-1) a dez/ANO' });
  if (!lerTudo('FONTES').length) {
    anexar('FONTES', { nome: 'EXE Padrão', tipo: 'EXE', ativo: 'SIM', url: 'https://docs.google.com/spreadsheets/d/e/2PACX-1vRFcFQpuXUjut17Ftj89ugQvu-eK-ZPI7a90FoPOnhcvXFSL2ymU-WOPiYwBT8qa8tzCeyo05q_YanW/pub?gid=1204904051&single=true&output=csv' });
    anexar('FONTES', { nome: 'EXE MDIR', tipo: 'EXE', ativo: 'SIM', url: 'https://docs.google.com/spreadsheets/d/e/2PACX-1vRFcFQpuXUjut17Ftj89ugQvu-eK-ZPI7a90FoPOnhcvXFSL2ymU-WOPiYwBT8qa8tzCeyo05q_YanW/pub?gid=32904262&single=true&output=csv' });
    anexar('FONTES', { nome: 'RAP', tipo: 'RAP', ativo: 'NÃO', url: '(cole aqui o link CSV publicado do RAP e mude ativo para SIM)' });
  }
  const eu = Session.getEffectiveUser().getEmail();
  if (!lerTudo('USUARIOS').some(u => igual(u.email, eu))) anexar('USUARIOS', { email: eu, nome: 'David (coordenador)', perfil: 'ADMIN', ativo: 'SIM' });
  toast('Abas prontas. ADMIN: ' + eu);
}

/** Apaga os dados de teste (mantém USUARIOS, SESSOES, CONFIG e FONTES) e recria tudo no formato da versão 2. */
function reiniciarTeste() {
  const ss = SpreadsheetApp.getActive();
  ['INSTRUMENTOS', 'PREVISAO', 'PAGAMENTOS', 'DDO', 'TESOURO_NE', 'HISTORICO', 'COMPETENCIAS', 'NES', 'TESOURO_OB'].forEach(n => { const s = ss.getSheetByName(n); if (s) ss.deleteSheet(s); });
  instalar();
  carregarTeste();
  toast('Base de teste recriada. Agora rode carregarTesouro.');
}

function carregarTeste() {
  const A = ano(), agora_ = agora();
  const inst = [
    { id: 'T1', formalizacao: 'Contrato', orcamento: 'CEPLAC', ug: '130010', sigla: 'VIGILÂNCIA', atividade: 'Funcionamento', natureza: '33903703', numero: '00/2025', processo_raiz: '21000.000001/2025-00', favorecido: '[TESTE] EMPRESA DE VIGILÂNCIA', cnpj: '00.000.000/0001-00', modalidade: 'Pregão', objeto: 'Vigilância patrimonial armada e desarmada', vigencia_ini: '2025-05-14', vigencia_fim: A + '-05-13', prorrogacao_prevista: 'SIM', valor_global: 2332674, valor_parcela: 97194.75, executado_anteriores: 1652310.75, nes: (A) + 'NE900010,' + (A - 1) + 'NE900195', regiao: 'Centro-Oeste', uf: 'DF' },
    { id: 'T2', formalizacao: 'Contrato', orcamento: 'CEPLAC', ug: '130010', sigla: 'ENERGIA', atividade: 'Funcionamento', natureza: '33903943', numero: '00/2017', processo_raiz: '21000.000002/2017-00', favorecido: '[TESTE] DISTRIBUIDORA DE ENERGIA', cnpj: '00.000.000/0002-00', modalidade: 'Inexigibilidade', objeto: 'Fornecimento de energia elétrica', vigencia_ini: '2017-01-01', vigencia_fim: '2099-12-31', prorrogacao_prevista: 'NÃO', valor_global: 78000, valor_parcela: 6500, executado_anteriores: 0, nes: A + 'NE900020', regiao: 'Nordeste', uf: 'BA' },
    { id: 'T3', formalizacao: 'Ata', orcamento: 'CEPLAC', ug: '130010', sigla: 'ÁGUA MINERAL', atividade: 'Funcionamento', natureza: '33903007', numero: 'ATA 02/2025', processo_raiz: '21000.000003/2025-00', favorecido: '[TESTE] FORNECEDOR ATA', cnpj: '00.000.000/0003-00', modalidade: 'Pregão SRP', objeto: 'Água mineral em galão de 20 L', vigencia_ini: '2025-03-01', vigencia_fim: A + '-03-01', prorrogacao_prevista: 'NÃO', valor_global: 94752, valor_parcela: 7896, executado_anteriores: 63168, nes: (A - 1) + 'NE900058', regiao: 'Norte', uf: 'PA' },
    { id: 'T4', formalizacao: 'Termo de fomento', orcamento: 'DECAP', ug: '420013', sigla: 'TF ASSOCIAÇÃO', atividade: 'Outras Despesas', natureza: '33504101', numero: '', instrumento: '900001/2026', proposta: '000001/2026', processo_raiz: '21000.000004/2026-00', favorecido: '[TESTE] ASSOCIAÇÃO', cnpj: '00.000.000/0004-00', modalidade: 'Chamamento público', objeto: 'Apoio à agricultura familiar', vigencia_ini: (A - 1) + '-06-01', vigencia_fim: A + '-12-31', prorrogacao_prevista: 'NÃO', valor_global: 570000, valor_parcela: 0, executado_anteriores: 190000, nes: (A - 1) + 'NE900071', regiao: 'Nordeste', uf: 'PE' }
  ];
  inst.forEach(i => { i.origem = 'TESTE'; i.criado_em = agora_; i.criado_por = 'teste'; anexar('INSTRUMENTOS', i); gerarPrevisao(i, 'teste'); });
  // parceria: previsão pelas parcelas do cronograma
  salvarPrevisaoLinha('T4', A + '-03', 190000, 'teste'); salvarPrevisaoLinha('T4', A + '-09', 190000, 'teste');
  [
    { ne: A + 'NE900010', tipo: 'EXE', ug: '130010', processo: '21000.000001/2025-00', favorecido: '[TESTE] EMPRESA DE VIGILÂNCIA', acao: '20ZY', fonte: '1000000000', pi: 'ADMCEPLAC', nd: '33903703', desc_nd: 'VIGILÂNCIA', empenhado: 900000, liquidado: 0, em_liquidacao: 0, pago: 0, saldo: 900000 },
    { ne: (A - 1) + 'NE900195', tipo: 'RAP', ug: '130010', processo: '21000.000001/2025-00', favorecido: '[TESTE] EMPRESA DE VIGILÂNCIA', acao: '20ZY', fonte: '1000000000', pi: 'ADMCEPLAC', nd: '33903703', desc_nd: 'VIGILÂNCIA', empenhado: 194389.5, liquidado: 0, em_liquidacao: 0, pago: 0, saldo: 194389.5 },
    { ne: A + 'NE900020', tipo: 'EXE', ug: '130010', processo: '21000.000002/2017-00', favorecido: '[TESTE] DISTRIBUIDORA DE ENERGIA', acao: '20ZY', fonte: '1000000000', pi: 'ADMCEPLAC', nd: '33903943', desc_nd: 'ENERGIA ELÉTRICA', empenhado: 52000, liquidado: 0, em_liquidacao: 0, pago: 0, saldo: 52000 },
    { ne: (A - 1) + 'NE900058', tipo: 'RAP', ug: '130010', processo: '21000.000003/2025-00', favorecido: '[TESTE] FORNECEDOR ATA', acao: '2000', fonte: '1000000000', pi: 'ADMCEPLAC', nd: '33903007', desc_nd: 'GÊNEROS DE ALIMENTAÇÃO', empenhado: 23688, liquidado: 0, em_liquidacao: 0, pago: 0, saldo: 23688 },
    { ne: (A - 1) + 'NE900071', tipo: 'RAP', ug: '420013', processo: '21000.000004/2026-00', favorecido: '[TESTE] ASSOCIAÇÃO', acao: '215A', fonte: '1000000000', pi: 'SDR', nd: '33504101', desc_nd: 'CONTRIBUIÇÕES', empenhado: 380000, liquidado: 0, em_liquidacao: 0, pago: 0, saldo: 380000 }
  ].forEach(t => { t.base_liquidado = 0; t.base_pago = 0; t.carga = agora_; t.origem = 'TESTE'; anexar('TESOURO_NE', t); });
  limparCacheTesouro();
}

/* ====================== PREVISÃO DO ANO ====================== */

function competenciasDoAno() {
  const A = ano(), out = [(A - 1) + '-12'];
  for (let m = 1; m <= 12; m++) out.push(A + '-' + (m < 10 ? '0' : '') + m);
  return out;
}
/** Previsão = valor da parcela em cada competência do ano dentro da vigência (até dezembro se prorrogação prevista). */
/** Ata, compra sem parcela, contrato de repasse, convênio e termos: o valor do ano fica todo em julho (se pagar antes, o executor ajusta).
 *  Parcerias: o a desembolsar (inclusive parcela atrasada), limitado ao saldo das NEs. Ata e compra: o saldo das NEs. */
const MES_UNICO_RE = /^(ata|contrato de repasse|conv[eê]nio|termo de fomento|termo de colabora)/i;
function previsaoMesUnico(i) { return MES_UNICO_RE.test(String(i.formalizacao || '')) || /^compra/i.test(String(i.base_previsao || '')); }
/** Julho (limite depois da LOA e do contingenciamento); passado julho sem pagar, a previsão vai para dezembro. */
function mesUnico() { const A = ano(), hoje = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM'); return hoje > A + '-07' ? A + '-12' : A + '-07'; }
const PARCERIA_RE = /^(contrato de repasse|conv[eê]nio|termo de fomento|termo de colabora)/i;
function saldoDasNes(nes, ug) { const sd = {}; tesouroEmCache().forEach(t => { const k = t.ne + '|' + t.ug; sd[k] = (sd[k] || 0) + num(t.saldo); }); return String(nes || '').split(/[,;\s]+/).filter(Boolean).reduce((a, ne) => a + (sd[ne + '|' + ug] || 0), 0); }
function gerarPrevisao(i, por) {
  const ja = {}; baseDados().previsao.filter(p => p.instrumento_id === i.id).forEach(p => ja[p.competencia] = 1);   // base em cache: não relê a aba PREVISAO inteira
  if (previsaoMesUnico(i)) {
    if (Object.keys(ja).length) return;   // já tem previsão: não mexe
    const sd = saldoDasNes(i.nes, i.ug), v = num(i.valor_parcela) || (PARCERIA_RE.test(String(i.formalizacao || '')) ? Math.min(num(i.a_desembolsar) || num(i.valor_global), sd || num(i.valor_global)) : sd) || num(i.valor_global);
    if (v) anexarVarios('PREVISAO', [{ instrumento_id: i.id, competencia: mesUnico(), valor: v, alterado_por: por, alterado_em: agora() }]);
    return;
  }
  const parcela = num(i.valor_parcela);
  if (!parcela) return;
  const ini = String(i.vigencia_ini || '').slice(0, 7);   // sem início: o ano todo
  const fimTxt = String(i.vigencia_fim || '').slice(0, 7);
  const fim = String(i.prorrogacao_prevista).toUpperCase() === 'SIM' || !fimTxt ? '9999-12' : fimTxt;   // sem fim (ex.: diárias e passagens): até dezembro
  const quando = agora(), novas = competenciasDoAno().filter(c => c >= ini && c <= fim && !ja[c]).map(c => ({ instrumento_id: i.id, competencia: c, valor: parcela, alterado_por: por, alterado_em: quando }));
  anexarVarios('PREVISAO', novas);
}
function salvarPrevisaoLinha(id, comp, valor, por) {
  const s = sh('PREVISAO'), v = s.getDataRange().getValues();
  for (let r = 1; r < v.length; r++) if (v[r][0] === id && compStr(v[r][1]) === comp) { s.getRange(r + 1, 3, 1, 3).setValues([[valor, por, agora()]]); return; }
  anexar('PREVISAO', { instrumento_id: id, competencia: comp, valor: valor, alterado_por: por, alterado_em: agora() });
}

/* ====================== TESOURO (CSV publicados) ====================== */

/** Lê os CSVs ativos da aba FONTES e regrava TESOURO_NE (mantém a base_liquidado de cada NE e as linhas de TESTE). */
/** Mesmas abas de RAP do Painel SDR (planilha "BASE GERENCIAL RAP 2026", compartilhada por link). OUTRAS AÇÕES por último. */
const RAP_PLANILHA = '1cPRChDP0KU0rfjgGij4hC2hz76auQ4a_rxL-XXFqrWQ';
const RAP_ABAS = [['1255285299', 'RAP - 20ZV'], ['1626303078', 'RAP - 20ZY'], ['1251866406', 'RAP - 2000'], ['2071147261', 'RAP 215A'], ['296590604', 'RAP - 8593'],
  ['557514819', 'RAP - 214Z'], ['1888642019', 'RAP - 00PN'], ['1039014086', 'RAP - 8622'], ['238112304', 'RAP - 21B6'], ['1419215442', 'RAP - 8606'], ['240279963', 'RAP - 2161'], ['132081842', 'RAP - OUTRAS AÇÕES']];
/** Se a aba FONTES ainda não tem RAP ativo, troca a linha-modelo pelas abas do Painel SDR. */
function configurarRap() {
  const f = lerTudo('FONTES');
  if (f.some(x => String(x.tipo).toUpperCase() === 'RAP' && String(x.ativo).toUpperCase() === 'SIM' && /^https?:/.test(x.url))) return false;
  const s = sh('FONTES'), v = s.getDataRange().getValues(), cab = v[0], iT = cab.indexOf('tipo'), iU = cab.indexOf('url');
  const fica = v.slice(1).filter(r => r.join('') !== '' && !(String(r[iT]).toUpperCase() === 'RAP' && !/^https?:/.test(String(r[iU]))));
  if (v.length > 1) s.getRange(2, 1, v.length - 1, cab.length).clearContent();
  if (fica.length) s.getRange(2, 1, fica.length, cab.length).setValues(fica);
  anexarVarios('FONTES', RAP_ABAS.map(a => ({ nome: a[1], tipo: 'RAP', ativo: 'SIM', url: 'https://docs.google.com/spreadsheets/d/' + RAP_PLANILHA + '/export?format=csv&gid=' + a[0] })));
  return true;
}
function carregarTesouro() {
  try { configurarRap(); } catch (e) { }
  garantirCabecalhos(['TESOURO_NE']);   // colunas novas (po, base_pago) ganham cabeçalho antes de gravar
  const fontes = lerTudo('FONTES').filter(f => String(f.ativo).toUpperCase() === 'SIM' && /^https?:/.test(f.url));
  const antes = {};
  const reinicia = getConfig('LEITURA_TESOURO') !== 'mensal';   // a leitura antiga somava os meses: a base da conferência é refeita uma vez
  if (!reinicia) lerTudo('TESOURO_NE').forEach(t => antes[t.ne + '|' + t.ug] = t);
  else lerTudo('TESOURO_NE').forEach(t => { if (t.origem === 'TESTE') antes[t.ne + '|' + t.ug] = t; });
  const porNe = {}, log = [];
  fontes.forEach(f => {
    try {
      let r = UrlFetchApp.fetch(f.url, { muteHttpExceptions: true, followRedirects: true });   // planilha compartilhada por link: baixa sem login
      if (r.getResponseCode() !== 200 || /<html/i.test(r.getContentText().slice(0, 300))) r = UrlFetchApp.fetch(f.url, { muteHttpExceptions: true, followRedirects: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } });
      if (r.getResponseCode() !== 200) throw new Error('HTTP ' + r.getResponseCode());
      const txt = r.getContentText('UTF-8'), tipo = String(f.tipo || 'EXE').toUpperCase();
      let n = tipo === 'RAP' ? lerRapMensal(txt, porNe) : lerExeMensal(txt, porNe);
      if (n < 0) n = lerRelatorioTesouro(txt, tipo, porNe);   // relatório sem Ano/Mês de lançamento: soma as linhas, como antes
      log.push(f.nome + ': ' + n + ' linhas');
    } catch (e) { log.push(f.nome + ': ERRO ' + e.message); }
  });
  const agora_ = agora(), linhas = [];
  Object.keys(porNe).forEach(k => {
    const t = porNe[k];
    if (UGS.indexOf(t.ug) < 0) return;
    const a = antes[k];
    t.base_liquidado = a ? num(a.base_liquidado) : t.liquidado;   // primeira vez que a NE aparece: o que já estava liquidado não entra na conferência
    t.base_pago = a && a.base_pago !== '' && a.base_pago !== undefined ? num(a.base_pago) : t.pago;   // idem para o pago: "Pago no ano" = pago − base_pago
    t.carga = agora_; t.origem = 'TESOURO';
    linhas.push(t);
  });
  Object.keys(antes).forEach(k => { if (antes[k].origem === 'TESTE' && !porNe[k]) linhas.push(antes[k]); });
  const s = sh('TESOURO_NE');
  if (s.getLastRow() > 1) s.getRange(2, 1, s.getLastRow() - 1, s.getLastColumn()).clearContent();
  if (linhas.length) s.getRange(2, 1, linhas.length, ABAS.TESOURO_NE.length).setValues(linhas.map(o => ABAS.TESOURO_NE.map(c => o[c] === undefined ? '' : o[c])));
  limparCacheTesouro();
  if (reinicia) setConfig('LEITURA_TESOURO', 'mensal');
  setConfig('ULTIMA_CARGA', agora_ + ' · ' + log.join(' · '));
  toast('Tesouro: ' + log.join(' · '));
  return { ok: true, log: log, nes: linhas.length };
}

/** Mesmo leitor do painel-financeiro-mapa: acha o cabeçalho "NE CCor", junta cabeçalho duplo e soma por NE + UG. */
function lerRelatorioTesouro(txt, tipo, porNe) {
  const linhas = Utilities.parseCsv(txt);
  const idxH = linhas.findIndex(l => l.some(c => normalizar(c).indexOf('NE CCOR') >= 0));
  if (idxH < 0) return 0;
  const cab1 = linhas[idxH].map(c => String(c || '').trim()), cab2 = (linhas[idxH + 1] || []).map(c => String(c || '').trim());
  const duplo = cab2.some(c => /EMPENHAD|LIQUIDAD|PAGA|PAGO|INSCRIT/.test(normalizar(c)));
  const cab = cab1.map((c, i) => {
    if (duplo && cab2[i] && !c) return cab2[i];
    if (duplo && cab2[i] && c !== cab2[i] && normalizar(cab2[i]).indexOf('NE') < 0) return c + ' ' + cab2[i];
    return c || 'COL_' + i;
  });
  const vistos = {};
  cab.forEach((c, i) => { vistos[c] = (vistos[c] || 0) + 1; if (vistos[c] > 1) cab[i] = c + ' #' + vistos[c]; });   // colunas repetidas (código / descrição)
  let n = 0;
  for (let i = duplo ? idxH + 2 : idxH + 1; i < linhas.length; i++) {
    const o = {}; cab.forEach((c, j) => o[c] = linhas[i][j]);
    const d = extrairLinha(o, tipo);
    if (!d.ne || /^'?-[89]$/.test(d.ne)) continue;
    const mNe = String(d.ne).toUpperCase().match(/(\d{4}NE\d{6})$/);   // 130010000012026NE000010 → 2026NE000010
    if (mNe) { if (!d.ug) d.ug = String(d.ne).slice(0, 6); d.ne = mNe[1]; }
    const k = d.ne + '|' + d.ug;
    const t = porNe[k] || (porNe[k] = { ne: d.ne, tipo: tipo, ug: d.ug, processo: d.proc, favorecido: d.fav, acao: d.acao, fonte: d.fonte, pi: d.pi, nd: d.nd, desc_nd: d.descNd, empenhado: 0, liquidado: 0, em_liquidacao: 0, pago: 0, saldo: 0 });
    ['empenhado', 'liquidado', 'em_liquidacao', 'pago', 'saldo'].forEach(c => t[c] += d[c]);
    ['processo', 'favorecido', 'acao', 'fonte', 'pi', 'nd', 'desc_nd'].forEach(c => { const m = { processo: 'proc', favorecido: 'fav', desc_nd: 'descNd' }[c] || c; if (!t[c] && d[m]) t[c] = d[m]; });
    n++;
  }
  return n;
}
/**
 * RAP do Tesouro Gerencial por mês de lançamento (como a base do Painel SDR): cada NE tem uma linha por mês, com a posição acumulada.
 * Fica só o último mês de cada NE + UG. Liquidado (para a contraprova) = não processados liquidados + processados pagos no ano:
 * o processado já veio liquidado do ano anterior, então o que mexe nele em 2027 é o pagamento.
 * Uma NE que já veio de uma aba anterior não é somada de novo (a aba OUTRAS AÇÕES só completa).
 */
/**
 * EXE do Tesouro Gerencial por mês de lançamento (BASE EXE 2026 do Painel SDR): uma linha por NE e mês, com a posição acumulada.
 * Fica só o último mês de cada NE + UG (antes as linhas de todos os meses eram somadas e a NE aparecia multiplicada).
 * Saldo para pagar = empenhado − pago. Devolve −1 se o relatório não tiver Ano/Mês (aí vale a leitura antiga).
 */
/** Tesouro Gerencial: "-8"/"-9" = sem informação. */
function semInfo(v) { v = String(v == null ? '' : v).trim(); return /^'?-[789]$/.test(v) ? '' : v; }
/** Favorecido com o documento: o relatório traz o CNPJ/CPF numa coluna e o nome na vizinha → "12345678000190 NOME" (CPF sai mascarado). */
function favComDoc(r, i) {
  if (i < 0) return '';
  const c = j => semInfo(r[j]), soDig = x => x.replace(/\D/g, ''), ehDoc = x => /^[\d.\/\- ]+$/.test(x) && /^(\d{11}|\d{14})$/.test(soDig(x));
  let doc = '', nome = '';
  if (ehDoc(c(i))) { doc = soDig(c(i)); nome = c(i + 1); }
  else if (ehDoc(c(i - 1))) { doc = soDig(c(i - 1)); nome = c(i); }
  else nome = c(i);
  if (ehDoc(nome)) nome = '';
  return mascarar((doc ? doc + ' ' : '') + nome).trim();
}
function lerExeMensal(txt, porNe) {
  const L = Utilities.parseCsv(txt);
  const hi = L.findIndex(l => l.some(c => { const h = normalizar(c); return h === 'NE CCOR' || h.indexOf('NUM. PROCESSO') >= 0 || h.indexOf('NUM PROCESSO') >= 0; }));
  if (hi < 0) return -1;
  const L1 = L[hi].map(c => normalizar(c)), L2 = (L[hi + 1] || []).map(c => normalizar(c));
  const duplo = L2.some(h => h.indexOf('PROVISAO RECEBIDA') >= 0 || h === 'CONTRATO' || h === 'FORMALIZACAO' || h.indexOf('DESPESAS') >= 0);
  const H = L1.map((h, i) => duplo ? (h + ' ' + (L2[i] || '')).trim() : h);
  const ach = f => H.findIndex(f), tem = t => h => h.indexOf(t) >= 0, ex = n => H.findIndex(h => h === n || h.replace(/^\d+\s+/, '') === n);
  const ix = { ano: ach(tem('ANO LANCAMENTO')), mes: ach(tem('MES LANCAMENTO')), ug: ach(tem('UG EXECUTORA')), acao: ach(tem('ACAO GOVERNO')), pi: ex('PI'),
    fonte: ach(tem('FONTE RECURSOS')), nd: ach(tem('NATUREZA DESPESA DETALHADA')), favC: ach(tem('NE CCOR - FAVORECIDO')), po: ach(h => h.indexOf('PLANO ORCAMENTARIO') >= 0 || h === 'PO'),
    ne: ex('NE CCOR'), proc: ach(h => h.indexOf('NUM. PROCESSO') >= 0 || h.indexOf('NUM PROCESSO') >= 0),
    emp: ach(tem('DESPESAS EMPENHADAS')), liq: ach(h => h.indexOf('DESPESAS LIQUIDADAS') >= 0 && h.indexOf('A PAGAR') < 0), pago: ach(tem('DESPESAS PAGAS')) };
  if (ix.ano < 0 || ix.mes < 0 || ix.emp < 0) return -1;
  if (ix.ne < 0) {   // cabeçalho "NE CCor" em branco: acha a coluna pelos valores
    const cont = {}; L.slice(hi + 1, hi + 3000).forEach(r => r.forEach((c, i) => { if (/\d{4}NE\d{6}$/.test(String(c || '').trim())) cont[i] = (cont[i] || 0) + 1; }));
    const m = Object.keys(cont).sort((a, b) => cont[b] - cont[a])[0]; if (m === undefined) return -1; ix.ne = +m;
  }
  const g = (r, i) => i < 0 ? '' : semInfo(r[i]), n = (r, i) => i < 0 ? 0 : num(r[i]);
  const MES = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
  const ult = {}, linhas = [], vistos = {};
  for (let i = hi + (duplo ? 2 : 1); i < L.length; i++) {
    const r = L[i], fp = r.join('|'); if (vistos[fp]) continue; vistos[fp] = 1;   // linha repetida no relatório
    const m = g(r, ix.ne).toUpperCase().match(/(\d{4}NE\d{6})$/); if (!m) continue;
    const ugM = g(r, ix.ug).match(/\d{6}/), ug = ugM ? ugM[0] : (g(r, ix.ne).match(/^\d{6}/) || [''])[0];
    const mt = normalizar(g(r, ix.mes)), mes = parseInt(mt, 10) || (MES.indexOf(mt.slice(0, 3)) + 1), rank = (parseInt(g(r, ix.ano), 10) || 0) * 100 + Math.max(0, mes);
    const k = m[1] + '|' + ug; linhas.push({ k: k, ne: m[1], ug: ug, rank: rank, r: r });
    if (!(k in ult) || rank > ult[k]) ult[k] = rank;
  }
  const novos = {}; let cont = 0;
  linhas.forEach(x => {
    if (x.rank !== ult[x.k]) return;
    if (porNe[x.k] && !novos[x.k]) return;   // já veio de outro relatório
    const r = x.r, emp = n(r, ix.emp), liq = n(r, ix.liq), pago = n(r, ix.pago);
    const t = porNe[x.k] || (porNe[x.k] = novos[x.k] = { ne: x.ne, tipo: 'EXE', ug: x.ug, processo: g(r, ix.proc), favorecido: favComDoc(r, ix.favC),
      acao: g(r, ix.acao), fonte: g(r, ix.fonte), pi: g(r, ix.pi), nd: g(r, ix.nd), desc_nd: ix.nd >= 0 ? g(r, ix.nd + 1) : '', empenhado: 0, liquidado: 0, em_liquidacao: 0, pago: 0, saldo: 0,
      po: ((ix.po >= 0 ? g(r, ix.po) : (ix.pi > 1 ? g(r, ix.pi - 2) : '')).match(/^\d{4}/) || [''])[0] });   // PO: coluna própria ou duas antes do PI (como no Painel SDR)
    t.empenhado += emp; t.liquidado += liq; t.pago += pago;   // saldo: calculado no fim, com a NE somada (as linhas vêm quebradas por ND/mês)
    ['processo', 'acao', 'fonte', 'pi', 'nd'].forEach(c => { if (!t[c]) t[c] = g(r, ix[{ processo: 'proc' }[c] || c]); });
    cont++;
  });
  Object.keys(novos).forEach(k => { const t = novos[k]; t.saldo = Math.round(Math.max(0, t.empenhado - t.liquidado) * 100) / 100; });   // 06/12/2026: saldo = a liquidar (empenhado − liquidado); antes somava empenhado − pago linha a linha e dava o empenhado inteiro
  return cont;
}
function lerRapMensal(txt, porNe) {
  const L = Utilities.parseCsv(txt);
  const hi = L.findIndex(l => l.some(c => normalizar(c) === 'NE CCOR' || /(^| )NE CCOR$/.test(normalizar(c))));
  if (hi < 0) return 0;
  let H = L[hi].map(c => normalizar(c));
  const prox = (L[hi + 1] || []).map(c => normalizar(c)), duplo = prox.some(c => /INSCRIT|PAGO|LIQUIDAD|A PAGAR/.test(c));
  if (duplo) H = H.map((c, i) => prox[i] && c !== prox[i] ? (c ? c + ' ' + prox[i] : prox[i]) : c);
  const ach = (f) => H.findIndex(f), tem = t => h => h.indexOf(t) >= 0;
  const np = t => ach(h => h.indexOf('NAO PROCESSADOS ' + t) >= 0);
  const pr = t => ach(h => h.indexOf('PROCESSADOS ' + t) >= 0 && h.indexOf('NAO PROCESSADOS') < 0);
  const ix = { ano: ach(tem('ANO LANCAMENTO')), mes: ach(tem('MES LANCAMENTO')), ug: ach(tem('UG EXECUTORA')), acao: ach(tem('ACAO GOVERNO')), pi: ach(h => h === 'PI' || h.indexOf('PLANO INTERNO') >= 0),
    fonte: ach(tem('FONTE RECURSOS')), nd: ach(h => h.indexOf('ND DETALHADA') >= 0 || h.indexOf('NATUREZA DESPESA DETALHADA') >= 0), fav: (function () { const f = H.indexOf('FORNECEDOR'); if (f >= 0) return f; const i = H.findIndex(h => h.indexOf('FAVORECIDO') >= 0); return i >= 0 && H[i + 1] === '' ? i + 1 : i; })(),
    ne: ach(h => h === 'NE CCOR' || /(^| )NE CCOR$/.test(h)), proc: ach(tem('PROCESSO')),
    pI: pr('INSCRITOS'), pR: pr('REINSCRITOS'), pC: pr('CANCELADOS'), pP: pr('PAGOS'), pAP: pr('A PAGAR'),
    nI: np('INSCRITOS'), nR: np('REINSCRITOS'), nC: np('CANCELADOS'), nL: np('LIQUIDADOS'), nP: np('PAGOS'), nAP: np('A PAGAR') };
  const g = (r, i) => i < 0 ? '' : semInfo(r[i]), n = (r, i) => i < 0 ? 0 : num(r[i]);
  const ult = {}, linhas = [];
  for (let i = hi + (duplo ? 2 : 1); i < L.length; i++) {
    const r = L[i], m = g(r, ix.ne).toUpperCase().match(/(\d{4}NE\d{6})/); if (!m) continue;
    const ugM = g(r, ix.ug).match(/\d{6}/), ug = ugM ? ugM[0] : (g(r, ix.ne).match(/^\d{6}/) || [''])[0];
    const mesTxt = normalizar(g(r, ix.mes)), MES = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
    const mes = parseInt(mesTxt, 10) || (MES.indexOf(mesTxt.slice(0, 3)) + 1), rank = (parseInt(g(r, ix.ano), 10) || 0) * 100 + (mes > 0 ? mes : 0);
    const k = m[1] + '|' + ug;
    linhas.push({ k: k, ne: m[1], ug: ug, rank: rank, r: r });
    if (!(k in ult) || rank > ult[k]) ult[k] = rank;
  }
  const novos = {}; let cont = 0;
  linhas.forEach(x => {
    if (x.rank !== ult[x.k]) return;
    if (porNe[x.k] && !novos[x.k]) return;   // já veio de outra aba
    const r = x.r, insc = n(r, ix.pI) + n(r, ix.pR) + n(r, ix.nI) + n(r, ix.nR), canc = n(r, ix.pC) + n(r, ix.nC), pago = n(r, ix.pP) + n(r, ix.nP);
    const saldo = (ix.pAP >= 0 || ix.nAP >= 0) ? n(r, ix.pAP) + n(r, ix.nAP) : insc - canc - pago;
    const t = porNe[x.k] || (porNe[x.k] = novos[x.k] = { ne: x.ne, tipo: 'RAP', ug: x.ug, processo: g(r, ix.proc), favorecido: favComDoc(r, ix.fav), acao: g(r, ix.acao), fonte: g(r, ix.fonte), pi: g(r, ix.pi),
      nd: g(r, ix.nd), desc_nd: ix.nd >= 0 ? g(r, ix.nd + 1) : '', empenhado: 0, liquidado: 0, em_liquidacao: 0, pago: 0, saldo: 0 });
    t.empenhado += insc - canc; t.liquidado += n(r, ix.nL) + n(r, ix.pP); t.pago += pago; t.saldo += Math.max(0, saldo);
    ['processo', 'acao', 'fonte', 'pi', 'nd'].forEach(c => { if (!t[c]) t[c] = g(r, ix[{ processo: 'proc' }[c] || c]); });
    if (!t.favorecido) t.favorecido = favComDoc(r, ix.fav);
    cont++;
  });
  return cont;
}
function extrairLinha(row, tipo) {
  const d = { ne: '', proc: '', ug: '', acao: '', fonte: '', pi: '', nd: '', descNd: '', fav: '', empenhado: 0, liquidado: 0, em_liquidacao: 0, pago: 0, saldo: 0 };
  let aLiquidar = 0;
  Object.keys(row).forEach(k => {
    const kn = normalizar(k), val = row[k];
    if (val === undefined || val === null || String(val).trim() === '' || /^'?-[89]$/.test(String(val).trim())) return;
    const s = String(val).trim();
    if ((kn === 'NE CCOR' || kn === 'NOTA DE EMPENHO' || /NE CCOR$/.test(kn)) && !d.ne) d.ne = s;
    else if (kn.indexOf('PROCESSO') >= 0) d.proc = semInfo(s);
    else if ((kn.indexOf('UG') >= 0 || kn.indexOf('UNIDADE GESTORA') >= 0) && !d.ug) { const m = s.match(/\d{6}/); d.ug = m ? m[0] : s; }
    else if (kn.indexOf('ACAO GOVERNO') >= 0 || kn === 'ACAO') d.acao = s;
    else if (kn.indexOf('FONTE RECURSOS') >= 0 || kn === 'FONTE') d.fonte = s;
    else if (kn.indexOf('PLANO INTERNO') >= 0 || kn.indexOf('PLANO ORCAMENTARIO') >= 0 || kn === 'PO') d.pi = s;
    else if (kn.indexOf('NATUREZA DESPESA DETALHADA') >= 0 || kn.indexOf('ND DETALHADA') >= 0) { if (!d.nd) d.nd = s; else if (!d.descNd) d.descNd = s; }
    else if (kn === 'NATUREZA DESPESA' && !d.descNd) d.descNd = s;
    else if (kn.indexOf('FAVORECIDO') >= 0) { if (!d.fav || /\d{8,}/.test(d.fav)) d.fav = d.fav ? d.fav + ' ' + s : s; }
    const v = num(val);
    if (!v) return;
    if (kn.indexOf('A LIQUIDAR') >= 0 || kn.indexOf('SALDO EMPENHO') >= 0) aLiquidar += v;
    else if (kn.indexOf('EM LIQUIDACAO') >= 0) d.em_liquidacao += v;
    else if (kn.indexOf('EMPENHADAS') >= 0 || kn.indexOf('EMPENHADO') >= 0 || kn.indexOf('INSCRITOS') >= 0) d.empenhado += v;
    else if (kn.indexOf('LIQUIDAD') >= 0 && (tipo === 'RAP' || kn.indexOf('PAGAR') < 0)) d.liquidado += v;
    else if (kn.indexOf('PAGAS') >= 0 || kn.indexOf('PAGOS') >= 0 || kn.indexOf('PAGO') >= 0) d.pago += v;
    else if (tipo === 'RAP' && kn.indexOf('A PAGAR') >= 0) aLiquidar += v;
  });
  d.saldo = aLiquidar > 0 ? aLiquidar : Math.max(0, d.empenhado - (d.liquidado || d.pago));
  d.fav = mascarar(d.fav);
  return d;
}

/* ====================== CONTRAPROVA (pelo liquidado) ====================== */
/**
 * Para cada NE: movimento = liquidado no Tesouro − base_liquidado (o que já estava liquidado quando a NE entrou na base).
 * Os pagamentos informados naquela NE são confirmados em ordem de data enquanto couberem no movimento.
 * O que não couber fica INFORMADO; depois de 2 dias vira AJUSTAR. Nada é substituído.
 */
function conferir(u) {
  if (u && u.perfil !== 'ADMIN') return { ok: false, msg: 'Só o coordenador roda a conferência.' };
  const tes = {}; tesouroEmCache().forEach(t => { const k = t.ne + '|' + t.ug; tes[k] = (tes[k] || 0) + num(t.liquidado) - num(t.base_liquidado); });
  const ugDe = {}; lerTudo('INSTRUMENTOS').forEach(i => ugDe[i.id] = String(i.ug));
  const pags = lerTudo('PAGAMENTOS').filter(p => [SIT.INFORMADO, SIT.CONFIRMADO, SIT.AJUSTAR].indexOf(p.situacao) >= 0);
  const porNe = {}; pags.forEach(p => { const k = p.ne + '|' + ugDe[p.instrumento_id]; (porNe[k] = porNe[k] || []).push(p); });
  let conf = 0, aj = 0;
  Object.keys(porNe).forEach(ne => {
    let resta = (tes[ne] || 0) + 1;   // tolerância de R$ 1
    porNe[ne].sort((a, b) => String(a.informado_em).localeCompare(String(b.informado_em))).forEach(p => {
      const v = num(p.valor);
      let nova;
      if (v <= resta) { resta -= v; nova = SIT.CONFIRMADO; }
      else nova = (Date.now() - new Date(p.informado_em).getTime()) > 2 * 86400000 ? SIT.AJUSTAR : SIT.INFORMADO;
      if (nova !== p.situacao) { atualizar('PAGAMENTOS', p.id, { situacao: nova, conferido_em: agora() }); hist(u || { email: 'robô' }, nova === SIT.CONFIRMADO ? 'confirmado pelo Tesouro' : (nova === SIT.AJUSTAR ? 'ajustar: liquidado não encontrado' : 'voltou a aguardar'), p.id, ne.split('|')[0]); }
      if (nova === SIT.CONFIRMADO) conf++; if (nova === SIT.AJUSTAR) aj++;
    });
  });
  setConfig('ULTIMA_CONFERENCIA', agora());
  return { ok: true, confirmados: conf, ajustar: aj };
}
/**
 * Rodar UMA vez no começo do exercício (ex.: 2 de janeiro de 2027), pelo editor do Apps Script, depois de:
 *   1. pôr o novo ano em CONFIG › ANO; 2. trocar na aba FONTES os links das bases EXE/RAP do novo ano.
 * Lê o Tesouro do zero (a conferência passa a contar a partir de hoje), importa os vigentes e refaz a previsão.
 */
function iniciarExercicio() {
  setConfig('LEITURA_TESOURO', '');   // força refazer a base da conferência (base_liquidado e base_pago) na próxima leitura
  const t = carregarTesouro();
  const i = importarCadastro(null);
  const c = conferir(null);
  const msg = 'Exercício ' + ano() + ' iniciado · Tesouro: ' + (t.log || []).join(' · ') + ' · Cadastro: ' + (i.msg || '') + ' · Conferência: ' + c.confirmados + ' confirmado(s)';
  hist({ email: 'apps-script' }, 'exercício iniciado', String(ano()), msg);
  Logger.log(msg);
  return msg;
}
function rotinaDiaria() { carregarTesouro(); try { preencherPelaNe(); } catch (e) { setConfig('ULTIMO_PREENCHIMENTO', agora() + ' · ERRO ' + e.message); } try { importarCadastro(null); } catch (e) { setConfig('ULTIMA_IMPORTACAO', agora() + ' · ERRO ' + e.message); } try { preencherAtividades(); } catch (e) { setConfig('ULTIMA_ATIVIDADE', agora() + ' · ERRO ' + e.message); } conferir(null);  limparCacheDados(); }

/* ====================== CADASTRO AUTOMÁTICO (robô do GitHub) ====================== */
const BASE_DADOS = 'https://raw.githubusercontent.com/painel-sdr/transferegov-sdr/dados/';
function baixarCsv(nome) {
  const r = UrlFetchApp.fetch(BASE_DADOS + nome + '?t=' + Date.now(), { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error(nome + ': HTTP ' + r.getResponseCode());
  const l = Utilities.parseCsv(r.getContentText('UTF-8')), cab = l.shift();
  return l.filter(x => x.join('') !== '').map(x => { const o = {}; cab.forEach((c, i) => o[c] = x[i]); return o; });
}
/** Acrescenta no fim do cabeçalho as colunas novas (versões novas do código), sem mexer nas que já existem. */
function garantirCabecalhos(so) {
  const pr = PropertiesService.getScriptProperties(), ch = 'CAB_' + (so || ['tudo']).join('_');
  if (so && pr.getProperty(ch) === VERSAO) return;   // 06/12/2026: não relê o cabeçalho a cada gravação
  (so || Object.keys(ABAS)).forEach(n => {
    const s = sh(n); if (!s) return;
    const atual = s.getRange(1, 1, 1, Math.max(1, s.getLastColumn())).getValues()[0].filter(String);
    const falta = ABAS[n].filter(c => atual.indexOf(c) < 0);
    if (falta.length) s.getRange(1, atual.length + 1, 1, falta.length).setValues([falta]).setFontWeight('bold').setBackground('#155a30').setFontColor('#ffffff');
  });
  if (so) pr.setProperty(ch, String(VERSAO));
}
function importarCadastro(u) {
  if (u && u.perfil !== 'ADMIN') return { ok: false, msg: 'Só o coordenador importa.' };
  garantirCabecalhos();
  const novos = baixarCsv('execucao_instrumentos.csv'), prevs = baixarCsv('execucao_previsao.csv');
  const saldoNe = {}; tesouroEmCache().forEach(t => saldoNe[t.ne + '|' + t.ug] = (saldoNe[t.ne + '|' + t.ug] || 0) + num(t.saldo));
  const s = sh('INSTRUMENTOS'), v = s.getDataRange().getValues(), cab = v[0], ix = {};
  cab.forEach((c, i) => ix[c] = i);
  const linhas = v.slice(1).filter(r => r.join('') !== '').map(r => { while (r.length < cab.length) r.push(''); return r; });
  const g = (r, c) => r[ix[c]], put = (r, c, x) => { if (ix[c] !== undefined) r[ix[c]] = x; };
  const dig = x => String(x || '').replace(/\D/g, '');
  const porChave = {}, porProc = {};
  linhas.forEach(r => { if (g(r, 'chave')) porChave[g(r, 'chave')] = r; porProc[dig(g(r, 'processo_raiz')) + '|' + g(r, 'ug') + '|' + String(g(r, 'numero') || g(r, 'instrumento'))] = r; });
  // departamento pela ação + PO das NEs ligadas (ex.: 215A PO 0005 = DEFLO), antes da regra por ação
  const DEP_ACAO_PO = { '215A|0005': 'DEFLO' }, depNe = {};
  tesouroEmCache().forEach(t => { const d = DEP_ACAO_PO[String(t.acao || '').slice(-4).toUpperCase() + '|' + String(t.po || '')]; if (d) depNe[t.ne + '|' + t.ug] = d; });
  const AUTO = ['formalizacao', 'ug', 'numero', 'instrumento', 'proposta', 'processo_raiz', 'favorecido', 'cnpj', 'modalidade', 'objeto', 'vigencia_ini', 'vigencia_fim', 'valor_global', 'valor_parcela', 'base_previsao', 'uf', 'regiao', 'acao', 'a_desembolsar', 'a_desembolsar_futuro'];
  const agora_ = agora(), vistos = {}, tocados = [];
  let criados = 0, atualizados = 0, encerrados = 0, semSaldo = 0;
  novos.forEach(n => {
    const nes = String(n.nes || '').split(',').filter(Boolean);
    if (!/^(CGPI|PROMAQ|CEPLAC)$/.test(n.orcamento || '')) { const d = nes.map(ne => depNe[ne + '|' + n.ug]).filter(Boolean)[0]; if (d) n.orcamento = d; }
    if (n.condicao === 'VENCIDO_COM_NE' && !nes.some(ne => (saldoNe[ne + '|' + n.ug] || 0) > 0.01)) { semSaldo++; return; }
    ['valor_global', 'valor_parcela'].forEach(c => n[c] = num(n[c]));
    let r = porChave[n.chave] || porProc[dig(n.processo_raiz) + '|' + n.ug + '|' + String(n.numero || n.instrumento)];
    if (r) {
      AUTO.forEach(c => { if (n[c] !== '' && n[c] !== undefined) put(r, c, n[c]); });
      // departamento: segue a regra do robô (ex.: 215A PO 0005 → DEFLO), salvo se alguém trocou à mão
      if (n.orcamento && (!g(r, 'orcamento') || !g(r, 'orcamento_robo') || g(r, 'orcamento') === g(r, 'orcamento_robo'))) put(r, 'orcamento', n.orcamento);
      if (n.orcamento) put(r, 'orcamento_robo', n.orcamento);
      if (!g(r, 'sigla') && n.sigla) put(r, 'sigla', n.sigla);   // unidade da Base Contratos (não apaga o que foi digitado)
      const juntas = String(g(r, 'nes') || '').split(/[,;\s]+/).filter(Boolean); nes.forEach(x => { if (juntas.indexOf(x) < 0) juntas.push(x); });
      put(r, 'nes', juntas.join(',')); put(r, 'chave', n.chave); put(r, 'situacao_cadastro', n.condicao); put(r, 'sincronizado_em', agora_);
      atualizados++;
    } else {
      r = cab.map(() => '');
      AUTO.concat(['orcamento', 'sigla']).forEach(c => put(r, c, n[c] === undefined ? '' : n[c])); put(r, 'orcamento_robo', n.orcamento || '');
      put(r, 'id', n.chave); put(r, 'nes', nes.join(',')); put(r, 'chave', n.chave); put(r, 'situacao_cadastro', n.condicao); put(r, 'sincronizado_em', agora_);
      put(r, 'prorrogacao_prevista', 'NÃO'); put(r, 'origem', 'ROBÔ'); put(r, 'criado_em', agora_); put(r, 'criado_por', 'robô');
      linhas.push(r); porChave[n.chave] = r; criados++;
    }
    vistos[n.chave] = 1; tocados.push(r);
  });
  linhas.forEach(r => { const k = g(r, 'chave'); if (k && !vistos[k] && g(r, 'situacao_cadastro') !== 'ENCERRADO') { put(r, 'situacao_cadastro', 'ENCERRADO'); put(r, 'sincronizado_em', agora_); encerrados++; } });
  if (linhas.length) s.getRange(2, 1, linhas.length, cab.length).setValues(linhas);
  // previsão: parcerias/TED pelo cronograma; contratos pela parcela e vigência. Só preenche competência que ainda não existe.
  const ps = sh('PREVISAO'), idPorChave = {}; linhas.forEach(r => { if (g(r, 'chave')) idPorChave[g(r, 'chave')] = g(r, 'id'); });
  // mês único (ata, compra, repasse, convênio, termos): soma do ano em junho; refeito a cada importação, salvo se alguém editou à mão
  // 10/12/2026: parcerias saíram do mês único — o robô manda mês a mês pelo cronograma de desembolso (e o atrasado de anos anteriores em janeiro)
  const unico = {}; linhas.forEach(r => { if (g(r, 'chave') && !PARCERIA_RE.test(String(g(r, 'formalizacao') || '')) && previsaoMesUnico({ formalizacao: g(r, 'formalizacao'), base_previsao: g(r, 'base_previsao') })) unico[g(r, 'id')] = r; });
  const somaU = {}, crono = {};
  prevs.forEach(p => { const id = idPorChave[p.chave]; if (id && unico[id]) crono[id] = (crono[id] || 0) + num(p.valor); });
  Object.keys(unico).forEach(id => {
    const r = unico[id], sd = String(g(r, 'nes') || '').split(/[,;\s]+/).filter(Boolean).reduce((a, ne) => a + Math.max(0, saldoNe[ne + '|' + g(r, 'ug')] || 0), 0);
    const parceria = PARCERIA_RE.test(String(g(r, 'formalizacao') || ''));
    const devido = Math.max(0, (num(g(r, 'a_desembolsar')) || crono[id] || 0) - num(g(r, 'a_desembolsar_futuro')));   // o que falta pagar até o fim do ano (com ou sem empenho)
    const v = parceria ? devido : sd;   // parceria: o devido (o que faltar de empenho aparece no Orçamento › Falta empenhar); ata/compra: o saldo das NEs
    if (v > 0.01) somaU[id] = v;
  });
  competenciaComoTexto();
  const pvBruto = ps.getLastRow() > 1 ? ps.getRange(2, 1, ps.getLastRow() - 1, 5).getValues().filter(x => x.join('') !== '') : [];
  const unicoPv = {}; pvBruto.forEach(x => { x[1] = compStr(x[1]); const k = x[0] + '|' + x[1], old = unicoPv[k]; if (!old || /^(robô|teste)/.test(String(old[3]))) unicoPv[k] = x; });   // uma linha por instrumento e mês; a editada à mão vence
  const pv = Object.keys(unicoPv).map(k => unicoPv[k]);
  const doRobo = x => String(x[3]) === '' || /^(robô|teste)/.test(String(x[3]));   // 'robô · anos anteriores' também é do robô
  const manual = {}; pv.forEach(x => { if (unico[x[0]] && !doRobo(x)) manual[x[0]] = 1; });
  // contratos e TED importados hoje: a previsão do robô é refeita (parcela ou vigência pode ter mudado); encerrados perdem a previsão do robô.
  // O que alguém editou à mão fica sempre.
  const refazer = {}; tocados.forEach(r => refazer[g(r, 'id')] = 1);
  linhas.forEach(r => { if (g(r, 'situacao_cadastro') === 'ENCERRADO') refazer[g(r, 'id')] = 1; });
  const fica = pv.filter(x => !(unico[x[0]] && !manual[x[0]]) && !(refazer[x[0]] && !unico[x[0]] && doRobo(x)));
  Object.keys(somaU).forEach(id => { if (!manual[id]) fica.push([id, mesUnico(), Math.round(somaU[id] * 100) / 100, 'robô', agora_]); });
  if (pvBruto.length) ps.getRange(2, 1, pvBruto.length, 5).clearContent();
  if (fica.length) ps.getRange(2, 1, fica.length, 5).setValues(fica);
  const ja = {}; fica.forEach(x => ja[x[0] + '|' + x[1]] = 1);
  const novasPrev = [], add = (id, c, val, nota) => { if (!ja[id + '|' + c] && val) { ja[id + '|' + c] = 1; novasPrev.push([id, c, val, nota ? 'robô · ' + nota : 'robô', agora_]); } };
  prevs.forEach(p => { const id = idPorChave[p.chave]; if (id && !unico[id]) add(id, p.competencia, num(p.valor), /^anos_anteriores/.test(p.nota || '') ? 'anos anteriores' + (String(p.nota).split(':')[1] ? ' desde ' + String(p.nota).split(':')[1] : '') : ''); });
  tocados.forEach(r => {
    if (unico[g(r, 'id')]) return;
    const parcela = num(g(r, 'valor_parcela')); if (!parcela) return;
    const fimTxt = ymd(g(r, 'vigencia_fim')).slice(0, 7);
    const ini = ymd(g(r, 'vigencia_ini')).slice(0, 7), fim = String(g(r, 'prorrogacao_prevista')).toUpperCase() === 'SIM' || !fimTxt ? '9999-12' : fimTxt;
    competenciasDoAno().forEach(c => { if (c >= ini && c <= fim) add(g(r, 'id'), c, parcela); });
  });
  if (novasPrev.length) ps.getRange(ps.getLastRow() + 1, 1, novasPrev.length, 5).setValues(novasPrev);
  const msg = criados + ' novo(s), ' + atualizados + ' atualizado(s), ' + encerrados + ' encerrado(s), ' + semSaldo + ' contrato(s) vencido(s) sem saldo de NE ficaram de fora · ' + novasPrev.length + ' competência(s) de previsão';
  setConfig('ULTIMA_IMPORTACAO', agora_ + ' · ' + msg);
  if (u) hist(u, 'cadastro importado', '', msg);
  toast('Cadastro: ' + msg);
  return { ok: true, msg: msg };
}

/** Só para TESTE: soma no liquidado das NEs de teste o que foi informado e ainda não confirmado (simula a carga do Tesouro do dia seguinte). */
function simularLiquidacao(u) {
  if (u.perfil !== 'ADMIN') return { ok: false, msg: 'Só o coordenador.' };
  const s = sh('TESOURO_NE'), v = s.getDataRange().getValues(), cab = v[0];
  const iNe = cab.indexOf('ne'), iLiq = cab.indexOf('liquidado'), iSaldo = cab.indexOf('saldo'), iOrig = cab.indexOf('origem');
  const soma = {}; lerTudo('PAGAMENTOS').filter(p => p.situacao === SIT.INFORMADO).forEach(p => soma[p.ne] = (soma[p.ne] || 0) + num(p.valor));
  let n = 0;
  for (let r = 1; r < v.length; r++) {
    if (v[r][iOrig] !== 'TESTE' || !soma[v[r][iNe]]) continue;
    s.getRange(r + 1, iLiq + 1).setValue(num(v[r][iLiq]) + soma[v[r][iNe]]);
    s.getRange(r + 1, iSaldo + 1).setValue(Math.max(0, num(v[r][iSaldo]) - soma[v[r][iNe]])); n++;
  }
  limparCacheTesouro();
  const c = conferir(u); c.msg = 'Simulado em ' + n + ' NE(s) de teste.'; return c;
}

/* =========================== API (painel) =========================== */

const VERSAO = '2026-12-10b · teste · parcelas, Minha fila DICOF, solicitação de financeiro';
function doGet() { return json({ ok: true, servico: 'execucao', versao: VERSAO, hora: new Date().toISOString() }); }

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const p = JSON.parse(e.postData.contents || '{}');
    if (p.acao === 'codigo') return json(pedirCodigo(p));
    if (p.acao === 'entrar') return json(entrar(p));
    const u = usuarioDoToken(p.token);
    if (!u) return json({ ok: false, sessao: false, msg: 'Sessão expirada. Entre de novo.' });
    if (p.acao === 'dados') return json(dados(u));
    lock.waitLock(25000);
    const acoes = { importar: importarCadastro, buscaTesouro: buscaTesouro, instrumento: salvarInstrumento, previsao: salvarPrevisao, demanda: registrarDemanda, receber: receberProcesso, distribuirOrc: distribuirOrcamento, distribuir: distribuir, devolver: devolverAoOrcamento, limparTeste: limparTeste, pago: informarPago, repetir: repetirProcesso, desfazer: desfazer, ddo: salvarDdo, conferir: conferir, simular: simularLiquidacao, nesInfo: infoNes, vincularNe: vincularNe, parcela: salvarParcela, statusPag: statusPagamento, conformidade: enviarConformidade, afastamento: salvarAfastamento, pf: salvarPf, tesouro: (uu) => uu.perfil === 'ADMIN' ? Object.assign(carregarTesouro(), { preenchidos: preencherPelaNe() }, conferir(uu)) : { ok: false, msg: 'Só o coordenador.' } };
    const f = acoes[p.acao];
    const r = f ? f(u, p) : { ok: false, msg: 'Ação desconhecida.' };
    SpreadsheetApp.flush();
    const soPag = ACOES_PAG.indexOf(p.acao) >= 0, umInst = ACOES_INST.indexOf(p.acao) >= 0 && (r.id || p.instrumento_id);
    let pedaco = null;
    if (r.ok && umInst) { try { pedaco = atualizarBaseInst([r.id || p.instrumento_id], p.acao !== 'vincularNe'); } catch (e) { limparCacheDados(); } }
    else if (r.ok && !soPag && p.acao !== 'buscaTesouro') limparCacheDados();
    try { lock.releaseLock(); } catch (x) {}   // 06/12/2026: solta a fila antes de montar a resposta (com 100 pessoas, ninguém espera a base dos outros)
    if (r.ok && p.devolver) {
      if (pedaco) r.parcial = { pedaco: pedaco, pagamentos: null };
      else if (soPag) { let pg = lerTudo('PAGAMENTOS'); if (u.perfil === 'EXECUTOR') pg = pg.filter(x => igual(x.executor, u.email)); r.parcial = { pagamentos: pg, ddo: u.perfil === 'EXECUTOR' ? [] : (p.acao === 'ddo' ? lerTudo('DDO') : null), parcelas: p.acao === 'parcela' ? lerParcelas() : null, pfs: p.acao === 'pf' ? lerTudo('PF') : null, listas: lerTudo('LISTAS') }; }
      else r.dados = dados(u);   // mexeu em instrumento/previsão/Tesouro: base inteira
    }
    return json(r);
  } catch (err) {
    return json({ ok: false, msg: 'Erro: ' + err.message });
  } finally { try { lock.releaseLock(); } catch (x) {} }
}

/* ---- acesso por código no e-mail ---- */
function pedirCodigo(p) {
  const email = String(p.email || '').trim().toLowerCase();
  const u = lerTudo('USUARIOS').find(x => igual(x.email, email) && String(x.ativo).toUpperCase() !== 'NÃO');
  if (!u) return { ok: false, msg: 'Este e-mail não está cadastrado no painel de execução. Peça ao coordenador.' };
  const cod = String(Math.floor(100000 + Math.random() * 900000));
  CacheService.getScriptCache().put('cod_' + email, cod, 600);
  MailApp.sendEmail({ to: email, subject: 'Código de acesso — Painel de Execução: ' + cod, htmlBody: '<p>Seu código para entrar no Painel de Execução Financeira é:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">' + cod + '</p><p>Vale por 10 minutos.</p>' });
  return { ok: true };
}
function entrar(p) {
  const email = String(p.email || '').trim().toLowerCase(), c = CacheService.getScriptCache(), cod = c.get('cod_' + email);
  if (!cod) return { ok: false, msg: 'Código vencido. Peça um novo.' };
  if (String(p.codigo) !== cod) return { ok: false, msg: 'Código incorreto.' };
  c.remove('cod_' + email);
  const token = Utilities.getUuid(), exp = Date.now() + (p.lembrar ? 30 : 1) * 86400000;
  limparSessoes();
  anexar('SESSOES', { token: token, email: email, exp: exp });
  return { ok: true, token: token, exp: exp };
}
function usuarioDoToken(token) {
  if (!token) return null;
  const cache = CacheService.getScriptCache(), emCache = cache.get('tk_' + token);
  if (emCache) return JSON.parse(emCache);
  const s = lerTudo('SESSOES').find(x => x.token === token && num(x.exp) > Date.now());
  if (!s) return null;
  const u = lerTudo('USUARIOS').find(x => igual(x.email, s.email) && String(x.ativo).toUpperCase() !== 'NÃO');
  const r = u ? { email: String(u.email).toLowerCase(), nome: u.nome || u.email, perfil: String(u.perfil || 'EXECUTOR').toUpperCase() } : null;
  if (r) cache.put('tk_' + token, JSON.stringify(r), 21600);
  return r;
}

/* ---- leitura ---- */
/* 06/12/2026 · velocidade: o cruzamento NE × instrumento usa um índice montado uma vez (antes: cada instrumento varria
   o Tesouro inteiro, milhões de comparações) e a base pronta fica em cache por 10 min (limpo a cada gravação). */
let IDX_TES = null, IDX_DE = null;
function indiceTes(tes) {
  if (IDX_TES && IDX_DE === tes) return IDX_TES;
  const ne = {}, pr = {};
  tes.forEach((t, k) => {
    const n = String(t.ne).toUpperCase(), p = String(t.processo || '').replace(/\D/g, ''), ug = String(t.ug);
    (ne[n] = ne[n] || []).push(k); (ne[ug + '|' + n] = ne[ug + '|' + n] || []).push(k);
    if (p) { (pr[p] = pr[p] || []).push(k); (pr[ug + '|' + p] = pr[ug + '|' + p] || []).push(k); }
  });
  IDX_DE = tes; IDX_TES = { ne: ne, pr: pr }; return IDX_TES;
}
function nesDoInstrumento(i, tes) {
  const ix = indiceTes(tes), ug = i.ug ? String(i.ug) + '|' : '';
  const lista = String(i.nes || '').split(/[,;\s]+/).filter(Boolean).map(x => x.toUpperCase());
  const raiz = String(i.processo_raiz || '').replace(/\D/g, ''), k = {};
  lista.forEach(n => (ix.ne[ug + n] || []).forEach(x => k[x] = 1));
  if (raiz) (ix.pr[ug + raiz] || []).forEach(x => k[x] = 1);
  return Object.keys(k).map(Number).sort((a, b) => a - b).map(x => tes[x].ne);   // mesma ordem de antes (a do Tesouro)
}
const CACHE_DADOS_SEG = 600;
function limparCacheDados() { try { CacheService.getScriptCache().remove('dad_n'); } catch (e) {} }
let POR_DOC = null;
function porDocTes(tes) { if (POR_DOC) return POR_DOC; POR_DOC = {}; tes.forEach(t => { const d = docDoFav(t.favorecido); if (d.length === 14 && num(t.saldo) > 0.004) (POR_DOC[t.ug + '|' + d] = POR_DOC[t.ug + '|' + d] || []).push(t.ne); }); return POR_DOC; }
function prepInst(i, tes) {
  i.nes_vinculadas = nesDoInstrumento(i, tes); const d = String(i.cnpj || '').replace(/\D/g, ''), pd = porDocTes(tes);
  i.nes_sugeridas = d.length === 14 ? [...new Set(pd[i.ug + '|' + d] || [])].filter(n => i.nes_vinculadas.indexOf(n) < 0) : [];
  i.cnpj = mascarar(i.cnpj); return i;
}
function gravarBaseCache(b) {
  const c = CacheService.getScriptCache(), txt = JSON.stringify(b), TAM = 45000, qt = Math.ceil(txt.length / TAM);
  if (qt <= 200) { const o = {}; for (let i = 0; i < qt; i++) o['dad_' + i] = txt.slice(i * TAM, (i + 1) * TAM); o.dad_n = String(qt); try { c.putAll(o, CACHE_DADOS_SEG); } catch (e) {} }
}
/** Depois de gravar instrumento/NE/previsão: refaz só esses instrumentos na base em cache e devolve o pedaço que mudou. */
function atualizarBaseInst(ids, comPrev) {
  const b = baseDados(), tes = tesouroEmCache();
  const novos = ids.map(id => lerUm('INSTRUMENTOS', id)).filter(Boolean).map(i => prepInst(i, tes));
  b.inst = b.inst.filter(i => ids.indexOf(i.id) < 0).concat(novos);
  const tem = {}; b.tes.forEach(t => tem[t.ne + '|' + t.ug] = 1);
  const add = []; novos.forEach(i => i.nes_vinculadas.concat(i.nes_sugeridas).forEach(n => tes.filter(t => t.ne === n && String(t.ug) === String(i.ug)).forEach(t => { if (!tem[t.ne + '|' + t.ug]) { tem[t.ne + '|' + t.ug] = 1; add.push(t); } })));
  b.tes = b.tes.concat(add);
  let prev = null;
  if (comPrev) { prev = lerTudo('PREVISAO').filter(x => ids.indexOf(x.instrumento_id) >= 0); b.previsao = b.previsao.filter(x => ids.indexOf(x.instrumento_id) < 0).concat(prev); }
  gravarBaseCache(b);
  return { instrumentos: novos, tesouro: add, previsao: prev, ids: ids };
}
function baseDados() {
  const c = CacheService.getScriptCache(), n = Number(c.get('dad_n') || 0);
  if (n) { const partes = c.getAll(Array.from({ length: n }, (_, i) => 'dad_' + i)); if (Object.keys(partes).length === n) { try { return JSON.parse(Array.from({ length: n }, (_, i) => partes['dad_' + i]).join('')); } catch (e) {} } }
  const tes = tesouroEmCache(), inst = lerTudo('INSTRUMENTOS'), usu = lerTudo('USUARIOS'), cfg = {};
  lerTudo('CONFIG').forEach(x => cfg[x.chave] = x.valor);
  // NEs sugeridas: mesma UG, no nome do mesmo CNPJ do instrumento, com saldo, ainda não ligadas (regra: NE no nome da empresa)
  inst.forEach(i => prepInst(i, tes));
  const usadas = {}; inst.forEach(i => i.nes_vinculadas.concat(i.nes_sugeridas).forEach(x => usadas[x] = 1));
  const b = { inst: inst, previsao: lerTudo('PREVISAO'), tes: tes.filter(t => usadas[t.ne]), totalTesouro: tes.length,
    usu: usu.filter(x => String(x.ativo).toUpperCase() !== 'NÃO'), cfg: cfg };
  gravarBaseCache(b);
  return b;
}
function dados(u) {
  const b = baseDados();   // instrumentos, previsão, Tesouro D-1 e usuários: em cache
  let inst = b.inst, pags = lerTudo('PAGAMENTOS'), tes = b.tes;   // pagamentos: sempre na hora (aba pequena)
  if (u.perfil === 'EXECUTOR') {
    pags = pags.filter(p => igual(p.executor, u.email));
    const ids = {}; pags.forEach(p => ids[p.instrumento_id] = 1);
    inst = inst.filter(i => ids[i.id]);
    const usadas = {}; inst.forEach(i => i.nes_vinculadas.concat(i.nes_sugeridas || []).forEach(n => usadas[n] = 1)); tes = tes.filter(t => usadas[t.ne]);
  }
  const equipe = b.usu.filter(x => /EXECUTOR|ADMIN/i.test(x.perfil)).map(x => ({ email: String(x.email).toLowerCase(), nome: x.nome || x.email, afastado: x.afastado || '', afast_ini: ymd(x.afast_ini), afast_fim: ymd(x.afast_fim) }));
  const equipeOrc = b.usu.filter(x => /^(ORCAMENTO|CHEFE_ORCAMENTO)$/i.test(x.perfil) || (u.perfil === 'ADMIN' && igual(x.email, u.email)))
    .map(x => ({ email: String(x.email).toLowerCase(), nome: x.nome || x.email }));
  ANO_EXEC = Number(b.cfg.ANO) || 2027;
  return {
    ok: true, eu: u, ano: ano(), equipeOrc: equipeOrc, competencias: competenciasDoAno(), nomeUg: NOME_UG,
    instrumentos: inst, previsao: b.previsao, pagamentos: pags, parcelas: u.perfil === 'EXECUTOR' ? [] : lerParcelas(), pfs: u.perfil === 'EXECUTOR' ? [] : lerTudo('PF'), listas: lerTudo('LISTAS'), ddo: u.perfil === 'EXECUTOR' ? [] : lerTudo('DDO'),
    tesouro: tes, totalTesouro: b.totalTesouro,
    equipe: equipe, importacao: b.cfg.ULTIMA_IMPORTACAO || '', carga: b.cfg.ULTIMA_CARGA || '', conferencia: b.cfg.ULTIMA_CONFERENCIA || '', agora: agora()
  };
}

/* 06/12/2026 · Tesouro é D-1 (carga uma vez por dia). Entre uma carga e outra o painel só calcula:
   saldo livre da NE = saldo do Tesouro − demandas já comprometidas com ela (enviadas, distribuídas, informadas, a ajustar). */
const ACOES_INST = ['instrumento', 'vincularNe', 'previsao'];   // mexem num instrumento só: a base em cache é remendada, não refeita
const ACOES_PAG = ['demanda', 'receber', 'distribuirOrc', 'distribuir', 'devolver', 'pago', 'repetir', 'desfazer', 'ddo', 'parcela', 'statusPag', 'conformidade', 'pf'];
const SIT_COMPROMETE = ['SALDO_OK', 'DISTRIBUIDO', 'INFORMADO', 'AJUSTAR'];
function saldoLivreNe(ne, ug, excetoId) {
  const tes = tesouroEmCache().filter(t => String(t.ne).toUpperCase() === String(ne).toUpperCase() && String(t.ug) === String(ug)).reduce((a, t) => a + num(t.saldo), 0);
  const ugDe = {}; baseDados().inst.forEach(i => ugDe[i.id] = String(i.ug));   // base em cache: não relê INSTRUMENTOS
  const comp = lerTudo('PAGAMENTOS').filter(p => p.id !== excetoId && SIT_COMPROMETE.indexOf(p.situacao) >= 0 && String(p.ne).toUpperCase() === String(ne).toUpperCase() && ugDe[p.instrumento_id] === String(ug)).reduce((a, p) => a + num(p.valor), 0);
  return { tesouro: tes, comprometido: comp, livre: tes - comp };
}

/* 06/12/2026 · regra da NE (princípio orçamentário): a NE tem que estar no nome do favorecido do instrumento (mesmo CNPJ).
   Exceção: multa, juros e encargos, pagos ao Banco do Brasil (00.000.000/0001-91), com justificativa. */
const CNPJ_BB = '00000000000191';
function regraNe(i, t, just) {
  const doc = docDoFav(t.favorecido), cn = String(i.cnpj || '').replace(/\D/g, '');
  if (!doc || !cn || doc === cn) return { ok: true };
  if (doc === CNPJ_BB) return String(just || '').trim().length >= 5 ? { ok: true, bb: true } : { ok: false, msg: 'NE do Banco do Brasil: só para multa, juros ou encargos. Escreva a justificativa.' };
  return { ok: false, msg: 'A NE ' + t.ne + ' está em nome de outro favorecido (' + fmtDoc(doc) + '). Ela tem que estar no nome de ' + fmtDoc(cn) + '.' };
}
/** Liga uma NE ao instrumento direto do Orçamento (Tratar / Rever). */
function vincularNe(u, p) {
  if (!podeCadastrar(u)) return { ok: false, msg: 'Sem permissão.' };
  const i = lerUm('INSTRUMENTOS', p.instrumento_id);
  if (!i) return { ok: false, msg: 'Instrumento não encontrado.' };
  const ne = String(p.ne || '').trim().toUpperCase().replace(/\s/g, '');
  if (!/^\d{4}NE\d{6}$/.test(ne)) return { ok: false, msg: 'NE no formato 2027NE000123.' };
  const t = tesouroEmCache().find(x => String(x.ne).toUpperCase() === ne && String(x.ug) === String(i.ug));
  if (!t) return { ok: false, msg: 'A NE ' + ne + ' não está no Tesouro da UG ' + i.ug + '. Se foi emitida hoje, entra na próxima carga (8h, 14h ou 16h).' };
  const r = regraNe(i, t, p.justificativa); if (!r.ok) return r;
  const lista = listaNes(i.nes); if (lista.indexOf(ne) < 0) lista.push(ne);
  atualizar('INSTRUMENTOS', i.id, { nes: lista.join(','), alterado_em: agora(), alterado_por: u.email });
  hist(u, 'NE vinculada' + (r.bb ? ' (Banco do Brasil · encargos)' : ''), i.id, ne + (p.justificativa ? ' · ' + p.justificativa : ''));
  return { ok: true, ne: ne };
}

/** Busca no Tesouro (cadastro de instrumento): NE, processo, CNPJ ou favorecido. Até 60 resultados. */
function buscaTesouro(u, p) {
  if (!podeCadastrar(u)) return { ok: false, msg: 'Sem permissão.' };
  const q = String(p.q || '').trim(), dg = q.replace(/\D/g, ''), nq = normalizar(q);
  if (q.length < 3) return { ok: true, itens: [] };
  const itens = tesouroEmCache().filter(t => { const txt = [t.ne, t.processo, t.favorecido].join(' '); return (dg.length >= 4 && txt.replace(/\D/g, '').indexOf(dg) >= 0) || normalizar(txt).indexOf(nq) >= 0; }).slice(0, 60);
  return { ok: true, itens: itens };
}

/* ---- favorecido pela NE ---- */
function listaNes(s) { return String(s || '').split(/[,;\s]+/).filter(Boolean).map(x => x.toUpperCase()); }
// favorecido do Tesouro: "12345678000190 EMPRESA" ou, pessoa física, CPF já mascarado "***.456.789-** FULANO" (LGPD)
function docDoFav(f) { const m = String(f || '').match(/^\s*(\d{14}|\d{11}|\*{3}\.\d{3}\.\d{3}-\*{2})(?![\d*])/); return m ? m[1] : ''; }
function nomeDoFav(f) { return String(f || '').replace(/^\s*(\d{11,14}|\*{3}\.\d{3}\.\d{3}-\*{2})\s*[-–]?\s*/, '').trim(); }
function fmtDoc(d) { return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : d; }
/** Lê no Tesouro as NEs informadas: favorecido e CNPJ/CPF da 1ª achada; avisa NE de outra UG e favorecidos diferentes. */
function favorecidoPelasNes(nes, ug, tes) {
  tes = tes || tesouroEmCache();
  const r = { achadas: [], faltam: [], outraUg: [], conflito: '' };
  listaNes(nes).forEach(ne => {
    const mesma = tes.find(t => String(t.ne).toUpperCase() === ne && (!ug || String(t.ug) === String(ug)));
    if (mesma) return r.achadas.push(mesma);
    const outra = ug && tes.find(t => String(t.ne).toUpperCase() === ne);
    if (outra) r.outraUg.push(ne + ' é da UG ' + outra.ug); else r.faltam.push(ne);
  });
  if (r.achadas.length) {
    const t0 = r.achadas[0], chave = t => docDoFav(t.favorecido) || normalizar(nomeDoFav(t.favorecido));
    const dif = r.achadas.find(t => chave(t) !== chave(t0));
    if (dif) r.conflito = dif.ne + ' é de ' + nomeDoFav(dif.favorecido) + ' e ' + t0.ne + ' é de ' + nomeDoFav(t0.favorecido);
    Object.assign(r, { favorecido: nomeDoFav(t0.favorecido), cnpj: fmtDoc(docDoFav(t0.favorecido)), ug: String(t0.ug), processo: t0.processo, nd: t0.nd });
  }
  return r;
}
/** Tela de cadastro: consulta as NEs digitadas (CPF volta mascarado). */
function infoNes(u, p) {
  if (!podeCadastrar(u)) return { ok: false, msg: 'Sem permissão.' };
  const r = favorecidoPelasNes(p.nes, p.ug);
  return { ok: true, achadas: r.achadas.map(t => t.ne), faltam: r.faltam, outraUg: r.outraUg, conflito: r.conflito,
    favorecido: r.favorecido || '', cnpj: mascarar(r.cnpj || ''), ug: r.ug || '', processo: semInfo(r.processo), nd: r.nd || '', atividade: atividadeDaNd(r.nd) };
}
/** Atividade pela natureza da despesa (elemento = 6 primeiros dígitos da ND). Parceria/transferência sem ND → Outras Despesas. */
const ND_DESLOCAMENTO = ['339014', '339015', '339033'];
const ND_FUNCIONAMENTO = ['339030', '339036', '339037', '339039', '339040', '339047'];
function atividadeDaNd(nd, formalizacao) {
  const el = String(nd || '').replace(/\D/g, '').slice(0, 6);
  if (ND_DESLOCAMENTO.indexOf(el) >= 0) return 'Deslocamento';
  if (ND_FUNCIONAMENTO.indexOf(el) >= 0) return 'Funcionamento';
  if (el.length === 6) return 'Outras Despesas';
  if (/di[aá]ria|passage/i.test(String(formalizacao || ''))) return 'Deslocamento';
  if (/conv[eê]nio|termo de fomento|termo de colabora|contrato de repasse|\bTED\b|termo de execu|acordo/i.test(String(formalizacao || ''))) return 'Outras Despesas';
  return '';
}
/** Completa a atividade dos cadastros que estão sem ela (nunca troca a que já foi escolhida). */
function preencherAtividades() {
  const s = sh('INSTRUMENTOS'); if (!s || s.getLastRow() < 2) return 0;
  const tes = tesouroEmCache(), porNe = {}; tes.forEach(t => porNe[t.ne + '|' + t.ug] = t);
  const v = s.getRange(1, 1, s.getLastRow(), s.getLastColumn()).getValues(), cab = v.shift(), cA = cab.indexOf('atividade');
  if (cA < 0) return 0;
  const col = v.map(r => [r[cA]]);   // uma leitura e uma gravação para a coluna toda (linha a linha, mesmo com linhas vazias)
  let n = 0;
  v.forEach((r, k) => {
    if (String(r[cA] || '').trim() || !String(r[0] || '').trim()) return;
    const i = {}; cab.forEach((c, j) => i[c] = r[j]);
    let nd = i.natureza;
    if (!String(nd || '').replace(/\D/g, '')) { const ne = nesDoInstrumento(i, tes)[0]; const t = ne && porNe[ne + '|' + i.ug]; nd = t ? t.nd : ''; }
    const at = atividadeDaNd(nd, i.formalizacao);
    if (at) { col[k][0] = at; n++; }
  });
  if (n) s.getRange(2, cA + 1, col.length, 1).setValues(col);
  setConfig('ULTIMA_ATIVIDADE', agora() + ' · ' + n + ' atividade(s) preenchida(s) pela ND');
  return n;
}
/** Rodadas automáticas: cadastros "aguardando Tesouro\" ganham favorecido e CNPJ/CPF quando a NE aparece. */
function preencherPelaNe() {
  garantirCabecalhos(['INSTRUMENTOS']);
  const tes = tesouroEmCache(), pags = lerTudo('PAGAMENTOS'); let n = 0;
  lerTudo('INSTRUMENTOS').filter(i => String(i.aguardando_ne || '').trim()).forEach(i => {
    const nes = listaNes(i.nes);
    pags.forEach(p => { const ne = String(p.ne || '').toUpperCase(); if (p.instrumento_id === i.id && ne && nes.indexOf(ne) < 0) nes.push(ne); });
    if (!nes.length) nesDoInstrumento(i, tes).forEach(ne => { ne = String(ne).toUpperCase(); if (nes.indexOf(ne) < 0) nes.push(ne); });
    if (!nes.length) return;                              // ainda sem empenho
    const fv = favorecidoPelasNes(nes.join(','), i.ug, tes);
    if (!fv.achadas.length || fv.conflito) return;        // NE ainda não chegou ao Tesouro (ou favorecidos diferentes: fica para conferir)
    const c = { favorecido: fv.favorecido, cnpj: fv.cnpj, nes: nes.join(', '), aguardando_ne: fv.faltam.length ? i.aguardando_ne : '' };
    if (!i.ug) c.ug = fv.ug; if (!i.processo_raiz) c.processo_raiz = semInfo(fv.processo); if (!i.natureza) c.natureza = fv.nd; if (!i.atividade) c.atividade = atividadeDaNd(i.natureza || fv.nd, i.formalizacao);
    atualizar('INSTRUMENTOS', i.id, c);
    hist({ email: 'robô' }, 'favorecido pela NE', i.id, fv.favorecido + ' · ' + fv.achadas.map(t => t.ne).join(', '));
    n++;
  });
  setConfig('ULTIMO_PREENCHIMENTO', agora() + ' · ' + n + ' cadastro(s) completado(s) pela NE');
  return n;
}
/** Rode UMA vez (na conta dona): troca os acionadores da rotina por 3 rodadas diárias, 8h, 14h e 16h. */
function ligarRodadas() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'rotinaDiaria').forEach(t => ScriptApp.deleteTrigger(t));
  [8].forEach(h => ScriptApp.newTrigger('rotinaDiaria').timeBased().everyDays(1).atHour(h).inTimezone('America/Sao_Paulo').create());   // 06/12/2026: Tesouro é D-1, uma carga por dia
  toast('Rotina ligada: uma vez por dia, às 8h.');
  return 'Rotina ligada: uma vez por dia, às 8h.';
}

/* ---- ações ---- */
function podeCadastrar(u) { return /ADMIN|ORCAMENTO/.test(u.perfil); }   // ADMIN, CHEFE_ORCAMENTO e ORCAMENTO
function chefeOrc(u) { return u.perfil === 'ADMIN' || u.perfil === 'CHEFE_ORCAMENTO'; }

/** Responsável do orçamento: o processo SEI chegou. Cria a demanda (sem NE ainda) e, se já escolher, entrega ao analista. */
function receberProcesso(u, p) {
  if (!chefeOrc(u)) return { ok: false, msg: 'Só o responsável do orçamento registra a chegada do processo.' };
  garantirCabecalhos(['PAGAMENTOS']); competenciaComoTexto();
  const i = lerUm('INSTRUMENTOS', p.instrumento_id);
  if (!i) return { ok: false, msg: 'Instrumento não encontrado.' };
  if (!String(p.processo || '').trim()) return { ok: false, msg: 'Informe o processo SEI.' };
  const procD = String(p.processo).replace(/\D/g, ''), jaTem = lerTudo('PAGAMENTOS').find(x => x.instrumento_id === p.instrumento_id && x.competencia === p.competencia && String(x.processo_pagamento).replace(/\D/g, '') === procD && x.situacao !== 'CONFIRMADO');
  if (jaTem && !p.repetir) return { ok: false, msg: 'Este processo já foi registrado para ' + p.competencia + ' (situação ' + jaTem.situacao + '). Use o que já existe.' };   // 06/12/2026: evita demanda em dobro
  if (!p.competencia) return { ok: false, msg: 'Informe a competência.' };
  const quando = agora();
  const o = { id: 'P' + Date.now().toString(36).toUpperCase(), instrumento_id: i.id, competencia: p.competencia, processo_pagamento: String(p.processo).trim(),
    area_demandante: p.area || '', valor: num(p.valor), recebido_por: u.email, recebido_em: quando, situacao: SIT.RECEBIDO };
  if (p.analista) Object.assign(o, { analista: String(p.analista).toLowerCase(), dist_orc_por: u.email, dist_orc_em: quando, situacao: SIT.NO_ORCAMENTO });
  anexar('PAGAMENTOS', o);
  hist(u, 'processo recebido', o.id, o.processo_pagamento + (p.analista ? ' · analista ' + p.analista : ''));
  return { ok: true, id: o.id };
}
/** Responsável do orçamento: entrega (ou troca) o analista que vai tratar a NE e o saldo. */
function distribuirOrcamento(u, p) {
  if (!chefeOrc(u)) return { ok: false, msg: 'Só o responsável do orçamento distribui no orçamento.' };
  garantirCabecalhos(['PAGAMENTOS']);
  const todos = lerTudo('PAGAMENTOS'), quando = agora(); let n = 0;
  (p.itens || []).forEach(it => {
    const c = todos.find(x => x.id === it.id);
    if (!c || !it.analista || [SIT.RECEBIDO, SIT.NO_ORCAMENTO, SIT.DEVOLVIDO, SIT.REFORCO].indexOf(c.situacao) < 0) return;
    atualizar('PAGAMENTOS', c.id, { analista: String(it.analista).toLowerCase(), dist_orc_por: u.email, dist_orc_em: quando, situacao: [SIT.REFORCO, SIT.DEVOLVIDO].indexOf(c.situacao) >= 0 ? c.situacao : SIT.NO_ORCAMENTO });
    hist(u, 'distribuído no orçamento', c.id, it.analista); n++;
  });
  return { ok: true, n: n };
}
function salvarInstrumento(u, p) {
  if (!podeCadastrar(u)) return { ok: false, msg: 'Só o Orçamento ou o coordenador cadastram.' };
  const d = p.dados || {};
  if (!d.processo_raiz || !d.ug || !d.formalizacao) return { ok: false, msg: 'Preencha ao menos formalização, UG e processo raiz.' };
  const campos = ABAS.INSTRUMENTOS.filter(c => ['id', 'origem', 'criado_em', 'criado_por', 'alterado_em', 'alterado_por', 'justificativa'].indexOf(c) < 0);
  garantirCabecalhos(['INSTRUMENTOS']);
  const o = {}; campos.forEach(c => { if (d[c] !== undefined) o[c] = d[c]; });
  ['valor_global', 'valor_parcela', 'executado_anteriores'].forEach(c => { if (o[c] !== undefined) o[c] = num(o[c]); });
  // favorecido e CNPJ/CPF são travados: vêm da NE (Tesouro), nunca do que foi digitado
  delete o.favorecido; delete o.cnpj; delete o.aguardando_ne;
  const antes = d.id ? lerUm('INSTRUMENTOS', d.id) : null;
  if (!antes || String(antes.origem || 'PAINEL') === 'PAINEL') {
    const fv = favorecidoPelasNes(o.nes !== undefined ? o.nes : antes.nes, o.ug || (antes && antes.ug));
    if (fv.outraUg.length) return { ok: false, msg: 'NE de outra UG: ' + fv.outraUg.join('; ') + '.' };
    if (fv.conflito) return { ok: false, msg: 'As NEs são de favorecidos diferentes: ' + fv.conflito + '.' };
    if (fv.achadas.length) { o.favorecido = fv.favorecido; o.cnpj = fv.cnpj; if (!o.natureza) o.natureza = fv.nd; }
    if (!String(o.atividade || '').trim()) o.atividade = atividadeDaNd(o.natureza, o.formalizacao || (antes && antes.formalizacao)) || o.atividade;
    o.aguardando_ne = (fv.faltam.length || !fv.achadas.length) ? ((antes && antes.aguardando_ne) || agora()) : '';
  }
  if (d.id) {
    if (!String(p.justificativa || '').trim()) return { ok: false, msg: 'Informe a justificativa da alteração.' };
    const atual = antes || lerUm('INSTRUMENTOS', d.id);
    if (!atual) return { ok: false, msg: 'Instrumento não encontrado.' };
    if (String(o.cnpj || '').indexOf('*') >= 0) delete o.cnpj;   // veio mascarado da tela: não sobrescreve
    Object.assign(o, { alterado_em: agora(), alterado_por: u.email, justificativa: p.justificativa });
    atualizar('INSTRUMENTOS', d.id, o);
    hist(u, 'instrumento alterado', d.id, p.justificativa);
    if (p.regerar) gerarPrevisao(Object.assign(atual, o), u.email);
    return { ok: true, id: d.id };
  }
  const dup = baseDados().inst.find(i => String(i.processo_raiz).replace(/\D/g, '') === String(o.processo_raiz).replace(/\D/g, '') && String(i.numero || '') === String(o.numero || '') && String(i.ug) === String(o.ug));
  if (dup) return { ok: false, msg: 'Já existe instrumento com este processo raiz e número nesta UG.' };
  o.id = 'I' + Date.now().toString(36).toUpperCase(); o.origem = 'PAINEL'; o.criado_em = agora(); o.criado_por = u.email;
  anexar('INSTRUMENTOS', o);
  gerarPrevisao(o, u.email);
  hist(u, 'instrumento cadastrado', o.id, o.processo_raiz + (o.aguardando_ne ? ' · aguardando Tesouro' : ''));
  return { ok: true, id: o.id, aguardando: !!o.aguardando_ne, temFavorecido: !!o.favorecido };
}
function salvarPrevisao(u, p) {
  if (!podeCadastrar(u)) return { ok: false, msg: 'Só o Orçamento ou o coordenador ajustam a previsão.' };
  competenciaComoTexto();
  const ps = sh('PREVISAO'), v = ps.getDataRange().getValues(), quando = agora(), onde = {}, novas = [];
  for (let r = 1; r < v.length; r++) if (v[r][0] === p.instrumento_id) onde[compStr(v[r][1])] = r;
  let mudou = false;
  (p.itens || []).forEach(it => {
    const r = onde[it.competencia], val = Math.abs(num(it.valor));   // previsão é sempre despesa: guarda positivo
    if (r !== undefined) { v[r][2] = val; v[r][3] = u.email; v[r][4] = quando; mudou = true; }
    else novas.push({ instrumento_id: p.instrumento_id, competencia: it.competencia, valor: val, alterado_por: u.email, alterado_em: quando });
  });
  if (mudou) Object.keys(onde).forEach(c => { const r = onde[c]; if (v[r][4] === quando) ps.getRange(r + 1, 3, 1, 3).setValues([[v[r][2], v[r][3], v[r][4]]]); });   // 06/12/2026: só as linhas alteradas (antes regravava a aba inteira)
  anexarVarios('PREVISAO', novas);
  hist(u, 'previsão ajustada', p.instrumento_id, (p.itens || []).length + ' competência(s)');
  return { ok: true };
}
/* 10/12/2026 · parcela atrasada nunca some: sai da lista só com processo, remarcação ou motivo (travada).
   Uma linha por instrumento + competência ORIGINAL do cronograma; a previsão (PREVISAO) não muda. */
function lerParcelas() {
  const s = sh('PARCELAS'); if (!s) return [];
  return lerTudo('PARCELAS').map(x => { x.competencia = compStr(x.competencia); x.remarcada_para = x.remarcada_para ? compStr(x.remarcada_para) : ''; return x; });
}
function salvarParcela(u, p) {
  if (!podeCadastrar(u)) return { ok: false, msg: 'Só o Orçamento ou o coordenador remarcam ou registram motivo.' };
  if (!p.instrumento_id || !/^\d{4}-\d{2}$/.test(String(p.competencia || ''))) return { ok: false, msg: 'Parcela não identificada.' };
  if (p.tipo === 'remarcar' && !/^\d{4}-\d{2}$/.test(String(p.para || ''))) return { ok: false, msg: 'Escolha o mês para remarcar.' };
  if (p.tipo === 'motivo' && !p.motivo) return { ok: false, msg: 'Escolha o motivo.' };
  let s = sh('PARCELAS');
  if (!s) { s = SpreadsheetApp.getActive().insertSheet('PARCELAS'); s.getRange(1, 1, 1, ABAS.PARCELAS.length).setValues([ABAS.PARCELAS]).setFontWeight('bold').setBackground('#155a30').setFontColor('#ffffff'); s.setFrozenRows(1); }
  s.getRange('B:C').setNumberFormat('@');   // competência como texto (o Sheets não vira data)
  const v = s.getDataRange().getValues(); let r = -1;
  for (let k = 1; k < v.length; k++) if (v[k][0] === p.instrumento_id && compStr(v[k][1]) === p.competencia) { r = k; break; }
  const ant = r > 0 ? { remarcada_para: compStr(v[r][2]) === '' ? '' : compStr(v[r][2]), motivo: v[r][3] } : { remarcada_para: '', motivo: '' };
  if (p.tipo === 'limpar') { if (r > 0) s.deleteRow(r + 1); hist(u, 'parcela liberada', p.instrumento_id, p.competencia + (ant.motivo ? ' · era: ' + ant.motivo : '')); return { ok: true }; }
  const linha = [p.instrumento_id, p.competencia, p.tipo === 'remarcar' ? p.para : (ant.remarcada_para || ''), p.tipo === 'motivo' ? p.motivo : '', p.tipo === 'motivo' ? String(p.obs || '') : '', u.email, agora()];
  if (r > 0) s.getRange(r + 1, 1, 1, linha.length).setValues([linha]); else s.appendRow(linha);
  hist(u, p.tipo === 'remarcar' ? 'parcela remarcada' : 'parcela travada', p.instrumento_id, p.competencia + (p.tipo === 'remarcar' ? ' → ' + p.para : ' · ' + p.motivo + (p.obs ? ' · ' + p.obs : '')));
  return { ok: true };
}
/* 10/12/2026 · Minha fila no modelo da DICOF: status (lista suspensa que aceita valor novo), envio à conformidade, afastamento */
function guardarNaLista(lista, valor, u) {
  valor = String(valor || '').trim(); if (!valor) return;
  let s = sh('LISTAS');
  if (!s) { s = SpreadsheetApp.getActive().insertSheet('LISTAS'); s.getRange(1, 1, 1, 4).setValues([ABAS.LISTAS]).setFontWeight('bold').setBackground('#155a30').setFontColor('#ffffff'); s.setFrozenRows(1); }
  const ja = lerTudo('LISTAS').some(x => x.lista === lista && String(x.valor).toLowerCase() === valor.toLowerCase());
  if (!ja) s.appendRow([lista, valor, u.email, agora()]);
}
function podeMexerPag(u, c) { return u.perfil === 'ADMIN' || igual(c.executor, u.email); }
function statusPagamento(u, p) {
  const c = lerUm('PAGAMENTOS', p.id); if (!c) return { ok: false, msg: 'Pagamento não encontrado.' };
  if (!podeMexerPag(u, c)) return { ok: false, msg: 'Este item não está na sua fila.' };
  garantirCabecalhos(['PAGAMENTOS']);
  atualizar('PAGAMENTOS', c.id, { status_dicof: String(p.status || '').trim() });
  guardarNaLista('status', p.status, u);
  hist(u, 'status', c.id, (c.status_dicof || '—') + ' → ' + (p.status || '—'));
  return { ok: true };
}
function enviarConformidade(u, p) {
  const c = lerUm('PAGAMENTOS', p.id); if (!c) return { ok: false, msg: 'Pagamento não encontrado.' };
  if (!podeMexerPag(u, c)) return { ok: false, msg: 'Este item não está na sua fila.' };
  if (!/INFORMADO|CONFIRMADO|AJUSTAR/.test(c.situacao)) return { ok: false, msg: 'Informe o pagamento antes de enviar à conformidade.' };
  garantirCabecalhos(['PAGAMENTOS']);
  const d = p.limpar ? '' : (p.data || Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd'));
  atualizar('PAGAMENTOS', c.id, { envio_conformidade: d });
  hist(u, p.limpar ? 'envio à conformidade desfeito' : 'enviado à conformidade', c.id, d);
  return { ok: true };
}
function afastadoHoje(email) {
  const x = lerTudo('USUARIOS').find(y => igual(y.email, email)); if (!x || String(x.afastado).toUpperCase() !== 'SIM') return false;
  const h = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd'), i = ymd(x.afast_ini), f = ymd(x.afast_fim);
  return (!i || h >= i) && (!f || h <= f);
}
function salvarAfastamento(u, p) {
  const email = String(p.email || u.email).toLowerCase();
  if (email !== String(u.email).toLowerCase() && u.perfil !== 'ADMIN') return { ok: false, msg: 'Só o coordenador muda o afastamento de outra pessoa.' };
  garantirCabecalhos(['USUARIOS']);
  const s = sh('USUARIOS'), v = s.getDataRange().getValues(), cab = v[0];
  for (let r = 1; r < v.length; r++) if (igual(v[r][0], email)) {
    const ca = cab.indexOf('afastado'), ci = cab.indexOf('afast_ini'), cf = cab.indexOf('afast_fim');
    s.getRange(r + 1, ca + 1).setValue(p.afastado ? 'SIM' : 'NÃO'); s.getRange(r + 1, ci + 1).setValue(p.afastado ? (p.ini || '') : ''); s.getRange(r + 1, cf + 1).setValue(p.afastado ? (p.fim || '') : '');
    hist(u, p.afastado ? 'afastamento' : 'fim do afastamento', email, p.afastado ? (p.ini || '?') + ' a ' + (p.fim || '?') : '');
    return { ok: true };
  }
  return { ok: false, msg: 'Usuário não encontrado na aba USUARIOS.' };
}
/* 10/12/2026 · Solicitação de financeiro (PF): o que foi pedido, atendido e o não atendido (calculado na tela) */
function salvarPf(u, p) {
  if (!podeCadastrar(u)) return { ok: false, msg: 'Só o coordenador e o Orçamento registram solicitação de financeiro.' };
  let s = sh('PF');
  if (!s) { s = SpreadsheetApp.getActive().insertSheet('PF'); s.getRange(1, 1, 1, ABAS.PF.length).setValues([ABAS.PF]).setFontWeight('bold').setBackground('#155a30').setFontColor('#ffffff'); s.setFrozenRows(1); s.getRange('B:I').setNumberFormat('@'); }
  if (p.excluir) { const r = linhaDe('PF', p.excluir); if (r > 0) s.deleteRow(r); hist(u, 'PF excluída', p.excluir, ''); return { ok: true }; }
  const d = p.dados || {};
  if (!d.recurso || !d.ug || !(num(d.valor) > 0)) return { ok: false, msg: 'Preencha recurso, UG e valor.' };
  ['recurso', 'fonte', 'categoria', 'vinculacao', 'rp', 'ug', 'tipo', 'lancamento'].forEach(k => guardarNaLista(k, d[k], u));
  const o = { recurso: d.recurso, fonte: d.fonte || '', categoria: d.categoria || '', vinculacao: d.vinculacao || '', rp: d.rp || '', ug: d.ug, tipo: d.tipo || '', lancamento: d.lancamento || 'Solicitação',
    data: d.data || '', pf: d.pf || '', valor: Math.abs(num(d.valor)), atendido: d.atendido === '' || d.atendido === undefined ? '' : Math.abs(num(d.atendido)), instrumento_id: d.instrumento_id || '', obs: d.obs || '', comunica: d.comunica || '', por: u.email, em: agora() };
  if (d.id) { if (!atualizar('PF', d.id, o)) return { ok: false, msg: 'PF não encontrada.' }; hist(u, 'PF alterada', d.id, o.pf); return { ok: true, id: d.id }; }
  o.id = 'F' + Date.now().toString(36).toUpperCase(); anexar('PF', o); hist(u, 'PF registrada', o.id, o.pf + ' · ' + o.valor);
  return { ok: true, id: o.id };
}
function registrarDemanda(u, p) {
  if (!podeCadastrar(u)) return { ok: false, msg: 'Só o Orçamento ou o coordenador registram demanda.' };
  const i = lerUm('INSTRUMENTOS', p.instrumento_id);
  if (!i) return { ok: false, msg: 'Instrumento não encontrado.' };
  if (!p.processo) return { ok: false, msg: 'Informe o processo SEI do pagamento.' };
  if (!p.competencia) return { ok: false, msg: 'Informe a competência.' };
  const t = p.ne ? lerTudo('TESOURO_NE').find(x => x.ne === p.ne && String(x.ug) === String(i.ug)) : null;
  // 06/12/2026: sem NE só pode ir para "aguardar empenho" (reforço); ao financeiro nunca vai sem NE
  if (!t && (p.saldoOk || p.ne)) return { ok: false, msg: p.saldoOk ? 'Sem NE não vai ao financeiro. Escolha a NE com saldo ou use "aguardar empenho".' : 'Escolha a NE (da mesma UG do instrumento).' };
  if (!(num(p.valor) > 0)) return { ok: false, msg: 'Informe o valor.' };
  if (t && p.saldoOk) { const r = regraNe(i, t, p.obs); if (!r.ok) return r;
    const sl = saldoLivreNe(t.ne, i.ug, p.id); if (sl.livre + 0.01 < num(p.valor)) return { ok: false, msg: 'Saldo livre da ' + t.ne + ' é R$ ' + sl.livre.toFixed(2).replace('.', ',') + ' (Tesouro D-1 ' + sl.tesouro.toFixed(2).replace('.', ',') + ' − já comprometido ' + sl.comprometido.toFixed(2).replace('.', ',') + '). Use "aguardar empenho" ou outra NE.' }; }
  const o = { instrumento_id: i.id, competencia: p.competencia, processo_pagamento: p.processo, area_demandante: p.area || '', valor: num(p.valor), ne: t ? t.ne : '', recurso: t ? (t.tipo === 'RAP' ? 'RAP001' : 'EXE001') : '', fonte: t ? t.fonte : '', obs_orcamento: p.obs || '', orcamento_por: u.email, orcamento_em: agora(), situacao: p.saldoOk ? SIT.SALDO_OK : SIT.REFORCO };
  garantirCabecalhos(['PAGAMENTOS']);
  if (p.id) {
    const c = lerUm('PAGAMENTOS', p.id);
    if (!c) return { ok: false, msg: 'Demanda não encontrada.' };
    if ([SIT.RECEBIDO, SIT.NO_ORCAMENTO, SIT.DEVOLVIDO, SIT.REFORCO, SIT.SALDO_OK].indexOf(c.situacao) < 0) return { ok: false, msg: 'Esta demanda já foi distribuída no financeiro.' };
    if (!chefeOrc(u) && !igual(c.analista, u.email)) return { ok: false, msg: 'Esta demanda está com outro analista.' };
    if (!c.analista) o.analista = u.email;
    atualizar('PAGAMENTOS', p.id, o); hist(u, p.saldoOk ? 'saldo confirmado' : 'reforço de NE', p.id, p.processo); return { ok: true };
  }
  o.id = 'P' + Date.now().toString(36).toUpperCase(); o.analista = u.email;
  anexar('PAGAMENTOS', o);
  hist(u, p.saldoOk ? 'demanda · saldo confirmado' : (t ? 'demanda · reforço de NE' : 'demanda · sem NE, aguardando empenho'), o.id, p.processo + ' · ' + (t ? t.ne : 'sem NE'));
  return { ok: true, id: o.id };
}
function distribuir(u, p) {
  if (u.perfil !== 'ADMIN') return { ok: false, msg: 'Só o coordenador e o chefe de divisão distribuem.' };
  let n = 0;
  (p.itens || []).forEach(it => {
    const c = lerTudo('PAGAMENTOS').find(x => x.id === it.id);
    if (!c || !it.executor || [SIT.SALDO_OK, SIT.DISTRIBUIDO].indexOf(c.situacao) < 0) return;
    if (afastadoHoje(it.executor)) return;   // 10/12/2026: afastado não recebe processo
    atualizar('PAGAMENTOS', c.id, { executor: it.executor, distribuido_por: u.email, distribuido_em: agora(), situacao: SIT.DISTRIBUIDO });
    hist(u, 'distribuído', c.id, it.executor); n++;
  });
  return { ok: true, n: n };
}
/** Financeiro (coordenação ou o próprio executor) devolve ao orçamento por irregularidade. Motivo obrigatório; volta ao mesmo analista. */
function devolverAoOrcamento(u, p) {
  garantirCabecalhos(['PAGAMENTOS']);
  const c = lerUm('PAGAMENTOS', p.id);
  if (!c) return { ok: false, msg: 'Pagamento não encontrado.' };
  const motivo = String(p.motivo || '').trim();
  if (motivo.length < 5) return { ok: false, msg: 'Escreva o motivo da devolução.' };
  if (u.perfil !== 'ADMIN') {
    if (u.perfil !== 'EXECUTOR' || !igual(c.executor, u.email)) return { ok: false, msg: 'Só o executor do item ou a coordenação financeira devolvem.' };
    if (c.situacao !== SIT.DISTRIBUIDO) return { ok: false, msg: 'Só dá para devolver o que ainda não foi informado como pago.' };
  } else if ([SIT.SALDO_OK, SIT.DISTRIBUIDO].indexOf(c.situacao) < 0) return { ok: false, msg: 'Só dá para devolver o que ainda não foi informado como pago.' };
  atualizar('PAGAMENTOS', c.id, { situacao: c.analista ? SIT.DEVOLVIDO : SIT.RECEBIDO, executor: '', devolvido_por: u.email, devolvido_em: agora(), motivo_devolucao: motivo });
  hist(u, 'devolvido ao orçamento', c.id, motivo + (c.executor ? ' · estava com ' + c.executor : ''));
  return { ok: true };
}
/** Apaga os dados de TESTE (instrumentos T1–T4, NEs 900xxx e tudo ligado a eles). O histórico fica. */
function limparTeste(u) {
  if (u && u.perfil !== 'ADMIN') return { ok: false, msg: 'Só o coordenador apaga os dados de teste.' };
  const ids = {}; lerTudo('INSTRUMENTOS').forEach(i => { if (i.origem === 'TESTE') ids[i.id] = 1; });
  const nesTeste = {}; lerTudo('TESOURO_NE').forEach(t => { if (t.origem === 'TESTE') nesTeste[t.ne] = 1; });
  const tira = (aba, fora) => {
    const s = sh(aba); if (!s || s.getLastRow() < 2) return 0;
    const v = s.getDataRange().getValues(), cab = v[0], fica = v.slice(1).filter(r => r.join('') !== '' && !fora(r, cab));
    const n = v.length - 1 - fica.length;
    s.getRange(2, 1, v.length - 1, cab.length).clearContent();
    if (fica.length) s.getRange(2, 1, fica.length, cab.length).setValues(fica);
    return n;
  };
  const col = (cab, c) => cab.indexOf(c);
  const n = {
    instrumentos: tira('INSTRUMENTOS', (r, c) => r[col(c, 'origem')] === 'TESTE'),
    pagamentos: tira('PAGAMENTOS', (r, c) => ids[r[col(c, 'instrumento_id')]] || nesTeste[r[col(c, 'ne')]]),
    previsao: tira('PREVISAO', (r, c) => ids[r[col(c, 'instrumento_id')]]),
    ddo: tira('DDO', (r, c) => ids[r[col(c, 'instrumento_id')]]),
    nes: tira('TESOURO_NE', (r, c) => r[col(c, 'origem')] === 'TESTE')
  };
  limparCacheTesouro();
  hist(u || { email: 'apps-script' }, 'dados de teste apagados', '', JSON.stringify(n));
  return { ok: true, msg: 'Dados de teste apagados: ' + n.instrumentos + ' instrumento(s), ' + n.pagamentos + ' pagamento(s), ' + n.previsao + ' linha(s) de previsão, ' + n.ddo + ' DDO, ' + n.nes + ' NE(s) de teste.' };
}
function informarPago(u, p) {
  const c = lerUm('PAGAMENTOS', p.id);
  if (!c) return { ok: false, msg: 'Pagamento não encontrado.' };
  if (u.perfil !== 'ADMIN' && !igual(c.executor, u.email)) return { ok: false, msg: 'Este item não está na sua fila.' };
  if ([SIT.DISTRIBUIDO, SIT.AJUSTAR].indexOf(c.situacao) < 0) return { ok: false, msg: 'Este item não está a pagar.' };
  if (!p.processo) return { ok: false, msg: 'Informe o processo SEI do pagamento.' };
  if (!(num(p.valor) > 0)) return { ok: false, msg: 'Informe o valor liquidado (bruto).' };
  if (!/^(EXE001|RAP001)$/.test(p.recurso || '')) return { ok: false, msg: 'Escolha EXE001 ou RAP001.' };
  garantirCabecalhos(['PAGAMENTOS']);
  const extra = {}; ['np', 'data_pagamento', 'imposto_federal', 'nf_fatura', 'status_dicof'].forEach(k => { if (p[k] !== undefined && p[k] !== '') extra[k] = p[k]; });
  ['imposto_federal', 'status_dicof'].forEach(k => { if (extra[k]) guardarNaLista(k === 'status_dicof' ? 'status' : 'imposto', extra[k], u); });
  atualizar('PAGAMENTOS', c.id, Object.assign({ processo_pagamento: p.processo, valor: num(p.valor), recurso: p.recurso, competencia: p.competencia || c.competencia, obs: p.obs || '', informado_por: u.email, informado_em: agora(), situacao: SIT.INFORMADO }, extra));
  hist(u, 'informado pago', c.id, p.processo + ' · ' + num(p.valor) + ' · ' + p.recurso + (p.obs ? ' · ' + p.obs : ''));
  return { ok: true };
}
/** Despesa eventual ou mais de um pagamento no mesmo processo: cria outro lançamento igual, já na fila do mesmo executor. */
function repetirProcesso(u, p) {
  const c = lerUm('PAGAMENTOS', p.id);
  if (!c) return { ok: false, msg: 'Pagamento não encontrado.' };
  if (u.perfil !== 'ADMIN' && !igual(c.executor, u.email)) return { ok: false, msg: 'Este item não está na sua fila.' };
  const o = Object.assign({}, c, { id: 'P' + Date.now().toString(36).toUpperCase(), competencia: p.competencia || c.competencia, valor: 0, obs: '', informado_por: '', informado_em: '', conferido_em: '', situacao: SIT.DISTRIBUIDO, distribuido_por: u.email, distribuido_em: agora() });
  anexar('PAGAMENTOS', o);
  hist(u, 'novo pagamento no mesmo processo', o.id, c.processo_pagamento);
  return { ok: true };
}
function desfazer(u, p) {
  const c = lerUm('PAGAMENTOS', p.id);
  if (!c) return { ok: false, msg: 'Pagamento não encontrado.' };
  if (u.perfil !== 'ADMIN' && !igual(c.informado_por, u.email)) return { ok: false, msg: 'Só quem informou pode desfazer.' };
  if ([SIT.INFORMADO, SIT.AJUSTAR].indexOf(c.situacao) < 0) return { ok: false, msg: 'Só dá para desfazer o que ainda não foi confirmado.' };
  atualizar('PAGAMENTOS', c.id, { informado_por: '', informado_em: '', situacao: SIT.DISTRIBUIDO });
  hist(u, 'desfeito', c.id, '');
  return { ok: true };
}
function salvarDdo(u, p) {
  if (!podeCadastrar(u)) return { ok: false, msg: 'Só o Orçamento ou o coordenador registram DDO.' };
  if (p.excluir) { excluirLinha('DDO', p.excluir); hist(u, 'DDO excluída', p.excluir, ''); return { ok: true }; }
  const d = p.dados || {};
  if (!d.instrumento_id || !d.processo || !(num(d.valor) > 0)) return { ok: false, msg: 'Informe instrumento, processo e valor.' };
  const o = { id: 'D' + Date.now().toString(36).toUpperCase(), instrumento_id: d.instrumento_id, data: d.data || agora().slice(0, 10), processo: d.processo, valor: num(d.valor), situacao: d.situacao || 'A empenhar', ne: d.ne || '', objeto: d.objeto || '', periodo: d.periodo || '', por: u.email, em: agora() };
  anexar('DDO', o); hist(u, 'DDO registrada', o.id, d.processo);
  return { ok: true };
}

/* ---- cache (deixa a abertura do painel rápida) ---- */
function tesouroEmCache() {
  const c = CacheService.getScriptCache(), n = Number(c.get('tes_n') || 0);
  if (n) { const partes = c.getAll(Array.from({ length: n }, (_, i) => 'tes_' + i)); if (Object.keys(partes).length === n) { try { return JSON.parse(Array.from({ length: n }, (_, i) => partes['tes_' + i]).join('')); } catch (e) {} } }
  const tes = lerTudo('TESOURO_NE'), txt = JSON.stringify(tes), o = {}, TAM = 45000;
  const qt = Math.ceil(txt.length / TAM);   // 45 mil caracteres: fica abaixo de 100 KB mesmo com acentos
  if (qt <= 150) { for (let i = 0; i < qt; i++) o['tes_' + i] = txt.slice(i * TAM, (i + 1) * TAM); o.tes_n = String(qt); try { c.putAll(o, 21600); } catch (e) {} }
  return tes;
}
function limparCacheTesouro() { CacheService.getScriptCache().remove('tes_n'); IDX_TES = null; limparCacheDados(); }
function limparSessoes() {
  const s = sh('SESSOES'), v = s.getDataRange().getValues(), agora_ = Date.now();
  for (let r = v.length - 1; r >= 1; r--) if (Number(v[r][2]) < agora_) s.deleteRow(r + 1);
}

/* =========================== utilitários =========================== */
function sh(n) { return SpreadsheetApp.getActive().getSheetByName(n); }
function lerTudo(n) {
  const s = sh(n); if (!s || s.getLastRow() < 2) return [];
  const v = s.getRange(1, 1, s.getLastRow(), s.getLastColumn()).getValues(), cab = v.shift();
  return v.filter(r => r.join('') !== '').map(r => { const o = {}; cab.forEach((c, i) => o[c] = c === 'competencia' ? compStr(r[i]) : (r[i] instanceof Date ? Utilities.formatDate(r[i], 'America/Sao_Paulo', "yyyy-MM-dd'T'HH:mm:ss") : r[i])); return o; });
}
/** O Google Sheets transforma "2027-03" em data: aqui volta sempre para o texto "2027-03". */
/** Data lida da planilha (o Sheets transforma "2025-05-14" em data) → texto "2025-05-14". */
function ymd(x) { return x instanceof Date ? Utilities.formatDate(x, 'America/Sao_Paulo', 'yyyy-MM-dd') : String(x || ''); }
function compStr(x) { return x instanceof Date ? Utilities.formatDate(x, 'America/Sao_Paulo', 'yyyy-MM') : String(x || '').slice(0, 7); }
/** Deixa a coluna competência como texto, para o Sheets não converter mais (uma vez por aba). */
function competenciaComoTexto(forcar) {
  const pr = PropertiesService.getScriptProperties(); if (!forcar && pr.getProperty('COMP_TEXTO') === '1') return;   // 06/12/2026: formatava a coluna inteira a cada gravação
  pr.setProperty('COMP_TEXTO', '1');
  ['PREVISAO', 'PAGAMENTOS'].forEach(n => { const s = sh(n); if (!s) return; const c = s.getRange(1, 1, 1, s.getLastColumn()).getValues()[0].indexOf('competencia'); if (c >= 0) s.getRange(1, c + 1, s.getMaxRows(), 1).setNumberFormat('@'); });
}
function anexar(n, o) { sh(n).appendRow(ABAS[n].map(c => o[c] === undefined ? '' : o[c])); }
/** Várias linhas de uma vez (uma gravação só). */
function anexarVarios(n, lista) {
  if (!lista.length) return;
  const s = sh(n), cab = s.getRange(1, 1, 1, s.getLastColumn()).getValues()[0];
  s.getRange(s.getLastRow() + 1, 1, lista.length, cab.length).setValues(lista.map(o => cab.map(c => o[c] === undefined ? '' : o[c])));
}
/* 06/12/2026 · velocidade: achar UMA linha pelo id (coluna A) sem ler a aba inteira (INSTRUMENTOS tem milhares de linhas). */
function linhaDe(n, id) {
  const s = sh(n); if (!s || s.getLastRow() < 2 || id === '' || id == null) return -1;
  const fs = s.getRange(2, 1, s.getLastRow() - 1, 1).createTextFinder(String(id)).matchEntireCell(true).matchCase(true).findAll();
  for (let k = 0; k < fs.length; k++) if (fs[k].getValue() === id) return fs[k].getRow();
  return -1;
}
function cabDe(n) { const s = sh(n); return s.getRange(1, 1, 1, s.getLastColumn()).getValues()[0]; }
function lerUm(n, id) {
  const r = linhaDe(n, id); if (r < 0) return null;
  const s = sh(n), cab = cabDe(n), v = s.getRange(r, 1, 1, cab.length).getValues()[0], o = {};
  cab.forEach((c, i) => o[c] = c === 'competencia' ? compStr(v[i]) : (v[i] instanceof Date ? Utilities.formatDate(v[i], 'America/Sao_Paulo', "yyyy-MM-dd'T'HH:mm:ss") : v[i]));
  return o;
}
function atualizar(n, id, campos) {
  const r = linhaDe(n, id); if (r < 0) return false;
  const s = sh(n), cab = cabDe(n);
  // uma gravação só: do primeiro ao último campo alterado da linha
  const cols = Object.keys(campos).map(k => cab.indexOf(k)).filter(c => c >= 0);
  if (!cols.length) return true;
  const a = Math.min.apply(null, cols), b = Math.max.apply(null, cols), linha = s.getRange(r, a + 1, 1, b - a + 1).getValues()[0];
  Object.keys(campos).forEach(k => { const c = cab.indexOf(k); if (c >= 0) linha[c - a] = campos[k]; });
  s.getRange(r, a + 1, 1, linha.length).setValues([linha]);
  return true;
}
function excluirLinha(n, id) { const r = linhaDe(n, id); if (r > 0) sh(n).deleteRow(r); }
function hist(u, acao, ref, det) { anexar('HISTORICO', { quando: agora(), email: u.email, acao: acao, ref: ref, detalhe: det }); }
let CFG_EXEC = null;   // CONFIG lida uma vez por execução
function getConfig(k) { if (!CFG_EXEC) { CFG_EXEC = {}; lerTudo('CONFIG').forEach(x => CFG_EXEC[x.chave] = x.valor); } return CFG_EXEC[k] !== undefined ? CFG_EXEC[k] : ''; }
function setConfig(k, v) { if (!atualizar('CONFIG', k, { valor: v })) anexar('CONFIG', { chave: k, valor: v }); if (CFG_EXEC) CFG_EXEC[k] = v; limparCacheDados(); }
let ANO_EXEC = null;   // lido uma vez por execução (antes: uma leitura da aba CONFIG por instrumento estourava o tempo na importação)
function ano() { if (ANO_EXEC === null) ANO_EXEC = Number(getConfig('ANO')) || 2027; return ANO_EXEC; }
function agora() { return Utilities.formatDate(new Date(), 'America/Sao_Paulo', "yyyy-MM-dd'T'HH:mm:ss"); }
function igual(a, b) { return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase(); }
function normalizar(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim(); }
function num(v) {
  if (typeof v === 'number') return v;
  let s = String(v || '').trim().replace(/R\$|\s/g, '');
  if (!s || s === '-') return 0;
  const neg = /^\(.*\)$/.test(s); s = s.replace(/[()]/g, '');
  if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
  const n = parseFloat(s); return isNaN(n) ? 0 : (neg ? -n : n);
}
/** LGPD: CPF aparece ***.452.881-**; CNPJ fica como está. */
function mascarar(s) { return String(s || '').replace(/(^|\D)(\d{3})\.?(\d{3})\.?(\d{3})-?(\d{2})(?!\d)/g, (m, a, b, c, d) => a + '***.' + c + '.' + d + '-**'); }
function json(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function toast(t) { try { SpreadsheetApp.getActive().toast(t, 'Execução', 8); } catch (e) {} }
