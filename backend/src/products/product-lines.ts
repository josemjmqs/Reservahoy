import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import type { ProductLineDto } from './dto/product-line.dto';

// Los productos de una reserva o de un pedido (docs/plan-productos.md), en el
// orden elegido y con el precio de ahora: activos y del negocio (si no, 404,
// como un servicio); uno repetido, 400. La cantidad y cuántos distintos los
// revisa el DTO (MAX_PRODUCT_QUANTITY, MAX_PRODUCT_LINES)
export async function resolveProductLines(
  prisma: Pick<PrismaService, 'product'>,
  businessId: string,
  lines: ProductLineDto[],
  repeatedMessage: string,
) {
  if (!lines.length) return [];
  const ids = lines.map((l) => l.productId);
  if (new Set(ids).size !== ids.length) {
    throw new BadRequestException(repeatedMessage);
  }
  const found = await prisma.product.findMany({
    where: { id: { in: ids }, businessId, active: true },
    select: { id: true, name: true, price: true },
  });
  if (found.length !== ids.length) {
    throw new NotFoundException('Producto no encontrado');
  }
  const byId = new Map(found.map((p) => [p.id, p]));
  return lines.map((l) => ({
    ...byId.get(l.productId)!,
    quantity: l.quantity,
  }));
}
