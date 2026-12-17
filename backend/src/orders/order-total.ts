// Lo que suman los productos de un pedido, cada uno por su cantidad y al
// precio de cuando se pidió
export const orderTotal = (lines: { unitPrice: number; quantity: number }[]) =>
  lines.reduce((sum, p) => sum + p.unitPrice * p.quantity, 0);
