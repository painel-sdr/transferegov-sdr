"""Quanto já foi pago em cada contrato da CEPLAC (UG 130010) — para a aba Base Contratos do Controle CEPLAC.

Fontes (todas já baixadas pelo robô):
  · Portal da Transparência 2014–2025 (branch "historico"): pagamentos (OB com data) × NE paga
  · Tesouro 2026: BASE EXE 2026 (pagas por NE, mês a mês) + ceplac/ceplac_ne.json (RAP pagos no ano, por NE)
  · Contratos.gov.br: contratos, NEs ligadas a cada contrato e termos (para achar o início do período vigente)

Como um pagamento vira "do contrato X" (pela NE paga):
  1. a NE está ligada ao contrato no Contratos.gov.br;
  2. o texto da NE cita o contrato ("CONTRATO 15/2021") e o CNPJ bate;
  3. o fornecedor (CNPJ da NE) só tem um contrato;
  NE emitida antes do ano de início do contrato não entra (é de contrato anterior). O que não casa vai para o arquivo "sem dono".

Grava SAIDA/contratos_pago.csv e SAIDA/contratos_pago_sem_dono.csv.
Os anos fechados (2014–2025) viram um cache compacto (SAIDA/contratos_pago_hist.csv.gz) e não são baixados de novo.
Uso: python scripts/contratos_pago.py SAIDA
"""
import csv, gzip, io, json, os, re, sys, urllib.request
from collections import defaultdict
from datetime import date, datetime, timezone, timedelta

SAIDA = sys.argv[1] if len(sys.argv) > 1 else 'saida'
UG = '130010'
REPO = os.environ.get('GITHUB_REPOSITORY', 'painel-sdr/transferegov-sdr')
RAW = f'https://raw.githubusercontent.com/{REPO}'
ANOS_HIST = range(2014, 2026)
AQUI = os.path.dirname(os.path.abspath(__file__))
HOJE = datetime.now(timezone(timedelta(hours=-3))).date()
csv.field_size_limit(10**9)
dg = lambda s: re.sub(r'\D', '', s or '')


def num(s):
    s = str(s or '').strip()
    if not s or s == '-': return 0.0
    neg = s.startswith('(') or s.startswith('-'); s = s.strip('()-').strip()
    try: v = float(s.replace('.', '').replace(',', '.')) if ',' in s else float(s)
    except ValueError: return 0.0
    return -v if neg else v


def baixar(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'painel-sdr'}), timeout=180) as r:
        return r.read()


def ler_csv(caminho):
    if not os.path.exists(caminho): return []
    op = gzip.open if caminho.endswith('.gz') else open
    with op(caminho, 'rt', encoding='utf-8') as f:
        return list(csv.DictReader(f))


# ---------- 1. anos fechados (Portal): cache compacto ----------
def hist_portal():
    cache = os.path.join(SAIDA, 'contratos_pago_hist.csv.gz')
    if not os.path.exists(cache):
        try:
            open(cache, 'wb').write(baixar(f'{RAW}/dados/contratos_pago_hist.csv.gz'))
        except Exception:
            pass
    linhas = ler_csv(cache)
    if linhas:
        return linhas, {}
    print('montando o cache dos anos fechados (Portal 2014–2025)…', flush=True)
    linhas, nes = [], {}
    for ano in ANOS_HIST:
        def g(nome):
            try: return list(csv.DictReader(io.StringIO(baixar(f'{RAW}/historico/{ano}/{nome}_{ano}.csv').decode('utf-8'))))
            except Exception as e: print('  sem', ano, nome, e); return []
        for r in g('emp'):
            if r.get('Código Unidade Gestora') == UG:
                nes[r['Código Empenho']] = (dg(r.get('Código Favorecido')), (r.get('Observação') or '')[:400], r.get('Data Emissão', ''))
        data_ob = {r['Código Pagamento']: r.get('Data Emissão', '') for r in g('pag') if r.get('Código Unidade Gestora') == UG}
        for r in g('pag_ne'):
            ne = r.get('Código Empenho', '')
            if not ne.startswith(UG): continue
            v = num(r.get('Valor Pago (R$)')) + num(r.get('Valor Restos a Pagar Pagos (R$)'))
            if abs(v) < 0.005: continue
            d = data_ob.get(r['Código Pagamento'], '')
            m = re.match(r'(\d{2})/(\d{2})/(\d{4})', d)
            fav, obs, emi = nes.get(ne, ('', '', ''))
            linhas.append({'data': f'{m[3]}-{m[2]}-{m[1]}' if m else f'{ano}-12-31', 'ne': ne[-12:], 'valor': f'{v:.2f}',
                           'cnpj': fav, 'obs': obs, 'emissao': emi})
        print(f'  {ano}: {len(linhas)} pagamentos acumulados', flush=True)
    with gzip.open(cache, 'wt', encoding='utf-8', newline='') as f:
        w = csv.DictWriter(f, ['data', 'ne', 'valor', 'cnpj', 'obs', 'emissao']); w.writeheader(); w.writerows(linhas)
    return linhas, {}


# ---------- 2. ano corrente (Tesouro) ----------
def ano_tesouro(neinfo):
    pags = []
    ano = HOJE.year
    # EXE: pagas acumuladas por mês (cada mês da base é o saldo até o fim do mês) → diferença mês a mês
    try:
        if os.environ.get('EXE_CSV'):   # teste local
            L = list(csv.reader(open(os.environ['EXE_CSV'], encoding='utf-8')))
        else:
            url = [l.strip() for l in open(os.path.join(AQUI, '..', 'config', 'exe_fotos.txt'), encoding='utf-8') if l.strip().startswith('http')][0]
            L = list(csv.reader(io.StringIO(baixar(url).decode('utf-8'))))
    except Exception as e:
        print('sem BASE EXE:', e); L = []
    MES = {m: i + 1 for i, m in enumerate(['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'])}
    acum = defaultdict(lambda: defaultdict(float))
    for l in L[6:]:
        if len(l) < 54 or l[4] != UG: continue
        mm = re.match(r'([A-Z]{3})/(\d{4})', l[1] or '')
        if not mm or int(mm[2]) != ano: continue
        ne = (l[37] or '')[-12:]
        if 'NE' not in ne: continue
        acum[ne][MES.get(mm[1], 0)] += num(l[53])
        if ne not in neinfo: neinfo[ne] = (dg(l[34]), (l[40] if len(l) > 40 else '')[:400], '')
    for ne, meses in acum.items():
        ant = 0.0
        for m in sorted(meses):
            v = meses[m] - ant; ant = meses[m]
            if abs(v) > 0.004: pags.append({'data': f'{ano}-{m:02d}-15', 'ne': ne, 'valor': v})
    # RAP pagos no ano (NEs de anos anteriores): o relatório é anual → conta em janeiro
    for k, x in (CEPLAC.get('nes') or {}).items():
        ne = k.split('|')[1]
        if ne.startswith(str(ano)): continue
        y = (x.get('y') or {}).get(str(ano))
        if not y: continue
        v = (y[5] or 0) + (y[8] or 0)
        if abs(v) > 0.004: pags.append({'data': f'{ano}-01-15', 'ne': ne, 'valor': v})
    return pags


try:
    CEPLAC = json.load(open(os.path.join(SAIDA, 'ceplac', 'ceplac_ne.json'), encoding='utf-8'))
except Exception:
    CEPLAC = {}


def main():
    ctr = [r for r in ler_csv(os.path.join(SAIDA, 'contratos_api_ctr.csv')) if r.get('UG atual') == UG]
    if not ctr:
        print('sem contratos_api_ctr.csv — nada a fazer'); return
    emp = ler_csv(os.path.join(SAIDA, 'contratos_api_emp.csv'))
    his = ler_csv(os.path.join(SAIDA, 'contratos_api_his.csv'))

    # informação de cada NE: CNPJ do favorecido, texto, emissão
    neinfo = {}
    for k, x in (CEPLAC.get('nes') or {}).items():
        neinfo[k.split('|')[1]] = (dg(x.get('c')), x.get('d') or '', x.get('e') or '')
    hist, _ = hist_portal()
    for p in hist:
        if p['ne'] not in neinfo: neinfo[p['ne']] = (p['cnpj'], p['obs'], p['emissao'])
    pags = [{'data': p['data'], 'ne': p['ne'], 'valor': num(p['valor'])} for p in hist] + ano_tesouro(neinfo)

    # contratos
    por_cnpj = defaultdict(list); ini_ctr = {}; num_ctr = {}
    for c in ctr:
        i = c['ID contrato (API)']; por_cnpj[dg(c['CNPJ/CPF'])].append(i)
        ini_ctr[i] = c.get('Início vigência') or ''; num_ctr[i] = c.get('Nº contrato') or ''
    ne_do_ctr = {}
    for e in emp:
        if e.get('UG da NE') == UG and e.get('ID contrato (API)') in ini_ctr:
            ne_do_ctr.setdefault(e['Nota de empenho'].strip(), set()).add(e['ID contrato (API)'])
    RX = re.compile(r'CONTRATO\s*(?:N[º°O]\.?\s*|NR\.?\s*|N\.\s*)?0*(\d{1,5})\s*/\s*(\d{2,4})', re.I)
    def chave(n):
        m = re.match(r'0*(\d+)/(\d{4})', n or ''); return (int(m[1]), int(m[2])) if m else None

    def dono(ne):
        cnpj, obs, emi = neinfo.get(ne, ('', '', ''))
        ano_ne = int(ne[:4])
        cand = [i for i in por_cnpj.get(cnpj, []) if not ini_ctr[i] or int(ini_ctr[i][:4]) <= ano_ne]
        ligados = [i for i in ne_do_ctr.get(ne, ()) if not ini_ctr[i] or int(ini_ctr[i][:4]) <= ano_ne]
        if ligados:
            return max(ligados, key=lambda i: ini_ctr[i]), 'contratos.gov'
        if not cand: return None, ''
        m = RX.search(obs or '')
        if m:
            k = (int(m[1]), int(m[2]) if len(m[2]) == 4 else 2000 + int(m[2]))
            for i in cand:
                if chave(num_ctr[i]) == k: return i, 'texto da NE'
        if len(cand) == 1: return cand[0], 'único contrato do CNPJ'
        return None, ''

    # início do período vigente: último termo de vigência (ou o contrato) que já começou
    periodo = {}
    for h in his:
        i = h.get('ID contrato (API)')
        if i not in ini_ctr: continue
        if h.get('Tipo do termo') == 'Contrato' or 'VIGÊNCIA' in (h.get('Qualificação') or '').upper():
            d = h.get('Início vigência') or ''
            if d and d <= HOJE.isoformat() and d > periodo.get(i, ''): periodo[i] = d
    for c in ctr:
        i = c['ID contrato (API)']; fim = c.get('Fim vigência') or ''
        if not fim or fim >= '2099' or int(fim[:4]) > HOJE.year + 20:   # sem fim, 2099 ou 40+ anos (energia/água) = indeterminado
            periodo[i] = f'{HOJE.year}-01-01'   # indeterminado: o "período" é o ano
        else:
            periodo.setdefault(i, ini_ctr[i])

    tot = defaultdict(float); per = defaultdict(float); noano = defaultdict(float); como = defaultdict(float)
    sem = defaultdict(lambda: defaultdict(float)); cache_dono = {}
    for p in pags:
        ne = p['ne']
        if ne not in cache_dono: cache_dono[ne] = dono(ne)
        i, regra = cache_dono[ne]
        if not i:
            cnpj = neinfo.get(ne, ('',))[0]
            if cnpj in por_cnpj: sem[cnpj][p['data'][:4]] += p['valor']
            continue
        como[regra] += p['valor']; tot[i] += p['valor']
        if p['data'] >= periodo.get(i, '9999'): per[i] += p['valor']
        if p['data'][:4] == str(HOJE.year): noano[i] += p['valor']

    agora = datetime.now(timezone(timedelta(hours=-3))).strftime('%d/%m/%Y %H:%M')
    with open(os.path.join(SAIDA, 'contratos_pago.csv'), 'w', encoding='utf-8', newline='') as f:
        w = csv.writer(f)
        w.writerow(['ID contrato (API)', 'Nº contrato', 'CNPJ/CPF', 'Início período atual', 'Pago no período', 'Pago no ano', 'Pago total', 'Atualizado em'])
        for c in ctr:
            i = c['ID contrato (API)']
            w.writerow([i, c['Nº contrato'], c['CNPJ/CPF'], periodo.get(i, ''), f'{per[i]:.2f}', f'{noano[i]:.2f}', f'{tot[i]:.2f}', agora])
    forn = {dg(c['CNPJ/CPF']): c['Fornecedor'] for c in ctr}
    with open(os.path.join(SAIDA, 'contratos_pago_sem_dono.csv'), 'w', encoding='utf-8', newline='') as f:
        w = csv.writer(f); w.writerow(['CNPJ', 'Fornecedor', 'Ano', 'Pago sem contrato identificado', 'Contratos do CNPJ'])
        for cn, anos in sorted(sem.items()):
            for a, v in sorted(anos.items()):
                if abs(v) > 0.004:
                    w.writerow([cn, forn.get(cn, ''), a, f'{v:.2f}', ' · '.join(num_ctr[i] for i in por_cnpj[cn])])
    print('ligado por regra:', {k: round(v, 2) for k, v in como.items()},
          '· sem dono:', round(sum(sum(a.values()) for a in sem.values()), 2), '· contratos:', len(ctr))


if __name__ == '__main__':
    main()
