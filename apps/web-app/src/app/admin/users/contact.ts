/** "81912345678" -> "(81) 91234-5678"; contas antigas sem telefone mostram "Não informado". */
export function formatPhone(phone: string | null | undefined): string {
  if (!phone) return 'Não informado';
  const d = phone.replace(/\D/g, '');
  if (d.length < 10) return phone;
  const split = d.length === 11 ? 7 : 6;
  return `(${d.slice(0, 2)}) ${d.slice(2, split)}-${d.slice(split)}`;
}

export function formatCep(cep: string | null | undefined): string {
  if (!cep) return 'Não informado';
  return cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : cep;
}

/** "Recife - PE · Nordeste"; partes que faltam são omitidas. */
export function formatPlace(u: { city?: string | null; state?: string | null; region?: string | null }): string {
  const where = [u.city, u.state].filter(Boolean).join(' - ');
  const text = [where, u.region].filter(Boolean).join(' · ');
  return text || 'Não informado';
}
