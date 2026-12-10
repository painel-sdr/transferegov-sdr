"""Reserva do Contratos.gov.br: quando a API antiga (contratos.comprasnet.gov.br/api) falha, atualiza o arquivo de contratos
(saida/contratos_api_ctr.csv, que nesse caso é a última leitura boa) pela API de Dados Abertos do Compras
(dadosabertos.compras.gov.br · módulo contratos · 1.2_consultarContratos_FimVigencia).

O que atualiza: vigência, valor global, parcelas, valor acumulado, fornecedor, processo e compra; contrato novo entra no fim (situação pela vigência).
O que NÃO vem dessa API: empenhos ligados ao contrato, faturas, termos aditivos e responsáveis (ficam da última leitura boa).

Uso: python scripts/contratos_dados_abertos.py SAIDA   (DA_JSON_DIR=pasta com <ug>.json para testar sem rede)
"""
import csv, datetime, io, json, os, re, sys, time, urllib.request

UGS = ['130010', '130141', '130255', '135098', '420013']
ORGAO = '22000'   # MAPA
URL = 'https://dadosabertos.compras.gov.br/modulo-contratos/1.2_consultarContratos_FimVigencia'
csv.field_size_limit(10**9)


def dig(s):
    return re.sub(r'\D', '', str(s or ''))


def cnpj_fmt(s):
    d = dig(s)
    if len(d) == 14:
        return f'{d[:2]}.{d[2:5]}.{d[5:8]}/{d[8:12]}-{d[12:]}'
    if len(d) == 11:
        return f'{d[:3]}.{d[3:6]}.{d[6:9]}-{d[9:]}'
    return str(s or '')


def br(v):
    try:
        return f'{float(v):.2f}'.replace('.', ',')
    except (TypeError, ValueError):
        return ''


def baixar(ug, ini, fim):
    if os.environ.get('DA_JSON_DIR'):
        f = os.path.join(os.environ['DA_JSON_DIR'], ug + '.json')
        return json.load(open(f, encoding='utf-8')).get('resultado', []) if os.path.exists(f) else []
    out, pag = [], 1
    while True:
        q = f'{URL}?pagina={pag}&tamanhoPagina=500&codigoOrgao={ORGAO}&codigoUnidadeGestora={ug}&dataVigenciaFinalMin={ini}&dataVigenciaFinalMax={fim}'
        for t in range(4):
            try:
                with urllib.request.urlopen(urllib.request.Request(q, headers={'Accept': 'application/json'}), timeout=120) as r:
                    d = json.loads(r.read().decode('utf-8'))
                break
            except Exception as e:
                if t == 3:
                    raise
                time.sleep(5 * (t + 1))
        res = d.get('resultado') or []
        out += res
        if len(res) < 500 or pag >= (d.get('totalPaginas') or 1):
            return out
        pag += 1


def main(pasta):
    arq = os.path.join(pasta, 'contratos_api_ctr.csv')
    L = list(csv.reader(open(arq, encoding='utf-8', newline='')))
    if not L:
        print('sem arquivo de contratos anterior: nada a atualizar')
        return
    cab, linhas = L[0], L[1:]
    ix = {c: i for i, c in enumerate(cab)}
    hoje = datetime.date.today()
    agora = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=3)
    chave = lambda ug, num, cnpj: (str(ug), str(num).strip().upper(), dig(cnpj))
    por = {chave(r[ix['UG atual']], r[ix['Nº contrato']], r[ix['CNPJ/CPF']]): r for r in linhas if len(r) == len(cab)}
    mud, novos, lidos = [], 0, 0
    ini = (hoje - datetime.timedelta(days=364)).isoformat()
    for ug in UGS:
        try:
            res = baixar(ug, ini, '2099-12-31')
        except Exception as e:
            print(f'  UG {ug}: dados abertos falhou ({e})')
            continue
        lidos += len(res)
        for c in res:
            if c.get('contratoExcluido') or c.get('dataHoraExclusao'):
                continue
            fimC = (c.get('dataVigenciaFinal') or '')[:10]
            v = {'Fim vigência': fimC, 'Início vigência': (c.get('dataVigenciaInicial') or '')[:10],
                 'Valor global': br(c.get('valorGlobal')), 'Valor acumulado': br(c.get('valorAcumulado')),
                 'Nº parcelas': str(c.get('numeroParcelas') or ''), 'Valor parcela': br(c.get('valorParcela')),
                 'Situação': 'Ativo' if fimC and fimC >= hoje.isoformat() else 'Inativo',
                 'Fornecedor': c.get('nomeRazaoSocialFornecedor') or '', 'Processo': c.get('processo') or '',
                 'Nº compra': c.get('numeroCompra') or '', 'Unidade da compra': c.get('codigoUnidadeRealizadoraCompra') or '',
                 'Consultado em': agora.strftime('%d/%m/%Y')}
            k = chave(c.get('codigoUnidadeGestora'), c.get('numeroContrato'), c.get('niFornecedor'))
            r = por.get(k)
            if r is None:
                r = [''] * len(cab)
                base = {'ID contrato (API)': 'DA-' + str(c.get('codigoUnidadeGestora')) + '-' + str(c.get('numeroContrato')),
                        'UG atual': c.get('codigoUnidadeGestora') or '', 'UG de origem': c.get('codigoUnidadeGestoraOrigemContrato') or '',
                        'Nome UG origem': c.get('nomeUnidadeGestoraOrigemContrato') or '', 'Nº contrato': c.get('numeroContrato') or '',
                        'Tipo': c.get('nomeTipo') or '', 'Categoria': c.get('nomeCategoria') or '', 'Modalidade': c.get('nomeModalidadeCompra') or '',
                        'CNPJ/CPF': cnpj_fmt(c.get('niFornecedor')), 'Objeto': c.get('objeto') or '', 'Valor inicial': br(c.get('valorGlobal'))}
                for kk, vv in {**base, **v}.items():
                    if kk in ix:
                        r[ix[kk]] = vv
                linhas.append(r)
                por[k] = r
                novos += 1
                print(f"  novo: {c.get('codigoUnidadeGestora')} {c.get('numeroContrato')} · {c.get('nomeRazaoSocialFornecedor')} · até {fimC}")
                continue
            ch = []
            for kk, vv in v.items():
                if kk not in ix or kk in ('Consultado em', 'Situação'):   # situação oficial (Ativo/Inativo) fica a do Contratos.gov.br
                    continue
                atual = r[ix[kk]]
                if kk in ('Fim vigência', 'Início vigência') and not vv:
                    continue
                if (atual or '') != (vv or '') and not (kk.startswith('Valor') and atual and vv and abs(float(atual.replace(',', '.') or 0) - float(vv.replace(',', '.') or 0)) < 0.005):
                    ch.append(f'{kk}: {atual or "—"} → {vv or "—"}')
                    r[ix[kk]] = vv
            r[ix['Consultado em']] = v['Consultado em']
            if ch:
                mud.append(f"{r[ix['UG atual']]} {r[ix['Nº contrato']]} · " + '; '.join(ch))
    if not lidos:
        print('Dados Abertos do Compras: nenhum contrato lido (API também fora?) — arquivo mantido como estava')
        return
    with open(arq, 'w', encoding='utf-8', newline='') as fh:
        csv.writer(fh, lineterminator='\n').writerows([cab] + linhas)
    resumo = f'Dados Abertos do Compras: {lidos} contratos lidos em {agora:%d/%m/%Y %H:%M} · {len(mud)} alterado(s) · {novos} novo(s)'
    print(resumo)
    for m in mud:
        print('  ' + m)
    # a 1ª linha do log continua avisando a falha da API antiga; a 2ª diz que vigência e valor foram atualizados pela reserva
    lg = os.path.join(pasta, 'log_contratos.txt')
    txt = open(lg, encoding='utf-8').read() if os.path.exists(lg) else ''
    p = txt.split('\n', 1)
    open(lg, 'w', encoding='utf-8').write(p[0] + '\n' + resumo + ' (vigência e valor; empenhos, faturas e aditivos seguem da última leitura boa)\n' + (p[1] if len(p) > 1 else ''))


if __name__ == '__main__':
    main(sys.argv[1])
