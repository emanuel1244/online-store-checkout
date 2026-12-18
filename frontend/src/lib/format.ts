const cop = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });

/** Amounts travel as integer cents; only presentation divides by 100. */
export const formatCop = (cents: number): string => cop.format(cents / 100).replace(/\u00a0/g, ' ');
