import { useCallback, useEffect, useMemo, useState } from 'react';
import { History } from 'lucide-react';
import { api, type MovimientoApi } from '../lib/api';
import { fmtMadrid } from '../lib/time';
import { useStore } from '../store';
import { Badge, Button, Card, PageHeader, cx, inputCls } from '../components/ui';

const TIPOS = [
  { value: '', label: 'Todos' },
  { value: 'pago', label: 'Pagos' },
  { value: 'adelanto', label: 'Adelantos' },
  { value: 'fichaje', label: 'Fichajes' },
  { value: 'turno', label: 'Turnos' },
  { value: 'registro', label: 'Horas' },
  { value: 'empleada', label: 'Equipo' },
  { value: 'auth', label: 'Sesión' },
  { value: 'ajustes', label: 'Ajustes' },
  { value: 'reglas', label: 'Reglas' },
  { value: 'sync', label: 'Sync' },
];

function tonoTipo(tipo: string): 'ok' | 'warn' | 'primary' | 'neutral' | 'error' {
  if (tipo.startsWith('pago') || tipo.startsWith('adelanto')) return 'primary';
  if (tipo.startsWith('auth')) return 'neutral';
  if (tipo.includes('borrar') || tipo.includes('anular') || tipo.includes('eliminar')) return 'error';
  if (tipo.startsWith('fichaje')) return 'ok';
  return 'warn';
}

export default function Historial() {
  const { state } = useStore();
  const [items, setItems] = useState<MovimientoApi[]>([]);
  const [total, setTotal] = useState(0);
  const [tipo, setTipo] = useState('');
  const [empleadaId, setEmpleadaId] = useState('');
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [abierto, setAbierto] = useState<string | null>(null);

  const cargar = useCallback(async (offset = 0, append = false) => {
    setCargando(true);
    setError(null);
    try {
      const res = await api.movimientos({
        tipo: tipo || undefined,
        empleadaId: empleadaId || undefined,
        limit: 40,
        offset,
      });
      setTotal(res.total);
      setItems(prev => append ? [...prev, ...res.items] : res.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cargar el historial');
    } finally {
      setCargando(false);
    }
  }, [tipo, empleadaId]);

  useEffect(() => { void cargar(0, false); }, [cargar]);

  const nombreDe = useMemo(() => {
    const m = new Map(state.empleadas.map(e => [e.id, e.nombre]));
    return (id?: string | null) => (id && m.get(id)) || null;
  }, [state.empleadas]);

  return (
    <div className="flex min-h-full flex-col">
      <PageHeader title="Historial" badge={<Badge tone="neutral">{total} movimientos</Badge>}>
        <select className={cx(inputCls, 'w-auto')} value={tipo} onChange={e => setTipo(e.target.value)} aria-label="Filtrar por tipo">
          {TIPOS.map(t => <option key={t.value || 'all'} value={t.value}>{t.label}</option>)}
        </select>
        <select className={cx(inputCls, 'w-auto max-w-[160px]')} value={empleadaId} onChange={e => setEmpleadaId(e.target.value)} aria-label="Filtrar por empleada">
          <option value="">Todas</option>
          {state.empleadas.filter(e => !e.eliminadaEn).map(e => (
            <option key={e.id} value={e.id}>{e.nombre}</option>
          ))}
        </select>
        <Button onClick={() => void cargar(0, false)} disabled={cargando}>Actualizar</Button>
      </PageHeader>

      <div className="flex flex-1 flex-col gap-3 p-4 md:px-6 md:py-5">
        <p className="text-[13px] text-muted">
          Registro de pagos, adelantos, fichajes, turnos, equipo y sesiones. Fechas en hora de Madrid.
        </p>
        {error && <div className="rounded-xl border border-error-line bg-error-bg px-3.5 py-2.5 text-[13px] text-error-fg">{error}</div>}
        {items.length === 0 && !cargando && !error && (
          <Card className="flex flex-col items-center gap-2 p-8 text-center text-sm text-muted">
            <History size={22} />
            Aún no hay movimientos con estos filtros.
          </Card>
        )}
        <div className="flex flex-col">
          {items.map(m => {
            const expandido = abierto === m.id;
            const quien = nombreDe(m.empleadaId);
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setAbierto(expandido ? null : m.id)}
                className="flex flex-col gap-1 border-t border-border py-3 text-left hover:bg-hover/60"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={tonoTipo(m.tipo)}>{m.tipo}</Badge>
                      <span className="text-sm font-semibold">{m.resumen}</span>
                    </div>
                    <span className="text-xs text-muted">
                      {fmtMadrid(m.creadoEn)}
                      {m.actorNombre ? ` · ${m.actorNombre}` : ''}
                      {quien ? ` · ${quien}` : ''}
                    </span>
                  </div>
                </div>
                {expandido && m.detalle && Object.keys(m.detalle).length > 0 && (
                  <pre className="mt-1 overflow-x-auto rounded-lg bg-sunken px-3 py-2 text-[11px] text-muted">
                    {JSON.stringify(m.detalle, null, 2)}
                  </pre>
                )}
              </button>
            );
          })}
        </div>
        {items.length < total && (
          <Button className="self-center" disabled={cargando} onClick={() => void cargar(items.length, true)}>
            Cargar más ({items.length} / {total})
          </Button>
        )}
      </div>
    </div>
  );
}
