"""
Robô CEPLAC · dados do "Relatório de Contratos CEPLAC 2026 · UG 130010" (planilha no Google Sheets, atualizada às 8h
pelo Apps Script apps-script/relatorio-contratos-ceplac/AtualizaRelatorio.gs).

Grava PASTA/ceplac/relatorio_contratos.json:
  {"gerado": "...", "tesouro": "data do relatório do Tesouro", "ano": 2026,
   "contratos": [{"n", "fav", "tipo", "form", "uf", "sit", "fim", "mensal", "ms": [12 pagos por mês], "pend": [12 bool], "acum"}],
   "empenhos": [{"ctr", "fav", "ne", "ano", "nat", "acao", "emp", "canc", "pago"}],
   "rap_mes": {"2025NE000226": [12]}}

Pago por mês:
  · NEs do ano: BASE EXE (acumulado por mês, Tesouro) → diferença mês a mês.
  · NEs de anos anteriores (RAP): o Tesouro só dá o total do ano. Os meses já distribuídos ficam guardados em "rap_mes"
    (2026: semente config/ceplac_rap_mes_2026.json, da aba RAP - 2026 até out/2026); o que aparecer de RAP pago novo
    em cada rodada entra no mês da rodada.
Lista de contratos: Base Contratos (planilha Controle CEPLAC) + ativos do Contratos.gov.br que ainda não estão nela.
NE → contrato: as NEs da Base Contratos valem primeiro; depois Contratos.gov.br, CNPJ e texto da nota (como o contratos_pago.py).

Se faltar a Base Contratos, a BASE EXE ou o ceplac_ne.json, não grava nada (o workflow mantém o arquivo anterior).
Uso: python scripts/ceplac_relatorio.py PASTA_DE_SAIDA
"""
import collections, csv, io, json, os, re, sys, unicodedata, urllib.request
from datetime import datetime, timezone, timedelta, date

AQUI = os.path.dirname(os.path.abspath(__file__))
SAIDA = sys.argv[1] if len(sys.argv) > 1 else 'saida'
UG = '130010'
REPO = os.environ.get('GITHUB_REPOSITORY', 'painel-sdr/transferegov-sdr')
RAW = f'https://raw.githubusercontent.com/{REPO}'
AGORA = datetime.now(timezone(timedelta(hours=-3)))
HOJE = AGORA.date(); ANO = HOJE.year
BASE_CONTRATOS = ('https://docs.google.com/spreadsheets/d/e/2PACX-1vRyLjeoCobYSRx7o3tiZ7fvj4-FhvKnGiSVxoA8l6yD2CqfJsUidxWN00jLuFpBMrFL6MesSdYuWnrb'
                  '/pub?gid=668450794&single=true&output=csv')
MESES = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ']
MI = {m: i + 1 for i, m in enumerate(MESES)}


def sa(t): return re.sub(r'\s+', ' ', unicodedata.normalize('NFKD', str(t or '')).encode('ascii', 'ignore').decode().upper()).strip()
def dg(s): return re.sub(r'\D', '', str(s or ''))


def num(t):
    if isinstance(t, (int, float)): return float(t)
    t = str(t or '').strip().lstrip("'").replace('R$', '').replace('\xa0', '').replace(' ', '')
    if not t or t in ('-', '—'): return 0.0
    neg = t.startswith('(') and t.endswith(')') or t.startswith('-')
    t = t.strip('()').lstrip('-')
    if ',' in t: t = t.replace('.', '').replace(',', '.')
    try: v = float(t)
    except ValueError: return 0.0
    return -v if neg else v


def data(t):
    t = str(t or '').strip()
    m = re.match(r'(\d{4})-(\d{2})-(\d{2})', t)
    if m: return date(int(m[1]), int(m[2]), int(m[3]))
    m = re.match(r'(\d{1,2})/(\d{1,2})/(\d{4})', t)
    if m: return date(int(m[3]), int(m[2]), int(m[1]))
    return None


def baixar(url, t=180):
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'painel-sdr-mapa/1.0'}), timeout=t) as r:
        return r.read()


def ler(f):
    p = os.path.join(SAIDA, f)
    return list(csv.DictReader(open(p, encoding='utf-8'))) if os.path.exists(p) else []


def main():
    # ---------- fontes ----------
    try:
        CNE = json.load(open(os.path.join(SAIDA, 'ceplac', 'ceplac_ne.json'), encoding='utf-8'))
    except Exception as e:
        print('sem ceplac_ne.json:', e); return
    NE = {k.split('|')[1]: v for k, v in (CNE.get('nes') or {}).items()}
    try:
        txt = open(os.environ['BASE_CSV'], encoding='utf-8').read() if os.environ.get('BASE_CSV') else baixar(BASE_CONTRATOS).decode('utf-8', 'ignore')
        rows = list(csv.reader(io.StringIO(txt)))
    except Exception as e:
        print('sem Base Contratos:', e); return
    hi = next((i for i, r in enumerate(rows[:30]) if any('NUMERO DO CONTRATO' in sa(c) for c in r)), -1)
    if hi < 0: print('Base Contratos sem cabeçalho'); return
    H = [sa(c) for c in rows[hi]]
    def ach(*nomes, ini=False):
        for n in nomes:
            for i, h in enumerate(H):
                if h == n or (ini and h.startswith(n)): return i
        return -1
    cN, cUF, cF, cT, cC = ach('NUMERO DO CONTRATO'), ach('LOCAL DE ATUACAO'), ach('FORMALIZACAO'), ach('TIPO'), ach('CATEGORIA')
    cCN, cFo, cVi, cVf, cMe = ach('CNPJ'), ach('FORNECEDOR'), ach('VIG. INICIO'), ach('VIG. FIM'), ach('VALOR MENSAL')
    cNE = [i for i, h in enumerate(H) if h.startswith('EMPENHO ')]
    base = []
    for r in rows[hi + 1:]:
        g = lambda i: (r[i] if 0 <= i < len(r) else '').strip()
        if not re.match(r'\d+/\d{4}|\d{4}NE\d{6}', g(cN)): continue
        base.append(dict(n=g(cN), uf=g(cUF), form=g(cF), tipo=g(cT), sit=g(cC).upper(), cnpj=dg(g(cCN)), fav=g(cFo),
                         vi=data(g(cVi)), vf=g(cVf), mensal=num(g(cMe)), nes=re.findall(r'\d{4}NE\d{6}', ' '.join(g(i) for i in cNE))))
    if len(base) < 10: print('Base Contratos veio vazia'); return
    vistos = set(); dup = [b['n'] for b in base if b['n'] in vistos or vistos.add(b['n'])]
    if dup: print('Base Contratos com número repetido (fica a 1ª linha):', ', '.join(dup))
    vistos = set(); base = [b for b in base if not (b['n'] in vistos or vistos.add(b['n']))]

    try:
        if os.environ.get('EXE_CSV'): L = list(csv.reader(open(os.environ['EXE_CSV'], encoding='utf-8')))
        else:
            url = [l.strip() for l in open(os.path.join(AQUI, '..', 'config', 'exe_fotos.txt'), encoding='utf-8') if l.strip().startswith('http')][0]
            L = list(csv.reader(io.StringIO(baixar(url, 300).decode('utf-8'))))
    except Exception as e:
        print('sem BASE EXE:', e); return

    ctr = [r for r in ler('contratos_api_ctr.csv') if r.get('UG atual') == UG]
    emp = ler('contratos_api_emp.csv')
    pago_ctr = {r['ID contrato (API)']: r for r in ler('contratos_pago.csv')}

    # meses de RAP já distribuídos
    rap_mes = {}
    try:
        ant = json.loads(baixar(f'{RAW}/dados/ceplac/relatorio_contratos.json', 60))
        if ant.get('ano') == ANO: rap_mes = ant.get('rap_mes') or {}
    except Exception:
        pass
    if not rap_mes and ANO == 2026:
        try: rap_mes = json.load(open(os.path.join(AQUI, '..', 'config', 'ceplac_rap_mes_2026.json'), encoding='utf-8'))
        except Exception: pass

    # ---------- dono de cada NE ----------
    id_de = {(c['Nº contrato'], dg(c['CNPJ/CPF'])): c['ID contrato (API)'] for c in ctr}
    por_cnpj = collections.defaultdict(list); ini = {}; numc = {}
    for c in ctr:
        i = c['ID contrato (API)']; por_cnpj[dg(c['CNPJ/CPF'])].append(i); ini[i] = c.get('Início vigência') or ''; numc[i] = c['Nº contrato']
    ligada = collections.defaultdict(set)
    for e in emp:
        if e.get('UG da NE') == UG and e.get('ID contrato (API)') in ini: ligada[e['Nota de empenho'].strip()].add(e['ID contrato (API)'])
    RX = re.compile(r'CONTRATO\s*(?:N[º°O]\.?\s*|NR\.?\s*|N\.\s*)?0*(\d{1,5})\s*/\s*(\d{2,4})', re.I)
    chave = lambda n: (lambda m: (int(m[1]), int(m[2])) if m else None)(re.match(r'0*(\d+)/(\d{4})', n or ''))

    def dono_robo(ne):
        x = NE.get(ne) or {}; cnpj, obs = dg(x.get('c')), x.get('d') or ''; a = int(ne[:4])
        cand = [i for i in por_cnpj.get(cnpj, []) if not ini[i] or int(ini[i][:4]) <= a]
        lig = [i for i in ligada.get(ne, ()) if not ini[i] or int(ini[i][:4]) <= a]
        if len(lig) > 1: lig = [i for i in lig if i in por_cnpj.get(cnpj, [])] or lig
        if lig: return max(lig, key=lambda i: ini[i])
        if not cand: return None
        m = RX.search(obs)
        if m:
            k = (int(m[1]), int(m[2]) if len(m[2]) == 4 else 2000 + int(m[2]))
            for i in cand:
                if chave(numc[i]) == k: return i
        return cand[0] if len(cand) == 1 else None

    # contratos do relatório: Base + ativos da API que ainda não estão na Base
    nums = {b['n'] for b in base}
    for c in ctr:
        vi_ = data(c.get('Início vigência'))
        if (c['Nº contrato'] not in nums and re.match(r'\d+/\d{4}$', c['Nº contrato'] or '') and (c.get('Situação') or '').lower().startswith('ativ')
                and vi_ and (HOJE - vi_).days <= 365):   # só contrato novo (assinado no último ano) que a Base ainda não tem
            base.append(dict(n=c['Nº contrato'], uf='', form='', tipo=c.get('Tipo') or '', sit='ATIVO', cnpj=dg(c['CNPJ/CPF']),
                             fav=c.get('Fornecedor') or '', vi=data(c.get('Início vigência')), vf=c.get('Fim vigência') or '', mensal=0.0, nes=[], novo=True))
            nums.add(c['Nº contrato'])
    num_por_id = {}
    for b in base:
        i = id_de.get((b['n'], b['cnpj']))
        if i: num_por_id[i] = b['n']; b['id'] = i
    equipe = {}
    for b in base:
        for ne in b['nes']: equipe.setdefault(ne, b['n'])

    # ---------- pago por mês ----------
    mes_ne = collections.defaultdict(lambda: [0.0] * 12)
    acum = collections.defaultdict(lambda: collections.defaultdict(float))
    for l in L[6:]:
        if len(l) < 54 or l[4] != UG: continue
        m = re.match(r'([A-Z]{3})/(\d{4})', l[1] or ''); ne = (l[37] or '')[-12:]
        if not m or int(m[2]) != ANO or 'NE' not in ne: continue
        acum[ne][MI[m[1]]] += num(l[53])
    for ne, ms in acum.items():
        a = 0.0
        for mm in range(1, 13):
            if mm in ms: mes_ne[ne][mm - 1] += ms[mm] - a; a = ms[mm]
    novo_rap = {}
    for ne, x in NE.items():
        if ne.startswith(str(ANO)): continue
        y = (x.get('y') or {}).get(str(ANO))
        if not y: continue
        tot = (y[5] or 0) + (y[8] or 0)
        dist = list(rap_mes.get(ne) or [0.0] * 12)
        dif = tot - sum(dist)
        if abs(dif) > 0.004: dist[HOJE.month - 1] += dif
        novo_rap[ne] = [round(v, 2) for v in dist]
        for k in range(12): mes_ne[ne][k] += dist[k]

    dono = {}
    for ne in set(mes_ne) | {ne for ne, x in NE.items() if any(abs(v) > 0.004 for v in ((x.get('y') or {}).get(str(ANO)) or []))}:
        if ne in equipe: dono[ne] = equipe[ne]
        else:
            i = dono_robo(ne)
            if i and i in num_por_id: dono[ne] = num_por_id[i]

    # 11/12/2026: a aba Empenhos traz TODAS as notas da UG com movimento no ano (as sem contrato ficam com "sem contrato"),
    # para conferir pagamento que saiu por NE não ligada ao contrato
    empenhos = []
    todas = dict(dono)
    for ne, x in NE.items():
        y = (x.get('y') or {}).get(str(ANO))
        if ne not in todas and (y is not None or ne.startswith(str(ANO))): todas[ne] = ''   # todas as do ano, até as zeradas
    for ne, c in sorted(todas.items(), key=lambda t: (t[1] == '', t[1], t[0])):
        x = NE.get(ne) or {}; y = (x.get('y') or {}).get(str(ANO)) or [0] * 9
        # 16/12/2026: o saldo da NE do ano é o "a liquidar" (empenhado − liquidado), o mesmo da conta 622920101 do SIAFI.
        # Antes era empenhado − pago, que somava também o liquidado ainda não pago e nunca batia com o CONRAZÃO.
        if ne.startswith(str(ANO)): e_, c_, p_, l_, a_ = y[0], 0.0, y[2], y[1], str(ANO)
        else: e_, c_, p_, a_ = y[3] + y[6], y[4] + y[7], y[5] + y[8], ne[:4] + ' (RAP)'; l_ = p_   # RAP: saldo a pagar, como antes
        empenhos.append(dict(ctr=c or 'sem contrato', fav=x.get('f', ''), ne=ne, ano=a_, nat=x.get('n', ''), acao=x.get('a', ''),
                             emp=round(e_, 2), canc=round(c_, 2), liq=round(l_, 2), pago=round(p_, 2)))

    # pagos do mês anterior ao ano (dez do ano passado), pelo Portal (cache do contratos_pago.py)
    dez_ant = collections.defaultdict(float)
    try:
        import gzip
        for p in csv.DictReader(io.TextIOWrapper(gzip.open(os.path.join(SAIDA, 'contratos_pago_hist.csv.gz')), encoding='utf-8')):
            if p['data'].startswith(f'{ANO - 1}-12'):
                ne = p['ne']; c = equipe.get(ne)
                if not c:
                    i = dono_robo(ne) if ne in NE else None
                    c = num_por_id.get(i) if i else None
                if c: dez_ant[c] += num(p['valor'])
    except Exception as e:
        print('sem histórico do Portal (média sem dezembro anterior):', e)

    MES_ATUAL = HOJE.month          # competências: 0 = DEZ do ano anterior, 1..12 = JAN..DEZ
    contratos = []
    for b in base:
        ms = [0.0] * 12             # pago por mês (data do pagamento no Tesouro)
        for ne, c in dono.items():
            if c == b['n']:
                for k in range(12): ms[k] += mes_ne.get(ne, [0] * 12)[k]
        total = round(sum(ms), 2)
        cont = sa(b['form']) == 'CONTRATACAO CONTINUADA'
        vi = b['vi']; vf = data(b['vf'])
        # média de gasto: pago nos 12 meses antes do mês atual (dez/ano anterior a mês passado) ÷ meses de contrato nesse intervalo
        ini_m = 0 if not vi or vi < date(ANO - 1, 12, 1) else (vi.month if vi.year == ANO else 0)
        n_m = max(1, (MES_ATUAL - 1) - ini_m + (1 if ini_m == 0 else 0)) if MES_ATUAL > 1 else 1
        pago_12 = dez_ant.get(b['n'], 0.0) + sum(ms[:MES_ATUAL - 1])
        media = round(pago_12 / n_m, 2) if pago_12 > 0 else 0.0
        comp = [0.0] * 13; pend = [False] * 13; parc = 0.0
        if cont and (media > 0 or b['mensal'] > 0):
            # parcela = média de gasto (o que de fato se paga por mês); sem histórico, o valor mensal do contrato
            parc = media if media > 0 else b['mensal']
            # competência: o total pago no ano preenche os meses em ordem (DEZ anterior, JAN, FEV...), cada um com a média
            k0 = 0 if not vi or vi.year < ANO else vi.month
            kf = 12 if not vf or vf.year > ANO else (vf.month if vf.year == ANO else -1)
            # o pagamento feito no mês m só pode cobrir competências até m-1 (o serviço é pago depois de prestado):
            # o que se pagou em dezembro cobre no máximo novembro, e assim por diante
            k = k0
            for m in range(1, 13):
                caixa = ms[m - 1]; lim = min(m - 1, kf)
                if caixa <= 0.004 or lim < k0: continue
                while caixa > 0.004 and k <= lim:
                    v = min(parc - comp[k], caixa); comp[k] += v; caixa -= v
                    if comp[k] >= parc - 0.004: k += 1
                if caixa > 0.004:   # pagou além (retroativo, repactuação, atraso acumulado): soma no último mês que podia cobrir
                    comp[min(max(k - 1, k0), lim)] += caixa
            # último mês com menos da metade da parcela: junta ao anterior e fica a pagar
            if k0 < k <= kf and 0.004 < comp[k] < 0.5 * parc:
                comp[k - 1] += comp[k]; comp[k] = 0.0
            if b['sit'] == 'ATIVO':
                for q in range(k0, kf + 1): pend[q] = comp[q] < 0.005
        else:
            comp = [0.0] + ms     # ATA, demanda, frete, encerrado sem parcela: mês do pagamento
        comp = [round(v, 2) for v in comp]
        pc = pago_ctr.get(b.get('id')) or {}
        contratos.append(dict(n=b['n'], fav=b['fav'], tipo=b['tipo'], form=b['form'], uf=b['uf'], sit=b['sit'],
                              fim=vf.isoformat() if vf else 'Indeterminado', mensal=round(b['mensal'], 2), media=media, parc=round(parc, 2) if cont and (media > 0 or b['mensal'] > 0) else round(b['mensal'], 2),
                              ms=comp, pend=pend, caixa=[round(v, 2) for v in ms],
                              acum=round(num(pc.get('Pago total')), 2), novo=bool(b.get('novo'))))
    contratos.sort(key=lambda c: (c['sit'] != 'ATIVO', c['tipo'], c['n']))

    # 11/12/2026: saldo a liquidar do SIAFI (CONRAZÃO, conta 622920101) enviado pela equipe. Vale só enquanto for mais novo
    # que o relatório do Tesouro (o Tesouro é D-1); quando chega um Tesouro mais novo, volta a valer o cálculo do Tesouro.
    siafi_data = ''
    try:
        sf = json.load(open(os.path.join(AQUI, '..', 'config', 'ceplac_siafi_aliquidar.json'), encoding='utf-8'))
        dt_ = lambda t: datetime.strptime(t[:16], '%d/%m/%Y %H:%M') if t else datetime.min
        if sf.get('ug') == UG and dt_(sf.get('data', '')) >= dt_(CNE.get('gerado', '')):
            siafi_data = sf['data']
            ja = set()
            for e in empenhos:
                if e['ne'] in sf['saldos'] and e['ne'].startswith(str(ANO)): e['siafi'] = sf['saldos'][e['ne']]; ja.add(e['ne'])
            # NE que o SIAFI já mostra e o Tesouro (D-1) ainda não: entra com o saldo do SIAFI
            for ne_, v in sorted(sf['saldos'].items()):
                if ne_ in ja or not ne_.startswith(str(ANO)): continue   # entra até a zerada (a equipe quer a relação completa)
                c_ = equipe.get(ne_) or ''
                if not c_:
                    i_ = dono_robo(ne_) if ne_ in NE else None
                    c_ = num_por_id.get(i_) if i_ else ''
                empenhos.append(dict(ctr=c_ or 'sem contrato', fav=(sf.get('favorecidos') or {}).get(ne_, ''), ne=ne_, ano=str(ANO), nat='', acao='',
                                     emp=round(v, 2), canc=0.0, liq=0.0, pago=0.0, siafi=v))
    except Exception as e_:
        print('sem saldo do SIAFI:', e_)

    out = dict(gerado=AGORA.strftime('%d/%m/%Y %H:%M'), tesouro=CNE.get('gerado', ''), siafi=siafi_data, ano=ANO,
               contratos=contratos, empenhos=empenhos, rap_mes=novo_rap)
    os.makedirs(os.path.join(SAIDA, 'ceplac'), exist_ok=True)
    json.dump(out, open(os.path.join(SAIDA, 'ceplac', 'relatorio_contratos.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print(f'Relatório contratos CEPLAC: {len(contratos)} contratos · {len(empenhos)} NEs · pago {ANO} R$ '
          f'{sum(sum(c["ms"]) for c in contratos):,.2f}')


if __name__ == '__main__':
    main()
