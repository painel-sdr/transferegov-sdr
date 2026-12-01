"""
Foto diária do EXE por UG · PI · ND · NE (só as UGs da SDR), guardada por 120 dias em saida/exe/exe_fotos.json.gz.
Serve para comparar dois dias (ex.: segunda passada × hoje): o que foi anulado do empenhado a liquidar,
o que saiu do crédito disponível e quais PIs ficaram parados.
Entrada: config/exe_fotos.txt (link CSV) e a foto anterior (variável EXE_FOTOS_ANT).  Uso: python scripts/exe_fotos.py saida
"""
import csv, gzip, io, json, os, re, sys, urllib.request
from datetime import datetime, timedelta, timezone

UGS = {'420013', '130010', '130141', '130255', '135098'}
COLS = {'provr': 'PROVISAO RECEBIDA', 'provc': 'PROVISAO CONCEDIDA', 'destr': 'DESTAQUE RECEBIDO', 'destc': 'DESTAQUE CONCEDIDO', 'disp': 'CREDITO DISPONIVEL', 'indisp': 'CREDITO INDISPONIVEL', 'emp': 'DESPESAS EMPENHADAS (CONTROLE EMPENHO)',
        'aliq': 'DESPESAS EMPENHADAS A LIQUIDAR (CONTROLE EMP)', 'liq': 'DESPESAS LIQUIDADAS (CONTROLE EMPENHO)', 'pago': 'DESPESAS PAGAS (CONTROLE EMPENHO)'}

def num(s):
    s = (s or '').strip()
    if not s or s == '-': return 0.0
    neg = s.startswith('(') or s.startswith('-'); s = s.strip('()-').strip()
    v = float(s.replace('.', '').replace(',', '.')) if ',' in s else float(s or 0)
    return -v if neg else v

def main(saida):
    url = [l.strip() for l in open('config/exe_fotos.txt', encoding='utf-8') if l.strip().startswith('http')][0]
    txt = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'}), timeout=180).read().decode('utf-8', 'replace')
    L = list(csv.reader(io.StringIO(txt)))
    h1 = next(i for i, l in enumerate(L[:30]) if 'UG Executora' in l)
    H1, H2 = L[h1], L[h1 + 1]
    ia = lambda n: H1.index(n)
    iu, ipi, iac, ind, ine, imes = ia('UG Executora'), ia('PI'), ia('Ação Governo'), ia('Natureza Despesa Detalhada'), ia('NE CCor'), ia('Mês Lançamento')
    im = {k: H2.index(v) for k, v in COLS.items()}
    ag = {}
    # a base traz o SALDO acumulado no fim de cada mês (não o movimento): a posição de hoje é só o mês mais recente
    MES = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ']
    meses = {l[imes] for l in L[h1 + 2:] if len(l) > imes and l[imes][:3] in MES}
    ult = max(meses, key=lambda m: (m[-4:], MES.index(m[:3])))
    # ações das UGs da SDR: guarda também as outras UGs que têm crédito dessas ações (ação 2000: só os PIs usados pelas nossas UGs)
    acoes = {l[iac] for l in L[h1 + 2:] if len(l) > iac and l[iu] in UGS and l[iac] != '2000'}
    pis2000 = {l[ipi].lstrip("'") for l in L[h1 + 2:] if len(l) > ipi and l[iu] in UGS and l[iac] == '2000'}
    for l in L[h1 + 2:]:
        if len(l) <= max(im.values()) or l[imes] != ult: continue
        if not (l[iu] in UGS or l[iac] in acoes or (l[iac] == '2000' and l[ipi].lstrip("'") in pis2000)): continue
        k = (l[iu], l[ipi].lstrip("'"), l[iac], l[ind].lstrip("'"), l[ine].lstrip("'"))
        a = ag.setdefault(k, {c: 0.0 for c in COLS})
        for c, i in im.items(): a[c] += num(l[i])
    linhas = [[*k, *[round(v[c], 2) for c in COLS]] for k, v in ag.items() if any(abs(v[c]) > 0.004 for c in COLS)]
    agora = datetime.now(timezone(timedelta(hours=-3)))
    ant = {}
    arq = os.environ.get('EXE_FOTOS_ANT') or ''
    if arq and os.path.exists(arq):
        try: ant = json.load(gzip.open(arq, 'rt', encoding='utf-8'))
        except Exception as e: print('exe_fotos: foto anterior ilegível', e)
    fotos = ant.get('fotos', {})
    fotos[agora.strftime('%Y-%m-%d')] = {'hora': agora.strftime('%d/%m/%Y %H:%M'), 'posicao': ult, 'linhas': linhas}
    lim = (agora - timedelta(days=120)).strftime('%Y-%m-%d')
    fotos = {d: v for d, v in sorted(fotos.items()) if d >= lim}
    os.makedirs(os.path.join(saida, 'exe'), exist_ok=True)
    with gzip.open(os.path.join(saida, 'exe', 'exe_fotos.json.gz'), 'wt', encoding='utf-8') as fh:
        json.dump({'colunas': ['ug', 'pi', 'acao', 'nd', 'ne', *COLS], 'fotos': fotos}, fh, ensure_ascii=False, separators=(',', ':'))
    print(f'exe_fotos: {len(linhas)} linhas hoje · {len(fotos)} dia(s) guardado(s)')

def orcamento(saida):
    """Foto diária do orçamento por ação · PO (Lei, suplementação, cancelado, dotação atual, bloqueado) → saida/orcamento/orc_fotos.json"""
    arq = os.path.join(saida, 'orcamento', 'orcamento.csv')
    if not os.path.exists(arq): print('orc_fotos: sem orcamento.csv nesta rodada'); return
    ag = {}
    for r in csv.DictReader(open(arq, encoding='utf-8')):
        k = r['acao'] + '|' + r['po']
        a = ag.setdefault(k, {'acao': r['acao'], 'po': r['po'], 'ini': 0.0, 'sup': 0.0, 'canc': 0.0, 'atu': 0.0, 'indisp': 0.0})
        for c in ('ini', 'sup', 'canc', 'atu', 'indisp'):
            try: a[c] += float(r.get(c) or 0)
            except ValueError: pass
    agora = datetime.now(timezone(timedelta(hours=-3)))
    ant = {}
    arq_ant = os.environ.get('ORC_FOTOS_ANT') or ''
    if arq_ant and os.path.exists(arq_ant):
        try: ant = json.load(open(arq_ant, encoding='utf-8'))
        except Exception as e: print('orc_fotos: foto anterior ilegível', e)
    fotos = ant.get('fotos', {})
    fotos[agora.strftime('%Y-%m-%d')] = {'hora': agora.strftime('%d/%m/%Y %H:%M'), 'linhas': [[v['acao'], v['po']] + [round(v[c], 2) for c in ('ini', 'sup', 'canc', 'atu', 'indisp')] for v in ag.values()]}
    lim = (agora - timedelta(days=400)).strftime('%Y-%m-%d')
    fotos = {d: v for d, v in sorted(fotos.items()) if d >= lim}
    json.dump({'colunas': ['acao', 'po', 'ini', 'sup', 'canc', 'atu', 'indisp'], 'fotos': fotos}, open(os.path.join(saida, 'orcamento', 'orc_fotos.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print(f'orc_fotos: {len(ag)} ação·PO hoje · {len(fotos)} dia(s) guardado(s)')

if __name__ == '__main__':
    s = sys.argv[1] if len(sys.argv) > 1 else 'saida'
    try: orcamento(s)
    except Exception as e: print('orc_fotos: erro', e)
    main(s)
