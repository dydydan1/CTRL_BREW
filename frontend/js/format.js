const PESO = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });

// Money is whole centavos everywhere; only this function turns it into text.
export const peso = (centavos) => PESO.format(centavos / 100);

export const roleHome = (role) => (role === 'owner' ? '#/owner' : role === 'staff' ? '#/staff' : '#/menu');
