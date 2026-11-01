import { useEffect, useMemo, useState } from 'react';
import { addMonths, eachDayOfInterval, endOfMonth, startOfMonth } from 'date-fns';
import { AlertTriangle, ChevronLeft, ChevronRight, FileSpreadsheet, Printer } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Empleada, State } from '../lib/types';
import { colorVars } from '../lib/theme';
import { descontarAdelantos, fechasPagadasEmpleada, importeDia, inicioSinPagar, jornada, saldoAdelantoEmpleada } from '../lib/rules';
import { capital, desdeIso, dur, eur, fmt, fmtMadrid, iso, minutos } from '../lib/time';
import { descargarCSV } from '../lib/export';
import { useStore } from '../store';
import { Badge, Button, Card, Modal, PageHeader, Segmented, cx, inputCls } from '../components/ui';

export function calcularPeriodo(s: State, inicio: Date, fin: Date, omitirPagados = false, soloHasta?: string) {
  const fechas = eachDayOfInterval({ start: inicio, end: fin }).map(iso).filter(f => !soloHasta || f <= soloHasta);
  const pend = new Set<string>();
  const lineas = s.empleadas.filter(e => !e.eliminadaEn || fechas.some(f => s.registros.some(r => r.empleadaId === e.id && r.fecha === f))).map(e => {
    const yaPagadas = omitirPagados ? fechasPagadasEmpleada(s.pagos, e.id, iso(inicio), iso(fin)) : new Set<string>();
    let min = 0, base = 0, rec = 0;
    fechas.forEach(f => {
      if (yaPagadas.has(f)) return;
      const j = jornada(s, e.id, f); const m = minutos(j.tramos);
      if (!m) return;
      if (j.registro?.estado !== 'confirmado') pend.add(f);
      min += m; const imp = importeDia(s, e.tarifaCent, f, m); base += imp.base; rec += imp.recargo;
    });
    const importe = e.excluirNomina ? 0 : Math.round(base + rec);
    const descuento = e.excluirNomina ? 0 : descontarAdelantos(s.adelantos, e.id, importe);
    return { e, min, base, rec, importe, descuento, neto: Math.max(0, importe - descuento) };
  }).filter(l => l.min > 0 || l.e.activa);
  const pagables = lineas.filter(l => !l.e.excluirNomina);
  return {
    lineas,
    pendientes: pend.size,
    /** Bruto de horas (sin adelantos). */
    total: pagables.reduce((a, l) => a + l.importe, 0),
    /** A entregar tras restar adelantos pendientes. */
    totalNeto: pagables.reduce((a, l) => a + l.neto, 0),
    minutos: pagables.reduce((a, l) => a + l.min, 0),
    recargos: pagables.reduce((a, l) => a + Math.round(l.rec), 0),
  };
}

function rangoPendienteEmpleada(pagos: State['pagos'], empleadaId: string, mesIso: string, corte: string) {
  const desde = inicioSinPagar(pagos, empleadaId, mesIso);
  if (desde > corte) return null;
  return { inicio: desde < mesIso ? mesIso : desde, fin: corte };
}

function eurosACentavos(txt: string): number | null {
  const n = Number(txt.replace(',', '.').trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100);
}

type ModoPago = 'liquidar' | 'adelanto';
type ModalPago = null | { kind: 'una'; e: Empleada } | { kind: 'mes' };

export default function Nomina() {
  const { state, acciones } = useStore();
  const [mes, setMes] = useState(() => startOfMonth(new Date()));
  const [modal, setModal] = useState<ModalPago>(null);
  const [modo, setModo] = useState<ModoPago>('liquidar');
  const [hasta, setHasta] = useState('');
  const [montoAdelanto, setMontoAdelanto] = useState('');
  const hoy = iso(new Date());
  const fin = endOfMonth(mes), prevIni = addMonths(mes, -1);
  const corteMes = hoy < iso(fin) ? hoy : iso(fin);
  const mesCerrado = iso(fin) <= hoy;
  const act = useMemo(() => calcularPeriodo(state, mes, fin, true, corteMes), [state, mes, corteMes]); // eslint-disable-line react-hooks/exhaustive-deps
  const prev = useMemo(() => calcularPeriodo(state, prevIni, endOfMonth(prevIni), true), [state, mes]); // eslint-disable-line react-hooks/exhaustive-deps
  const etiqueta = capital(fmt(mes, 'MMMM yyyy'));
  /** Comparativa de horas en bruto; el efectivo a pagar del mes actual va en totalNeto. */
  const dMin = act.minutos - prev.minutos, dEur = act.total - prev.total;
  const conPendiente = act.lineas.filter(l => !l.e.excluirNomina && l.min > 0);
  const alDia = conPendiente.length === 0 && act.pendientes === 0;
  const parcial = state.pagos.some(p => p.inicio <= iso(fin) && p.fin >= iso(mes)) && !alDia;
  const badge = alDia && iso(fin) <= hoy ? { tone: 'ok' as const, texto: 'Pagado' }
    : alDia ? { tone: 'ok' as const, texto: 'Al día' }
    : parcial ? { tone: 'primary' as const, texto: 'Parcial' }
    : { tone: 'warn' as const, texto: 'Abierto' };

  const mesAnteriorVencido = iso(endOfMonth(prevIni)) < hoy && prev.total > 0;
  const prevEtiqueta = capital(fmt(prevIni, 'MMMM yyyy'));
  const pagarA = modal?.kind === 'una' ? modal.e : null;

  useEffect(() => {
    if (modal?.kind !== 'una') return;
    setModo('liquidar');
    setMontoAdelanto('');
    setHasta(corteMes);
  }, [modal, corteMes]);

  const minHasta = pagarA ? inicioSinPagar(state.pagos, pagarA.id, iso(mes)) : iso(mes);
  const maxHasta = corteMes;

  const detallePago = pagarA && modo === 'liquidar' ? (() => {
    const corte = hasta && hasta >= minHasta && hasta <= maxHasta ? hasta : maxHasta;
    const rango = rangoPendienteEmpleada(state.pagos, pagarA.id, iso(mes), corte);
    if (!rango) return null;
    const calc = calcularPeriodo(
      { ...state, empleadas: state.empleadas.filter(e => e.id === pagarA.id) },
      desdeIso(rango.inicio), desdeIso(rango.fin), true,
    );
    const descuento = descontarAdelantos(state.adelantos, pagarA.id, calc.total);
    return { rango, calc, descuento, neto: Math.max(0, calc.total - descuento) };
  })() : null;

  const detalleMes = modal?.kind === 'mes'
    ? conPendiente.map(l => {
        const rango = rangoPendienteEmpleada(state.pagos, l.e.id, iso(mes), corteMes);
        if (!rango || l.min === 0) return null;
        return { e: l.e, rango, importe: l.importe, descuento: l.descuento, neto: l.neto, min: l.min };
      }).filter((x): x is NonNullable<typeof x> => Boolean(x))
    : [];

  const saldoAdelanto = pagarA ? saldoAdelantoEmpleada(state.adelantos, pagarA.id) : 0;
  const centAdelanto = eurosACentavos(montoAdelanto);
  const puedeLiquidarMes = conPendiente.length > 0 && act.pendientes === 0;

  const abrirPago = (e: Empleada) => setModal({ kind: 'una', e });
  const cerrarModal = () => setModal(null);

  const confirmarLiquidar = () => {
    if (!pagarA || !detallePago || detallePago.calc.minutos === 0 || detallePago.calc.pendientes) return;
    const { rango } = detallePago;
    acciones.marcarPagado({
      inicio: rango.inicio,
      fin: rango.fin,
      etiqueta: `${pagarA.nombre} · hasta ${fmt(desdeIso(rango.fin), 'd MMM')}`,
      totalCent: 0,
      lineas: [],
      empleadaIds: [pagarA.id],
    });
    cerrarModal();
  };

  const confirmarLiquidarMes = () => {
    if (!puedeLiquidarMes || !detalleMes.length) return;
    acciones.marcarPagadosLote(detalleMes.map(({ e, rango }) => ({
      inicio: rango.inicio,
      fin: rango.fin,
      etiqueta: `${e.nombre} · hasta ${fmt(desdeIso(rango.fin), 'd MMM')}`,
      empleadaIds: [e.id],
    })));
    cerrarModal();
  };

  const confirmarAdelanto = () => {
    if (!pagarA || !centAdelanto) return;
    acciones.crearAdelanto({ empleadaId: pagarA.id, montoCent: centAdelanto });
    cerrarModal();
  };

  const exportar = () => descargarCSV(`nomina-${iso(mes).slice(0, 7)}`, [
    ['Empleada', 'Horas', 'Minutos', 'Tarifa €/h', 'Recargos €', 'Importe €', 'Adelanto €', 'A entregar €', 'Nómina'],
    ...act.lineas.map(l => [
      l.e.nombre, dur(l.min), l.min,
      (l.e.tarifaCent / 100).toFixed(2).replace('.', ','),
      (l.rec / 100).toFixed(2).replace('.', ','),
      (l.importe / 100).toFixed(2).replace('.', ','),
      (l.descuento / 100).toFixed(2).replace('.', ','),
      (l.neto / 100).toFixed(2).replace('.', ','),
      l.e.excluirNomina ? 'Excluida' : 'Incluida',
    ]),
    ['Total', dur(act.minutos), act.minutos, '', (act.recargos / 100).toFixed(2).replace('.', ','), (act.total / 100).toFixed(2).replace('.', ','), ((act.total - act.totalNeto) / 100).toFixed(2).replace('.', ','), (act.totalNeto / 100).toFixed(2).replace('.', ','), ''],
  ]);

  const nombreDe = (id: string) => state.empleadas.find(e => e.id === id)?.nombre;

  const historico = useMemo(() => {
    const pagos = state.pagos.map(p => ({
      id: p.id,
      tipo: 'pago' as const,
      cuando: p.pagadoEn,
      etiqueta: p.etiqueta,
      detalle: `${fmtMadrid(p.pagadoEn)} · ${fmt(desdeIso(p.inicio), 'd MMM')} – ${fmt(desdeIso(p.fin), 'd MMM')}${p.lineas.length === 1 ? ` · ${nombreDe(p.lineas[0].empleadaId) ?? ''}` : p.lineas.length > 1 ? ` · ${p.lineas.length} empleadas` : ''}${(p.adelantoDescontadoCent ?? 0) > 0 ? ` · −${eur(p.adelantoDescontadoCent!)} adelanto` : ''}`,
      importeCent: p.totalCent - (p.adelantoDescontadoCent ?? 0),
      brutoCent: p.totalCent,
    }));
    const adelantos = (state.adelantos ?? []).map(a => ({
      id: a.id,
      tipo: 'adelanto' as const,
      cuando: a.creadoEn,
      etiqueta: `${nombreDe(a.empleadaId) ?? 'Empleada'} · adelanto`,
      detalle: `${fmtMadrid(a.creadoEn)} · ${a.saldoCent === a.montoCent ? 'Pendiente de descontar' : a.saldoCent > 0 ? `Quedan ${eur(a.saldoCent)}` : 'Ya descontado'}`,
      importeCent: a.montoCent,
      brutoCent: a.montoCent,
    }));
    return [...pagos, ...adelantos].sort((a, b) => b.cuando.localeCompare(a.cuando));
  }, [state.pagos, state.adelantos, state.empleadas]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex min-h-full flex-col">
      <PageHeader title="Nómina" badge={<Badge tone={badge.tone}>{badge.texto}</Badge>}>
        <div className="flex h-9 items-center rounded-lg border border-border bg-surface">
          <button className="grid h-[34px] w-[34px] place-items-center" onClick={() => setMes(m => addMonths(m, -1))} aria-label="Mes anterior"><ChevronLeft size={16} /></button>
          <span className="border-x border-border px-3 text-sm font-semibold leading-[34px]">{etiqueta}</span>
          <button className="grid h-[34px] w-[34px] place-items-center" onClick={() => setMes(m => addMonths(m, 1))} aria-label="Mes siguiente"><ChevronRight size={16} /></button>
        </div>
        <Button onClick={() => window.print()}><Printer size={15} />PDF</Button>
        <Button onClick={exportar}><FileSpreadsheet size={15} />Excel</Button>
        <Button
          variant="primary"
          disabled={!puedeLiquidarMes}
          title={
            !conPendiente.length ? 'No hay horas pendientes en este mes'
              : act.pendientes > 0 ? 'Confirma antes todas las horas del mes en Registro'
              : mesCerrado ? `Marca pagado ${etiqueta} para todo el equipo` : `Liquidar pendientes hasta ${fmt(desdeIso(corteMes), 'd MMM')}`
          }
          onClick={() => setModal({ kind: 'mes' })}
        >
          {mesCerrado ? 'Liquidar mes' : 'Liquidar hasta hoy'}
        </Button>
      </PageHeader>
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="flex min-w-0 flex-1 flex-col gap-3.5 p-4 md:px-6 md:py-5">
          {mesAnteriorVencido && (
            <div className="flex items-center gap-2.5 rounded-xl border border-warn-line bg-warn-bg px-3.5 py-2.5 text-[13px] text-warn-fg">
              <AlertTriangle size={16} />
              <span className="flex-1">
                <strong className="font-semibold">{prevEtiqueta}</strong> sigue con {eur(prev.total)} sin liquidar. Entra en ese mes y pulsa <strong className="font-semibold">Liquidar mes</strong>.
              </span>
              <button type="button" className="font-semibold underline underline-offset-2" onClick={() => setMes(prevIni)}>
                Ir a {fmt(prevIni, 'MMMM')}
              </button>
            </div>
          )}
          {act.pendientes > 0 && (
            <div className="flex items-center gap-2.5 rounded-xl border border-warn-line bg-warn-bg px-3.5 py-2.5 text-[13px] text-warn-fg">
              <AlertTriangle size={16} /><span className="flex-1"><strong className="font-semibold">Estimación.</strong> Quedan {act.pendientes} días sin confirmar; confirma las horas en Registro antes de liquidar.</span>
              <Link to="/horas" className="font-semibold text-warn-fg underline underline-offset-2">Ir a Registro</Link>
            </div>
          )}
          {(parcial || alDia) && (
            <div className="rounded-xl border border-border bg-sunken px-3.5 py-2.5 text-[13px] text-muted">
              {alDia
                ? <>Nadie tiene horas pendientes hasta {fmt(desdeIso(corteMes), 'd MMM')}.</>
                : <>Puedes liquidar horas hasta una fecha o registrar un adelanto en €. El total es solo lo <strong className="font-semibold text-text">aún pendiente</strong>.</>}
            </div>
          )}
          <div className="num grid gap-3 md:grid-cols-3">
            <Card className="flex flex-col gap-1.5 p-4">
              <span className="text-xs font-medium text-muted">Pendiente de pagar</span>
              <span className="text-[32px] font-semibold tracking-tight">{eur(act.totalNeto)}</span>
              <span className="text-xs text-muted">
                {conPendiente.length} empleadas
                {act.total > act.totalNeto ? ` · −${eur(act.total - act.totalNeto)} adelantos` : ''}
              </span>
            </Card>
            <Card className="flex flex-col gap-1.5 p-4"><span className="text-xs font-medium text-muted">Horas pendientes</span><span className="text-[32px] font-semibold tracking-tight">{dur(act.minutos)}</span><span className="text-xs text-muted"><span className={cx('font-semibold', dMin > 0 ? 'text-warn-fg' : 'text-ok-fg')}>{dMin >= 0 ? '+' : '−'}{dur(Math.abs(dMin))}</span> respecto a {fmt(prevIni, 'MMMM')}</span></Card>
            <Card className="flex flex-col gap-1.5 p-4"><span className="text-xs font-medium text-muted">{capital(fmt(prevIni, 'MMMM yyyy'))}</span><span className="text-[32px] font-semibold tracking-tight text-muted">{eur(prev.total)}</span><span className="text-xs text-muted">{dEur >= 0 ? '+' : '−'}{eur(Math.abs(dEur))} de diferencia</span></Card>
          </div>
          <Card className="overflow-x-auto">
            <div className="min-w-[780px]">
              <div className="grid h-[38px] grid-cols-[minmax(0,1.4fr)_100px_100px_110px_120px_minmax(0,1fr)_120px] items-center px-4 text-[11px] font-medium uppercase tracking-[.06em] text-muted"><span>Empleada</span><span className="text-right">Horas</span><span className="text-right">Tarifa</span><span className="text-right">Recargos</span><span className="text-right">A entregar</span><span className="text-right">vs. mes anterior</span><span className="text-right">Pago</span></div>
              {act.lineas.map(l => {
                const p = prev.lineas.find(x => x.e.id === l.e.id); const d = l.min - (p?.min ?? 0); const ex = l.e.excluirNomina;
                const puedePagar = !ex && l.min > 0;
                const saldo = saldoAdelantoEmpleada(state.adelantos, l.e.id);
                return (
                  <div key={l.e.id} style={colorVars(l.e.color)} className={cx('num grid grid-cols-[minmax(0,1.4fr)_100px_100px_110px_120px_minmax(0,1fr)_120px] items-center border-t border-border px-4 py-3', ex && 'opacity-60 rest-stripes')}>
                    <div className="flex items-center gap-2.5"><span className="grid h-7 w-7 place-items-center rounded-full bg-c-tint text-xs font-semibold text-c-fg">{l.e.nombre[0]}</span><div className="flex flex-col"><span className="text-sm font-semibold">{l.e.nombre}</span><span className="text-xs text-muted">{ex ? 'Excluida de nómina' : saldo > 0 ? `Adelanto pendiente ${eur(saldo)}` : l.e.rol}</span></div></div>
                    <span className="text-right text-sm font-semibold">{dur(l.min)}</span>
                    <span className="text-right text-sm text-muted">{ex ? '—' : `${eur(l.e.tarifaCent)}/h`}</span>
                    <span className="text-right text-sm text-muted">{ex ? '—' : eur(l.rec)}</span>
                    <span className="flex flex-col items-end">
                      <span className="text-[15px] font-semibold">{ex ? 'No computa' : eur(l.neto)}</span>
                      {!ex && l.descuento > 0 && (
                        <span className="text-[11px] text-warn-fg">horas {eur(l.importe)} − {eur(l.descuento)}</span>
                      )}
                    </span>
                    <span className="text-right text-[13px] text-muted">{ex ? '' : `${d >= 0 ? '+' : '−'}${dur(Math.abs(d))}`}</span>
                    <span className="flex justify-end">
                      {!ex && (
                        <Button className="h-8 px-2.5 text-[12px]" onClick={() => abrirPago(l.e)}>{puedePagar ? 'Liquidar' : 'Adelanto'}</Button>
                      )}
                    </span>
                  </div>
                );
              })}
              <div className="num grid grid-cols-[minmax(0,1.4fr)_100px_100px_110px_120px_minmax(0,1fr)_120px] items-center bg-sunken px-4 py-3.5">
                <span className="text-sm font-semibold">Total pendiente</span><span className="text-right text-sm font-semibold">{dur(act.minutos)}</span><span /><span className="text-right text-sm text-muted">{eur(act.recargos)}</span><span className="text-right text-base font-bold">{eur(act.totalNeto)}</span><span className={cx('text-right text-[13px] font-semibold', dEur > 0 ? 'text-warn-fg' : 'text-ok-fg')}>{dEur >= 0 ? '+' : '−'}{eur(Math.abs(dEur))}</span><span />
              </div>
            </div>
          </Card>
        </div>
        <aside className="flex w-full flex-none flex-col gap-5 border-t border-border bg-surface p-5 lg:w-[300px] lg:border-l lg:border-t-0">
          <div className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between"><span className="text-sm font-semibold">Recargos</span><Link to="/ajustes" className="text-xs text-muted">Editar</Link></div>
            <div className="flex justify-between border-t border-border py-2 text-[13px]"><span>Domingos</span><span className="num font-semibold">+{state.ajustes.recargoDomingoPct} %</span></div>
            <div className="flex justify-between border-t border-border py-2 text-[13px]"><span>Festivos</span><span className="num font-semibold">+{state.ajustes.recargoFestivoPct} %</span></div>
          </div>
          <div className="flex flex-col">
            <span className="mb-2 text-sm font-semibold">Histórico</span>
            {historico.length === 0 && <span className="text-[13px] text-muted">Aún no hay pagos ni adelantos.</span>}
            {historico.map(h => (
              <div key={`${h.tipo}-${h.id}`} className="num flex items-center justify-between border-t border-border py-2.5">
                <div className="flex min-w-0 flex-col">
                  <span className="truncate text-[13px] font-semibold">{h.etiqueta}</span>
                  <span className="text-xs text-muted">{h.detalle}</span>
                </div>
                <span className={cx('flex-none text-[13px] font-semibold', h.tipo === 'adelanto' && 'text-warn-fg')}>
                  {h.tipo === 'adelanto' ? '−' : ''}{eur(h.importeCent)}
                </span>
              </div>
            ))}
          </div>
        </aside>
      </div>

      <Modal
        open={modal?.kind === 'mes'}
        onClose={cerrarModal}
        title={mesCerrado ? `Liquidar ${etiqueta}` : `Liquidar hasta ${fmt(desdeIso(corteMes), 'd MMM')}`}
        width={440}
        footer={
          <>
            <Button className="ml-auto" onClick={cerrarModal}>Cancelar</Button>
            <Button variant="primary" disabled={!detalleMes.length || act.pendientes > 0} onClick={confirmarLiquidarMes}>
              Confirmar · {eur(detalleMes.reduce((a, x) => a + x.neto, 0))}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-[13px] text-muted">
            Marca como pagado lo pendiente de <strong className="font-semibold text-text">{detalleMes.length} empleada{detalleMes.length === 1 ? '' : 's'}</strong>
            {mesCerrado ? ` en ${etiqueta}` : ` hasta hoy`}. Los adelantos se descuentan solos.
          </p>
          <div className="flex flex-col gap-1">
            {detalleMes.map(({ e, neto, descuento, importe, rango }) => (
              <div key={e.id} style={colorVars(e.color)} className="flex items-center gap-2.5 rounded-xl border border-border px-3 py-2.5">
                <span className="grid h-8 w-8 place-items-center rounded-full bg-c-tint text-sm font-semibold text-c-fg">{e.nombre[0]}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{e.nombre}</div>
                  <div className="text-xs text-muted">{fmt(desdeIso(rango.inicio), 'd MMM')} – {fmt(desdeIso(rango.fin), 'd MMM')}{descuento > 0 ? ` · −${eur(descuento)} adel.` : ''}</div>
                </div>
                <span className="num text-sm font-semibold">{eur(neto)}</span>
                {descuento > 0 && <span className="sr-only">{eur(importe)}</span>}
              </div>
            ))}
          </div>
          {act.pendientes > 0 && (
            <p className="text-[13px] text-warn-fg">Hay {act.pendientes} días sin confirmar. Confírmalos en Registro antes.</p>
          )}
        </div>
      </Modal>

      <Modal
        open={modal?.kind === 'una'}
        onClose={cerrarModal}
        title={pagarA ? pagarA.nombre : 'Pago'}
        width={440}
        footer={
          <>
            <Button className="ml-auto" onClick={cerrarModal}>Cancelar</Button>
            {modo === 'liquidar' ? (
              <Button
                variant="primary"
                disabled={!detallePago || detallePago.calc.minutos === 0 || detallePago.calc.pendientes > 0 || !hasta || hasta < minHasta || hasta > maxHasta}
                title={detallePago?.calc.pendientes ? 'Confirma antes las horas de esta empleada' : undefined}
                onClick={confirmarLiquidar}
              >
                Confirmar liquidación
              </Button>
            ) : (
              <Button variant="primary" disabled={!centAdelanto} onClick={confirmarAdelanto}>
                Registrar adelanto
              </Button>
            )}
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Segmented
            value={modo}
            onChange={setModo}
            options={[
              { value: 'liquidar', label: 'Liquidar horas' },
              { value: 'adelanto', label: 'Adelanto €' },
            ]}
          />

          {conPendiente.length > 1 && (
            <div className="flex flex-col gap-1">
              {conPendiente.map(l => (
                <button
                  key={l.e.id}
                  type="button"
                  onClick={() => setModal({ kind: 'una', e: l.e })}
                  style={colorVars(l.e.color)}
                  className={cx(
                    'flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors',
                    pagarA?.id === l.e.id ? 'border-primary bg-primary-tint' : 'border-border hover:bg-hover',
                  )}
                >
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-c-tint text-sm font-semibold text-c-fg">{l.e.nombre[0]}</span>
                  <span className="flex-1 text-sm font-semibold">{l.e.nombre}</span>
                  <span className="num text-sm font-semibold">{eur(l.neto)}</span>
                </button>
              ))}
            </div>
          )}

          {modo === 'liquidar' ? (
            <>
              <label className="flex flex-col gap-1.5 text-[13px]">
                <span className="font-medium">Pagado hasta</span>
                <input
                  type="date"
                  className={inputCls}
                  value={hasta}
                  min={minHasta}
                  max={maxHasta}
                  onChange={e => setHasta(e.target.value)}
                />
                <span className="text-xs text-muted">
                  Desde {fmt(desdeIso(minHasta), 'd MMM')} hasta {fmt(desdeIso(maxHasta), 'd MMM')}. En un mes atrasado, elige el último día para cerrarlo.
                </span>
              </label>
              {detallePago ? (
                <div className="rounded-xl border border-border bg-sunken px-3.5 py-3 text-[13px]">
                  <div className="flex justify-between"><span className="text-muted">Periodo</span><span className="num font-semibold">{fmt(desdeIso(detallePago.rango.inicio), 'd MMM')} – {fmt(desdeIso(detallePago.rango.fin), 'd MMM')}</span></div>
                  <div className="mt-1.5 flex justify-between"><span className="text-muted">Horas</span><span className="num font-semibold">{eur(detallePago.calc.total)}</span></div>
                  {detallePago.descuento > 0 && (
                    <div className="mt-1.5 flex justify-between text-warn-fg"><span>Adelantos</span><span className="num font-semibold">−{eur(detallePago.descuento)}</span></div>
                  )}
                  <div className="mt-2 flex justify-between border-t border-border pt-2"><span className="font-semibold">A entregar</span><span className="num text-[15px] font-bold">{eur(detallePago.neto)}</span></div>
                  {detallePago.calc.pendientes > 0 && (
                    <p className="mt-2 text-warn-fg">Hay {detallePago.calc.pendientes} días sin confirmar. Confírmalos en Registro antes.</p>
                  )}
                </div>
              ) : (
                <p className="text-[13px] text-muted">No hay horas pendientes hasta esa fecha para esta empleada.</p>
              )}
            </>
          ) : (
            <>
              <p className="text-[13px] text-muted">
                Entrega dinero ahora sin marcar días como pagados. Se restará sola en la próxima liquidación de horas.
              </p>
              <label className="flex flex-col gap-1.5 text-[13px]">
                <span className="font-medium">Monto del adelanto (€)</span>
                <input
                  type="text"
                  inputMode="decimal"
                  className={inputCls}
                  placeholder="50,00"
                  value={montoAdelanto}
                  onChange={e => setMontoAdelanto(e.target.value)}
                />
              </label>
              {saldoAdelanto > 0 && (
                <p className="text-[13px] text-warn-fg">Ya tiene {eur(saldoAdelanto)} de adelantos pendientes de descontar.</p>
              )}
            </>
          )}
        </div>
      </Modal>
    </div>
  );
}
