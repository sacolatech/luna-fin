import { transferLabel } from './transfer-label';

const names: Record<number, string> = { 1: 'Alfa', 2: 'Carteira' };
const nameOf = (id: number) => names[id] ?? '—';
const transfer = { fromAccountId: 1, toAccountId: 2 };

describe('transferLabel', () => {
  it('sem filtro mostra "origem para destino"', () => {
    expect(transferLabel(transfer, 0, nameOf)).toBe('Alfa para Carteira');
  });

  it('filtrando pela origem diz "Transferência para" o destino', () => {
    expect(transferLabel(transfer, 1, nameOf)).toBe('Transferência para Carteira');
  });

  it('filtrando pelo destino diz "Transferência de" a origem', () => {
    expect(transferLabel(transfer, 2, nameOf)).toBe('Transferência de Alfa');
  });

  it('filtro por uma conta que não participa cai no formato "origem para destino"', () => {
    expect(transferLabel(transfer, 9, nameOf)).toBe('Alfa para Carteira');
  });

  describe('com caixinha', () => {
    const boxOf = (id: number) => ({ 7: 'Viagem', 8: 'Reserva' })[id] ?? '';

    it('guardar na mesma conta', () => {
      expect(transferLabel({ fromAccountId: 1, toAccountId: 1, toBoxId: 7 }, 0, nameOf, boxOf)).toBe('Guardado na caixinha Viagem (Alfa)');
      expect(transferLabel({ fromAccountId: 1, toAccountId: 1, toBoxId: 7 }, 1, nameOf, boxOf)).toBe('Guardado na caixinha Viagem');
    });

    it('resgatar na mesma conta', () => {
      expect(transferLabel({ fromAccountId: 1, toAccountId: 1, fromBoxId: 7 }, 1, nameOf, boxOf)).toBe('Resgatado da caixinha Viagem');
    });

    it('de uma caixinha para outra da mesma conta', () => {
      expect(transferLabel({ fromAccountId: 1, toAccountId: 1, fromBoxId: 7, toBoxId: 8 }, 0, nameOf, boxOf)).toBe(
        'Da caixinha Viagem para a caixinha Reserva (Alfa)',
      );
    });

    it('de outro banco direto para a caixinha, sem filtro e pela perspectiva de cada conta', () => {
      const t = { fromAccountId: 2, toAccountId: 1, toBoxId: 7 };
      expect(transferLabel(t, 0, nameOf, boxOf)).toBe('Carteira para caixinha Viagem (Alfa)');
      expect(transferLabel(t, 2, nameOf, boxOf)).toBe('Transferência para caixinha Viagem (Alfa)');
      expect(transferLabel(t, 1, nameOf, boxOf)).toBe('De Carteira para a caixinha Viagem');
    });

    it('da caixinha direto para outro banco', () => {
      const t = { fromAccountId: 1, toAccountId: 2, fromBoxId: 7 };
      expect(transferLabel(t, 0, nameOf, boxOf)).toBe('Caixinha Viagem (Alfa) para Carteira');
      expect(transferLabel(t, 1, nameOf, boxOf)).toBe('Da caixinha Viagem para Carteira');
      expect(transferLabel(t, 2, nameOf, boxOf)).toBe('Transferência de caixinha Viagem (Alfa)');
    });
  });
});
