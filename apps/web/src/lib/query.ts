'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query';
import { api, ApiError, errorMessage, type Paged, type QueryParams } from './api';
import { toast } from '@/components/ui/toast';

type Extra<T> = Omit<UseQueryOptions<T, ApiError>, 'queryKey' | 'queryFn'>;

/** GET `path` with `params`. The query key is derived from both, so invalidating by path prefix works everywhere. */
export function useApiQuery<T>(path: string | null, params?: QueryParams, options?: Extra<T>) {
  return useQuery<T, ApiError>({
    queryKey: [path, params ?? {}],
    queryFn: ({ signal }) => api.get<T>(path as string, params, signal),
    enabled: path !== null && (options?.enabled ?? true),
    ...options,
    ...(path === null ? { enabled: false } : {}),
  });
}

export function usePagedQuery<T>(path: string | null, params?: QueryParams, options?: Extra<Paged<T>>) {
  return useApiQuery<Paged<T>>(path, params, { placeholderData: keepPreviousData, ...options });
}

interface MutationConfig<TVars, TData> {
  /** Path prefixes whose cached queries are invalidated on success. */
  invalidate?: string[];
  successMessage?: string | ((data: TData, vars: TVars) => string);
  /** Set to false when the caller renders the error itself. */
  toastError?: boolean;
  onSuccess?: (data: TData, vars: TVars) => void;
}

export function useApiMutation<TVars = void, TData = unknown>(fn: (vars: TVars) => Promise<TData>, config: MutationConfig<TVars, TData> = {}) {
  const qc = useQueryClient();
  return useMutation<TData, unknown, TVars>({
    mutationFn: fn,
    onSuccess: (data, vars) => {
      for (const prefix of config.invalidate ?? []) {
        void qc.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === 'string' && (q.queryKey[0] as string).startsWith(prefix) });
      }
      if (config.successMessage) toast.success(typeof config.successMessage === 'function' ? config.successMessage(data, vars) : config.successMessage);
      config.onSuccess?.(data, vars);
    },
    onError: (err) => {
      if (config.toastError !== false) toast.error(errorMessage(err));
    },
  });
}

export function useInvalidate() {
  const qc = useQueryClient();
  return (...prefixes: string[]) => {
    for (const prefix of prefixes) void qc.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === 'string' && (q.queryKey[0] as string).startsWith(prefix) });
  };
}
