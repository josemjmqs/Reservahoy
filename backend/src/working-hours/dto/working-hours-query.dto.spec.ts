import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { WorkingHoursQueryDto } from './working-hours-query.dto';

const errors = async (query: object) =>
  (await validate(plainToInstance(WorkingHoursQueryDto, query))).map(
    (e) => e.property,
  );

describe('WorkingHoursQueryDto', () => {
  it('acepta la consulta sin profesional o con uno', async () => {
    expect(await errors({})).toEqual([]);
    expect(await errors({ memberId: 'abc' })).toEqual([]);
  });

  // Express arma una lista con un parámetro repetido (?memberId=a&memberId=b):
  // sin DTO se buscaba un profesional "a,b" y respondía 404
  it('rechaza un memberId repetido', async () => {
    expect(await errors({ memberId: ['a', 'b'] })).toEqual(['memberId']);
  });
});
