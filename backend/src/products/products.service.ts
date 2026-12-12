import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Product } from '@prisma/client';
import { randomBytes } from 'crypto';
import { assertOwner, getMembership } from '../auth/membership';
import {
  categoryPath,
  normalizeText,
  updatedCategoryPath,
} from '../catalog/catalog-fields';
import { CatalogOrderDto } from '../catalog/catalog-order.dto';
import { assertFullOrder } from '../catalog/catalog-order';
import { PrismaService } from '../prisma/prisma.service';
import { detectImageType } from '../storage/image-type';
import { StorageService } from '../storage/storage.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { PRODUCT_ORDER } from './product-order';

// Para los mensajes de las reglas compartidas con servicios
const ITEM = 'el producto';

// Catálogo de productos del negocio (docs/plan-productos.md, PR 1a). A
// diferencia de un servicio no tienen duración ni profesionales: nunca ocupan
// la agenda
@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  // El cliente recibe la URL pública de la foto, no la ruta interna del bucket
  private withImageUrl({ imageKey, ...product }: Product) {
    return { ...product, imageUrl: this.storage.urlFor(imageKey) };
  }

  // Solo un dueño crea o cambia productos; el profesional los ve
  private async ownerBusinessId(userId: string): Promise<string> {
    const m = await getMembership(this.prisma, userId);
    assertOwner(m);
    return m.businessId;
  }

  async findAll(userId: string) {
    const { businessId } = await getMembership(this.prisma, userId);
    const products = await this.prisma.product.findMany({
      where: { businessId },
      orderBy: PRODUCT_ORDER,
    });
    return products.map((p) => this.withImageUrl(p));
  }

  // El dueño elige el orden de los productos y, con él, el de sus categorías
  // (salen en el orden de su primer producto), como en servicios
  async reorder(userId: string, { ids }: CatalogOrderDto) {
    const businessId = await this.ownerBusinessId(userId);
    const existing = await this.prisma.product.findMany({
      where: { businessId },
      select: { id: true },
    });
    assertFullOrder(ids, new Set(existing.map((p) => p.id)), {
      repeated: 'Hay productos repetidos en el orden',
      notFound: 'Producto no encontrado',
      changed:
        'Los productos cambiaron mientras ordenabas. Recarga la página e inténtalo de nuevo',
    });
    await this.prisma.$transaction(
      ids.map((id, position) =>
        this.prisma.product.update({ where: { id }, data: { position } }),
      ),
    );
    return this.findAll(userId);
  }

  async create(userId: string, dto: CreateProductDto) {
    const businessId = await this.ownerBusinessId(userId);
    const { category, subcategories, ...rest } = dto;
    // Va al final: el dueño lo mueve después si quiere
    const last = await this.prisma.product.aggregate({
      where: { businessId },
      _max: { position: true },
    });
    const created = await this.prisma.product.create({
      data: {
        ...rest,
        position: (last._max.position ?? -1) + 1,
        ...categoryPath(
          normalizeText(category) ?? null,
          subcategories ?? [],
          ITEM,
        ),
        description: normalizeText(dto.description) ?? null,
        businessId,
      },
    });
    return this.withImageUrl(created);
  }

  async update(userId: string, id: string, dto: UpdateProductDto) {
    const businessId = await this.ownerBusinessId(userId);
    const current = await this.findOwned(id, businessId);
    const { category, subcategories, ...rest } = dto;
    const updated = await this.prisma.product.update({
      where: { id },
      data: {
        ...rest,
        ...updatedCategoryPath(current, category, subcategories, ITEM),
        description: normalizeText(dto.description),
      },
    });
    return this.withImageUrl(updated);
  }

  async setImage(userId: string, id: string, file?: { buffer: Buffer }) {
    // El rol se revisa antes que R2: un profesional recibe 403, no 503
    const businessId = await this.ownerBusinessId(userId);
    if (!this.storage.enabled) {
      throw new ServiceUnavailableException(
        'La subida de fotos todavía no está disponible',
      );
    }
    const product = await this.findOwned(id, businessId);
    if (!file) throw new BadRequestException('Falta la foto');
    const type = detectImageType(file.buffer);
    if (!type) {
      throw new BadRequestException('La foto debe ser JPG, PNG o WebP');
    }

    // Ruta nueva en cada subida: así la caché nunca muestra la foto anterior
    const key = `products/${businessId}/${id}/${randomBytes(8).toString('hex')}.${type.ext}`;
    await this.storage.put(key, file.buffer, type.mime);
    const updated = await this.prisma.product.update({
      where: { id },
      data: { imageKey: key },
    });
    if (product.imageKey) void this.storage.remove(product.imageKey);
    return this.withImageUrl(updated);
  }

  async removeImage(userId: string, id: string) {
    const businessId = await this.ownerBusinessId(userId);
    const product = await this.findOwned(id, businessId);
    const updated = await this.prisma.product.update({
      where: { id },
      data: { imageKey: null },
    });
    if (product.imageKey) void this.storage.remove(product.imageKey);
    return this.withImageUrl(updated);
  }

  // Si existe pero es de otro negocio, responde 404 (no revela que existe)
  private async findOwned(id: string, businessId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id, businessId },
    });
    if (!product) throw new NotFoundException('Producto no encontrado');
    return product;
  }
}
