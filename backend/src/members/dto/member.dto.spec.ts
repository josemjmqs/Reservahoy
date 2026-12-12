import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateMemberDto, UpdateMemberDto } from './member.dto';

const errors = async (
  cls: typeof CreateMemberDto | typeof UpdateMemberDto,
  body: object,
) => (await validate(plainToInstance(cls, body))).map((e) => e.property);

describe('bookable en los DTO de miembros', () => {
  it('se puede omitir o mandar true o false', async () => {
    for (const body of [{}, { bookable: true }, { bookable: false }]) {
      expect(
        await errors(CreateMemberDto, { displayName: 'Ana', ...body }),
      ).toEqual([]);
      expect(await errors(UpdateMemberDto, body)).toEqual([]);
    }
  });

  it('no acepta null ni otra cosa que un booleano', async () => {
    for (const bookable of [null, 'false', 0]) {
      expect(
        await errors(CreateMemberDto, { displayName: 'Ana', bookable }),
      ).toEqual(['bookable']);
      expect(await errors(UpdateMemberDto, { bookable })).toEqual(['bookable']);
    }
  });
});
