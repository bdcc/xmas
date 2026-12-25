// Party codes leave out letters and digits that look alike on a TV.
export const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;
export const isCode = s => typeof s === 'string' && s.length === CODE_LENGTH && [...s].every(c => CODE_LETTERS.includes(c));
export const tidyCode = s => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
