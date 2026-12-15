import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Service } from '@prisma/client';
import { randomBytes } from 'crypto';
import { assertOwner, getMembership } from '../auth/membership';
import { kindFeatures } from '../business/kind-features';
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
import { CreateServiceDto } from './dto/create-service.dto';
import { SERVICE_ORDER } from './service-order';
import { UpdateServiceDto } from './dto/update-service.dto';

// Para los mensajes de las reglas compartidas con productos
const ITEM = 'el servicio';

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
  // asigna a todos (cada uno hace sus servicios); los demás se suman en Equipo.
  // Si quien lo crea no atiende (el dueño de unas canchas), queda en todos los
  // que atienden y están activos (las canchas), y se quita en Equipo
  async create(userId: string, dto: CreateServiceDto) {
    const { businessId, memberId } = await this.ownerMembership(userId);
    const { bookable } = await this.prisma.member.findUniqueOrThrow({
      where: { id: memberId },
      select: { bookable: true },
    });
    const assignTo = bookable
      ? [memberId]
      : (
          await this.prisma.member.findMany({
            where: { businessId, active: true, bookable: true },
            select: { id: true },
          })
        ).map((m) => m.id);
    await this.assertTotalAllowed(businessId, dto.totalMin, dto.totalMaxMin);
    assertTotal(dto.durationMin, dto.totalMin, dto.totalMaxMin);
    const { category, subcategories, ...rest } = dto;
    // Va al final: el dueño lo mueve después si quiere
    const last = await this.prisma.service.aggregate({
      where: { businessId },
      _max: { position: true },
    });
    const created = await this.prisma.service.create({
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
        members: { create: assignTo.map((id) => ({ memberId: id })) },
      },
    });
    return this.withImageUrl(created);
  }

  async findAll(userId: string) {
    const { businessId } = await getMembership(this.prisma, userId);
    const services = await this.prisma.service.findMany({
      where: { businessId },
      orderBy: SERVICE_ORDER,
    });
    return services.map((s) => this.withImageUrl(s));
  }

  // El dueño elige el orden de los servicios y, con él, el de las categorías
  // (salen en el orden de su primer servicio). Llega la lista completa: si
  // otro dueño creó un servicio mientras tanto, 409 para que recargue
  async reorder(userId: string, { ids }: CatalogOrderDto) {
    const businessId = await this.ownerBusinessId(userId);
    const existing = await this.prisma.service.findMany({
      where: { businessId },
      select: { id: true },
    });
    assertFullOrder(ids, new Set(existing.map((s) => s.id)), {
      repeated: 'Hay servicios repetidos en el orden',
      notFound: 'Servicio no encontrado',
      changed:
        'Los servicios cambiaron mientras ordenabas. Recarga la página e inténtalo de nuevo',
    });
    await this.prisma.$transaction(
      ids.map((id, position) =>
        this.prisma.service.update({ where: { id }, data: { position } }),
      ),
    );
    return this.findAll(userId);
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
    // En canchas el arriendo no lleva foto (kindFeatures.servicePhotos: la
    // foto es la de la cancha). Quitar una que quedó de otro rubro sí se puede
    const { kind } = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { kind: true },
    });
    if (!kindFeatures(kind).servicePhotos) {
      throw new BadRequestException(
        'En este rubro los servicios no llevan foto',
      );
    }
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
      await this.assertTotalAllowed(businessId, dto.totalMin, totalMaxMin);
      assertTotal(
        dto.durationMin ?? current.durationMin,
        dto.totalMin === undefined ? current.totalMin : dto.totalMin,
        totalMaxMin === undefined ? current.totalMaxMin : totalMaxMin,
      );
    }
    const { category, subcategories, ...rest } = dto;
    const path = updatedCategoryPath(current, category, subcategories, ITEM);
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

  // En un rubro sin duración total (canchas: el arriendo tiene una sola
  // duración) no se puede poner; quitarla (null) sí, por si quedó de antes de
  // cambiar de rubro
  private async assertTotalAllowed(
    businessId: string,
    totalMin: number | null | undefined,
    totalMaxMin: number | null | undefined,
  ) {
    if (totalMin == null && totalMaxMin == null) return;
    const { kind } = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { kind: true },
    });
    if (!kindFeatures(kind).totalDuration) {
      throw new BadRequestException('En este rubro hay una sola duración');
    }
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
