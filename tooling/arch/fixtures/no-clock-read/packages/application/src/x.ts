export const now = Date.now();
export const today = new Date();

// Not a violation: converting a value is not a clock read.
export const fromValue = (value: number): Date => new Date(value);
