import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class PageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page?: number = 1;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  pageSize?: number = 25;

  @IsOptional() @IsString() @MaxLength(200)
  q?: string;

  @IsOptional() @IsString() @MaxLength(60)
  sort?: string;

  @IsOptional() @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';
}

export interface Paged<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

export function paging(q: PageQuery) {
  const page = q.page ?? 1;
  const pageSize = q.pageSize ?? 25;
  return { skip: (page - 1) * pageSize, take: pageSize, page, pageSize };
}

export function paged<T>(data: T[], total: number, q: PageQuery): Paged<T> {
  const { page, pageSize } = paging(q);
  return { data, meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } };
}

/** Whitelisted orderBy builder — never passes raw client input to the ORM. */
export function orderBy<T extends string>(q: PageQuery, allowed: readonly T[], fallback: Record<string, 'asc' | 'desc'>) {
  if (q.sort && (allowed as readonly string[]).includes(q.sort)) return { [q.sort]: q.order ?? 'asc' };
  return fallback;
}
