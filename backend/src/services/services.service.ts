import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Service } from '@prisma/client';
import { randomBytes } from 'crypto';
import { assertOwner, getMembership } from '../auth/membership';
import { PrismaService } from '../prisma/prisma.service';
import { detectImageType } from '../storage/image-type';
import { StorageService } from '../storage/storage.service';
import { CreateServiceDto } from './dto/create-service.dto';
import { UpdateServiceDto } from './dto/update-service.dto';
import { RenameCategoryDto } from './dto/rename-category.dto';

@Injectable()
export class ServicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  // El cliente recibe la URL pública de la foto, no la ruta interna del bucket
  private withImageUrl({ imageKey, ...service }: Service) {
    return { ...service, imageUrl: this.storage.urlFor(imageKey) };
  }

  // Solo el dueño crea o cambia servicios; el profesional los ve
  private async ownerMembership(userId: string) {
    const m = await getMembership(this.prisma, userId);
    assertOwner(m);
    return m;
  }

  private async ownerBusinessId(userId: string): Promise<string> {
    return (await this.ownerMembership(userId)).businessId;
  }

  // El servicio nuevo queda asignado a quien lo crea. Con varios dueños no se
  // asigna a todos (cada uno hace sus servicios); los demás se suman en Equipo
  async create(userId: string, dto: CreateServiceDto) {
    const { businessId, memberId } = await this.ownerMembership(userId);
    assertTotal(dto.durationMin, dto.totalMin, dto.totalMaxMin);
    const { category, subcategories, ...rest } = dto;
    const created = await this.prisma.service.create({
      data: {
        ...rest,
        ...categoryPath(normalizeText(category) ?? null, subcategories ?? []),
        description: normalizeText(dto.description) ?? null,
        businessId,
        members: { create: [{ memberId }] },
      },
    });
    return this.withImageUrl(created);
  }

  async findAll(userId: string) {
    const { businessId } = await getMembership(this.prisma, userId);
    const services = await this.prisma.service.findMany({
      where: { businessId },
      orderBy: { createdAt: 'asc' },
    });
    return services.map((s) => this.withImageUrl(s));
  }

  async setImage(userId: string, id: string, file?: { buffer: Buffer }) {
    // El rol se revisa antes que R2: un profesional recibe 403, no 503
    const businessId = await this.ownerBusinessId(userId);
    if (!this.storage.enabled) {
      throw new ServiceUnavailableException(
        'La subida de fotos todavía no está disponible',
      );
    }
    const service = await this.findOwned(id, businessId);
    if (!file) throw new BadRequestException('Falta la foto');
    const type = detectImageType(file.buffer);
    if (!type) {
      throw new BadRequestException('La foto debe ser JPG, PNG o WebP');
    }

    // Ruta nueva en cada subida: así la caché nunca muestra la foto anterior
    const key = `services/${businessId}/${id}/${randomBytes(8).toString('hex')}.${type.ext}`;
    await this.storage.put(key, file.buffer, type.mime);
    const updated = await this.prisma.service.update({
      where: { id },
      data: { imageKey: key },
    });
    if (service.imageKey) void this.storage.remove(service.imageKey);
    return this.withImageUrl(updated);
  }

  async removeImage(userId: string, id: string) {
    const businessId = await this.ownerBusinessId(userId);
    const service = await this.findOwned(id, businessId);
    const updated = await this.prisma.service.update({
      where: { id },
      data: { imageKey: null },
    });
    if (service.imageKey) void this.storage.remove(service.imageKey);
    return this.withImageUrl(updated);
  }

  async update(userId: string, id: string, dto: UpdateServiceDto) {
    const businessId = await this.ownerBusinessId(userId);
    const current = await this.findOwned(id, businessId);
    // Solo si se cambia alguna duración (activar un servicio no lo revisa);
    // la que no viene se toma de lo guardado. Quitar la duración total quita
    // también su máximo
    let totalMaxMin = dto.totalMaxMin;
    if (dto.totalMin === null && totalMaxMin === undefined) totalMaxMin = null;
    if (
      dto.durationMin !== undefined ||
      dto.totalMin !== undefined ||
      totalMaxMin !== undefined
    ) {
      assertTotal(
        dto.durationMin ?? current.durationMin,
        dto.totalMin === undefined ? current.totalMin : dto.totalMin,
        totalMaxMin === undefined ? current.totalMaxMin : totalMaxMin,
      );
    }
    // Lo que no viene se toma de lo guardado; quitar la categoría quita
    // también las subcategorías
    const { category, subcategories, ...rest } = dto;
    let path = {};
    if (category !== undefined || subcategories !== undefined) {
      const newCategory =
        category === undefined
          ? current.category
          : (normalizeText(category) ?? null);
      path = categoryPath(
        newCategory,
        subcategories !== undefined
          ? (subcategories ?? [])
          : newCategory === null
            ? []
            : current.subcategories,
      );
    }
    const updated = await this.prisma.service.update({
      where: { id },
      data: {
        ...rest,
        ...path,
        totalMaxMin,
        description: normalizeText(dto.description),
      },
    });
    return this.withImageUrl(updated);
  }

  // No hay tabla de categorías: renombrar una es cambiar el nombre en todos los
  // servicios que la usan (también los desactivados), en una transacción. Se
  // puede renombrar cualquier nivel del camino a la vez: cada servicio cambia
  // los niveles que comparte con `path` (con ["Cortes", "Hombre"] ->
  // ["Peluquería", "Hombre"], un servicio de "Cortes › Mujer" también pasa a
  // "Peluquería"). Si el nombre nuevo ya existe en ese nivel, se juntan
  async renameCategory(userId: string, dto: RenameCategoryDto) {
    const businessId = await this.ownerBusinessId(userId);
    // el DTO ya los recorta; se repite como en create/update (normalizeText)
    const path = dto.path.map((name) => name.trim());
    const newPath = dto.newPath.map((name) => name.trim());
    if (newPath.some((name) => !name)) {
      throw new BadRequestException(
        'El nombre de la categoría no puede quedar vacío',
      );
    }
    if (newPath.length !== path.length) {
      throw new BadRequestException(
        'El nombre nuevo debe tener los mismos niveles que la categoría',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const services = await tx.service.findMany({
        where: { businessId, category: path[0] },
        select: { id: true, category: true, subcategories: true },
      });
      const isTarget = (p: string[]) => path.every((name, i) => p[i] === name);
      if (!services.some((s) => isTarget([s.category!, ...s.subcategories]))) {
        throw new NotFoundException('Categoría no encontrada');
      }
      let updated = 0;
      for (const s of services) {
        const current = [s.category!, ...s.subcategories];
        // los niveles que comparte con `path`, desde arriba
        let shared = 0;
        while (shared < path.length && current[shared] === path[shared]) {
          shared++;
        }
        const renamed = current.map((name, i) =>
          i < shared ? newPath[i] : name,
        );
        if (renamed.every((name, i) => name === current[i])) continue;
        const [category, ...subcategories] = renamed;
        await tx.service.update({
          where: { id: s.id },
          data: { category, subcategories },
        });
        updated++;
      }
      return { updated };
    });
  }

  // Borrado lógico: se desactiva para no perder el historial de reservas
  async deactivate(userId: string, id: string) {
    const businessId = await this.ownerBusinessId(userId);
    await this.findOwned(id, businessId);
    const updated = await this.prisma.service.update({
      where: { id },
      data: { active: false },
    });
    return this.withImageUrl(updated);
  }

  // Si el servicio existe pero es de otro negocio, responde 404 (no revela que existe)
  private async findOwned(id: string, businessId: string) {
    const service = await this.prisma.service.findFirst({
      where: { id, businessId },
    });
    if (!service) throw new NotFoundException('Servicio no encontrado');
    return service;
  }
}

// La duración total (informativa) incluye el tiempo de atención: no puede ser
// menor. Si es un rango, el máximo va con un mínimo (totalMin) y es mayor que él
function assertTotal(
  durationMin: number,
  totalMin: number | null | undefined,
  totalMaxMin: number | null | undefined,
) {
  if (totalMin != null && totalMin < durationMin) {
    throw new BadRequestException(
      'La duración total no puede ser menor que el tiempo de atención',
    );
  }
  if (totalMaxMin == null) return;
  if (totalMin == null) {
    throw new BadRequestException(
      'Para usar un rango, indica también la duración total mínima',
    );
  }
  if (totalMaxMin <= totalMin) {
    throw new BadRequestException(
      'El máximo de la duración total debe ser mayor que el mínimo',
    );
  }
}

// Las subcategorías van dentro de una categoría: sin ella no hay dónde ponerlas
function categoryPath(category: string | null, subcategories: string[]) {
  if (category === null && subcategories.length > 0) {
    throw new BadRequestException(
      'Para usar subcategorías, el servicio necesita una categoría',
    );
  }
  return { category, subcategories };
}

// undefined = no se modifica; vacío o solo espacios = se borra (null)
function normalizeText(value: string | null | undefined) {
  if (value === undefined) return undefined;
  return value?.trim() || null;
}
