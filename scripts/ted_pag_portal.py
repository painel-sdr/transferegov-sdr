"""Pagamentos e liquidações (Portal da Transparência) dos empenhos ligados a TED, em qualquer UG executora.
O relatório do Tesouro traz só o saldo do ano; os pagamentos de restos a pagar de anos anteriores vêm daqui.
Uso: python scripts/ted_pag_portal.py ANO SAIDA NE_CSV
  NE_CSV = ted/ted_tesouro_ne.csv (colunas ug, ne)
Saída: ted_pag_ANO.csv (um registro por documento x empenho impactado)
"""
import csv, datetime, io, os, sys, time, zipfile
sys.path.insert(0, os.path.dirname(__file__))
from historico_portal import CDN, baixar, linhas, idx, log, LOG

csv.field_size_limit(10**9)


def num(v):
    try:
        return float((v or '0').replace('.', '').replace(',', '.'))
    except ValueError:
        return 0.0


def main(ano, pasta, ne_csv):
    alvo = {(r['ug'].strip(), r['ne'].strip().upper()) for r in csv.DictReader(open(ne_csv, encoding='utf-8')) if r.get('ne')}
    ugs = {u for u, _ in alvo}
    log(f'{len(alvo)} empenhos de TED em {len(ugs)} UGs · ano {ano}')
    os.makedirs(pasta, exist_ok=True)
    out = open(os.path.join(pasta, f'ted_pag_{ano}.csv'), 'w', newline='', encoding='utf-8')
    w = csv.writer(out)
    w.writerow(['dia', 'tipo', 'documento', 'data', 'ug', 'ne', 'nd', 'valor', 'rp_inscrito', 'rp_cancelado', 'rp_pago', 'favorecido_cod', 'favorecido', 'observacao', 'tipo_doc'])
    d = datetime.date(ano, 1, 1)
    fim = min(datetime.date(ano, 12, 31), datetime.date.today() - datetime.timedelta(days=2))
    n = falhas = tot = 0
    while d <= fim:
        dia = d.strftime('%Y%m%d')
        d += datetime.timedelta(days=1)
        z = baixar(f'{CDN}despesas/{dia}_Despesas.zip')
        time.sleep(0.6)
        if z == 'falhou':
            falhas += 1
            w.writerow([dia, 'FALHA'] + [''] * 13)
            continue
        if not z:
            continue
        n += 1
        z = zipfile.ZipFile(io.BytesIO(z))
        nomes = z.namelist()
        for tipo, s_imp, s_doc, col_doc, col_val in (('pag', '_Despesas_Pagamento_EmpenhosImpactados.csv', '_Despesas_Pagamento.csv', 'Código Pagamento', 'Valor Pago (R$)'),
                                                      ('liq', '_Despesas_Liquidacao_EmpenhosImpactados.csv', '_Despesas_Liquidacao.csv', 'Código Liquidação', 'Valor Liquidado (R$)')):
            ni = next((x for x in nomes if x.endswith(s_imp)), None)
            nd_ = next((x for x in nomes if x.endswith(s_doc)), None)
            if not ni:
                continue
            it = linhas(z, ni)
            cab = next(it)
            ie, iv = idx(cab, 'Código Empenho'), idx(cab, col_val)
            ri, rc, rp = idx(cab, 'Valor Restos a Pagar Inscritos (R$)'), idx(cab, 'Valor Restos a Pagar Cancelado (R$)'), idx(cab, 'Valor Restos a Pagar Pagos (R$)')
            sel = []
            for r in it:
                if len(r) <= ie:
                    continue
                c = r[ie].strip()
                if (c[:6], c[-12:].upper()) in alvo:
                    sel.append(r)
            if not sel:
                continue
            docs = {}
            if nd_:
                it2 = linhas(z, nd_)
                c2 = next(it2)
                k = idx(c2, col_doc)
                a = {nm: idx(c2, nm) for nm in ('Data Emissão', 'Código Favorecido', 'Favorecido', 'Observação', 'Tipo Documento')}
                quer = {r[0] for r in sel}
                for r in it2:
                    if len(r) > k and r[k] in quer:
                        docs[r[k]] = {nm: (r[i] if i is not None and i < len(r) else '') for nm, i in a.items()}
            for r in sel:
                c = r[ie].strip()
                dd = docs.get(r[0], {})
                w.writerow([dia, tipo, r[0], dd.get('Data Emissão', ''), c[:6], c[-12:], r[2] if len(r) > 2 else '',
                            num(r[iv]) if iv is not None else 0, num(r[ri]) if ri is not None else 0, num(r[rc]) if rc is not None else 0,
                            num(r[rp]) if rp is not None else 0, dd.get('Código Favorecido', ''), dd.get('Favorecido', ''),
                            (dd.get('Observação', '') or '')[:300], dd.get('Tipo Documento', '')])
                tot += 1
        if n % 30 == 0:
            log(f'  {dia}: {n} dias · {tot} registros')
    out.close()
    log(f'ted_pag {ano}: {n} dias · {falhas} falhas · {tot} registros')


if __name__ == '__main__':
    main(int(sys.argv[1]), sys.argv[2], sys.argv[3])
    open(os.path.join(sys.argv[2], f'log_ted_pag_{sys.argv[1]}.txt'), 'w').write('\n'.join(LOG))
