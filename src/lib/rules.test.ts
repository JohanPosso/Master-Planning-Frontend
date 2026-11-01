import { describe, expect, it } from 'vitest';
import type { State } from './types';
import { abiertoEn, descontarAdelantos, fechasPagadasEmpleada, inicioSinPagar, saldoAdelantoEmpleada } from './rules';
import { fmtMadrid } from './time';

const base = (): State => ({
  version: 1,
  empleadas: [],
  plantillas: [],
  turnos: [],
  registros: [],
  pagos: [],
  adelantos: [],
  semanas: [],
  reglas: {
    apertura: { desde: 400, hasta: 1260 },
    cierres: [{ desde: 840, hasta: 1020 }],
    franjaVacia: true,
    minPersonas: { activa: false, desde: 540, hasta: 780, valor: 2 },
    maxHorasDia: { activa: false, valor: 10 },
    maxHorasSemana: { activa: false, valor: 40 },
    diaLibre: false,
    descansoSeguido: false,
  },
  ajustes: { recargoDomingoPct: 0, recargoFestivoPct: 0, festivos: [] },
  fichajes: [],
  fichaje: { geocerca: { activa: false, latitud: null, longitud: null, radioM: 150 }, red: { activa: false, ips: [] }, sinVerificar: 'revisar', cierreAutomaticoHoras: 10 },
});

describe('abiertoEn', () => {
  it('excluye el cierre de mediodía', () => {
    const s = base();
    expect(abiertoEn(s, 600)).toBe(true);
    expect(abiertoEn(s, 840)).toBe(false);
    expect(abiertoEn(s, 1020)).toBe(true);
  });
});

describe('fechasPagadasEmpleada', () => {
  it('solo cuenta a la empleada de la línea', () => {
    const pagos = [{
      id: '1', inicio: '2026-10-01', fin: '2026-10-15', etiqueta: 'Ana',
      pagadoEn: '2026-10-15T12:00:00Z', totalCent: 100,
      lineas: [{ empleadaId: 'e1', minutos: 60, importeCent: 100 }],
    }];
    expect(fechasPagadasEmpleada(pagos, 'e1').has('2026-10-10')).toBe(true);
    expect(fechasPagadasEmpleada(pagos, 'e2').has('2026-10-10')).toBe(false);
    expect(inicioSinPagar(pagos, 'e1', '2026-10-01')).toBe('2026-10-16');
    expect(inicioSinPagar(pagos, 'e2', '2026-10-01')).toBe('2026-10-01');
  });
});

describe('fmtMadrid', () => {
  it('formatea un instante UTC en hora de Madrid (invierno UTC+1)', () => {
    // 12:00 UTC → 13:00 en Madrid (CET)
    const s = fmtMadrid('2026-01-15T12:00:00.000Z', { hour: '2-digit', minute: '2-digit', hour12: false });
    expect(s).toMatch(/13:00/);
  });
});

describe('adelantos', () => {
  it('suma saldo pendiente y descuenta FIFO en el preview', () => {
    const adelantos = [
      { id: 'a1', empleadaId: 'e1', montoCent: 2000, saldoCent: 2000, creadoEn: '2026-10-01T10:00:00Z' },
      { id: 'a2', empleadaId: 'e1', montoCent: 4000, saldoCent: 4000, creadoEn: '2026-10-02T10:00:00Z' },
      { id: 'a3', empleadaId: 'e2', montoCent: 1000, saldoCent: 1000, creadoEn: '2026-10-01T10:00:00Z' },
    ];
    expect(saldoAdelantoEmpleada(adelantos, 'e1')).toBe(6000);
    expect(descontarAdelantos(adelantos, 'e1', 5000)).toBe(5000);
    expect(descontarAdelantos(adelantos, 'e1', 1500)).toBe(1500);
    expect(descontarAdelantos(adelantos, 'e2', 500)).toBe(500);
  });
});

