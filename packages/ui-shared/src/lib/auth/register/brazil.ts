/** Estados do Brasil: sigla, nome e região. */
export const BRAZIL_STATES: readonly { uf: string; name: string; region: string }[] = [
  { uf: 'AC', name: 'Acre', region: 'Norte' },
  { uf: 'AL', name: 'Alagoas', region: 'Nordeste' },
  { uf: 'AP', name: 'Amapá', region: 'Norte' },
  { uf: 'AM', name: 'Amazonas', region: 'Norte' },
  { uf: 'BA', name: 'Bahia', region: 'Nordeste' },
  { uf: 'CE', name: 'Ceará', region: 'Nordeste' },
  { uf: 'DF', name: 'Distrito Federal', region: 'Centro-Oeste' },
  { uf: 'ES', name: 'Espírito Santo', region: 'Sudeste' },
  { uf: 'GO', name: 'Goiás', region: 'Centro-Oeste' },
  { uf: 'MA', name: 'Maranhão', region: 'Nordeste' },
  { uf: 'MT', name: 'Mato Grosso', region: 'Centro-Oeste' },
  { uf: 'MS', name: 'Mato Grosso do Sul', region: 'Centro-Oeste' },
  { uf: 'MG', name: 'Minas Gerais', region: 'Sudeste' },
  { uf: 'PA', name: 'Pará', region: 'Norte' },
  { uf: 'PB', name: 'Paraíba', region: 'Nordeste' },
  { uf: 'PR', name: 'Paraná', region: 'Sul' },
  { uf: 'PE', name: 'Pernambuco', region: 'Nordeste' },
  { uf: 'PI', name: 'Piauí', region: 'Nordeste' },
  { uf: 'RJ', name: 'Rio de Janeiro', region: 'Sudeste' },
  { uf: 'RN', name: 'Rio Grande do Norte', region: 'Nordeste' },
  { uf: 'RS', name: 'Rio Grande do Sul', region: 'Sul' },
  { uf: 'RO', name: 'Rondônia', region: 'Norte' },
  { uf: 'RR', name: 'Roraima', region: 'Norte' },
  { uf: 'SC', name: 'Santa Catarina', region: 'Sul' },
  { uf: 'SP', name: 'São Paulo', region: 'Sudeste' },
  { uf: 'SE', name: 'Sergipe', region: 'Nordeste' },
  { uf: 'TO', name: 'Tocantins', region: 'Norte' },
];

export const regionOfState = (uf: string | null | undefined): string | null =>
  BRAZIL_STATES.find((s) => s.uf === uf)?.region ?? null;

export const digits = (value: string) => value.replace(/\D/g, '');

/** "50000000" -> "50000-000" (enquanto digita). */
export function maskCep(value: string): string {
  const d = digits(value).slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

/** "81912345678" -> "(81) 91234-5678" (enquanto digita). */
export function maskPhone(value: string): string {
  const d = digits(value).slice(0, 11);
  if (d.length <= 2) return d.length ? `(${d}` : '';
  const rest = d.slice(2);
  const split = d.length === 11 ? 5 : 4;
  return rest.length > split ? `(${d.slice(0, 2)}) ${rest.slice(0, split)}-${rest.slice(split)}` : `(${d.slice(0, 2)}) ${rest}`;
}

export const validPhone = (value: string) => /^[1-9]{2}(9\d{8}|[2-8]\d{7})$/.test(digits(value));

/** Busca cidade e estado do CEP no ViaCEP (gratuito). Devolve null se não achar ou sem internet. */
export async function lookupCep(cep: string): Promise<{ city: string; uf: string } | null> {
  const d = digits(cep);
  if (d.length !== 8) return null;
  try {
    const response = await fetch(`https://viacep.com.br/ws/${d}/json/`);
    if (!response.ok) return null;
    const data = (await response.json()) as { erro?: unknown; localidade?: string; uf?: string };
    if (data.erro || !data.localidade || !data.uf) return null;
    return { city: data.localidade, uf: data.uf };
  } catch {
    return null;
  }
}
