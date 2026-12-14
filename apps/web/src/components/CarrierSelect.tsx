import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '@/api/axios';

type Carrier = { id: string; name: string; edrpou: string | null; isDefault: boolean; isActive: boolean };

/**
 * Вибір автомобільного перевізника для заявки (підставляється в ТТН).
 * value === undefined — ще не обрано: якщо autoDefault, підставляється перевізник за замовчуванням.
 * '' — без перевізника (у ТТН піде перевізник за замовчуванням).
 */
export function CarrierSelect({ value, onChange, autoDefault = false, className, labelClassName }: {
  value: string | undefined;
  onChange: (id: string) => void;
  autoDefault?: boolean;
  className?: string;
  labelClassName?: string;
}) {
  const { data: carriers = [], isError } = useQuery<Carrier[]>({
    queryKey: ['carriers'],
    queryFn: () => api.get('/carriers').then((r) => r.data),
    retry: false,
  });
  const def = carriers.find((c) => c.isDefault && c.isActive);

  useEffect(() => {
    if (autoDefault && value === undefined && carriers.length > 0) onChange(def?.id ?? '');
  }, [autoDefault, value, carriers, def, onChange]);

  // Немає доступу (робітник) або довідник порожній — поле не показуємо, сервер підставить перевізника за замовчуванням
  if (isError || carriers.length === 0) return null;

  // Активні + поточний (навіть якщо його вже деактивовано)
  const options = carriers.filter((c) => c.isActive || c.id === value);

  return (
    <div>
      <label className={labelClassName ?? 'block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5'}>
        Перевізник (ТТН)
      </label>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value)}
        className={className ?? 'w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white'}>
        <option value="">{def ? `— за замовчуванням (${def.name}) —` : '— не вказано —'}</option>
        {options.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}{c.edrpou ? ` · ${c.edrpou}` : ''}{c.isDefault ? ' ★' : ''}{!c.isActive ? ' (неактивний)' : ''}
          </option>
        ))}
      </select>
    </div>
  );
}
